// Takes a screenshot of the popup for checking how it looks, without installing the
// extension. Playwright opens extension/popup/popup.html in Firefox from disk and gives
// it a stand-in `browser` object with a few sample tabs, then types a query.
//
// Usage: node preview-popup.js [query] [light|dark] [output.png]
// Example: node preview-popup.js ">" dark popup-dark.png
//
// Run `npx playwright install firefox` once before the first use.

const path = require('path');
const { pathToFileURL } = require('url');
const { firefox } = require('playwright');

const [query = '>', theme = 'light', output = 'popup-preview.png'] = process.argv.slice(2);

const SAMPLE_TABS = [
  ['GitHub - gsluthra/jump-kick', 'https://github.com/gsluthra/jump-kick'],
  ['MDN Web Docs', 'https://developer.mozilla.org/en-US/'],
  ['Hacker News', 'https://news.ycombinator.com/'],
  ['Firefox Add-ons', 'https://addons.mozilla.org/en-US/firefox/'],
  ['Wikipedia', 'https://en.wikipedia.org/wiki/Main_Page']
];

// Bookmarks, in the shape browser.bookmarks.getTree() returns them
const SAMPLE_BOOKMARKS = [{
  id: 'root', title: '', children: [
    { id: 'toolbar', title: 'Bookmarks Toolbar', children: [
      { id: 'work', title: 'Work', children: [
        { id: 'b1', title: 'GitHub notifications', url: 'https://github.com/notifications' },
        { id: 'b2', title: 'Jump-Kick issues', url: 'https://github.com/gsluthra/jump-kick/issues' },
        { id: 'b3', title: 'Team wiki: release checklist and other long titles for testing',
          url: 'https://wiki.example.com/team/releases/checklist/a-very-long-path-that-should-be-cut-off' }
      ] },
      { id: 'b4', title: 'Firefox extension workshop', url: 'https://extensionworkshop.com/' }
    ] },
    { id: 'menu', title: 'Bookmarks Menu', children: [
      { id: 'b5', title: 'MDN JavaScript reference', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference' }
    ] }
  ]
}];

// Runs in the page before the popup's scripts. Only the calls the popup makes while loading and
// rendering are filled in. Commands that change tabs do nothing here.
function stubBrowser({ sampleTabs, sampleBookmarks }) {
  const tabs = sampleTabs.map(([title, url], i) => ({
    id: i + 1, windowId: 1, index: i, title, url, active: i === 0, pinned: false,
    lastAccessed: Date.now() - i * 60000
  }));
  const noop = async () => {};
  window.browser = {
    theme: { getCurrent: async () => ({ colors: null }) },
    commands: { getAll: async () => [{ name: 'open-tab-switcher', shortcut: 'Ctrl+Shift+Space' }] },
    storage: {
      local: { get: async () => ({}) },
      session: { get: async () => ({}), set: noop, remove: noop }
    },
    tabs: { query: async () => tabs, update: noop, move: noop, remove: noop, create: noop, reload: noop },
    windows: {
      WINDOW_ID_CURRENT: -2,
      getCurrent: async () => ({ id: 1, state: 'normal' }),
      get: async () => ({ id: 1, state: 'normal', incognito: false }),
      // A second window, so "Merge all windows into this one" can be selected
      getAll: async () => [
        { id: 1, incognito: false, tabs },
        { id: 2, incognito: false, tabs: [] }
      ],
      create: noop,
      update: noop
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
      onAdded: { addListener: () => {} },
      onRemoved: { addListener: () => {} }
    },
    runtime: { openOptionsPage: noop, sendMessage: noop },
    search: {
      search: noop,
      get: async () => [
        { name: 'Google', isDefault: true },
        { name: 'DuckDuckGo', isDefault: false },
        { name: 'Wikipedia (en)', isDefault: false }
      ]
    },
    bookmarks: { getTree: async () => sampleBookmarks }
  };
}

(async () => {
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 520, height: 600 },
      colorScheme: theme === 'dark' ? 'dark' : 'light'
    });
    await page.addInitScript(stubBrowser, { sampleTabs: SAMPLE_TABS, sampleBookmarks: SAMPLE_BOOKMARKS });
    await page.goto(pathToFileURL(path.join(__dirname, 'extension/popup/popup.html')).href);
    await page.fill('#search', query);
    await page.waitForTimeout(300);
    await page.screenshot({ path: output, fullPage: true });
    console.log(`Saved ${output}`);
  } finally {
    await browser.close();
  }
})();
