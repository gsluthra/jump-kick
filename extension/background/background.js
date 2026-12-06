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