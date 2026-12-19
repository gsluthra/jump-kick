// Tab and window operations used by the commands: the sort comparators, the tab
// selectors, and sorting, closing, moving, merging, reloading, copying, popping
// out and full screen.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

let lastSeen = {}; // tab id -> the last time the tab was in front, from the background script
let trackingSince = 0; // when the background script started recording lastSeen

// Methods to sort tabs

// Comparators for the sort commands. Missing values sort as empty strings.
function byUrl(a, b) {
  return (a.url || "").localeCompare(b.url || "");
}

function byDomain(a, b) {
  return getDomain(a.url).localeCompare(getDomain(b.url));
}

function byTitle(a, b) {
  return (a.title || "").localeCompare(b.title || "");
}

// Most recently used first. See lastUsedTime().
function byLastUsed(a, b) {
  const ta = lastUsedTime(a);
  const tb = lastUsedTime(b);
  return ta === tb ? 0 : tb > ta ? 1 : -1;
}

// When a tab was last used, for sorting by recency. The current tab always comes first.
// Other tabs use the time the background script last saw them in front. A tab without
// one uses Firefox's lastAccessed, except a tab that is selected in another window:
// Firefox reports the current time for those, so they get the time the background script
// started instead, since it hasn't seen them in front.
function lastUsedTime(tab) {
  if (currentTab && tab.id === currentTab.id) return Infinity;
  if (lastSeen[tab.id]) return lastSeen[tab.id];
  if (tab.active) return trackingSince;
  return tab.lastAccessed || 0;
}

// Reads the times the background script recorded for each tab. Firefox versions before
// 115 have no storage.session, so nothing is recorded and lastAccessed is used alone.
async function loadLastSeen() {
  if (!browser.storage.session) return;
  try {
    const stored = await browser.storage.session.get(["lastSeen", "trackingSince"]);
    lastSeen = stored.lastSeen || {};
    trackingSince = stored.trackingSince || 0;
  } catch (e) {
    console.error("Failed to load tab times", e);
  }
}

function getDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Sorts a window's tabs with `compare` (the current window unless `windowId` is given).
// Firefox keeps pinned tabs before unpinned ones, so each group is sorted on its own
// and moved in a single call.
async function sortWindow(compare, windowId = browser.windows.WINDOW_ID_CURRENT) {
  await loadLastSeen(); // for byLastUsed
  const tabs = await browser.tabs.query({ windowId });
  const pinned = tabs.filter(t => t.pinned).sort(compare);
  const unpinned = tabs.filter(t => !t.pinned).sort(compare);

  if (pinned.length) {
    await browser.tabs.move(pinned.map(t => t.id), { index: 0 });
  }
  if (unpinned.length) {
    await browser.tabs.move(unpinned.map(t => t.id), { index: pinned.length });
  }
}

// Methods to close tabs

// Closes the tabs that `select` picks from a window (the current window unless
// `windowId` is given). Pinned tabs are never closed: `select` only sees the unpinned
// tabs, plus the window's active tab, which is the tab that was current when the popup
// opened. The active tab may itself be pinned.
//
// Closing more than CONFIRM_LIMIT tabs asks first, and confirming closes the tabs that
// were counted.
async function closeTabs(select, windowId = browser.windows.WINDOW_ID_CURRENT) {
  const tabs = await browser.tabs.query({ windowId });
  const current = tabs.find(t => t.active);
  if (!current) return;

  const ids = select(tabs.filter(t => !t.pinned), current).map(t => t.id);
  if (ids.length > CONFIRM_LIMIT)
    return askFirst("close", `Yes, close ${ids.length} tabs`, () => browser.tabs.remove(ids));
  if (ids.length) await browser.tabs.remove(ids);
}

// Methods to move tabs

