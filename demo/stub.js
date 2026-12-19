// Runs before the popup's scripts in the demo iframe. Stands in for the WebExtensions
// `browser` API, backed by the stage page's `demo` state (same origin, so the iframe can
// reach window.parent).
(() => {
  if (!location.pathname.startsWith('/popup/')) return;
  const demo = window.parent.demo;
  const stage = window.parent.stage;
  const CURRENT = -2;
  const noop = async () => {};
  const copy = (t) => JSON.parse(JSON.stringify(t));

  const matches = (t, q) => {
    const windowId = q.windowId === CURRENT || q.currentWindow ? 1 : q.windowId;
    if (windowId !== undefined && t.windowId !== windowId) return false;
    if (q.active !== undefined && t.active !== q.active) return false;
    if (q.highlighted !== undefined && t.highlighted !== q.highlighted) return false;
    if (q.pinned !== undefined && t.pinned !== q.pinned) return false;
    return true;
  };

  const windowInfo = (id, populate) => ({
    id, incognito: false, state: 'normal', type: 'normal', focused: id === 1,
    ...(populate ? { tabs: demo.windowTabs(id).map(copy) } : {})
  });

  window.close = () => stage.closePopup();

  window.browser = {
    theme: { getCurrent: async () => ({ colors: null }) },
    commands: { getAll: async () => [{ name: 'open-tab-switcher', shortcut: '⌘⇧Space' }] },
    storage: {
      local: { get: async () => ({}), set: noop, remove: noop },
      session: { get: async () => ({}), set: noop, remove: noop }
    },
    tabs: {
      query: async (q = {}) => demo.tabs.filter(t => matches(t, q)).sort((a, b) => a.index - b.index).map(copy),
      update: async (id, props) => { if (props.active) demo.activate(id); },
      create: async (props) => copy(demo.createTab(props)),
      move: noop, remove: noop, reload: noop, highlight: noop
    },
    windows: {
      WINDOW_ID_CURRENT: CURRENT,
      getCurrent: async () => windowInfo(1),
      get: async (id) => windowInfo(id === CURRENT ? 1 : id),
      getAll: async (opts = {}) => demo.windows.map(id => windowInfo(id, opts.populate)),
      create: noop,
      update: noop
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
      onAdded: { addListener: () => {} },
      onRemoved: { addListener: () => {} }
    },
    runtime: {
      openOptionsPage: noop,
      sendMessage: async (m) => {
        if (m && m.type === 'moveTabsToNewWindow') demo.moveToNewWindow(m.tabIds, m.activeTabId);
      }
    },
    search: {
      search: noop,
      get: async () => [{ name: 'Google', isDefault: true }, { name: 'DuckDuckGo', isDefault: false }]
    },
    bookmarks: { getTree: async () => copy(window.parent.BOOKMARKS) }
  };
})();
