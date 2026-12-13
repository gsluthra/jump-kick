// Search: the Fuse.js options, fuzzy and exact search, and the match ranges used
// for highlighting. Used for both open tabs and bookmarks.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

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