// Moves the tabs that `select` picks from a window (the current window unless
// `windowId` is given) into one new window, keeping their order. `select` gets the same
// tabs as it does in closeTabs(), so pinned tabs are never moved. When nothing is picked,
// no window is created. If the current tab moves, it stays the active tab.
//
// The background script does the moving. The new window takes focus, and Firefox then
// closes the popup and stops its script, which would leave the rest of the tabs behind.
async function moveTabsToNewWindow(select, windowId = browser.windows.WINDOW_ID_CURRENT) {
  const tabs = await browser.tabs.query({ windowId });
  const current = tabs.find(t => t.active);
  if (!current) return;

  const toMove = select(tabs.filter(t => !t.pinned), current).sort((a, b) => a.index - b.index);
  if (!toMove.length) return;

  await browser.runtime.sendMessage({
    type: "moveTabsToNewWindow",
    tabIds: toMove.map(t => t.id),
    activeTabId: toMove.some(t => t.id === current.id) ? current.id : null
  });
}

// The other windows "Merge all windows into this one" takes tabs from: normal browser
// windows that are private if the current window is, and not private if it isn't.
// Firefox can't move tabs between private and normal windows. Each window comes with its
// tabs (`populate`).
async function windowsToMerge(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const current = await browser.windows.get(windowId);
  const all = await browser.windows.getAll({ populate: true, windowTypes: ["normal"] });
  return all.filter(w => w.id !== current.id && w.incognito === current.incognito);
}

// "Merge all windows into this one": moves every tab from the other windows (see
// windowsToMerge()) to the end of the current window. Windows are taken in the order
// they were last used, most recent first, and each window's tabs keep their order.
// Pinned tabs stay pinned and go after the current window's pinned tabs. Firefox closes
// each window once its last tab has moved. The current tab stays active.
//
// Moving more than CONFIRM_LIMIT tabs asks first. The background script does the
// moving, so it finishes even if the popup closes part way through.
async function mergeAllWindows(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const target = await browser.windows.get(windowId);
  const windows = await windowsToMerge(target.id);
  await loadLastSeen(); // for lastUsedTime

  const recency = w => Math.max(...w.tabs.map(lastUsedTime));
  windows.sort((a, b) => recency(b) - recency(a));
  const tabs = windows.flatMap(w => [...w.tabs].sort((a, b) => a.index - b.index));
  if (!tabs.length) return;

  const current = await getCurrentTab(target.id);
  const merge = () => browser.runtime.sendMessage({
    type: "mergeIntoWindow",
    windowId: target.id,
    pinnedTabIds: tabs.filter(t => t.pinned).map(t => t.id),
    tabIds: tabs.filter(t => !t.pinned).map(t => t.id),
    activeTabId: current ? current.id : null
  });

  if (tabs.length > CONFIRM_LIMIT) return askFirst("move", `Yes, move ${tabs.length} tabs`, merge);
  await merge();
}

// Selectors for the close and move commands. Each gets the window's unpinned tabs and
// the current tab, and returns the tabs to close or move.

// Tabs whose URL matches another tab's, ignoring the part after "#". From each group
// the current tab is kept if it is in the group, and otherwise the most recently used.
function duplicateTabs(tabs, current) {
  const groups = new Map();
  for (const tab of tabs) {
    const key = (tab.url || "").split("#")[0];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tab);
  }

  const toClose = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const keep = group.find(t => t.id === current.id) ||
      group.reduce((a, b) => (b.lastAccessed > a.lastAccessed ? b : a));
    toClose.push(...group.filter(t => t !== keep));
  }
  return toClose;
}

// Tabs on the current tab's domain, including the current tab. Pages without a
// domain, such as about: pages, pick nothing, so one of them can't close or move all the others.
function sameDomainTabs(tabs, current) {
  const domain = getDomain(current.url);
  if (!domain) return [];
  return tabs.filter(t => getDomain(t.url) === domain);
}

function tabsToRight(tabs, current) {
  return tabs.filter(t => t.index > current.index);
}

