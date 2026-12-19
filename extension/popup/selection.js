// Selecting tabs: typing "!" after a tab search adds the matching tabs to the selection,
// and the "Selected" commands in the command list act on all the selected tabs.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

// Typed after a tab search, adds the tabs it found to the selection
const SELECT_KEY = "!";

// The ids of the selected tabs. The selection lasts until the popup closes.
const tabSelection = new Set();

// Pinned tabs can't be selected, since the close and move commands never act on them
function canSelectTab(tab) {
  return Boolean(tab) && !tab.pinned;
}

// Adds the tabs that can be selected to the selection, and returns how many there were
function selectTabs(tabs) {
  const selectable = tabs.filter(canSelectTab);
  for (const tab of selectable) tabSelection.add(tab.id);
  return selectable.length;
}

// Adds the tab to the selection, or removes it if it is already selected
function toggleTabSelection(tab) {
  if (tabSelection.has(tab.id)) tabSelection.delete(tab.id);
  else if (canSelectTab(tab)) tabSelection.add(tab.id);
}

// "7 selected tabs", or "1 selected tab"
function selectedTabsLabel(count) {
  return `${count} selected tab${count === 1 ? "" : "s"}`;
}

// How a command title counts the tabs it acts on, out of `total` selected tabs:
// "all 10 selected tabs", "both selected tabs", "1 selected tab", or "3 of 10 selected
// tabs". A command that can't act on any of them shows the total, and is greyed out
// with the reason.
function countOfSelected(count, total) {
  if (count > 0 && count < total) return `${count} of ${selectedTabsLabel(total)}`;
  if (total === 1) return selectedTabsLabel(1);
  return total === 2 ? "both selected tabs" : `all ${selectedTabsLabel(total)}`;
}

// The selected tabs among the popup's tabs (allTabs), for the counts in the command titles
function selectedTabs() {
  return allTabs.filter(t => tabSelection.has(t.id) && canSelectTab(t));
}

// Firefox can't move tabs between private and normal windows, so the move commands only
// take the selected tabs that are private if the current window is, and normal if not
function canMoveNextTo(tab, current) {
  return Boolean(current) && Boolean(tab.incognito) === Boolean(current.incognito);
}

// The selected tabs "Move selected tabs to a new window" takes
function tabsForNewWindow(tabs, current) {
  return tabs.filter(t => canMoveNextTo(t, current));
}

// The selected tabs "Move selected tabs into this window" takes: those from other windows
function tabsForThisWindow(tabs, current) {
  return tabs.filter(t => canMoveNextTo(t, current) && t.windowId !== current.windowId);
}

// The selected tabs the highlight command can highlight: those in the current window
function tabsToHighlight(tabs, current) {
  return current ? tabs.filter(t => t.windowId === current.windowId) : [];
}

// Why a command for the selected `tabs` can't run, or null when it can. The command list
// shows the reason under a greyed-out command.
const PRIVATE_AND_NORMAL = "Private and normal tabs can't be moved together";

function newWindowUnavailableReason(tabs, current) {
  return tabsForNewWindow(tabs, current).length ? null : PRIVATE_AND_NORMAL;
}

function thisWindowUnavailableReason(tabs, current) {
  return tabsForThisWindow(tabs, current).length ? null : PRIVATE_AND_NORMAL;
}

function highlightUnavailableReason(tabs, current) {
  return tabsToHighlight(tabs, current).length ? null : "None of the selected tabs are in this window";
}

// "Move selected tabs into this window" is only listed when some selected tabs are in
// other windows. Otherwise it would have nothing to move.
function showThisWindowCommand(tabs, current) {
  return Boolean(current) && tabs.some(t => t.windowId !== current.windowId);
}

// The titles of the commands for the selected `tabs`. When a command acts on only some
// of them, the title says which, so two move commands with different counts make sense
// side by side.
function newWindowTitle(tabs, current) {
  return `Move ${countOfSelected(tabsForNewWindow(tabs, current).length, tabs.length)} to a new window`;
}

function thisWindowTitle(tabs, current) {
  const count = tabsForThisWindow(tabs, current).length;
  if (count > 0 && count < tabs.length) return `Move the ${selectedTabsLabel(count)} from other windows into this window`;
  return `Move ${countOfSelected(count, tabs.length)} into this window`;
}

