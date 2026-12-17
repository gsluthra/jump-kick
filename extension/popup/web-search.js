// Web search: the "?" prefix and the search engines set up in Firefox.
//
// The popup's scripts are plain scripts loaded in order by popup.html, and share one
// global scope. Only popup.js, loaded last, runs code when it loads. The other files
// only define functions, constants and state, and may register event listeners.

// A search starting with this prefix searches the web
const WEB_SEARCH_PREFIX = "?";

// The "Typing ? to search the web" setting. When true, "?" only starts a web search at the
// start of the search box. Otherwise it also does after other text.
let webSearchAtStartOnly = false;

let searchEngines = []; // the engines set up in Firefox, loaded after the tabs are shown

function isWebSearchQuery(query) {
  return query.trimStart().startsWith(WEB_SEARCH_PREFIX);
}

// The results for a search starting with the web search prefix. `text` is what follows it.
// The default engine comes first, then the others in the order Firefox lists them.
//
// Firefox can have a different default engine for private windows, and doesn't tell
// extensions which one it is. There the first row doesn't name an engine, and every
// engine is listed below it.
function webSearchOnlyResults(text) {
  const query = text.trim();
  if (!query) return [{ type: "hint", text: "Type to search the web" }];

  const defaultEngine = currentTab?.incognito
    ? undefined
    : searchEngines.find(engine => engine.isDefault);
  const others = searchEngines.filter(engine => engine !== defaultEngine);
  return [
    // No `engine`, so Firefox uses its default
    { type: "webSearch", query, engineName: defaultEngine?.name },
    ...others.map(({ name }) => ({ type: "webSearch", query, engine: name, engineName: name }))
  ];
}

// Reads the search engines from Firefox. If that fails, only the default engine is offered.
async function loadSearchEngines() {
  try {
    searchEngines = await browser.search.get();
  } catch (e) {
    console.error("Loading the search engines failed", e);
  }
  if (isWebSearchQuery(searchInput.value)) showSearchResults();
}

// Searches the web in a new tab, with the result's engine or Firefox's default one
async function runWebSearch({ query, engine }) {
  try {
    await browser.search.search(engine ? { query, engine } : { query });
  } catch (e) {
    console.error("Web search failed", e);
  }
}