// The current tab and the tabs right of it. A pinned current tab isn't in `tabs`, so
// from a pinned tab only the unpinned tabs right of it are picked.
function currentAndTabsToRight(tabs, current) {
  return tabs.filter(t => t.index >= current.index);
}

function tabsToLeft(tabs, current) {
  return tabs.filter(t => t.index < current.index);
}

function otherTabs(tabs, current) {
  return tabs.filter(t => t.id !== current.id);
}

// "Reload all tabs in this window": reloads straight away for a few tabs, and otherwise
// asks first
async function reloadAllTabs(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const tabs = await browser.tabs.query({ windowId });
  if (tabs.length <= CONFIRM_LIMIT) return reloadTabs(windowId);
  return askFirst("reload", `Yes, reload all ${tabs.length} tabs`, () => reloadTabs(windowId));
}

// Reloads every tab in a window, pinned tabs included. The active tab is reloaded last,
// so the others have all been asked to reload before anything can interrupt the popup.
async function reloadTabs(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const tabs = await browser.tabs.query({ windowId });
  const ordered = [...tabs.filter(t => !t.active), ...tabs.filter(t => t.active)];
  await Promise.all(ordered.map(t => browser.tabs.reload(t.id)));
}

// Methods for the current tab

// The tab that was showing when the popup opened: the active tab of the current
// window, unless `windowId` is given.
async function getCurrentTab(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const [tab] = await browser.tabs.query({ windowId, active: true });
  return tab;
}

// Copies `format(tab)` for the current tab to the clipboard, then shows whether it
// worked for a moment before the popup closes. Commands run from a click or the Enter
// key, which lets the popup write to the clipboard without the clipboardWrite permission.
async function copyCurrentTab(format) {
  const tab = await getCurrentTab();
  if (!tab) return;
  await copyToClipboard(format(tab));
}

// Copies `text` to the clipboard, then shows whether it worked for a moment before the
// popup closes
async function copyToClipboard(text) {
  let message = "✓ Copied";
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    console.error("Copy failed", e);
    message = "Couldn't copy to the clipboard";
  }

  showStatus(message);
  await new Promise(resolve => setTimeout(resolve, 800));
}

// Moves the current tab into a new window of its own. Does nothing when the tab is
// pinned (pinned tabs stay where they are, as with the move commands) or is the only tab
// in its window.
async function popOutCurrentTab(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const tabs = await browser.tabs.query({ windowId });
  const current = tabs.find(t => t.active);
  if (!current || current.pinned || tabs.length < 2) return;

  await browser.windows.create({ tabId: current.id });
}

// Puts a window into full screen, the same as pressing F11, or takes it out again.
// The window's state before full screen (such as "maximized") is kept in session
// storage, so leaving full screen can put it back.
async function toggleFullscreen(windowId = browser.windows.WINDOW_ID_CURRENT) {
  const win = windowId === browser.windows.WINDOW_ID_CURRENT
    ? await browser.windows.getCurrent()
    : await browser.windows.get(windowId);
  const key = `stateBeforeFullscreen-${win.id}`;

  if (win.state === "fullscreen") {
    const stored = await browser.storage.session.get(key);
    await browser.storage.session.remove(key);
    await browser.windows.update(win.id, { state: stored[key] || "normal" });
  } else {
    await browser.storage.session.set({ [key]: win.state });
    await browser.windows.update(win.id, { state: "fullscreen" });
  }
}

// A Markdown link to the tab on one line: "[Title](URL)". Line breaks in the title
// become spaces, and backslashes and square brackets are escaped so a title such as
// "[WIP] Fix bug" can't end the link text early. Parentheses and spaces in the URL are
// percent-encoded so they can't end the link early either. A tab without a title uses
// its URL as the link text.
function markdownLink(tab) {
  const url = tab.url || "";
  const text = (tab.title || url).replace(/\s+/g, " ").trim().replace(/[\\[\]]/g, "\\$&");
  const href = url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
  return `[${text}](${href})`;
}
