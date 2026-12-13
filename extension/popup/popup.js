//Check for themes and apply dark/light mode
(async function initTheme() {
  try {
    const theme = await browser.theme.getCurrent();
    const bg = theme.colors?.toolbar;

    if (!bg) return;

    const isDark = isColorDark(bg);
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
  } catch (e) {
    console.error("Theme detection failed", e);
  }
})();

function isColorDark(color) {
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.fillStyle = color;
  const rgb = ctx.fillStyle.match(/\d+/g);
  if (!rgb) return false;

  const [r, g, b] = rgb.map(Number);
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness < 128;
}

const searchInput = document.getElementById("search");
const resultsList = document.getElementById("results");

let allTabs = [];
let searchEntries = [];
let fuse;
let highlightEnabled = false;
let searchMode = "fuzzy"; // "fuzzy" or "exact"
let selectedIndex = 0;
let currentResults = [];
let isFullscreen = false; // whether the popup's window was in full screen when it opened
let currentTab = null; // the tab that was active when the popup opened
let otherWindowCount = 0; // other windows that "Merge all windows" can take tabs from
let lastSeen = {}; // tab id -> the last time the tab was in front, from the background script
let trackingSince = 0; // when the background script started recording lastSeen
let hnSearchEnabled = true; // the "Show Search this page on Hacker News command" setting
// Whether the user has let the extension send page URLs: "granted", "needed", or
// "unsupported" in Firefox versions without built-in data consent
let hnConsent = "unsupported";
let bookmarksEnabled = true; // the "Search bookmarks" setting
let bookmarksAllowed = false; // whether the user gave the optional "bookmarks" permission
let bookmarkEntries = []; // search entries for bookmarks, loaded after the tabs are shown
let bookmarkFuse = null;

const COMMANDS = [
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
    action: () => moveTabsToNewWindow(tabsToRight)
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

// A search starting with this prefix searches bookmarks only
const BOOKMARK_PREFIX = "*";

function isBookmarkQuery(query) {
  return query.trimStart().startsWith(BOOKMARK_PREFIX);
}

// Rows that only label or explain the list, and can't be selected
const INFO_ROWS = new Set(["section", "hint"]);

// Whether a result row can be selected with the arrow keys and run with Enter or a click
function isSelectable(result) {
  return Boolean(result) && !result.unavailableReason && !INFO_ROWS.has(result.type);
}

// The index of the first row that can be selected, or -1 if there is none
function firstSelectableIndex(results) {
  return results.findIndex(isSelectable);
}

// The row selected when results are shown. With an empty search the list starts with
// the current tab, so the row after it (the tab used before it) is selected instead.
// Pressing the shortcut and then Enter then switches back to the previous tab.
function initialSelectedIndex(results, query) {
  const first = results[0];
  if (!query.trim() && results.length > 1 && currentTab && first.item && first.item.id === currentTab.id) {
    return 1;
  }
  return firstSelectableIndex(results);
}

// The index of the next row in `step` direction (1 or -1) that can be selected, or
// `from` itself when there is none
function nextSelectableIndex(results, from, step) {
  for (let i = from + step; i >= 0 && i < results.length; i += step) {
    if (isSelectable(results[i])) return i;
  }
  return from;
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

//Sets the shortcut hint in the popup
async function loadShortcutHint() {
  const commands = await browser.commands.getAll();
  const cmd = commands.find(c => c.name === "open-tab-switcher");

  const hint = document.getElementById("shortcutHint");
  if (!hint) return;

  hint.textContent = cmd && cmd.shortcut ? cmd.shortcut : "Set shortcut";
}

loadShortcutHint();

document.getElementById("settingsButton").addEventListener("click", async () => {
  await openSettings();
  window.close();
});

//Force focus on the search input
function forceFocus() {
  searchInput.focus();
  searchInput.select(); // Optional: selects existing text
}

// Focus when popup loads
document.addEventListener("DOMContentLoaded", () => {
  // Small delay ensures popup is fully ready
  setTimeout(forceFocus, 50);
});

// Refocus if popup regains visibility
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    setTimeout(forceFocus, 10);
  }
});

