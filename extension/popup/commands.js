// The command list shown for a search starting with ">": the commands, their
// groups and icons, filtering, and the confirmation step for large changes.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

// While tabs are selected (see selection.js), the command list starts with commands for
// the selected tabs
const hasSelection = () => tabSelection.size > 0;

const COMMANDS = [
  {
    id: "selected-new-window",
    group: "selected",
    title: () => newWindowTitle(selectedTabs(), currentTab),
    keywords: ["selected", "move", "new", "window", "split"],
    visible: hasSelection,
    unavailable: () => newWindowUnavailableReason(selectedTabs(), currentTab),
    action: () => moveSelectedToNewWindow()
  },
  {
    id: "selected-this-window",
    group: "selected",
    title: () => thisWindowTitle(selectedTabs(), currentTab),
    keywords: ["selected", "move", "window", "merge", "gather"],
    visible: () => hasSelection() && showThisWindowCommand(selectedTabs(), currentTab),
    unavailable: () => thisWindowUnavailableReason(selectedTabs(), currentTab),
    action: () => moveSelectedIntoThisWindow()
  },
  {
    id: "selected-close",
    group: "selected",
    title: () => `Close ${countOfSelected(selectedTabs().length, selectedTabs().length)}`,
    keywords: ["selected", "close"],
    visible: hasSelection,
    action: () => closeSelectedTabs()
  },
  {
    id: "selected-copy-urls",
    group: "selected",
    title: () => `Copy the URLs of ${countOfSelected(selectedTabs().length, selectedTabs().length)}`,
    keywords: ["selected", "copy", "url", "link", "clipboard"],
    visible: hasSelection,
    action: () => copySelectedTabs(tab => tab.url || "")
  },
  {
    id: "selected-copy-markdown",
    group: "selected",
    title: () => `Copy ${countOfSelected(selectedTabs().length, selectedTabs().length)} as Markdown links`,
    keywords: ["selected", "copy", "markdown", "md", "link", "clipboard"],
    visible: hasSelection,
    action: () => copySelectedTabs(markdownLink)
  },
  {
    id: "selected-highlight",
    group: "selected",
    title: () => highlightTitle(selectedTabs(), currentTab),
    keywords: ["selected", "highlight", "drag", "tab bar"],
    visible: hasSelection,
    unavailable: () => highlightUnavailableReason(selectedTabs(), currentTab),
    action: () => highlightSelectedTabs()
  },
  {
    id: "selected-clear",
    group: "selected",
    icon: "close",
    title: "Clear the selection",
    keywords: ["selected", "clear", "unselect", "deselect"],
    visible: hasSelection,
    action: () => {
      tabSelection.clear();
      searchInput.value = "";
      showSearchResults();
      return KEEP_OPEN;
    }
  },
  {
    id: "sort-url",
    group: "sort",
    title: "Sort tabs by URL",
    keywords: ["sort", "url", "alphabetical"],
    action: () => sortWindow(byUrl)
  },
  {
    id: "sort-domain",
    group: "sort",
    title: "Sort tabs by domain",
    keywords: ["sort", "domain"],
    action: () => sortWindow(byDomain)
  },
  {
    id: "sort-title",
    group: "sort",
    title: "Sort tabs by title",
    keywords: ["sort", "title"],
    action: () => sortWindow(byTitle)
  },
  {
    id: "sort-recent",
    group: "sort",
    title: "Sort tabs by last accessed",
    keywords: ["sort", "recent"],
    action: () => sortWindow(byLastUsed)
  },
  {
    id: "close-duplicates",
    group: "close",
    title: "Close duplicate tabs",
    keywords: ["close", "duplicate", "dupes"],
    action: () => closeTabs(duplicateTabs)
  },
  {
    id: "close-domain",
    group: "close",
    title: "Close tabs from this domain",
    keywords: ["close", "domain", "site"],
    action: () => closeTabs(sameDomainTabs)
  },
  {
    id: "close-right",
    group: "close",
    title: "Close tabs to the right",
    keywords: ["close", "right"],
    action: () => closeTabs(tabsToRight)
  },
  {
    id: "close-left",
    group: "close",
    title: "Close tabs to the left",
    keywords: ["close", "left"],
    action: () => closeTabs(tabsToLeft)
  },
  {
    id: "close-others",
    group: "close",
    title: "Close other tabs",
    keywords: ["close", "other", "all"],
    action: () => closeTabs(otherTabs)
  },
  {
    id: "move-right",
    group: "move",
    title: "Move tabs to the right to a new window",
    keywords: ["move", "right", "window", "split"],
    action: () => moveTabsToNewWindow(currentAndTabsToRight)
  },
  {
    id: "move-left",
    group: "move",
    title: "Move tabs to the left to a new window",
    keywords: ["move", "left", "window", "split"],
    action: () => moveTabsToNewWindow(tabsToLeft)
  },
  {
    id: "move-domain",
    group: "move",
    title: "Move tabs from this domain to a new window",
    keywords: ["move", "domain", "site", "window", "split"],
    action: () => moveTabsToNewWindow(sameDomainTabs)
  },
  {
    id: "merge-windows",
    group: "move",
    title: "Merge all windows into this one",
    keywords: ["merge", "windows", "combine", "join", "gather", "move"],
    unavailable: () => (otherWindowCount > 0 ? null : "Only one window is open"),
    action: () => mergeAllWindows()
  },
  {
    id: "reload-all",
    group: "reload",
    title: "Reload all tabs in this window",
    keywords: ["reload", "refresh", "all"],
    action: () => reloadAllTabs()
  },
  {
    id: "pop-out",
    group: "window",
    icon: "popOut",
    title: "Pop out current tab into a new window",
    keywords: ["pop", "out", "window", "move"],
    action: () => popOutCurrentTab()
  },
  {
    id: "fullscreen",
    group: "window",
    icon: "fullscreen",
    title: () => (isFullscreen ? "Exit full screen" : "View current tab in full screen"),
    keywords: ["full", "screen", "fullscreen", "f11"],
    action: () => toggleFullscreen()
  },
  {
    id: "copy-url",
    group: "copy",
    title: "Copy URL",
    keywords: ["copy", "url", "link", "clipboard"],
    action: () => copyCurrentTab(tab => tab.url || "")
  },
  {
    id: "copy-title-url",
    group: "copy",
    title: "Copy title and URL",
    keywords: ["copy", "link", "clipboard"],
    action: () => copyCurrentTab(tab => [tab.title, tab.url].filter(Boolean).join("\n"))
  },
  {
    id: "copy-markdown",
    group: "copy",
    title: "Copy page details as Markdown",
    keywords: ["copy", "markdown", "md", "link", "clipboard"],
    action: () => copyCurrentTab(markdownLink)
  },
  {
    id: "hn-search",
    group: "discuss",
    icon: "hackerNews",
    title: "Search this page on Hacker News",
    keywords: ["hn", "hacker", "news"],
    visible: () => hnSearchEnabled,
    unavailable: () => hnSearchUnavailable(currentTab),
    action: () => openDiscussionSearch(currentTab)
  },
  {
    id: "open-settings",
    group: "settings",
    title: "Open settings",
    keywords: ["settings", "preferences", "options"],
    action: openSettings
  }
];

