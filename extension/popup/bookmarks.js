// Bookmarks: the bookmark search, loading the bookmarks, and the optional
// "bookmarks" permission.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

let bookmarksEnabled = true; // the "Search bookmarks" setting
let bookmarksAllowed = false; // whether the user gave the optional "bookmarks" permission
let bookmarkEntries = []; // search entries for bookmarks, loaded after the tabs are shown
let bookmarkFuse = null;

// A search starting with this prefix searches bookmarks only
const BOOKMARK_PREFIX = "*";

function isBookmarkQuery(query) {
  return query.trimStart().startsWith(BOOKMARK_PREFIX);
}

// At most this many bookmarks are listed for a search: the "Bookmarks to show" setting
const DEFAULT_MAX_BOOKMARKS = 5;
let maxBookmarks = DEFAULT_MAX_BOOKMARKS;
const BOOKMARKS_PERMISSION = { permissions: ["bookmarks"] };
const BOOKMARKS_SECTION = { type: "section", title: "Bookmarks" };

// The results for a search starting with the bookmark prefix. `text` is what follows it.
function bookmarkOnlyResults(text) {
  if (!bookmarksEnabled) return [{ type: "bookmarksOff" }];
  if (!bookmarksAllowed) return [{ type: "allowBookmarks" }];
  if (!text.trim()) return [{ type: "hint", text: "Type to search your bookmarks" }];

  const bookmarks = searchBookmarks(text, { includeOpen: true });
  return bookmarks.length > 0
    ? [BOOKMARKS_SECTION, ...bookmarks]
    : [{ type: "hint", text: "No matching bookmarks" }];
}

// The best matching bookmarks for `query`, at most `maxBookmarks` of them. Bookmarks are
// searched the same way as tabs, using the fuzzy or exact search mode. Bookmarks whose page
// is open in a tab are left out unless `includeOpen` is set, because a normal search lists
// the tab instead.
function searchBookmarks(query, { includeOpen = false } = {}) {
  if (!bookmarksEnabled || !bookmarkFuse || !query.trim()) return [];

  const matched = searchMode === "exact"
    ? exactSearch(query, bookmarkEntries)
    : fuzzySearch(query, bookmarkEntries, bookmarkFuse);
  const listed = includeOpen ? matched : matched.filter(r => !r.item.isOpen);
  return listed.slice(0, maxBookmarks).map(r => ({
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
// open in a tab, in any window, is marked with `isOpen` (see searchBookmarks). A page
// bookmarked in several folders is listed once.
async function loadBookmarks() {
  bookmarkEntries = [];
  bookmarkFuse = null;
  if (!bookmarksEnabled || !bookmarksAllowed) return;

  try {
    const [tree, tabs] = await Promise.all([browser.bookmarks.getTree(), browser.tabs.query({})]);
    const openPages = new Set(tabs.map(tab => pageKey(tab.url)));
    const seen = new Set();
    const bookmarks = [];
    for (const root of tree) collectBookmarks(root, [], bookmarks);

    bookmarkEntries = bookmarks
      .filter(b => {
        const key = pageKey(b.url);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(b => ({ ...toSearchEntry(b), isOpen: openPages.has(pageKey(b.url)) }));
    bookmarkFuse = new Fuse(bookmarkEntries, BOOKMARK_FUSE_OPTIONS);
  } catch (e) {
    console.error("Loading bookmarks failed", e);
  }
}

// Reloads the bookmarks and shows them in the results. A confirmation shown by a command
// is left alone, and so is a web search, where showing the results again would move the
// selection back to the default search engine.
async function refreshBookmarks() {
  await loadBookmarks();
  const query = searchInput.value;
  if (query.trim() && !isCommandQuery(query) && !isWebSearchQuery(query)) showSearchResults();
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
