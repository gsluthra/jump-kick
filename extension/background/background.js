browser.commands.onCommand.addListener((command) => {
  if (command === "open-tab-switcher") {
    browser.browserAction.openPopup();
  }
});

// The popup's "Move tabs ... to a new window" commands send their tabs here, because
// the popup closes as soon as the new window takes focus.
browser.runtime.onMessage.addListener((message) => {
  if (message && message.type === "moveTabsToNewWindow") {
    return moveTabsToNewWindow(message.tabIds, message.activeTabId);
  }
  if (message && message.type === "mergeIntoWindow") {
    return mergeIntoWindow(message.windowId, message.pinnedTabIds, message.tabIds, message.activeTabId);
  }
  if (message && message.type === "openAfterConsent") {
    pendingSearch = { props: message.props, time: Date.now() };
  }
  if (message && message.type === "cancelOpenAfterConsent") {
    pendingSearch = null;
  }
});

// "Search this page on Hacker News" sends the page's URL to hn.algolia.com, which needs
// the user's consent (the optional "browsingActivity" data permission). The first time
// it runs, the popup asks Firefox for consent and sends the search here, because Firefox
// can close the popup while its prompt is showing. When consent is given, the search
// opens, as long as that happens within PENDING_SEARCH_MS of running the command.
const PENDING_SEARCH_MS = 60 * 1000;
let pendingSearch = null; // { props for browser.tabs.create, time }

// Returns the waiting search's tab properties, or null if there is none or it's too
// old, and forgets it either way
function takePendingSearch(now = Date.now()) {
  const pending = pendingSearch;
  pendingSearch = null;
  return pending && now - pending.time <= PENDING_SEARCH_MS ? pending.props : null;
}

browser.permissions.onAdded.addListener(async (permissions) => {
  if (!permissions.data_collection?.includes("browsingActivity")) return;

  const props = takePendingSearch();
  if (!props) return;
  try {
    await browser.tabs.create(props);
  } catch (e) {
    // The page's tab may have closed while the prompt was showing
    await browser.tabs.create({ url: props.url, active: true });
  }
});

// Moves the tabs, in the order given, into one new window. `activeTabId`, if set, is
// made the active tab there.
async function moveTabsToNewWindow(tabIds, activeTabId) {
  if (!tabIds.length) return;

  const [first, ...rest] = tabIds;
  const win = await browser.windows.create({ tabId: first });
  if (rest.length) {
    await browser.tabs.move(rest, { windowId: win.id, index: -1 });
  }
  if (activeTabId) {
    await browser.tabs.update(activeTabId, { active: true });
  }
}

// Moves tabs from other windows into `windowId`, for the popup's "Merge all windows
// into this one". `pinnedTabIds` go after the window's own pinned tabs and stay pinned,
// and `tabIds` go at the end, each in the order given. `activeTabId`, if set, is made
// the active tab again afterwards.
async function mergeIntoWindow(windowId, pinnedTabIds, tabIds, activeTabId) {
  if (pinnedTabIds.length) {
    const pinnedCount = (await browser.tabs.query({ windowId, pinned: true })).length;
    await browser.tabs.move(pinnedTabIds, { windowId, index: pinnedCount });
    // Firefox may unpin a tab that moves to another window, so pin them again
    await Promise.all(pinnedTabIds.map(id => browser.tabs.update(id, { pinned: true })));
  }
  if (tabIds.length) {
    await browser.tabs.move(tabIds, { windowId, index: -1 });
  }
  if (activeTabId) {
    await browser.tabs.update(activeTabId, { active: true });
  }
}

async function updateTooltip() {
  try {
    const commands = await browser.commands.getAll();
    const cmd = commands.find(c => c.name === "open-tab-switcher");

    const shortcut = cmd && cmd.shortcut ? cmd.shortcut : "a shortcut";
    const title = `jump-kick with [${shortcut}] to quickly search tabs`;

    browser.browserAction.setTitle({ title });
  } catch (e) {
    console.error("Failed to set tooltip", e);
  }
}

// Run on startup
updateTooltip();

// Also update if extension is reloaded or browser restarts
browser.runtime.onInstalled.addListener(updateTooltip);
browser.runtime.onStartup.addListener(updateTooltip);

// Tab recency
//
// Firefox reports the current time as `lastAccessed` for the selected tab of every
// window, not only for the window in front, so the popup can't tell from it when a tab
// in another window was last looked at. Instead, this records when each tab was last in
// front of the user, meaning the selected tab of the focused window. The times are kept
// in storage.session, where the popup reads them (see lastUsedTime() in popup.js).
//
// storage.session needs Firefox 115 or later. On older versions nothing is recorded, and
// the popup sorts by Firefox's lastAccessed alone. The settings page says so.

let lastSeen = {}; // tab id -> the last time the tab was in front, in ms
let frontTabId = null; // the tab in front now, or null when no Firefox window has focus
let focusedWindowId = browser.windows.WINDOW_ID_NONE;
let trackingSince = Date.now(); // tabs selected before this have no recorded time

function saveLastSeen() {
  browser.storage.session.set({ lastSeen, trackingSince })
    .catch(e => console.error("Failed to save tab times", e));
}

// Records that `tabId` is now in front (null for no tab). The tab that was in front until
// now gets the current time too, which is the last time it was seen.
function setFrontTab(tabId) {
  const now = Date.now();
  if (frontTabId !== null) lastSeen[frontTabId] = now;
  if (tabId !== null) lastSeen[tabId] = now;
  frontTabId = tabId;
  saveLastSeen();
}

// Makes the selected tab of the given window the tab in front
async function frontTabFromWindow(windowId) {
  const [tab] = await browser.tabs.query({ windowId, active: true });
  // Focus may have moved again while the query ran
  if (focusedWindowId !== windowId) return;
  setFrontTab(tab ? tab.id : null);
}

function startTabTracking() {
  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    // A tab selected in a window that isn't focused isn't seen yet. It is recorded when
    // its window gets focus.
    if (windowId === focusedWindowId) setFrontTab(tabId);
  });

  browser.windows.onFocusChanged.addListener((windowId) => {
    focusedWindowId = windowId;
    if (windowId === browser.windows.WINDOW_ID_NONE) setFrontTab(null);
    else frontTabFromWindow(windowId);
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    delete lastSeen[tabId];
    if (frontTabId === tabId) frontTabId = null;
    saveLastSeen();
  });

  browser.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
    if (removedTabId in lastSeen) lastSeen[addedTabId] = lastSeen[removedTabId];
    delete lastSeen[removedTabId];
    if (frontTabId === removedTabId) frontTabId = addedTabId;
    saveLastSeen();
  });

  initTabTracking();
}

// Picks up the times saved before the background script last stopped, if any, and the
// tab that is in front now
async function initTabTracking() {
  try {
    const stored = await browser.storage.session.get(["lastSeen", "trackingSince"]);
    if (stored.lastSeen) lastSeen = { ...stored.lastSeen, ...lastSeen };
    if (stored.trackingSince) trackingSince = stored.trackingSince;
  } catch (e) {
    console.error("Failed to load tab times", e);
  }

  // An event that arrived while loading already knows which window has focus
  if (focusedWindowId !== browser.windows.WINDOW_ID_NONE) return;
  const win = await browser.windows.getLastFocused();
  if (win.focused && focusedWindowId === browser.windows.WINDOW_ID_NONE) {
    focusedWindowId = win.id;
    await frontTabFromWindow(win.id);
  } else {
    saveLastSeen();
  }
}

if (browser.storage.session) startTabTracking();