// The command list shows each command's group name on the right of its row, and a
// divider where one group ends and the next begins. A command's icon is its group's
// icon unless the command sets its own.
const COMMAND_GROUPS = {
  selected: { label: "Selected", icon: "selected" },
  sort: { label: "Sort", icon: "sort" },
  close: { label: "Close", icon: "close" },
  move: { label: "Move", icon: "moveWindow" },
  reload: { label: "Reload", icon: "reload" },
  window: { label: "Window", icon: "popOut" },
  copy: { label: "Copy", icon: "copy" },
  discuss: { label: "Discuss", icon: "discuss" },
  settings: { label: "Settings", icon: "settings" }
};

// Outline icons drawn with the row's text colour (stroke="currentColor"), so CSS can
// colour them per group and per theme. Each is a list of [tag, attributes] on a 24x24 grid.
const COMMAND_ICONS = {
  // A globe, shown for a tab without a favicon
  globe: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["ellipse", { cx: "12", cy: "12", rx: "4", ry: "10" }],
    ["path", { d: "M2 12h20" }]
  ],
  // A ticked box
  selected: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
    ["path", { d: "m9 12 2 2 4-4" }]
  ],
  sort: [
    ["path", { d: "m21 16-4 4-4-4" }], ["path", { d: "M17 20V4" }],
    ["path", { d: "m3 8 4-4 4 4" }], ["path", { d: "M7 4v16" }]
  ],
  close: [["path", { d: "M18 6 6 18" }], ["path", { d: "m6 6 12 12" }]],
  moveWindow: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
    ["path", { d: "M8 12h8" }], ["path", { d: "m12 8 4 4-4 4" }]
  ],
  reload: [
    ["path", { d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" }],
    ["path", { d: "M21 3v5h-5" }]
  ],
  back: [["path", { d: "m12 19-7-7 7-7" }], ["path", { d: "M19 12H5" }]],
  popOut: [
    ["path", { d: "M15 3h6v6" }], ["path", { d: "M10 14 21 3" }],
    ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }]
  ],
  fullscreen: [
    ["path", { d: "M8 3H5a2 2 0 0 0-2 2v3" }], ["path", { d: "M21 8V5a2 2 0 0 0-2-2h-3" }],
    ["path", { d: "M3 16v3a2 2 0 0 0 2 2h3" }], ["path", { d: "M16 21h3a2 2 0 0 0 2-2v-3" }]
  ],
  copy: [
    ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2" }],
    ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }]
  ],
  discuss: [
    ["path", { d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" }]
  ],
  // The Hacker News mark, a "Y" in a square, drawn as an outline like the other icons
  hackerNews: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
    ["path", { d: "m8 7 4 5 4-5" }], ["path", { d: "M12 12v5" }]
  ],
  bookmark: [
    ["polygon", { points: "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" }]
  ],
  settings: [
    ["circle", { cx: "12", cy: "12", r: "3" }],
    ["path", { d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" }]
  ]
};

const SVG_NS = "http://www.w3.org/2000/svg";

function createCommandIcon(name) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "command-icon");
  svg.setAttribute("data-icon", name);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of COMMAND_ICONS[name] || []) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value);
    svg.appendChild(shape);
  }
  return svg;
}