document.addEventListener("click", (e) => {
  if (e.target !== searchInput) {
    forceFocus();
  }
});

function applyTheme(e) {
  document.documentElement.dataset.theme = e.matches ? "dark" : "light";
}

const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
applyTheme(themeQuery);
themeQuery.addEventListener("change", applyTheme);


async function loadTabs() {
  const stored = await browser.storage.local.get(
    ["highlightEnabled", "searchMode", "hnSearchEnabled", "tabScope", "bookmarksEnabled"]);
  highlightEnabled = stored.highlightEnabled === true;
  searchMode = stored.searchMode === "exact" ? "exact" : "fuzzy";
  hnSearchEnabled = stored.hnSearchEnabled !== false; // on unless turned off
  bookmarksEnabled = stored.bookmarksEnabled !== false; // on unless turned off
  bookmarksAllowed = await browser.permissions.contains(BOOKMARKS_PERMISSION);
  if (bookmarksEnabled) searchInput.placeholder = "Type tab name, > for commands, * for bookmarks";
  hnConsent = await getDataConsent();
  currentTab = (await getCurrentTab()) || null;

  // "currentWindow" lists only the tabs of the window the popup was opened from
  allTabs = await browser.tabs.query(
    stored.tabScope === "currentWindow" ? { windowId: browser.windows.WINDOW_ID_CURRENT } : {});
  isFullscreen = (await browser.windows.getCurrent()).state === "fullscreen";
  otherWindowCount = (await windowsToMerge()).length;

  // Sort by most recently used
  await loadLastSeen();
  allTabs.sort(byLastUsed);

  searchEntries = allTabs.map(toSearchEntry);

  fuse = new Fuse(searchEntries, FUSE_OPTIONS);
}

const FUSE_OPTIONS = {
  keys: [
    { name: "title", weight: 0.7 },
    { name: "path", weight: 0.3 }
  ],
  threshold: 0.4,
  distance: 200,
  ignoreLocation: true,
  minMatchCharLength: 2,
  includeMatches: true
};

// Bookmarks are matched more strictly than tabs. There are usually far more bookmarks
// than open tabs, so the tab threshold, which allows about two wrong letters in a
// six-letter word, lists unrelated bookmarks: "serbia" matched "Siberia", "Liberia",
// "Debian" and "series". At 0.3 a single typo such as "srbia" or "girafe" still matches.
const BOOKMARK_FUSE_OPTIONS = { ...FUSE_OPTIONS, threshold: 0.3 };

