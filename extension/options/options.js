const toggle = document.getElementById("highlightToggle");
const hnSearchToggle = document.getElementById("hnSearchToggle");
const hintsToggle = document.getElementById("hintsToggle");
const bookmarksToggle = document.getElementById("bookmarksToggle");
const maxBookmarksSelect = document.getElementById("maxBookmarks");

const searchModeInputs = document.querySelectorAll('input[name="searchMode"]');
const tabScopeInputs = document.querySelectorAll('input[name="tabScope"]');
const webSearchPrefixInputs = document.querySelectorAll('input[name="webSearchPrefix"]');

// Load settings
async function loadSettings() {
  const stored = await browser.storage.local.get(
    ["highlightEnabled", "searchMode", "hnSearchEnabled", "tabScope", "bookmarksEnabled", "maxBookmarks", "webSearchPrefix", "showHints"]);
  toggle.checked = stored.highlightEnabled || false;
  hintsToggle.checked = stored.showHints !== false; // on unless turned off
  hnSearchToggle.checked = stored.hnSearchEnabled !== false; // on unless turned off
  bookmarksToggle.checked = stored.bookmarksEnabled !== false; // on unless turned off
  maxBookmarksSelect.value = String(stored.maxBookmarks || 5);
  maxBookmarksSelect.disabled = !bookmarksToggle.checked;

  const mode = stored.searchMode === "exact" ? "exact" : "fuzzy";
  searchModeInputs.forEach(input => { input.checked = input.value === mode; });

  const scope = stored.tabScope === "currentWindow" ? "currentWindow" : "all";
  tabScopeInputs.forEach(input => { input.checked = input.value === scope; });

  const webSearchPrefix = stored.webSearchPrefix === "start" ? "start" : "anywhere";
  webSearchPrefixInputs.forEach(input => { input.checked = input.value === webSearchPrefix; });
}

webSearchPrefixInputs.forEach(input => {
  input.addEventListener("change", async () => {
    if (input.checked) await browser.storage.local.set({ webSearchPrefix: input.value });
  });
});

tabScopeInputs.forEach(input => {
  input.addEventListener("change", async () => {
    if (input.checked) await browser.storage.local.set({ tabScope: input.value });
  });
});

searchModeInputs.forEach(input => {
  input.addEventListener("change", async () => {
    if (input.checked) await browser.storage.local.set({ searchMode: input.value });
  });
});

// Save setting
toggle.addEventListener("change", async () => {
  await browser.storage.local.set({ highlightEnabled: toggle.checked });
});

hintsToggle.addEventListener("change", async () => {
  await browser.storage.local.set({ showHints: hintsToggle.checked });
});

hnSearchToggle.addEventListener("change", async () => {
  await browser.storage.local.set({ hnSearchEnabled: hnSearchToggle.checked });
});

bookmarksToggle.addEventListener("change", async () => {
  maxBookmarksSelect.disabled = !bookmarksToggle.checked;
  await browser.storage.local.set({ bookmarksEnabled: bookmarksToggle.checked });
});

maxBookmarksSelect.addEventListener("change", async () => {
  await browser.storage.local.set({ maxBookmarks: Number(maxBookmarksSelect.value) });
});

// Explains whether the extension may read the bookmarks. The "bookmarks" permission is
// optional: the popup asks for it the first time bookmarks are searched.
const bookmarksPermissionStatus = document.getElementById("bookmarksPermissionStatus");

async function showBookmarksPermissionStatus() {
  const granted = await browser.permissions.contains({ permissions: ["bookmarks"] });
  bookmarksPermissionStatus.textContent = granted
    ? "You have allowed the extension to read your bookmarks. They stay in Firefox and are not sent anywhere. You can withdraw this permission in about:addons at any time."
    : "Firefox will ask for your permission to read bookmarks the first time you search them from the popup.";
}

browser.permissions.onAdded.addListener(showBookmarksPermissionStatus);
browser.permissions.onRemoved.addListener(showBookmarksPermissionStatus);
showBookmarksPermissionStatus();

// Explains whether the user has let the extension send page URLs for the Hacker News
// command. Firefox counts page URLs as browsing activity and asks for consent the first
// time the command runs. In Firefox versions without built-in data consent, nothing is shown.
const hnConsentStatus = document.getElementById("hnConsentStatus");

async function showConsentStatus() {
  let granted;
  try {
    granted = await browser.permissions.contains({ data_collection: ["browsingActivity"] });
  } catch {
    hnConsentStatus.hidden = true;
    return;
  }
  hnConsentStatus.textContent = granted
    ? "You have allowed the extension to send the page URL to hn.algolia.com, the Hacker News search site. This extension doesn't store your data anywhere. You can withdraw this permission in about:addons at any time."
    : "Firefox counts page URLs as browsing activity, so it will ask for your permission the first time you run the command. You can change your answer later in about:addons, on Jump-Kick's page.";
  hnConsentStatus.hidden = false;
}

browser.permissions.onAdded.addListener(showConsentStatus);
browser.permissions.onRemoved.addListener(showConsentStatus);
showConsentStatus();

loadSettings();

// Show extension version
const versionEl = document.getElementById("version");
if (versionEl) {
  const manifest = browser.runtime.getManifest();
  versionEl.textContent = manifest.version;
}

// Firefox versions before 115 have no storage.session, which the extension needs to
// record when each tab was last used (see background.js). `supported` can be passed in
// to check how the page looks either way.
function showOldFirefoxNote(supported = Boolean(browser.storage.session)) {
  document.getElementById("oldFirefoxNote").hidden = supported;
}

showOldFirefoxNote();

//To see the current shortcut for opening the tab switcher
async function loadShortcut() {
  const commands = await browser.commands.getAll();
  const cmd = commands.find(c => c.name === "open-tab-switcher");

  const display = document.getElementById("shortcutDisplay");
  if (!display) return;

  display.textContent = cmd && cmd.shortcut
    ? cmd.shortcut
    : "Not set!";
}

loadShortcut();