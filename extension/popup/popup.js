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
const selectionBar = document.getElementById("selectionBar");
const selectionCount = document.getElementById("selectionCount");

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

//Sets the shortcut hint in the popup
async function loadShortcutHint() {
  const commands = await browser.commands.getAll();
  const cmd = commands.find(c => c.name === "open-tab-switcher");

  const hint = document.getElementById("shortcutHint");
  if (!hint) return;

  hint.textContent = cmd && cmd.shortcut ? cmd.shortcut : "Set shortcut";
  // "Set shortcut" stays visible when hints are hidden, because it means the popup has no shortcut
  hint.classList.toggle("unset", !(cmd && cmd.shortcut));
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


// With hints turned off in the settings, the popup leaves out the reminders of which keys do
// what: the search box placeholder, the shortcut in the header, the selection bar's help text
// and the key hints under the commands. popup.css hides them while data-hints is "hidden".
// Rows that say what just happened, such as "No matching bookmarks", are still shown.
function applyHintsSetting(show) {
  document.documentElement.dataset.hints = show ? "shown" : "hidden";
  if (!show) searchInput.placeholder = "";
}

function hintsShown() {
  return document.documentElement.dataset.hints !== "hidden";
}

async function loadTabs() {
  const stored = await browser.storage.local.get(
    ["highlightEnabled", "searchMode", "hnSearchEnabled", "tabScope", "bookmarksEnabled", "maxBookmarks", "webSearchPrefix", "showHints"]);
  applyHintsSetting(stored.showHints !== false); // shown unless turned off
  highlightEnabled = stored.highlightEnabled === true;
  searchMode = stored.searchMode === "exact" ? "exact" : "fuzzy";
  hnSearchEnabled = stored.hnSearchEnabled !== false; // on unless turned off
  bookmarksEnabled = stored.bookmarksEnabled !== false; // on unless turned off
  maxBookmarks = stored.maxBookmarks || DEFAULT_MAX_BOOKMARKS;
  webSearchAtStartOnly = stored.webSearchPrefix === "start"; // anywhere unless changed
  bookmarksAllowed = await browser.permissions.contains(BOOKMARKS_PERMISSION);
  if (bookmarksEnabled && hintsShown()) searchInput.placeholder = "Type tab name, > for commands, * for bookmarks, ? for web";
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
    await runWebSearch(result);
    window.close();
    return;
  }

  const tab = result.item || result;
  activateTab(tab);
}

// The tab's favicon, or a grey globe, like Firefox's tab bar, for a tab without one or whose
// favicon fails to load. The globe is inline SVG so it is drawn at once: the list is rebuilt on
// every arrow key, and an SVG image would be blank for a moment each time, which flickers.
function createTabIcon(tab) {
  if (!tab.favIconUrl) return createDefaultFavicon();
  const icon = document.createElement("img");
  icon.width = 16;
  icon.height = 16;
  icon.src = tab.favIconUrl;
  icon.addEventListener("error", () => icon.replaceWith(createDefaultFavicon()), { once: true });
  return icon;
}

function createDefaultFavicon() {
  const globe = createCommandIcon("globe");
  globe.classList.add("default-favicon");
  return globe;
}