// Opens the extension's settings page in a tab
function openSettings() {
  return browser.runtime.openOptionsPage();
}

// Commands are only shown when the query starts with this prefix,
// so ordinary searches like "al" or "do" never select a command by accident.
const COMMAND_PREFIX = ">";

function isCommandQuery(query) {
  return query.trimStart().startsWith(COMMAND_PREFIX);
}

// A command's title can be a function when it depends on the browser's state
function commandTitle(cmd) {
  return typeof cmd.title === "function" ? cmd.title() : cmd.title;
}

// A command can have a `visible` function when a setting can hide it. Commands without
// one are always shown.
function isCommandVisible(cmd) {
  return typeof cmd.visible !== "function" || cmd.visible();
}

// A command can have an `unavailable` function that returns why it can't run on the
// current page, or null when it can. An unavailable command is listed greyed out with
// the reason, and can't be selected or run.
function commandUnavailableReason(cmd) {
  return typeof cmd.unavailable === "function" ? cmd.unavailable() : null;
}

// Returns the visible commands matching the text after the prefix. An empty filter matches all.
function getCommandResults(query) {
  const filter = query.trimStart().slice(COMMAND_PREFIX.length).trim().toLowerCase();
  const commands = COMMANDS.filter(isCommandVisible);
  if (!filter) return commands;

  return commands.filter(cmd =>
    commandTitle(cmd).toLowerCase().includes(filter) ||
    cmd.keywords.some(k => k.includes(filter))
  );
}

// A command's action returns this when it has put something new in the popup, such as
// a confirmation, so the popup should stay open
const KEEP_OPEN = Symbol("keepOpen");

// Closing or reloading more tabs than this asks for confirmation first
const CONFIRM_LIMIT = 8;

// Replaces the results with a confirmation: `yesTitle` (selected, so Enter runs `run`)
// and "No, go back", which shows the command list again. Typing in the search box also
// leaves the confirmation. Returns KEEP_OPEN for the command's action to return.
function askFirst(group, yesTitle, run) {
  showConfirmation([
    { type: "command", group, icon: COMMAND_GROUPS[group].icon, title: yesTitle, action: run },
    {
      type: "command", group, icon: "back",
      title: "No, go back",
      action: () => { showSearchResults(); return KEEP_OPEN; }
    }
  ]);
  return KEEP_OPEN;
}