// The part of a URL that is searched: everything after the scheme, up to the query
// string or fragment. "https://github.com/a/b?q=1#top" gives "github.com/a/b".
// The query string and fragment are left out because they are mostly ids and
// tracking parameters, which cause false matches. `offset` is where `path` starts
// inside the full URL, so match positions can be mapped back for highlighting.
function searchableUrl(url) {
  url = url || "";
  const scheme = url.match(/^[a-z][a-z0-9+.-]*:\/\//i);
  const offset = scheme ? scheme[0].length : 0;
  const rest = url.slice(offset);
  const cut = rest.search(/[?#]/);
  return { path: cut === -1 ? rest : rest.slice(0, cut), offset };
}

// `tab` can also be a bookmark: anything with a title and a URL
function toSearchEntry(tab) {
  const { path, offset } = searchableUrl(tab.url);
  return { tab, title: tab.title || "", path, urlOffset: offset };
}

// Converts matches on an entry's "title" and "path" into one match each on the tab's
// "title" and full "url", which is what the result rows display. A multi-word search
// returns several matches per key, so their ranges are combined, sorted and merged.
function toDisplayMatches(matches, entry) {
  const byKey = { title: [], url: [] };
  for (const m of matches || []) {
    if (m.key === "path") {
      byKey.url.push(...m.indices.map(([s, e]) => [s + entry.urlOffset, e + entry.urlOffset]));
    } else if (m.key === "title") {
      byKey.title.push(...m.indices);
    }
  }

  return Object.entries(byKey)
    .filter(([, indices]) => indices.length > 0)
    .map(([key, indices]) => ({ key, indices: mergeRanges(indices) }));
}

function mergeRanges(ranges) {
  const sorted = ranges.map(([s, e]) => [s, e]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

function queryWords(query) {
  return query.trim().split(/\s+/).filter(Boolean);
}

// Fuzzy mode. Each word is matched on its own, in the title or the URL path, and a tab
// must match every word. Searching the whole query as one pattern would need the words
// to sit close together, so "git jum" would miss "GitHub - gsluthra/jump-kick".
//
// Fuse ignores matches shorter than two characters (minMatchCharLength), so a
// one-character word would never match and would hide every tab. Those words are
// matched separately: the title or URL path must have a word starting with them.
//
// `entries` and `index` default to the open tabs. Bookmarks are searched with their own.
function fuzzySearch(query, entries = searchEntries, index = fuse) {
  const words = queryWords(query);
  const longWords = words.filter(word => word.length > 1);
  const shortWords = words.filter(word => word.length === 1);

  let results;
  if (longWords.length === 0) {
    results = entries.map(entry => ({ item: entry, matches: [] }));
  } else if (longWords.length === 1) {
    results = index.search(longWords[0]);
  } else {
    results = index.search({
      $and: longWords.map(word => ({ $or: [{ title: word }, { path: word }] }))
    });
  }

  // Fuse ranks the results, but its match ranges are replaced with ones that show
  // why each word matched (see wordHighlights)
  const fuseMatches = new Map();
  if (longWords.length === 1) {
    fuseMatches.set(longWords[0], new Map(results.map(r => [r.item, r.matches])));
  }
  const fuseMatchesFor = (word, entry) => {
    if (!fuseMatches.has(word)) {
      fuseMatches.set(word, new Map(index.search(word).map(r => [r.item, r.matches])));
    }
    return fuseMatches.get(word).get(entry) || [];
  };
  results = results.map(result => ({
    item: result.item,
    matches: longWords.flatMap(word => wordHighlights(word, result.item, fuseMatchesFor))
  }));

  if (shortWords.length === 0) return results;

  return results
    .map(result => addWordStartMatches(result, shortWords))
    .filter(Boolean);
}

// The highlight for one search word in fuzzy mode. Fuse marks every run of two or more
// characters near the match whose letters appear in the word, which highlights stray
// pieces like "lau" and "lls" when searching "gsluthra". Instead:
// - If the word appears as a case-insensitive substring of the title or URL path, its
//   first occurrence in each is highlighted, the same as in exact mode.
// - Otherwise the word matched with a typo, and only the longest range Fuse found for it
//   in each field is highlighted ("elpht" marks "Eleph" in "Elephant").
function wordHighlights(word, entry, fuseMatchesFor) {
  const re = new RegExp(escapeRegExp(word), "iu");
  const exact = [];
  for (const key of ["title", "path"]) {
    const m = re.exec(entry[key]);
    if (m) exact.push({ key, indices: [[m.index, m.index + m[0].length - 1]] });
  }
  if (exact.length > 0) return exact;

  return fuseMatchesFor(word, entry)
    .filter(m => m.indices.length > 0)
    .map(m => ({ key: m.key, indices: [longestRange(m.indices)] }));
}

function longestRange(ranges) {
  return ranges.reduce((best, range) =>
    range[1] - range[0] > best[1] - best[0] ? range : best);
}

// Returns `result` with a match added for each one-character word, or null if any of
// them is not at the start of a word in the title or the URL path. A word starts at the
// beginning of the text or after a character that is not a letter or digit, so "j"
// matches "jump-kick" but not "Ninja".
function addWordStartMatches(result, chars) {
  const matches = [...(result.matches || [])];

  for (const char of chars) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(char)}`, "iu");
    let found = false;
    for (const key of ["title", "path"]) {
      const m = re.exec(result.item[key]);
      if (m) {
        matches.push({ key, indices: [[m.index, m.index + m[0].length - 1]] });
        found = true;
      }
    }
    if (!found) return null;
  }

  return { ...result, matches };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Exact mode: case-insensitive substring match. Every word of the query must appear
// in the title or the URL path. Results keep the order of `entries`: most recently used
// for tabs, and the order of the bookmarks menu for bookmarks.
function exactSearch(query, entries = searchEntries) {
  const patterns = queryWords(query)
    .map(word => new RegExp(escapeRegExp(word), "iu"));

  const results = [];
  for (const entry of entries) {
    const indices = { title: [], path: [] };
    const allFound = patterns.every(re => {
      let found = false;
      for (const key of ["title", "path"]) {
        const m = re.exec(entry[key]);
        if (m) {
          indices[key].push([m.index, m.index + m[0].length - 1]);
          found = true;
        }
      }
      return found;
    });
    if (!allFound) continue;

    const matches = ["title", "path"]
      .filter(key => indices[key].length > 0)
      .map(key => ({ key, indices: indices[key].sort((a, b) => a[0] - b[0]) }));
    results.push({ item: entry, matches });
  }
  return results;
}

// Fills `el` with `text`, wrapping matched ranges in <mark> when highlighting is on.
// Uses text nodes only, so page-controlled text (titles, URLs) is never parsed as HTML.
function renderHighlighted(el, text, matches, key) {
  el.replaceChildren();

  const match = highlightEnabled && matches
    ? matches.find(m => m.key === key)
    : null;

  if (!match) {
    el.textContent = text;
    return;
  }

  let lastIndex = 0;
  match.indices.forEach(([start, end]) => {
    if (start < lastIndex) return; // skip overlapping ranges
    el.append(text.slice(lastIndex, start));
    const mark = document.createElement("mark");
    mark.textContent = text.slice(start, end + 1);
    el.append(mark);
    lastIndex = end + 1;
  });
  el.append(text.slice(lastIndex));
}

async function activateResult(result) {
  if (!isSelectable(result) || result.type === "noCommands") return;

  // Must run before anything is awaited (see requestBookmarksPermission)
  if (result.type === "allowBookmarks") {
    requestBookmarksPermission();
    return;
  }

  if (result.type === "bookmarksOff") {
    await openSettings();
    window.close();
    return;
  }

  if (result.type === "bookmark") {
    try {
      await openBookmark(result.item);
    } catch (e) {
      console.error("Opening the bookmark failed", e);
    }
    window.close();
    return;
  }

  if (result.type === "command" && typeof result.action === "function") {
    if ((await result.action()) !== KEEP_OPEN) window.close();
    return;
  }

  if (result.type === "webSearch") {
    try {
      await browser.search.search({ query: result.query });
    } catch (e) {
      console.error("Web search failed", e);
    }
    window.close();
    return;
  }

  const tab = result.item || result;
  activateTab(tab);
}

function renderResults(results) {
  resultsList.replaceChildren();

  results.forEach((result, index) => {
    const isCommand = result.type === "command";
    const tab = result.item || result;

    const li = document.createElement("li");
    if (result.type === "noCommands") {
      li.classList.add("no-commands");
      const row = document.createElement("div");
      row.className = "command-row";
      row.textContent = "No matching commands";
      li.appendChild(row);
    } else if (result.type === "webSearch") {
      li.classList.add("web-search");
      // A divider separates it from the bookmarks above
      if (results[index - 1]?.type === "bookmark") li.classList.add("group-start");
      const row = document.createElement("div");
      row.className = "command-row";
      const q = result.query;
      const display = q.length > 60 ? `${q.slice(0, 60)}…` : q;
      row.textContent = "";
      row.appendChild(document.createTextNode("🔍 Search the web for "));
      const quoted = document.createElement("span");
      quoted.textContent = `"${display}"`;
      row.appendChild(quoted);
      li.appendChild(row);
    } else if (result.type === "section" || result.type === "hint") {
      li.classList.add(result.type);
      li.textContent = result.type === "section" ? result.title : result.text;
    } else if (result.type === "allowBookmarks" || result.type === "bookmarksOff") {
      li.classList.add("bookmark-notice");
      const title = document.createElement("span");
      const detail = document.createElement("span");
      detail.className = "url";
      if (result.type === "allowBookmarks") {
        title.textContent = "Search your bookmarks too";
        detail.textContent = "Press Enter to let Jump-Kick read your bookmarks. Firefox will ask you to confirm.";
      } else {
        title.textContent = "Bookmark search is turned off";
        detail.textContent = "Press Enter to open the settings and turn it on.";
      }
      const text = document.createElement("div");
      text.className = "tab-text";
      text.append(title, detail);
      li.append(createCommandIcon("bookmark"), text);
    } else if (result.type === "bookmark") {
      li.classList.add("bookmark");

      const titleSpan = document.createElement("span");
      renderHighlighted(titleSpan, tab.title || tab.url || "", result.matches, "title");

      // The folder path, then the URL: "Work › Jira · https://jira.example.com/board"
      const detail = document.createElement("span");
      detail.className = "url";
      if (tab.folder) detail.append(`${tab.folder} · `);
      const urlSpan = document.createElement("span");
      renderHighlighted(urlSpan, tab.url || "", result.matches, "url");
      detail.append(urlSpan);

      const text = document.createElement("div");
      text.className = "tab-text";
      text.append(titleSpan, detail);

      const label = document.createElement("span");
      label.className = "bookmark-label";
      label.textContent = "Bookmark";

      li.append(createCommandIcon("bookmark"), text, label);
    } else if (isCommand) {
      li.classList.add("command", `group-${result.group}`);
      // A divider (a top border) marks the first command of each group after the first
      const previous = results[index - 1];
      if (previous && previous.type === "command" && previous.group !== result.group) {
        li.classList.add("group-start");
      }

      const title = document.createElement("span");
      title.className = "command-title";
      title.textContent = result.title;

      const group = document.createElement("span");
      group.className = "command-group";
      group.textContent = COMMAND_GROUPS[result.group].label;

      if (result.unavailableReason) {
        li.classList.add("unavailable");
        li.setAttribute("aria-disabled", "true");
        const reason = document.createElement("span");
        reason.className = "command-reason";
        reason.textContent = result.unavailableReason;
        const text = document.createElement("div");
        text.className = "command-text";
        text.append(title, reason);
        li.append(createCommandIcon(result.icon), text, group);
      } else {
        li.append(createCommandIcon(result.icon), title, group);
      }
    } else {
      li.classList.add("tab");
      const icon = document.createElement("img");
      icon.width = 16;
      icon.height = 16;
      if (tab.favIconUrl) icon.src = tab.favIconUrl;

      const titleSpan = document.createElement("span");
      renderHighlighted(titleSpan, tab.title || tab.url || "", result.matches, "title");

      const urlSpan = document.createElement("span");
      urlSpan.className = "url";
      renderHighlighted(urlSpan, tab.url || "", result.matches, "url");

      const text = document.createElement("div");
      text.className = "tab-text";
      text.append(titleSpan, urlSpan);
      li.append(icon, text);
    }

    if (index === selectedIndex) li.classList.add("selected");
    li.addEventListener("click", () => activateResult(result));
    resultsList.appendChild(li);
  });
}

function ensureSelectionVisible() {
    const selected = document.querySelector("#results li.selected");
    if (selected) {
      selected.scrollIntoView({
        block: "nearest",
        behavior: "smooth"
      });
    }
  }

function activateTab(tab) {
  browser.tabs.update(tab.id, { active: true });
  browser.windows.update(tab.windowId, { focused: true });
  window.close();
}

function searchTabs(query) {
  if (!query.trim()) return allTabs.map(tab => ({ item: tab, matches: [] }));

  if (isBookmarkQuery(query)) return bookmarkOnlyResults(query.trimStart().slice(BOOKMARK_PREFIX.length));

  if (isCommandQuery(query)) {
    const commandResults = getCommandResults(query).map(cmd => ({
      type: "command",
      title: commandTitle(cmd),
      group: cmd.group,
      icon: cmd.icon || COMMAND_GROUPS[cmd.group].icon,
      unavailableReason: commandUnavailableReason(cmd),
      action: cmd.action
    }));
    return commandResults.length > 0 ? commandResults : [{ type: "noCommands" }];
  }

  const matched = searchMode === "exact" ? exactSearch(query) : fuzzySearch(query);
  const results = matched.map(r => ({
    type: "tab",
    item: r.item.tab,
    matches: toDisplayMatches(r.matches, r.item)
  }));

  // Bookmarks come after the open tabs, in a section of their own
  const q = query.trim();
  const tabMatches = results.length;
  const bookmarks = searchBookmarks(q);
  if (bookmarks.length > 0) results.push(BOOKMARKS_SECTION, ...bookmarks);

  // When no tab matches, the web search is offered last, even below matching bookmarks,
  // since a bookmark may only match part of what was meant. The first bookmark stays
  // selected, so Enter opens it, and the web search is a few presses of ↓ away.
  if (tabMatches === 0) {
    results.push({ type: "webSearch", query: q });
    // Offered below the web search, so Enter still searches the web as before
    if (bookmarksEnabled && !bookmarksAllowed) results.push({ type: "allowBookmarks" });
  }

  return results;
}

// Bookmarks

const MAX_BOOKMARKS = 5; // at most this many bookmarks are listed for a search
const BOOKMARKS_PERMISSION = { permissions: ["bookmarks"] };
const BOOKMARKS_SECTION = { type: "section", title: "Bookmarks" };

// The results for a search starting with the bookmark prefix. `text` is what follows it.
function bookmarkOnlyResults(text) {
  if (!bookmarksEnabled) return [{ type: "bookmarksOff" }];
  if (!bookmarksAllowed) return [{ type: "allowBookmarks" }];
  if (!text.trim()) return [{ type: "hint", text: "Type to search your bookmarks" }];

  const bookmarks = searchBookmarks(text);
  return bookmarks.length > 0
    ? [BOOKMARKS_SECTION, ...bookmarks]
    : [{ type: "hint", text: "No matching bookmarks" }];
}

// The best matching bookmarks for `query`, at most MAX_BOOKMARKS of them. Bookmarks are
// searched the same way as tabs, using the fuzzy or exact search mode.
function searchBookmarks(query) {
  if (!bookmarksEnabled || !bookmarkFuse || !query.trim()) return [];

  const matched = searchMode === "exact"
    ? exactSearch(query, bookmarkEntries)
    : fuzzySearch(query, bookmarkEntries, bookmarkFuse);
  return matched.slice(0, MAX_BOOKMARKS).map(r => ({
    type: "bookmark",
    item: r.item.tab,
    matches: toDisplayMatches(r.matches, r.item)
  }));
}

// A URL without its fragment and trailing slashes, for checking whether two URLs are the
// same page. "https://a.com/x/#top" and "https://a.com/x" give the same result.
function pageKey(url) {
  return (url || "").split("#")[0].replace(/\/+$/, "");
}

// Only web pages are listed. Bookmarklets (javascript:) and saved searches (place:) are
// not pages, and Firefox doesn't let extensions open about: and file: pages.
function isWebPage(url) {
  return /^https?:\/\//i.test(url || "");
}

// Adds the web page bookmarks under `node` to `out`, each with its folder path such as
// "Bookmarks Toolbar › Work". Folders and separators are left out.
function collectBookmarks(node, folders, out) {
  if (node.url) {
    if (isWebPage(node.url)) out.push({ title: node.title, url: node.url, folder: folders.join(" › ") });
    return;
  }
  const path = node.title ? [...folders, node.title] : folders;
  for (const child of node.children || []) collectBookmarks(child, path, out);
}

// Reads the bookmarks and builds their search index. A bookmark whose page is already
// open in a tab, in any window, is left out, because the tab is listed instead. A page
// bookmarked in several folders is listed once.
async function loadBookmarks() {
  bookmarkEntries = [];
  bookmarkFuse = null;
  if (!bookmarksEnabled || !bookmarksAllowed) return;

  try {
    const [tree, tabs] = await Promise.all([browser.bookmarks.getTree(), browser.tabs.query({})]);
    const seen = new Set(tabs.map(tab => pageKey(tab.url)));
    const bookmarks = [];
    for (const root of tree) collectBookmarks(root, [], bookmarks);

    bookmarkEntries = bookmarks
      .filter(b => {
        const key = pageKey(b.url);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(toSearchEntry);
    bookmarkFuse = new Fuse(bookmarkEntries, BOOKMARK_FUSE_OPTIONS);
  } catch (e) {
    console.error("Loading bookmarks failed", e);
  }
}

// Reloads the bookmarks and shows them in the results. A confirmation shown by a command
// is left alone.
async function refreshBookmarks() {
  await loadBookmarks();
  if (searchInput.value.trim() && !isCommandQuery(searchInput.value)) showSearchResults();
}

// Asks Firefox for access to the bookmarks. Firefox only shows the prompt when it is asked
// during the user's key press or click, so nothing may be awaited before the request.
// Once access is given, the permissions.onAdded listener loads the bookmarks.
function requestBookmarksPermission() {
  return browser.permissions.request(BOOKMARKS_PERMISSION).catch(e => {
    console.error("Bookmarks permission request failed", e);
  });
}

// The permission can change while the popup is open, for example from about:addons
browser.permissions.onAdded.addListener(p => {
  if (!p.permissions?.includes("bookmarks")) return;
  bookmarksAllowed = true;
  refreshBookmarks();
});
browser.permissions.onRemoved.addListener(p => {
  if (!p.permissions?.includes("bookmarks")) return;
  bookmarksAllowed = false;
  refreshBookmarks();
});

// Opens a bookmark in a new active tab right after the current tab
function openBookmark(bookmark) {
  const props = { url: bookmark.url, active: true };
  if (currentTab) {
    props.index = currentTab.index + 1;
    props.windowId = currentTab.windowId;
  }
  return browser.tabs.create(props);
}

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

function tabsToLeft(tabs, current) {
  return tabs.filter(t => t.index < current.index);
}

function otherTabs(tabs, current) {
  return tabs.filter(t => t.id !== current.id);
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

  let message = "✓ Copied";
  try {
    await navigator.clipboard.writeText(format(tab));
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

// Methods to search for discussions of the current page

// Query parameters that never identify a page: tracking tags, and YouTube's time,
// playlist and playlist position. Parameters starting with "utm_" are removed too.
const UNIDENTIFYING_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid",
  "_hsenc", "_hsmi", "ref", "source", "t", "list", "index"
]);

// Returns the Algolia Hacker News search for stories submitted with this URL, or null
// for pages that aren't http or https (such as about: and moz-extension: pages).
//
// Algolia only returns stories whose URL contains every word of the query, and ignores
// punctuation. So anything in the query that the submitted URL might not have makes the
// story disappear from the results. The scheme, a leading "www.", the fragment and
// parameters that don't identify the page are removed. On youtube.com/watch pages only
// the video id ("v") is kept. Other parameters are kept, because they may be what
// identifies the page, such as "?id=" on Google Play app pages.
function discussionSearchUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const host = parsed.host.replace(/^www\./i, "");
  const isYouTubeWatch = host.toLowerCase() === "youtube.com" && parsed.pathname === "/watch";

  const kept = new URLSearchParams();
  for (const [key, value] of parsed.searchParams) {
    const lower = key.toLowerCase();
    const remove = isYouTubeWatch
      ? key !== "v"
      : lower.startsWith("utm_") || UNIDENTIFYING_PARAMS.has(lower);
    if (!remove) kept.append(key, value);
  }

  const params = kept.toString();
  const cleaned = host + parsed.pathname + (params ? `?${params}` : "");

  return "https://hn.algolia.com/?query=" + encodeURIComponent(cleaned) +
    "&type=story&dateRange=all&restrictSearchableAttributes=url";
}

// Running "Search this page on Hacker News" sends the page's URL to hn.algolia.com.
// Firefox counts page URLs as browsing activity, so the manifest lists
// "browsingActivity" as optional data, and the user is asked for consent the first time
// they run the command. They can withdraw it later in about:addons.
const BROWSING_ACTIVITY = { data_collection: ["browsingActivity"] };

async function getDataConsent() {
  try {
    return (await browser.permissions.contains(BROWSING_ACTIVITY)) ? "granted" : "needed";
  } catch {
    return "unsupported"; // this Firefox doesn't know data_collection
  }
}

// Consent can change while the popup is open, for example from another popup's prompt
browser.permissions.onAdded.addListener(p => {
  if (p.data_collection?.includes("browsingActivity")) hnConsent = "granted";
});
browser.permissions.onRemoved.addListener(p => {
  if (p.data_collection?.includes("browsingActivity")) hnConsent = "needed";
});

// Why "Search this page on Hacker News" can't run on `tab`, or null when it can. Only
// http and https pages can be searched for.
function hnSearchUnavailable(tab) {
  return tab && discussionSearchUrl(tab.url) !== null ? null : "Only works on web pages";
}

// Opens the discussion search for `tab` in a new active tab right after it. The new tab's
// opener is `tab`, so closing the search goes back to the page.
//
// Without consent, it asks Firefox for it first. Firefox only shows the prompt when it is
// asked during the user's key press or click, so nothing may be awaited before the
// request, and this function isn't async. Firefox can close the popup while the prompt
// is showing, which would stop this script, so the background script is given the search
// and opens it once consent is given.
function openDiscussionSearch(tab) {
  const url = tab && discussionSearchUrl(tab.url);
  if (!url) return;

  const props = { url, index: tab.index + 1, active: true, openerTabId: tab.id };
  if (hnConsent !== "needed") return browser.tabs.create(props);

  browser.runtime.sendMessage({ type: "openAfterConsent", props });
  return browser.permissions.request(BROWSING_ACTIVITY).then(
    granted => { if (!granted) return browser.runtime.sendMessage({ type: "cancelOpenAfterConsent" }); },
    e => {
      console.error("Consent request failed", e);
      return browser.runtime.sendMessage({ type: "cancelOpenAfterConsent" });
    }
  );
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

// Replaces the results with the given choices, with the first one selected
function showConfirmation(choices) {
  selectedIndex = 0;
  currentResults = choices;
  renderResults(currentResults);
  commandHints.hidden = false;
}

// Shows the results for what is in the search box
function showSearchResults() {
  currentResults = searchTabs(searchInput.value);
  selectedIndex = initialSelectedIndex(currentResults, searchInput.value);
  renderResults(currentResults);
  // The keyboard hints are only shown with the command list
  commandHints.hidden = !isCommandQuery(searchInput.value);
  ensureSelectionVisible();
}

// Replaces the results with a single message row that can't be selected
function showStatus(message) {
  currentResults = [];
  const li = document.createElement("li");
  li.className = "status";
  li.textContent = message;
  resultsList.replaceChildren(li);
  commandHints.hidden = true;
}

// -----------

const commandHints = document.getElementById("commandHints");

searchInput.addEventListener("input", showSearchResults);

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();

    selectedIndex = nextSelectableIndex(currentResults, selectedIndex, 1);
    renderResults(currentResults);
    ensureSelectionVisible();

  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    
    selectedIndex = nextSelectableIndex(currentResults, selectedIndex, -1);
    renderResults(currentResults);
    ensureSelectionVisible();

  } else if (e.key === "Enter" && isSelectable(currentResults[selectedIndex])) {
    e.preventDefault();
    
    activateResult(currentResults[selectedIndex]);
  }
});

loadTabs().then(() => {
  currentResults = allTabs.map(tab => ({ item: tab, matches: [] }));
  selectedIndex = initialSelectedIndex(currentResults, searchInput.value);
  renderResults(currentResults);
  // Loaded after the tabs are shown, so many bookmarks don't slow down opening the popup
  refreshBookmarks();
});