function renderResults(results) {
  resultsList.replaceChildren();
  updateSelectionBar();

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
      row.appendChild(document.createTextNode(`🔍 Search ${result.engineName || "the web"} for `));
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
      const icon = createTabIcon(tab);

      const titleSpan = document.createElement("span");
      renderHighlighted(titleSpan, tab.title || tab.url || "", result.matches, "title");

      const urlSpan = document.createElement("span");
      urlSpan.className = "url";
      renderHighlighted(urlSpan, tab.url || "", result.matches, "url");

      const text = document.createElement("div");
      text.className = "tab-text";
      text.append(titleSpan, urlSpan);

      // While tabs are selected, each tab row starts with a box that is ticked for a
      // selected tab. Clicking the box selects or unselects the tab. Pinned tabs can't be
      // selected, so their box is left empty and can't be clicked.
      if (tabSelection.size > 0) {
        const box = document.createElement("span");
        box.className = "select-box";
        if (tabSelection.has(tab.id)) {
          li.classList.add("in-selection");
          box.textContent = "✓";
        }
        if (canSelectTab(tab)) {
          box.addEventListener("click", (e) => {
            e.stopPropagation();
            toggleRowSelection(result);
          });
        } else {
          box.classList.add("disabled");
        }
        li.append(box);
      }
      li.append(icon, text);
    }

    if (index === selectedIndex) li.classList.add("selected");
    li.addEventListener("click", (e) => {
      // Ctrl+click (Cmd+click on macOS) selects or unselects a tab, as in Firefox's tab bar
      if (result.type === "tab" && (e.ctrlKey || e.metaKey)) {
        toggleRowSelection(result);
        return;
      }
      activateResult(result);
    });
    resultsList.appendChild(li);
  });
}

// Space kept below the selected row when the list scrolls down to it
const SCROLL_MARGIN = 6;

// Scrolls the list just enough to show the selected row. This doesn't use scrollIntoView,
// because that also scrolls the page. After a search with few results the popup is still short
// when the full list comes back, so the page would scroll and hide the search box.
function ensureSelectionVisible() {
  const selected = resultsList.querySelector("li.selected");
  if (!selected) return;

  const listTop = resultsList.getBoundingClientRect().top;
  const listBottom = listTop + resultsList.clientHeight; // leaves out a horizontal scrollbar
  const row = selected.getBoundingClientRect();
  let distance = 0;
  if (row.top < listTop) distance = row.top - listTop;
  else if (row.bottom + SCROLL_MARGIN > listBottom) distance = row.bottom + SCROLL_MARGIN - listBottom;

  if (distance) resultsList.scrollTo({ top: resultsList.scrollTop + distance, behavior: "smooth" });
}

function activateTab(tab) {
  browser.tabs.update(tab.id, { active: true });
  browser.windows.update(tab.windowId, { focused: true });
  window.close();
}

// The results for an empty search: every tab, most recently used first. While tabs are
// selected, the selected tabs are listed first under "Selected", then the others.
function allTabResults() {
  const row = tab => ({ type: "tab", item: tab, matches: [] });
  if (tabSelection.size === 0) return allTabs.map(row);

  const selected = allTabs.filter(t => tabSelection.has(t.id));
  const others = allTabs.filter(t => !tabSelection.has(t.id));
  const results = [{ type: "section", title: "Selected" }, ...selected.map(row)];
  if (others.length) results.push({ type: "section", title: "Other tabs" }, ...others.map(row));
  return results;
}

