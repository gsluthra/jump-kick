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