function highlightTitle(tabs, current) {
  const count = tabsToHighlight(tabs, current).length;
  if (count > 0 && count < tabs.length) return `Highlight the ${selectedTabsLabel(count)} in this window's tab bar`;
  return `Highlight ${countOfSelected(count, tabs.length)} in the tab bar`;
}

// Puts selected tabs in the order the commands use: window by window, the most recently
// used window first, and each window's tabs in their order in the window. `all` is every
// open tab, which decides how recently each window was used.
function inSelectionOrder(selected, all) {
  const recency = new Map();
  for (const t of all) {
    recency.set(t.windowId, Math.max(recency.get(t.windowId) ?? -Infinity, lastUsedTime(t)));
  }
  return [...selected].sort((a, b) => {
    if (a.windowId === b.windowId) return a.index - b.index;
    const ra = recency.get(a.windowId), rb = recency.get(b.windowId);
    return ra === rb ? a.windowId - b.windowId : rb - ra;
  });
}

// The selected tabs as they are now, in selection order. Tabs closed or pinned since they
// were selected are left out.
async function currentSelectedTabs() {
  const all = await browser.tabs.query({});
  await loadLastSeen(); // for lastUsedTime
  return inSelectionOrder(all.filter(t => tabSelection.has(t.id) && canSelectTab(t)), all);
}

// The tab to show after a move: the current tab if it is one of `tabs`, otherwise the
// most recently used of them
function tabToShow(tabs, current) {
  if (current && tabs.some(t => t.id === current.id)) return current;
  return tabs.reduce((a, b) => (lastUsedTime(b) > lastUsedTime(a) ? b : a));
}

// "Move selected tabs to a new window". The background script does the moving, because
// the popup closes when the new window takes focus.
async function moveSelectedToNewWindow(current = currentTab) {
  const tabs = tabsForNewWindow(await currentSelectedTabs(), current);
  if (!tabs.length) return;

  await browser.runtime.sendMessage({
    type: "moveTabsToNewWindow",
    tabIds: tabs.map(t => t.id),
    activeTabId: tabToShow(tabs, current).id
  });
}

// "Move selected tabs into this window": moves the selected tabs from other windows to
// the end of the current window. Selected tabs already in it stay where they are, and
// the current tab stays active.
async function moveSelectedIntoThisWindow(current = currentTab) {
  const tabs = tabsForThisWindow(await currentSelectedTabs(), current);
  if (!tabs.length) return;

  await browser.runtime.sendMessage({
    type: "mergeIntoWindow",
    windowId: current.windowId,
    pinnedTabIds: [],
    tabIds: tabs.map(t => t.id),
    activeTabId: current.id
  });
}

// "Close selected tabs". Closing more than CONFIRM_LIMIT tabs asks first.
async function closeSelectedTabs() {
  const ids = (await currentSelectedTabs()).map(t => t.id);
  const close = async () => {
    await browser.tabs.remove(ids);
    for (const id of ids) tabSelection.delete(id);
  };
  if (ids.length > CONFIRM_LIMIT) return askFirst("close", `Yes, close ${ids.length} tabs`, close);
  if (ids.length) await close();
}

// Copies `format(tab)` for each selected tab, one per line, in selection order
async function copySelectedTabs(format) {
  const tabs = await currentSelectedTabs();
  if (!tabs.length) return;
  await copyToClipboard(tabs.map(format).join("\n"));
}

// "Highlight selected tabs in the tab bar": multi-selects the selected tabs of the current
// window in Firefox's tab bar, so they can be dragged together or used with Firefox's own
// tab menu. Firefox always includes the active tab in a multi-selection, so one of the
// selected tabs becomes active: the current tab if it is selected, otherwise the most
// recently used. Selected tabs in other windows are left alone, because Firefox can't
// highlight tabs in more than one window at once.
async function highlightSelectedTabs(current = currentTab) {
  const tabs = tabsToHighlight(await currentSelectedTabs(), current);
  if (!tabs.length) return;

  const first = tabToShow(tabs, current);
  const indices = [first, ...tabs.filter(t => t !== first)].map(t => t.index);
  await browser.tabs.highlight({ windowId: current.windowId, tabs: indices });
}