function searchTabs(query) {
  if (!query.trim()) return allTabResults();

  if (isBookmarkQuery(query)) return bookmarkOnlyResults(query.trimStart().slice(BOOKMARK_PREFIX.length));

  if (isWebSearchQuery(query)) return webSearchOnlyResults(query.trimStart().slice(WEB_SEARCH_PREFIX.length));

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

// Replaces the results with the given choices, with the first one selected
function showConfirmation(choices) {
  selectedIndex = 0;
  currentResults = choices;
  renderResults(currentResults);
  commandHints.hidden = false;
}

// Shows the results for what is in the search box, below `hint` if one is given
function showSearchResults(hint = null) {
  currentResults = searchTabs(searchInput.value);
  selectedIndex = initialSelectedIndex(currentResults, searchInput.value);
  if (hint) {
    currentResults = [{ type: "hint", text: hint }, ...currentResults];
    if (selectedIndex >= 0) selectedIndex++;
  }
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

// When ">", "*" or "?" is typed after other text, moves it to the front of the search box, so
// "move" followed by ">" becomes ">move". It replaces a prefix that is already there.
// Only typed characters are moved: pasted text that contains one is searched as it is.
// Nothing is moved inside a web search, so "?5 * 3 > 10" can be typed as it is.
function movePrefixToFront(e) {
  if (e.inputType !== "insertText") return;
  const isPrefix = e.data === COMMAND_PREFIX || e.data === WEB_SEARCH_PREFIX ||
    (e.data === BOOKMARK_PREFIX && bookmarksEnabled);
  if (!isPrefix) return;

  const { value, selectionStart: caret } = searchInput;
  const before = value.slice(0, caret - 1);
  if (isWebSearchQuery(before)) return;
  if (e.data === WEB_SEARCH_PREFIX && webSearchAtStartOnly && before.trim()) return;

  let text = (before + value.slice(caret)).trimStart();
  const hasPrefix = isCommandQuery(text) || isBookmarkQuery(text) || isWebSearchQuery(text);

  // Typed at the start already, so leave the text and the cursor as they are
  if (!before.trim() && !hasPrefix) return;

  if (hasPrefix) text = text.slice(1);

  // Setting searchInput.value would clear the undo history. This keeps it, so undo brings
  // back the text as it was typed. It also leaves the cursor at the end.
  searchInput.select();
  document.execCommand("insertText", false, e.data + text);
}

// When "!" is typed during a tab search, adds the matching tab rows to the selection and
// clears the search box. Returns whether it handled the "!". Only a typed "!" counts, so
// pasted text containing one is searched as it is, and inside a ">", "*" or "?" search
// "!" is typed as it is. When nothing can be selected, the search stays as it was and a
// hint explains why.
function selectMatchingTabs(e) {
  if (e.inputType !== "insertText" || e.data !== SELECT_KEY) return false;

  const { value, selectionStart: caret } = searchInput;
  const query = value.slice(0, caret - 1) + value.slice(caret);
  if (isCommandQuery(query) || isBookmarkQuery(query) || isWebSearchQuery(query)) return false;

  const restoreQuery = () => {
    searchInput.value = query;
    searchInput.setSelectionRange(caret - 1, caret - 1);
  };

  if (!query.trim()) {
    restoreQuery();
    showSearchResults(`Type a search, then ${SELECT_KEY} to select the tabs it finds`);
    return true;
  }

  const tabs = searchTabs(query).filter(r => r.type === "tab").map(r => r.item);
  if (selectTabs(tabs) === 0) {
    restoreQuery();
    showSearchResults(tabs.length ? "Pinned tabs can't be selected" : "No open tabs match, so nothing was selected");
    return true;
  }

  searchInput.value = "";
  showSearchResults();
  return true;
}

searchInput.addEventListener("input", (e) => {
  if (selectMatchingTabs(e)) return;
  movePrefixToFront(e);
  showSearchResults();
});

// Shows the bar under the search box with how many tabs are selected, or hides it
function updateSelectionBar() {
  const count = tabSelection.size;
  selectionBar.hidden = count === 0;
  selectionCount.textContent = `${count} tab${count === 1 ? "" : "s"} selected`;
}

// Adds a tab row's tab to the selection or removes it, and shows the change without
// searching again, so the rows stay where they are
function toggleRowSelection(result) {
  toggleTabSelection(result.item);
  renderResults(currentResults);
}

document.getElementById("clearSelection").addEventListener("click", () => {
  tabSelection.clear();
  showSearchResults();
});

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

  } else if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey &&
      currentResults[selectedIndex]?.type === "tab") {
    e.preventDefault();
    toggleRowSelection(currentResults[selectedIndex]);
    // The selection bar may have appeared, which leaves less room for the list
    ensureSelectionVisible();

  } else if (e.key === "Escape" && tabSelection.size > 0) {
    // Clears the selection first. With nothing selected, Esc closes the popup as before.
    e.preventDefault();
    tabSelection.clear();
    showSearchResults();
  }
});

loadTabs().then(() => {
  currentResults = allTabResults();
  selectedIndex = initialSelectedIndex(currentResults, searchInput.value);
  renderResults(currentResults);
  // Loaded after the tabs are shown, so many bookmarks don't slow down opening the popup
  refreshBookmarks();
  loadSearchEngines();
});
