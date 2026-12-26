#!/usr/bin/env node
/**
 * Integration Tests
 *
 * Usage:
 *   node test.js
 *
 * Requires: geckodriver, selenium-webdriver, selenium-webext-bridge
 */

const path = require('path');
const {
  launchBrowser, cleanupBrowser, createTestServer,
  sleep, TestResults
} = require('selenium-webext-bridge');

const { By, Key } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');
const { getBinaryPaths } = require('selenium-webdriver/common/driverFinder');

const EXT_DIR = path.join(__dirname, 'extension');
const EXT_ID = 'jump-kick@addon';

/**
 * Starts geckodriver with --allow-system-access and points Selenium at it.
 *
 * Newer Firefox versions block WebDriver from opening about:config and
 * moz-extension:// pages unless geckodriver runs with this flag. The tests need
 * both: the bridge reads the extension's UUID from about:config, and every test
 * opens the popup or options page by its moz-extension:// URL. launchBrowser()
 * can't pass flags to geckodriver, so we start it here and set
 * SELENIUM_REMOTE_URL, which Selenium's Builder (used inside launchBrowser)
 * connects to. Don't remove this unless launchBrowser() gains a way to pass it.
 *
 * Returns the running service. Call service.kill() when the tests finish.
 */
async function startGeckodriver() {
  const { driverPath, browserPath } = getBinaryPaths(new firefox.Options());

  const builder = new firefox.ServiceBuilder(driverPath).addArguments('--allow-system-access');
  if (browserPath) builder.addArguments('--binary', browserPath);

  const service = builder.build();
  process.env.SELENIUM_REMOTE_URL = await service.start();
  return service;
}

const IS_MAC = process.platform === 'darwin';
const EXPECTED_SHORTCUT_FRAGMENT = IS_MAC ? 'Command+Shift+Space' : 'Ctrl+Shift+Space';

async function getSelectedIndex(driver) {
  return driver.executeScript(() => {
    const items = document.querySelectorAll('#results li');
    for (let i = 0; i < items.length; i++) {
      if (items[i].classList.contains('selected')) return i;
    }
    return -1;
  });
}

async function pressKey(driver, key) {
  await driver.executeScript((k) => {
    const input = document.getElementById('search');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
  }, key);
}

async function setSearchQuery(driver, query) {
  await driver.executeScript((q) => {
    const input = document.getElementById('search');
    input.value = q;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, query);
  await sleep(200);
}

async function isSelectedVisible(driver) {
  return driver.executeScript(() => {
    const selected = document.querySelector('#results li.selected');
    const container = document.getElementById('results');
    if (!selected || !container) return false;

    const itemRect = selected.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    return (
      itemRect.top >= containerRect.top &&
      itemRect.bottom <= containerRect.bottom
    );
  });
}

async function getScrollTop(driver) {
  return driver.executeScript(() => {
    return document.getElementById('results').scrollTop;
  });
}

// Saves settings and reloads the popup, since the popup reads them on load
async function loadPopupWithSettings(driver, popupUrl, settings) {
  // Open the popup first: browser.storage only exists on extension pages
  await driver.get(popupUrl);
  await sleep(500);
  await driver.executeScript((s) => browser.storage.local.set(s), settings);
  await driver.get(popupUrl);
  await sleep(1500);
}

async function loadPopupWithHighlight(driver, popupUrl, enabled) {
  await loadPopupWithSettings(driver, popupUrl, { highlightEnabled: enabled });
}

// Returns the titles of the tab rows (not commands, bookmarks or the web search row)
async function getTabRowTitles(driver) {
  return driver.executeScript(() =>
    Array.from(document.querySelectorAll('#results li.tab'))
      .map(li => li.querySelector('div > span').textContent));
}

async function hasWebSearchRow(driver) {
  return driver.executeScript(() => document.querySelector('#results li.web-search') !== null);
}

// Returns the marked text in the title and URL spans of the first result row
async function getFirstRowMarks(driver) {
  return driver.executeScript(() => {
    const li = document.querySelector('#results li');
    if (!li) return null;
    const spans = li.querySelectorAll('div > span');
    const marks = (el) => el ? Array.from(el.querySelectorAll('mark')).map(m => m.textContent) : [];
    return {
      title: spans[0] ? spans[0].textContent : '',
      titleMarks: marks(spans[0]),
      urlMarks: marks(li.querySelector('.url')),
      totalMarks: document.querySelectorAll('#results mark').length
    };
  });
}

// Returns the marked text in the title and URL spans of the row with the given title
async function getRowMarks(driver, title) {
  return driver.executeScript((wanted) => {
    const li = Array.from(document.querySelectorAll('#results li')).find(item => {
      const span = item.querySelector('div > span');
      return span && span.textContent === wanted;
    });
    if (!li) return null;
    const marks = (el) => el ? Array.from(el.querySelectorAll('mark')).map(m => m.textContent) : [];
    return {
      titleMarks: marks(li.querySelector('div > span')),
      urlMarks: marks(li.querySelector('.url'))
    };
  }, title);
}

// Returns the tab IDs of the popup's window, in order. Only works on an extension page.
async function getTabOrder(driver) {
  return driver.executeScript(async () =>
    (await browser.tabs.query({ currentWindow: true })).map(t => t.id));
}

async function createTestTabs(bridge) {
  const animals = [
    "Alpaca", "Bobcat", "Crocodile", "Dolphin", "Elephant",
    "Falcon", "Giraffe", "Hippo", "Iguana", "Jaguar", "Kuala", "Lemur"
  ];

  for (let i = 0; i < animals.length; i++) {
    const tab = await bridge.createTab(`http://127.0.0.1:8080/${i}`);
    await bridge.waitForTabLoad(tab.id);
    await bridge.executeInTab(tab.id, `document.title = "${animals[i]}"`);
  }

  // For the tests of what gets searched: "wombat" is in the URL path, while
  // "zqxjvw" (query string) and "kpfmtq" (fragment) should never match
  const tab = await bridge.createTab('http://127.0.0.1:8080/wombat-path?zqxjvw=1#kpfmtq');
  await bridge.waitForTabLoad(tab.id);
  await bridge.executeInTab(tab.id, 'document.title = "Path Test"');

  // For the fuzzy highlighting tests: searching "gsluthra" here makes Fuse mark stray
  // pieces such as "lau" and "lls", which must not be highlighted
  const skills = await bridge.createTab('http://127.0.0.1:8080/claude-skills');
  await bridge.waitForTabLoad(skills.id);
  await bridge.executeInTab(skills.id, 'document.title = "gsluthra/claude-skills-shared: My Claude Skills"');
}

async function main() {
  console.log('Integration Tests');

  const results = new TestResults();
  const server = await createTestServer({ port: 8080 });

  let browser;
  let geckodriver;
  let extBaseUrl;

  try {

    console.log('Setting up Firefox');
    geckodriver = await startGeckodriver();
    browser = await launchBrowser({
      extensions: [EXT_DIR],
      // Accept optional permission prompts without showing them, so the tests can give
      // the "browsingActivity" data consent that the Hacker News command asks for
      // Scrollbars that take up space, so the tests notice one covering a row
      preferences: {
        'extensions.webextOptionalPermissionPrompts': false,
        'ui.useOverlayScrollbars': 0
      }
    });

    const { driver, testBridge: bridge } = browser;

    try {
      extBaseUrl = await bridge.getExtensionUrl(EXT_ID);

      if (extBaseUrl) results.pass('Get extension URL');
      else results.fail('Get extension URL');

    } catch (e) {
      results.error('Get extension URL', e);
    }

    if (!extBaseUrl) throw new Error('Missing extension base URL');

    const popupUrl = `${extBaseUrl}/popup/popup.html`;
    const optionsUrl = `${extBaseUrl}/options/options.html`;

    console.log('----- Icons -----');

    // The toolbar scales the whole image, so transparent padding makes the icon look
    // smaller than its neighbours. The artwork should reach (almost) to each edge.
    try {
      await driver.get(optionsUrl);
      await sleep(1000);
      const icons = await driver.executeScript(async () => {
        const out = {};
        for (const size of [16, 32, 48, 96, 128]) {
          const img = new Image();
          img.src = `/icons/icon-${size}.png`;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
          let minX = width, minY = height, maxX = -1, maxY = -1;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              if (data[(y * width + x) * 4 + 3] > 128) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
              }
            }
          }
          out[size] = {
            width, height,
            margin: Math.max(minX, minY, width - 1 - maxX, height - 1 - maxY)
          };
        }
        return out;
      });

      const ok = Object.entries(icons).every(([size, i]) =>
        i.width === Number(size) && i.height === Number(size) &&
        i.margin <= Math.max(1, Math.round(Number(size) * 0.03)));

      if (ok) results.pass('Icons fill their canvas without wide transparent padding');
      else results.fail('Icons fill their canvas without wide transparent padding', JSON.stringify(icons));

    } catch (e) {
      results.error('Icons fill their canvas without wide transparent padding', e);
    }

    console.log('----- Options Page -----');

    await driver.get(optionsUrl);
    await sleep(1500);

    // Options page --
    try {
      const elements = await driver.executeScript(() => ({
        highlightToggle: document.getElementById('highlightToggle') !== null,
        shortcutDisplay: document.getElementById('shortcutDisplay') !== null,
        version: document.getElementById('version') !== null
      }));

      if (elements.highlightToggle && elements.shortcutDisplay && elements.version)
        results.pass('Options page loads correctly');
      else
        results.fail('Options page loads correctly', JSON.stringify(elements));

    } catch (e) {
      results.error('Options page loads correctly', e);
    }

    // The note about Firefox versions before 115 is hidden on a Firefox with
    // storage.session, and shown when it is missing
    try {
      const note = await driver.executeScript(() => {
        const el = document.getElementById('oldFirefoxNote');
        const hiddenHere = el.hidden;
        showOldFirefoxNote(false);
        const shownWithout = !el.hidden && el.textContent.includes('older than 115');
        showOldFirefoxNote();
        return { hiddenHere, shownWithout };
      });

      if (note.hiddenHere && note.shownWithout)
        results.pass('Settings page shows the Firefox 115 note only when storage.session is missing');
      else
        results.fail('Settings page shows the Firefox 115 note only when storage.session is missing', JSON.stringify(note));

    } catch (e) {
      results.error('Settings page shows the Firefox 115 note only when storage.session is missing', e);
    }

    // Search mode setting: Fuzzy by default, and the choice is saved
    try {
      await driver.executeScript(() => browser.storage.local.remove('searchMode'));
      await driver.get(optionsUrl);
      await sleep(1000);
      const initial = await driver.executeScript(() => ({
        fuzzy: document.getElementById('searchModeFuzzy')?.checked,
        exact: document.getElementById('searchModeExact')?.checked
      }));

      await driver.executeScript(() => document.getElementById('searchModeExact').click());
      await sleep(300);
      const saved = await driver.executeScript(async () =>
        (await browser.storage.local.get('searchMode')).searchMode);

      await driver.get(optionsUrl);
      await sleep(1000);
      const reloaded = await driver.executeScript(() =>
        document.getElementById('searchModeExact').checked);

      // Put it back to the default for the tests that follow
      await driver.executeScript(() => document.getElementById('searchModeFuzzy').click());
      await sleep(300);
      const restored = await driver.executeScript(async () =>
        (await browser.storage.local.get('searchMode')).searchMode);

      if (initial.fuzzy === true && initial.exact === false && saved === 'exact' &&
          reloaded === true && restored === 'fuzzy')
        results.pass('Search mode defaults to Fuzzy and remembers the choice');
      else
        results.fail('Search mode defaults to Fuzzy and remembers the choice',
          JSON.stringify({ initial, saved, reloaded, restored }));

    } catch (e) {
      results.error('Search mode defaults to Fuzzy and remembers the choice', e);
    }

    // Tabs to show setting: All windows by default, and the choice is saved
    try {
      await driver.executeScript(() => browser.storage.local.remove('tabScope'));
      await driver.get(optionsUrl);
      await sleep(1000);
      const initial = await driver.executeScript(() => ({
        all: document.getElementById('tabScopeAll')?.checked,
        current: document.getElementById('tabScopeCurrent')?.checked
      }));

      await driver.executeScript(() => document.getElementById('tabScopeCurrent').click());
      await sleep(300);
      const saved = await driver.executeScript(async () =>
        (await browser.storage.local.get('tabScope')).tabScope);

      await driver.get(optionsUrl);
      await sleep(1000);
      const reloaded = await driver.executeScript(() => ({
        all: document.getElementById('tabScopeAll').checked,
        current: document.getElementById('tabScopeCurrent').checked
      }));

      await driver.executeScript(() => document.getElementById('tabScopeAll').click());
      await sleep(300);
      const restored = await driver.executeScript(async () =>
        (await browser.storage.local.get('tabScope')).tabScope);
      await driver.executeScript(() => browser.storage.local.remove('tabScope'));

      const name = 'Tabs to show defaults to All windows and remembers the choice';
      if (initial.all === true && initial.current === false && saved === 'currentWindow' &&
          reloaded.all === false && reloaded.current === true && restored === 'all')
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ initial, saved, reloaded, restored }));

    } catch (e) {
      results.error('Tabs to show defaults to All windows and remembers the choice', e);
    }

    // Where "?" starts a web search: anywhere by default, and the choice is saved
    try {
      const read = async () => {
        await driver.get(optionsUrl);
        await sleep(1000);
        return driver.executeScript(() => ({
          anywhere: document.getElementById('webSearchPrefixAnywhere').checked,
          start: document.getElementById('webSearchPrefixStart').checked
        }));
      };
      const choose = async (id) => {
        await driver.findElement(By.id(id)).click();
        await sleep(300);
        return driver.executeScript(async () =>
          (await browser.storage.local.get('webSearchPrefix')).webSearchPrefix);
      };
      const initial = await read();
      const saved = await choose('webSearchPrefixStart');
      const reloaded = await read();
      const restored = await choose('webSearchPrefixAnywhere');
      await driver.executeScript(() => browser.storage.local.remove('webSearchPrefix'));

      const name = 'The "?" setting defaults to Anywhere and remembers the choice';
      if (initial.anywhere && !initial.start && saved === 'start' &&
          !reloaded.anywhere && reloaded.start && restored === 'anywhere')
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ initial, saved, reloaded, restored }));
    } catch (e) {
      results.error('The "?" setting defaults to Anywhere and remembers the choice', e);
    }

    // Hacker News command setting: on by default, and the choice is saved
    try {
      await driver.executeScript(() => browser.storage.local.remove('hnSearchEnabled'));
      await driver.get(optionsUrl);
      await sleep(1000);
      const initial = await driver.executeScript(() => document.getElementById('hnSearchToggle')?.checked);

      await driver.executeScript(() => document.getElementById('hnSearchToggle').click());
      await sleep(300);
      const saved = await driver.executeScript(async () =>
        (await browser.storage.local.get('hnSearchEnabled')).hnSearchEnabled);

      await driver.get(optionsUrl);
      await sleep(1000);
      const reloaded = await driver.executeScript(() => document.getElementById('hnSearchToggle').checked);

      await driver.executeScript(() => browser.storage.local.remove('hnSearchEnabled'));

      if (initial === true && saved === false && reloaded === false)
        results.pass('Hacker News command setting is on by default and remembers the choice');
      else
        results.fail('Hacker News command setting is on by default and remembers the choice',
          JSON.stringify({ initial, saved, reloaded }));

    } catch (e) {
      results.error('Hacker News command setting is on by default and remembers the choice', e);
    }

    // Hints setting: on by default, and the choice is saved
    try {
      await driver.executeScript(() => browser.storage.local.remove('showHints'));
      await driver.get(optionsUrl);
      await sleep(1000);
      const initial = await driver.executeScript(() => document.getElementById('hintsToggle')?.checked);

      await driver.executeScript(() => document.getElementById('hintsToggle').click());
      await sleep(300);
      const saved = await driver.executeScript(async () =>
        (await browser.storage.local.get('showHints')).showHints);

      await driver.get(optionsUrl);
      await sleep(1000);
      const reloaded = await driver.executeScript(() => document.getElementById('hintsToggle').checked);

      await driver.executeScript(() => browser.storage.local.remove('showHints'));

      const name = 'Show hints setting is on by default and remembers the choice';
      if (initial === true && saved === false && reloaded === false) results.pass(name);
      else results.fail(name, JSON.stringify({ initial, saved, reloaded }));
    } catch (e) {
      results.error('Show hints setting is on by default and remembers the choice', e);
    }

    // Shortcut display --
    try {
      const shortcut = await driver.executeScript(() =>
        document.getElementById('shortcutDisplay').textContent
      );

      if (shortcut.includes(EXPECTED_SHORTCUT_FRAGMENT))
        results.pass(`Shortcut correct: "${EXPECTED_SHORTCUT_FRAGMENT}"`);
      else
        results.fail('Shortcut incorrect', shortcut);

    } catch (e) {
      results.error('Shortcut display', e);
    }

    console.log('----- Popup Page -----');

    await driver.get(popupUrl);
    await sleep(1500);

    // Popup structure --
    try {
      const structure = await driver.executeScript(() => ({
        hasSearch: document.getElementById('search') !== null,
        hasResults: document.getElementById('results') !== null,
        hasShortcutHint: document.getElementById('shortcutHint') !== null,
        hasHeader: document.querySelector('.header') !== null
      }));

      if (structure.hasSearch && structure.hasResults && structure.hasShortcutHint && structure.hasHeader)
        results.pass('Popup loads');
      else
        results.fail('Popup loads', JSON.stringify(structure));

    } catch (e) {
      results.error('Popup loads', e);
    }

    try {
      const title = await driver.executeScript(() => document.querySelector('.header .title').textContent);

      if (title === 'Jump-Kick tab switcher') results.pass('Popup header reads "Jump-Kick tab switcher"');
      else results.fail('Popup header reads "Jump-Kick tab switcher"', title);

    } catch (e) {
      results.error('Popup header reads "Jump-Kick tab switcher"', e);
    }

    // Hints are shown by default. With the setting off, the placeholder, the shortcut in the
    // header, the selection bar's help and the key hints under the commands are hidden.
    try {
      const hintState = async () => {
        await setSearchQuery(driver, '>');
        return driver.executeScript(() => {
          const visible = sel => {
            const el = document.querySelector(sel);
            const style = getComputedStyle(el);
            return style.visibility !== 'hidden' && style.display !== 'none';
          };
          return {
            placeholder: document.getElementById('search').placeholder !== '',
            shortcut: visible('#shortcutHint'),
            selectionHelp: visible('.selection-help'),
            commandHints: visible('#commandHints')
          };
        });
      };
      await loadPopupWithSettings(driver, popupUrl, {});
      await driver.executeScript(() => browser.storage.local.remove('showHints'));
      await driver.get(popupUrl);
      await sleep(1500);
      const shown = await hintState();
      await loadPopupWithSettings(driver, popupUrl, { showHints: false });
      const hidden = await hintState();
      await driver.executeScript(() => browser.storage.local.remove('showHints'));
      await driver.get(popupUrl);
      await sleep(1500);

      const name = 'Hints are shown by default and all hidden with the setting off';
      if (Object.values(shown).every(v => v === true) && Object.values(hidden).every(v => v === false))
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ shown, hidden }));
    } catch (e) {
      results.error('Hints are shown by default and hidden with the setting off', e);
    }

    console.log('---- Search Tests -----');

    await bridge.init();
    await createTestTabs(bridge);

    await driver.get(popupUrl);
    await sleep(1500);

    // Check that tabs are listed in popup
    try {
      const count = await driver.executeScript(() =>
        document.getElementById('results').children.length
      );

      if (count >= 10) results.pass(`Popup lists tabs (${count})`);
      else results.fail('Popup lists tabs', count);

    } catch (e) {
      results.error('Popup lists tabs', e);
    }

    console.log('----- Sort Command Tests -----');

    // Loads the popup with a known current tab: an http test page ('page') or the popup's
    // own tab ('self'), made active before the popup page loads. "Search this page on
    // Hacker News" is only listed when the current tab is an http or https page.
    async function loadPopupOver(which) {
      await driver.get(popupUrl);
      await sleep(1000);
      await driver.executeScript(async (which) => {
        const self = await browser.tabs.getCurrent();
        const tabs = await browser.tabs.query({ windowId: self.windowId });
        const target = which === 'self' ? self : tabs.find(t => t.url.startsWith('http://127.0.0.1:8080/'));
        await browser.tabs.update(target.id, { active: true });
      }, which);
      await sleep(300);
      await driver.navigate().refresh();
      await sleep(1500);
    }

    await loadPopupOver('page');

    // Returns the titles of command rows and how many result rows are not commands
    async function getCommandRows() {
      return driver.executeScript(() => {
        const items = Array.from(document.querySelectorAll('#results li'));
        return {
          titles: items
            .filter(li => li.classList.contains('command'))
            .map(li => li.querySelector('.command-title').textContent),
          otherRows: items.filter(li => !li.classList.contains('command')).length
        };
      });
    }

    const ALL_COMMANDS = [
      'Sort tabs by URL',
      'Sort tabs by domain',
      'Sort tabs by title',
      'Sort tabs by last accessed',
      'Close duplicate tabs',
      'Close tabs from this domain',
      'Close tabs to the right',
      'Close tabs to the left',
      'Close other tabs',
      'Move tabs to the right to a new window',
      'Move tabs to the left to a new window',
      'Move tabs from this domain to a new window',
      'Merge all windows into this one',
      'Reload all tabs in this window',
      'Pop out current tab into a new window',
      'View current tab in full screen',
      'Copy URL',
      'Copy title and URL',
      'Copy page details as Markdown',
      'Search this page on Hacker News',
      'Open settings'
    ];

    // ">" on its own lists every command, in order, and nothing else
    try {
      await setSearchQuery(driver, '>');
      const rows = await getCommandRows();

      if (JSON.stringify(rows.titles) === JSON.stringify(ALL_COMMANDS) && rows.otherRows === 0)
        results.pass('Typing ">" shows all the commands, in order');
      else
        results.fail('Typing ">" shows all the commands, in order', JSON.stringify(rows));

    } catch (e) {
      results.error('Typing ">" shows all the commands, in order', e);
    }

    // Text after ">" filters the commands
    for (const [query, expected] of [
      ['>dom', ['Sort tabs by domain', 'Close tabs from this domain', 'Move tabs from this domain to a new window']],
      ['>close', [
        'Close duplicate tabs', 'Close tabs from this domain', 'Close tabs to the right',
        'Close tabs to the left', 'Close other tabs'
      ]],
      ['>dup', ['Close duplicate tabs']],
      ['>right', ['Close tabs to the right', 'Move tabs to the right to a new window']],
      ['>left', ['Close tabs to the left', 'Move tabs to the left to a new window']],
      ['>move', ['Move tabs to the right to a new window', 'Move tabs to the left to a new window', 'Move tabs from this domain to a new window', 'Merge all windows into this one', 'Pop out current tab into a new window']],
      ['>merge', ['Merge all windows into this one']],
      ['>split', ['Move tabs to the right to a new window', 'Move tabs to the left to a new window', 'Move tabs from this domain to a new window']],
      ['>other', ['Close other tabs']],
      ['> title', ['Sort tabs by title', 'Copy title and URL']],
      ['>copy', ['Copy URL', 'Copy title and URL', 'Copy page details as Markdown']],
      ['>md', ['Copy page details as Markdown']],
      ['>pop', ['Pop out current tab into a new window']],
      ['>window', ['Move tabs to the right to a new window', 'Move tabs to the left to a new window', 'Move tabs from this domain to a new window', 'Merge all windows into this one', 'Reload all tabs in this window', 'Pop out current tab into a new window']],
      ['>reload', ['Reload all tabs in this window']],
      ['>refresh', ['Reload all tabs in this window']],
      ['>full', ['View current tab in full screen']],
      ['>clipboard', ['Copy URL', 'Copy title and URL', 'Copy page details as Markdown']],
      ['>settings', ['Open settings']],
      ['>pref', ['Open settings']],
      ['>options', ['Open settings']]
    ]) {
      const name = `"${query}" filters to ${expected.join(', ')}`;
      try {
        await setSearchQuery(driver, query);
        const rows = await getCommandRows();

        if (JSON.stringify(rows.titles) === JSON.stringify(expected) && rows.otherRows === 0)
          results.pass(name);
        else
          results.fail(name, JSON.stringify(rows));

      } catch (e) {
        results.error(name, e);
      }
    }

    console.log('----- Command List Look -----');

    // Returns each command row's icon, group label and whether it starts a new group
    async function getCommandRowDetails() {
      return driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li.command')).map(li => ({
          title: li.querySelector('.command-title').textContent,
          icon: li.querySelector('svg.command-icon')?.getAttribute('data-icon') || null,
          group: li.querySelector('.command-group')?.textContent || null,
          groupStart: li.classList.contains('group-start'),
          text: li.textContent
        })));
    }

    // Whether the keyboard hint footer is shown
    async function hintsVisible() {
      return driver.executeScript(() => {
        const el = document.getElementById('commandHints');
        return !!el && getComputedStyle(el).display !== 'none';
      });
    }

    const EXPECTED_GROUPS = [
      'Sort', 'Sort', 'Sort', 'Sort',
      'Close', 'Close', 'Close', 'Close', 'Close',
      'Move', 'Move', 'Move', 'Move',
      'Reload',
      'Window', 'Window',
      'Copy', 'Copy', 'Copy',
      'Discuss',
      'Settings'
    ];
    const EXPECTED_ICONS = [
      'sort', 'sort', 'sort', 'sort',
      'close', 'close', 'close', 'close', 'close',
      'moveWindow', 'moveWindow', 'moveWindow', 'moveWindow',
      'reload',
      'popOut', 'fullscreen',
      'copy', 'copy', 'copy',
      'hackerNews',
      'settings'
    ];

    // Every command has an icon for its type and its group name, and no row shows ⚡
    try {
      await loadPopupOver('page');
      await setSearchQuery(driver, '>');
      const rows = await getCommandRowDetails();

      const icons = rows.map(r => r.icon);
      const groups = rows.map(r => r.group);
      const noBolt = rows.every(r => !r.text.includes('⚡'));

      if (JSON.stringify(icons) === JSON.stringify(EXPECTED_ICONS) &&
          JSON.stringify(groups) === JSON.stringify(EXPECTED_GROUPS) && noBolt)
        results.pass('Each command shows an icon for its type and its group name, without ⚡');
      else
        results.fail('Each command shows an icon for its type and its group name, without ⚡',
          JSON.stringify({ icons, groups, noBolt }));

    } catch (e) {
      results.error('Each command shows an icon for its type and its group name, without ⚡', e);
    }

    // A divider starts each group after the first, in the full and filtered lists
    for (const [query, expected] of [
      ['>', [
        'Close duplicate tabs', 'Move tabs to the right to a new window',
        'Reload all tabs in this window', 'Pop out current tab into a new window', 'Copy URL',
        'Search this page on Hacker News', 'Open settings'
      ]],
      ['>dom', ['Close tabs from this domain', 'Move tabs from this domain to a new window']],
      ['>window', ['Reload all tabs in this window', 'Pop out current tab into a new window']],
      ['> title', ['Copy title and URL']],
      ['>close', []]
    ]) {
      const name = `"${query}" shows dividers before ${expected.length ? expected.join(', ') : 'no rows'}`;
      try {
        await setSearchQuery(driver, query);
        const rows = await getCommandRowDetails();
        const starts = rows.filter(r => r.groupStart).map(r => r.title);

        if (JSON.stringify(starts) === JSON.stringify(expected) && rows.length > 0 && !rows[0].groupStart)
          results.pass(name);
        else
          results.fail(name, JSON.stringify(starts));

      } catch (e) {
        results.error(name, e);
      }
    }

    // Arrow keys move one command at a time across a divider
    try {
      await setSearchQuery(driver, '>');
      for (let i = 0; i < 4; i++) await pressKey(driver, 'ArrowDown');
      const index = await getSelectedIndex(driver);
      const selectedTitle = await driver.executeScript(() =>
        document.querySelector('#results li.selected .command-title')?.textContent);
      await pressKey(driver, 'ArrowUp');
      const back = await driver.executeScript(() =>
        document.querySelector('#results li.selected .command-title')?.textContent);

      if (index === 4 && selectedTitle === 'Close duplicate tabs' && back === 'Sort tabs by last accessed')
        results.pass('Arrow keys move one command at a time across a divider');
      else
        results.fail('Arrow keys move one command at a time across a divider',
          JSON.stringify({ index, selectedTitle, back }));

    } catch (e) {
      results.error('Arrow keys move one command at a time across a divider', e);
    }

    // The keyboard hints only show with the command list
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const seen = { onLoad: await hintsVisible() };
      await setSearchQuery(driver, '>');
      seen.commands = await hintsVisible();
      await setSearchQuery(driver, '>zzzz');
      seen.noMatch = await hintsVisible();
      await setSearchQuery(driver, 'al');
      seen.tabSearch = await hintsVisible();
      await setSearchQuery(driver, '>');
      await setSearchQuery(driver, '');
      seen.cleared = await hintsVisible();

      const text = await driver.executeScript(() =>
        document.getElementById('commandHints').textContent.replace(/\s+/g, ' ').trim());

      if (!seen.onLoad && seen.commands && seen.noMatch && !seen.tabSearch && !seen.cleared &&
          text === '↑ ↓ to move Enter to run Esc to close')
        results.pass('Keyboard hints show only with the command list');
      else
        results.fail('Keyboard hints show only with the command list', JSON.stringify({ seen, text }));

    } catch (e) {
      results.error('Keyboard hints show only with the command list', e);
    }

    // Ordinary queries never show commands, including "sort" itself
    try {
      const shown = {};
      for (const query of ['al', 'do', 're', 'ti', 'ur', 'sort', 's']) {
        await setSearchQuery(driver, query);
        const rows = await getCommandRows();
        if (rows.titles.length > 0) shown[query] = rows.titles;
      }

      if (Object.keys(shown).length === 0)
        results.pass('Queries without ">" show no commands');
      else
        results.fail('Queries without ">" show no commands', JSON.stringify(shown));

    } catch (e) {
      results.error('Queries without ">" show no commands', e);
    }

    // Typing a prefix after other text moves it to the front. Real key presses are used,
    // because only typed characters are moved. "|" marks the cursor.
    const typeInSearch = async (start, keys) => {
      await driver.executeScript((text) => {
        const input = document.getElementById('search');
        input.focus();
        input.value = text.replace('|', '');
        input.setSelectionRange(text.indexOf('|'), text.indexOf('|'));
      }, start);
      return typeInSearchKeepingText(keys);
    };
    const typeInSearchKeepingText = async (keys) => {
      await driver.findElement(By.id('search')).sendKeys(keys);
      await sleep(200);
      return driver.executeScript(() => {
        const { value, selectionStart } = document.getElementById('search');
        return `${value.slice(0, selectionStart)}|${value.slice(selectionStart)}`;
      });
    };

    try {
      const cases = [
        ['move|', '>', '>move|'],
        ['mo|ve', '>', '>move|'],
        ['|move', '>', '>|move'],
        ['| bar', '>', '>| bar'],
        ['*|', '>', '>|'],
        ['|', '>move', '>move|'],
        ['|', 'move>tab', '>movetab|'],
        ['*move|', '>', '>move|'],
        ['>move|', '>', '>move|'],
        ['jira|', '*', '*jira|'],
        ['>jira|', '*', '*jira|'],
        ['|>jira', '*', '*jira|'],
        ['move|', 'd', 'moved|'],
        ['tides|', '?', '?tides|'],
        ['>tides|', '?', '?tides|'],
        ['*tides|', '?', '?tides|'],
        ['|?tides', '>', '>tides|'],
        // Inside a web search the characters stay where they are typed
        ['|', '?5 * 3 > 10?', '?5 * 3 > 10?|']
      ];
      const wrong = [];
      for (const [start, keys, expected] of cases) {
        const actual = await typeInSearch(start, keys);
        if (actual !== expected) wrong.push({ start, keys, expected, actual });
      }

      if (wrong.length === 0) results.pass('Typing ">", "*" or "?" after other text moves it to the front');
      else results.fail('Typing ">", "*" or "?" after other text moves it to the front', JSON.stringify(wrong));
    } catch (e) {
      results.error('Typing ">", "*" or "?" after other text moves it to the front', e);
    }

    try {
      await setSearchQuery(driver, '>move');
      const expected = (await getCommandRows()).titles;
      await setSearchQuery(driver, 'move');
      const before = (await getCommandRows()).titles;
      await typeInSearch('move|', '>');
      const after = (await getCommandRows()).titles;

      if (before.length === 0 && expected.length > 0 && JSON.stringify(after) === JSON.stringify(expected))
        results.pass('Typing ">" after "move" shows the commands matching "move"');
      else
        results.fail('Typing ">" after "move" shows the commands matching "move"',
          JSON.stringify({ before, after, expected }));
    } catch (e) {
      results.error('Typing ">" after "move" shows the commands matching "move"', e);
    }

    // Undo brings back the text as it was typed, and doesn't move the prefix again
    try {
      const moved = await typeInSearch('move|', '>');
      const undone = await typeInSearchKeepingText(Key.chord(IS_MAC ? Key.META : Key.CONTROL, 'z'));

      if (moved === '>move|' && undone.replace('|', '') === 'move>')
        results.pass('Undo brings back the text from before the prefix was moved');
      else
        results.fail('Undo brings back the text from before the prefix was moved', JSON.stringify({ moved, undone }));
    } catch (e) {
      results.error('Undo brings back the text from before the prefix was moved', e);
    }

    // The paste is simulated so the test doesn't overwrite the clipboard
    try {
      const shown = {};
      for (const [value, data] of [['Docs > API', 'Docs > API'], ['Docs >', '>']]) {
        const after = await driver.executeScript((v, d) => {
          const input = document.getElementById('search');
          input.value = v;
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: d }));
          return input.value;
        }, value, data);
        await sleep(200);
        const { titles } = await getCommandRows();
        if (after !== value || titles.length > 0) shown[value] = { after, titles };
      }

      if (Object.keys(shown).length === 0) results.pass('Pasted text containing ">" is still a tab search');
      else results.fail('Pasted text containing ">" is still a tab search', JSON.stringify(shown));
    } catch (e) {
      results.error('Pasted text containing ">" is still a tab search', e);
    }

    // With "?" set to work only at the start, it stays where it is typed after other text.
    // The other prefixes still move.
    try {
      await loadPopupWithSettings(driver, popupUrl, { webSearchPrefix: 'start' });
      const cases = [
        ['tides|', '?', 'tides?|'],
        ['>tides|', '?', '>tides?|'],
        ['|tides', '?', '?|tides'],
        ['|>tides', '?', '?tides|'],
        ['|', '?tides', '?tides|'],
        ['move|', '>', '>move|']
      ];
      const wrong = [];
      for (const [start, keys, expected] of cases) {
        const actual = await typeInSearch(start, keys);
        if (actual !== expected) wrong.push({ start, keys, expected, actual });
      }

      if (wrong.length === 0) results.pass('With the "Only at the start" setting, "?" after other text is not moved');
      else results.fail('With the "Only at the start" setting, "?" after other text is not moved', JSON.stringify(wrong));
    } catch (e) {
      results.error('With the "Only at the start" setting, "?" after other text is not moved', e);
    } finally {
      await driver.executeScript(() => browser.storage.local.remove('webSearchPrefix'));
    }

    // No match after ">" shows a placeholder row, and Enter on it does nothing
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const before = await getTabOrder(driver);
      await driver.executeScript(() => { window.__closed = false; window.close = () => { window.__closed = true; }; });
      await setSearchQuery(driver, '>xyz');

      const row = await driver.executeScript(() => {
        const items = document.querySelectorAll('#results li');
        return {
          count: items.length,
          isPlaceholder: items.length === 1 && items[0].classList.contains('no-commands'),
          text: items[0] ? items[0].textContent.trim() : ''
        };
      });

      await pressKey(driver, 'Enter');
      await sleep(500);

      const closed = await driver.executeScript(() => window.__closed);
      const after = await getTabOrder(driver);

      if (row.isPlaceholder && row.text === 'No matching commands' && !closed &&
          JSON.stringify(before) === JSON.stringify(after))
        results.pass('Unmatched ">" query shows "No matching commands" and Enter does nothing');
      else
        results.fail('Unmatched ">" query shows "No matching commands" and Enter does nothing',
          JSON.stringify({ row, closed, orderChanged: JSON.stringify(before) !== JSON.stringify(after) }));

    } catch (e) {
      results.error('Unmatched ">" query shows "No matching commands" and Enter does nothing', e);
    }

    // The search box tells people about the prefix
    try {
      const placeholder = await driver.executeScript(() => document.getElementById('search').placeholder);

      if (placeholder.includes('>')) results.pass('Search placeholder mentions ">"');
      else results.fail('Search placeholder mentions ">"', placeholder);

    } catch (e) {
      results.error('Search placeholder mentions ">"', e);
    }

    console.log('----- Opening Settings -----');

    // Brings the popup's own tab back to the front so each test starts from the same state
    async function refocusPopupTab() {
      await driver.executeScript(async () => {
        const self = await browser.tabs.getCurrent();
        await browser.tabs.update(self.id, { active: true });
      });
      await sleep(300);
    }

    // Returns the settings page tabs and whether one of them is the active tab.
    // Only works on an extension page.
    async function getSettingsTabs() {
      return driver.executeScript(async (url) => {
        const tabs = (await browser.tabs.query({})).filter(t => t.url.startsWith(url));
        return { count: tabs.length, active: tabs.some(t => t.active) };
      }, optionsUrl);
    }

    async function closeSettingsTabs() {
      await driver.executeScript(async (url) => {
        const tabs = (await browser.tabs.query({})).filter(t => t.url.startsWith(url));
        await browser.tabs.remove(tabs.map(t => t.id));
      }, optionsUrl);
      await sleep(300);
    }

    // The header button has a tooltip and a label, opens settings and closes the popup.
    // window.close is stubbed because the popup is opened as a normal tab here.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await closeSettingsTabs();
      const before = await getSettingsTabs();

      const button = await driver.executeScript(() => {
        const el = document.getElementById('settingsButton');
        return el ? { title: el.title, label: el.getAttribute('aria-label') } : null;
      });

      await driver.executeScript(() => {
        window.__closed = false;
        window.close = () => { window.__closed = true; };
        document.getElementById('settingsButton').click();
      });
      await sleep(1000);

      const after = await getSettingsTabs();
      const closed = await driver.executeScript(() => window.__closed);

      if (button && button.title === 'Settings' && button.label === 'Open settings' &&
          before.count === 0 && after.count === 1 && after.active && closed)
        results.pass('Settings button opens the settings page and closes the popup');
      else
        results.fail('Settings button opens the settings page and closes the popup',
          JSON.stringify({ button, before, after, closed }));

    } catch (e) {
      results.error('Settings button opens the settings page and closes the popup', e);
    }

    // ">settings" + Enter does the same through the command list
    try {
      await closeSettingsTabs();
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();

      await driver.executeScript(() => {
        window.__closed = false;
        window.close = () => { window.__closed = true; };
      });
      await setSearchQuery(driver, '>settings');
      await pressKey(driver, 'Enter');
      await sleep(1000);

      const after = await getSettingsTabs();
      const closed = await driver.executeScript(() => window.__closed);

      if (after.count === 1 && after.active && closed)
        results.pass('">settings" + Enter opens the settings page and closes the popup');
      else
        results.fail('">settings" + Enter opens the settings page and closes the popup',
          JSON.stringify({ after, closed }));

    } catch (e) {
      results.error('">settings" + Enter opens the settings page and closes the popup', e);
    }

    await closeSettingsTabs();
    await refocusPopupTab();

    console.log('----- Web search fallback -----');

    await driver.get(popupUrl);
    await sleep(1500);

    try {
      await setSearchQuery(driver, 'jumpkick_unlikely_token_xyz_9f3a2c1d');

      const webSearchInfo = await driver.executeScript(() => {
        const li = document.querySelector('#results li.web-search');
        return {
          exists: li !== null,
          text: li ? (li.textContent || '').trim() : ''
        };
      });

      if (webSearchInfo.exists && webSearchInfo.text.includes('Search the web')) {
        results.pass('Web search row when no tab matches');
      } else {
        results.fail('Web search row when no tab matches', JSON.stringify(webSearchInfo));
      }
    } catch (e) {
      results.error('Web search row when no tab matches', e);
    }

    // "?" searches the web even when a tab matches. browser.search.search is replaced, so
    // the test doesn't contact a search engine. The first row gives no engine, so Firefox
    // uses the default one. The other engines follow, and are searched by name.
    try {
      await driver.executeScript(() => {
        window.__searches = [];
        window.__closed = false;
        window.close = () => { window.__closed = true; };
        browser.search.search = async (details) => { window.__searches.push(details); };
      });
      const readRows = () => driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li'))
          .map(li => ({ kind: li.className, text: li.textContent.trim() })));
      const readState = () => driver.executeScript(() => ({ searches: window.__searches, closed: window.__closed }));

      await setSearchQuery(driver, 'giraffe');
      const tabs = await getTabRowTitles(driver);

      await setSearchQuery(driver, '?');
      const bareRows = await readRows();
      await pressKey(driver, 'Enter');
      await sleep(200);
      const bareState = await readState();

      if (bareRows.length === 1 && bareRows[0].kind === 'hint' && bareRows[0].text === 'Type to search the web' &&
          bareState.searches.length === 0 && !bareState.closed)
        results.pass('"?" on its own shows a hint and Enter does nothing');
      else
        results.fail('"?" on its own shows a hint and Enter does nothing', JSON.stringify({ bareRows, bareState }));

      await setSearchQuery(driver, '? giraffe ');
      const rows = await readRows();
      await pressKey(driver, 'Enter');
      await sleep(200);
      const state = await readState();
      await pressKey(driver, 'ArrowDown');
      await pressKey(driver, 'Enter');
      await sleep(200);
      const second = (await readState()).searches[1];
      const engines = await driver.executeScript(() => browser.search.get());
      const names = [...engines.filter(e => e.isDefault), ...engines.filter(e => !e.isDefault)].map(e => e.name);

      if (tabs.includes('Giraffe') && rows[0].kind === 'web-search selected' &&
          rows.every(r => r.kind.startsWith('web-search')) &&
          JSON.stringify(state.searches) === '[{"query":"giraffe"}]' && state.closed)
        results.pass('"?" searches the web with the default engine, even when a tab matches');
      else
        results.fail('"?" searches the web with the default engine, even when a tab matches',
          JSON.stringify({ tabs, rows, state }));

      if (names.length > 1 &&
          JSON.stringify(rows.map(r => r.text)) === JSON.stringify(names.map(n => `🔍 Search ${n} for "giraffe"`)) &&
          second?.query === 'giraffe' && second.engine === names[1])
        results.pass('"?" lists the other search engines below the default, and Enter searches with the selected one');
      else
        results.fail('"?" lists the other search engines below the default, and Enter searches with the selected one',
          JSON.stringify({ names, rows, second }));
    } catch (e) {
      results.error('"?" searches the web', e);
    }

    // In the dark theme the search box is dark with light text
    try {
      const colors = await driver.executeScript(() => {
        const root = document.documentElement;
        const before = root.dataset.theme;
        const brightness = (color) => {
          const [r, g, b] = color.match(/\d+/g).map(Number);
          return (r * 299 + g * 587 + b * 114) / 1000;
        };
        const read = () => {
          const style = getComputedStyle(document.getElementById('search'));
          return { background: brightness(style.backgroundColor), text: brightness(style.color) };
        };
        root.dataset.theme = 'dark';
        const dark = read();
        root.dataset.theme = before;
        return dark;
      });
      if (colors.background < 80 && colors.text > 180) results.pass('The search box is dark in the dark theme');
      else results.fail('The search box is dark in the dark theme', JSON.stringify(colors));
    } catch (e) {
      results.error('The search box is dark in the dark theme', e);
    }

    // The whole placeholder fits in the search box, and mentions "?"
    try {
      const box = await driver.executeScript(() => {
        const input = document.getElementById('search');
        const style = getComputedStyle(input);
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = `${style.fontSize} ${style.fontFamily}`;
        return {
          placeholder: input.placeholder,
          textWidth: ctx.measureText(input.placeholder).width,
          room: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        };
      });
      if (box.placeholder.includes('? for web') && box.textWidth <= box.room)
        results.pass('Search placeholder mentions "?" and fits the search box');
      else
        results.fail('Search placeholder mentions "?" and fits the search box', JSON.stringify(box));
    } catch (e) {
      results.error('Search placeholder mentions "?" and fits the search box', e);
    }

    // The quoted query sits on the same line as "Search the web for", not below it.
    // Uses a short query so it fits on one line with any platform's default font.
    try {
      await setSearchQuery(driver, 'qzxvk');
      const layout = await driver.executeScript(() => {
        const row = document.querySelector('#results li.web-search .command-row');
        const quoted = row && row.querySelector('span');
        if (!quoted) return null;
        return {
          flexDirection: getComputedStyle(row).flexDirection,
          rowTop: row.getBoundingClientRect().top,
          quotedTop: quoted.getBoundingClientRect().top,
          rowHeight: row.getBoundingClientRect().height,
          lineHeight: quoted.getBoundingClientRect().height
        };
      });

      if (layout && layout.flexDirection !== 'column' &&
          Math.abs(layout.quotedTop - layout.rowTop) < 4 &&
          layout.rowHeight < layout.lineHeight * 1.5)
        results.pass('Web search row shows on one line');
      else
        results.fail('Web search row shows on one line', JSON.stringify(layout));

    } catch (e) {
      results.error('Web search row shows on one line', e);
    }

    // Tab rows still show the title above the URL
    try {
      await setSearchQuery(driver, 'giraffe');
      const layout = await driver.executeScript(() => {
        const title = document.querySelector('#results li .tab-text > span:first-child');
        const url = document.querySelector('#results li .tab-text > span.url');
        if (!title || !url) return null;
        return { titleBottom: title.getBoundingClientRect().bottom, urlTop: url.getBoundingClientRect().top };
      });

      if (layout && layout.urlTop >= layout.titleBottom - 1)
        results.pass('Tab rows show the title above the URL');
      else
        results.fail('Tab rows show the title above the URL', JSON.stringify(layout));

    } catch (e) {
      results.error('Tab rows show the title above the URL', e);
    }

    console.log('----- What Gets Searched -----');

    try {
      await driver.get(popupUrl);
      await sleep(1000);
      const parts = await driver.executeScript(() => [
        searchableUrl('https://github.com/a/b?q=1#top'),
        searchableUrl('http://127.0.0.1:8080/x#frag'),
        searchableUrl('about:config'),
        searchableUrl(undefined)
      ]);
      const expected = [
        { path: 'github.com/a/b', offset: 8 },
        { path: '127.0.0.1:8080/x', offset: 7 },
        { path: 'about:config', offset: 0 },
        { path: '', offset: 0 }
      ];

      const same = parts.length === expected.length &&
        parts.every((p, i) => p.path === expected[i].path && p.offset === expected[i].offset);

      if (same)
        results.pass('Searched URL drops the scheme, query string and fragment');
      else
        results.fail('Searched URL drops the scheme, query string and fragment', JSON.stringify(parts));

    } catch (e) {
      results.error('Searched URL drops the scheme, query string and fragment', e);
    }

    for (const mode of ['fuzzy', 'exact']) {
      try {
        await loadPopupWithSettings(driver, popupUrl, { searchMode: mode, highlightEnabled: false });

        const found = {};
        for (const query of ['zqxjvw', 'kpfmtq', 'wombat']) {
          await setSearchQuery(driver, query);
          found[query] = (await getTabRowTitles(driver)).includes('Path Test');
        }

        const name = `${mode}: URL path matches, query string and fragment don't`;
        if (!found.zqxjvw && !found.kpfmtq && found.wombat) results.pass(name);
        else results.fail(name, JSON.stringify(found));

      } catch (e) {
        results.error(`${mode}: URL path matches, query string and fragment don't`, e);
      }
    }

    console.log('----- Exact Search Mode -----');

    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: false });
      await setSearchQuery(driver, 'elpht');
      const fuzzyRows = await getTabRowTitles(driver);

      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'exact' });
      await setSearchQuery(driver, 'elpht');
      const exactRows = await getTabRowTitles(driver);
      const exactWebSearch = await hasWebSearchRow(driver);

      await setSearchQuery(driver, 'ELEPH');
      const substringRows = await getTabRowTitles(driver);

      if (fuzzyRows.includes('Elephant') && exactRows.length === 0 && exactWebSearch &&
          JSON.stringify(substringRows) === '["Elephant"]')
        results.pass('Exact mode only shows substring matches, ignoring case');
      else
        results.fail('Exact mode only shows substring matches, ignoring case',
          JSON.stringify({ fuzzyRows, exactRows, exactWebSearch, substringRows }));

    } catch (e) {
      results.error('Exact mode only shows substring matches, ignoring case', e);
    }

    // Every word must match, and words can be split between the title and the URL
    try {
      const rows = {};
      for (const query of ['path wombat', 'wombat  test', 'path zebra']) {
        await setSearchQuery(driver, query);
        rows[query] = await getTabRowTitles(driver);
      }

      if (JSON.stringify(rows['path wombat']) === '["Path Test"]' &&
          JSON.stringify(rows['wombat  test']) === '["Path Test"]' &&
          rows['path zebra'].length === 0)
        results.pass('Exact mode requires every word, across title and URL');
      else
        results.fail('Exact mode requires every word, across title and URL', JSON.stringify(rows));

    } catch (e) {
      results.error('Exact mode requires every word, across title and URL', e);
    }

    // Highlighting in exact mode marks exactly the typed text, in the title and the full URL
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'exact', highlightEnabled: true });
      await setSearchQuery(driver, 'test wombat');
      const row = await getFirstRowMarks(driver);

      if (row && row.title === 'Path Test' &&
          JSON.stringify(row.titleMarks) === '["Test"]' &&
          JSON.stringify(row.urlMarks) === '["wombat"]')
        results.pass('Exact mode highlights the matched text in title and URL');
      else
        results.fail('Exact mode highlights the matched text in title and URL', JSON.stringify(row));

    } catch (e) {
      results.error('Exact mode highlights the matched text in title and URL', e);
    }

    // Fuzzy mode: URL highlight positions line up with the full URL
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: true });
      await setSearchQuery(driver, 'wombat-path');
      const row = await getFirstRowMarks(driver);

      if (row && row.title === 'Path Test' && row.urlMarks.join('') === 'wombat-path')
        results.pass('Fuzzy mode highlights the right characters in the URL');
      else
        results.fail('Fuzzy mode highlights the right characters in the URL', JSON.stringify(row));

    } catch (e) {
      results.error('Fuzzy mode highlights the right characters in the URL', e);
    }

    console.log('----- Fuzzy Search with Several Words -----');

    // Each word is matched on its own, so words can be far apart, in any order,
    // or split between the title and the URL ("Path Test" at /wombat-path)
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: false });
      const rows = {};
      for (const query of ['wombat test', 'test pat', 'womb  path', 'wombat zzzzzz']) {
        await setSearchQuery(driver, query);
        rows[query] = await getTabRowTitles(driver);
      }

      if (rows['wombat test'][0] === 'Path Test' &&
          rows['test pat'][0] === 'Path Test' &&
          rows['womb  path'][0] === 'Path Test' &&
          rows['wombat zzzzzz'].length === 0)
        results.pass('Fuzzy mode matches each word separately');
      else
        results.fail('Fuzzy mode matches each word separately', JSON.stringify(rows));

    } catch (e) {
      results.error('Fuzzy mode matches each word separately', e);
    }

    // Highlighting marks every word's match, in the title and the URL
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: true });
      await setSearchQuery(driver, 'pathh wombat');
      const row = await getFirstRowMarks(driver);

      // "pathh" is a typo, so it marks the longest range Fuse found in each field;
      // "wombat" appears as typed, so it marks that text in the URL
      if (row && row.title === 'Path Test' &&
          JSON.stringify(row.titleMarks) === '["Path"]' &&
          JSON.stringify(row.urlMarks) === '["wombat","path"]')
        results.pass('Fuzzy mode highlights every word');
      else
        results.fail('Fuzzy mode highlights every word', JSON.stringify(row));

    } catch (e) {
      results.error('Fuzzy mode highlights every word', e);
    }

    // Highlights show why each word matched, without the stray pieces Fuse marks
    const SKILLS = 'gsluthra/claude-skills-shared: My Claude Skills';
    for (const [query, expected, name] of [
      ['gsluthra', { titleMarks: ['gsluthra'], urlMarks: [] },
        'Fuzzy mode highlights only the exact text of a correctly typed word'],
      ['skills', { titleMarks: ['skills'], urlMarks: ['skills'] },
        'Fuzzy mode highlights only the first occurrence of a word'],
      ['gsluhtra', { titleMarks: ['gsluthra'], urlMarks: [] },
        'Fuzzy mode highlights only the longest match of a word with a typo'],
      ['skills gsluthra', { titleMarks: ['gsluthra', 'skills'], urlMarks: ['skills'] },
        'Fuzzy mode highlights each word of a multi-word search']
    ]) {
      try {
        await setSearchQuery(driver, query);
        const row = await getRowMarks(driver, SKILLS);

        if (row && JSON.stringify(row) === JSON.stringify(expected)) results.pass(name);
        else results.fail(name, JSON.stringify(row));

      } catch (e) {
        results.error(name, e);
      }
    }

    // A query of only spaces lists every tab, like an empty query
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: false });
      const all = (await getTabRowTitles(driver)).length;
      await setSearchQuery(driver, '   ');
      const spaces = (await getTabRowTitles(driver)).length;

      if (all > 10 && spaces === all) results.pass('A query of only spaces lists every tab');
      else results.fail('A query of only spaces lists every tab', JSON.stringify({ all, spaces }));

    } catch (e) {
      results.error('A query of only spaces lists every tab', e);
    }

    console.log('----- Fuzzy Search with One-Character Words -----');

    // A single character matches tabs with a word starting with it, in most-recently-used
    // order. "g" starts "Giraffe" but sits mid-word in "Jaguar", which must not match.
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: false });
      const all = await getTabRowTitles(driver);
      await setSearchQuery(driver, 'g');
      const rows = await getTabRowTitles(driver);
      const webSearch = await hasWebSearchRow(driver);
      const mruOrder = all.filter(title => rows.includes(title));

      if (rows.includes('Giraffe') && !rows.includes('Jaguar') && !webSearch &&
          JSON.stringify(rows) === JSON.stringify(mruOrder))
        results.pass('A single character matches word starts, in most-recently-used order');
      else
        results.fail('A single character matches word starts, in most-recently-used order',
          JSON.stringify({ rows, webSearch, mruOrder }));

    } catch (e) {
      results.error('A single character matches word starts, in most-recently-used order', e);
    }

    // A one-character word after a longer one narrows the results instead of hiding them.
    // "w" starts "wombat" in the URL path of "Path Test"; nothing there starts with "z".
    try {
      const rows = {};
      const webSearch = {};
      for (const query of ['path w', 'path z', 'q']) {
        await setSearchQuery(driver, query);
        rows[query] = await getTabRowTitles(driver);
        webSearch[query] = await hasWebSearchRow(driver);
      }

      if (JSON.stringify(rows['path w']) === '["Path Test"]' && !webSearch['path w'] &&
          rows['path z'].length === 0 && webSearch['path z'] &&
          rows['q'].length === 0 && webSearch['q'])
        results.pass('One-character words narrow the results, and no match offers web search');
      else
        results.fail('One-character words narrow the results, and no match offers web search',
          JSON.stringify({ rows, webSearch }));

    } catch (e) {
      results.error('One-character words narrow the results, and no match offers web search', e);
    }

    // Highlighting marks the matched character at the start of the word
    try {
      await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: true });
      await setSearchQuery(driver, 'path w');
      const row = await getFirstRowMarks(driver);

      if (row && row.title === 'Path Test' &&
          row.titleMarks.join('').toLowerCase().includes('path') &&
          row.urlMarks.includes('w'))
        results.pass('Highlighting marks a one-character word at the start of the word');
      else
        results.fail('Highlighting marks a one-character word at the start of the word', JSON.stringify(row));

    } catch (e) {
      results.error('Highlighting marks a one-character word at the start of the word', e);
    }

    // Back to the defaults for the tests that follow
    await loadPopupWithSettings(driver, popupUrl, { searchMode: 'fuzzy', highlightEnabled: false });

    console.log('----- Match Highlighting -----');

    // Highlighting on: a title match is marked in the title span
    try {
      await loadPopupWithHighlight(driver, popupUrl, true);
      await setSearchQuery(driver, 'eleph');

      const row = await getFirstRowMarks(driver);

      if (row && row.title === 'Elephant' && row.titleMarks.length > 0 &&
          row.titleMarks.join('').toLowerCase().includes('eleph'))
        results.pass('Highlighting marks title matches');
      else
        results.fail('Highlighting marks title matches', JSON.stringify(row));

    } catch (e) {
      results.error('Highlighting marks title matches', e);
    }

    // Highlighting on: a URL-only match is marked in the URL span
    try {
      await setSearchQuery(driver, '127.0.0.1');

      const row = await getFirstRowMarks(driver);

      if (row && row.urlMarks.length > 0 && row.titleMarks.length === 0)
        results.pass('Highlighting marks URL matches');
      else
        results.fail('Highlighting marks URL matches', JSON.stringify(row));

    } catch (e) {
      results.error('Highlighting marks URL matches', e);
    }

    // Highlighting off: no marks anywhere
    try {
      await loadPopupWithHighlight(driver, popupUrl, false);
      await setSearchQuery(driver, 'eleph');

      const row = await getFirstRowMarks(driver);

      if (row && row.title === 'Elephant' && row.totalMarks === 0)
        results.pass('No highlighting when setting is off');
      else
        results.fail('No highlighting when setting is off', JSON.stringify(row));

    } catch (e) {
      results.error('No highlighting when setting is off', e);
    }

    console.log('----- HTML in Tab Titles -----');

    // Page titles are controlled by web pages, so they must show as literal text.
    const HTML_TITLE = '<b>Zebra</b> & <img src=y> &amp;';

    try {
      await bridge.init();
      const tab = await bridge.createTab('http://127.0.0.1:8080/html-title');
      await bridge.waitForTabLoad(tab.id);
      await bridge.executeInTab(tab.id, `document.title = ${JSON.stringify(HTML_TITLE)}`);
      await sleep(300);
    } catch (e) {
      results.error('Create tab with HTML-like title', e);
    }

    // Checks the first result row for the literal title and for injected elements
    async function inspectHtmlTitleRow() {
      return driver.executeScript(() => {
        const li = document.querySelector('#results li');
        if (!li) return null;
        const titleSpan = li.querySelector('div > span');
        return {
          title: titleSpan ? titleSpan.textContent : '',
          boldCount: li.querySelectorAll('b').length,
          iconCount: li.querySelectorAll('img, .default-favicon').length,
          markCount: li.querySelectorAll('mark').length
        };
      });
    }

    for (const highlight of [false, true]) {
      const name = `HTML in title shows as text (highlighting ${highlight ? 'on' : 'off'})`;
      try {
        await loadPopupWithHighlight(driver, popupUrl, highlight);
        await setSearchQuery(driver, 'zebra');

        const row = await inspectHtmlTitleRow();
        const ok = row &&
          row.title === HTML_TITLE &&
          row.boldCount === 0 &&
          row.iconCount === 1 &&                      // only the favicon or the globe
          (highlight ? row.markCount > 0 : row.markCount === 0);

        if (ok) results.pass(name);
        else results.fail(name, JSON.stringify(row));

      } catch (e) {
        results.error(name, e);
      }
    }

    // A favicon URL can't break out of the src attribute.
    // Rendered directly, since a real tab's favicon URL can't be set reliably from a test.
    try {
      const evilIcon = 'https://example.invalid/icon.png" data-injected="1';

      const img = await driver.executeScript((iconUrl) => {
        renderResults([{
          type: 'tab',
          item: { id: -1, windowId: -1, title: 'Icon test', url: 'https://example.invalid/', favIconUrl: iconUrl },
          matches: []
        }]);
        const el = document.querySelector('#results li img');
        return el ? {
          src: el.getAttribute('src'),
          injected: el.hasAttribute('data-injected'),
          attrs: Array.from(el.attributes).map(a => a.name).sort()
        } : null;
      }, evilIcon);

      if (img && img.src === evilIcon && !img.injected)
        results.pass('Favicon URL stays inside the src attribute');
      else
        results.fail('Favicon URL stays inside the src attribute', JSON.stringify(img));

    } catch (e) {
      results.error('Favicon URL stays inside the src attribute', e);
    }

    // A tab without a favicon, or whose favicon fails to load, shows the grey globe, drawn as
    // inline SVG so it doesn't flicker when the list is redrawn. A tab with a working favicon
    // shows its own.
    try {
      const icons = await driver.executeScript(async () => {
        const good = browser.runtime.getURL('icons/icon-32.png');
        const missing = browser.runtime.getURL('icons/no-such-icon.png');
        renderResults([
          { type: 'tab', item: { id: -1, windowId: -1, title: 'No icon', url: 'about:blank' }, matches: [] },
          { type: 'tab', item: { id: -2, windowId: -1, title: 'Missing icon', url: 'about:blank', favIconUrl: missing }, matches: [] },
          { type: 'tab', item: { id: -3, windowId: -1, title: 'Good icon', url: 'about:blank', favIconUrl: good }, matches: [] }
        ]);
        await new Promise(r => setTimeout(r, 500));
        // The first element in each row after the selection box: the favicon or the globe
        const icons = [...document.querySelectorAll('#results li')].map(li => li.querySelector('img, .default-favicon'));
        return {
          srcs: icons.map(el => !el ? null : el.matches('.default-favicon') ? 'globe' : el.src === good ? 'own' : el.src),
          drawn: icons.map(el => !!el && el.getBoundingClientRect().width === 16 &&
            (el.tagName !== 'IMG' || (el.complete && el.naturalWidth > 0)))
        };
      });

      const name = 'A tab without a favicon, or whose favicon fails to load, shows a globe';
      if (icons.srcs.join(',') === 'globe,globe,own' && icons.drawn.every(Boolean)) results.pass(name);
      else results.fail(name, JSON.stringify(icons));
    } catch (e) {
      results.error('A tab without a favicon shows a globe', e);
    }

    // Reset the preference so later tests start from the default
    await loadPopupWithHighlight(driver, popupUrl, false);

    console.log('----- Keyboard Navigation -----');

    // Makes a test page the previously used tab: the page is brought to the front, then
    // the popup's own tab, and the popup is reloaded. Returns both tab ids.
    async function loadPopupAfterVisiting(pageUrl) {
      await driver.get(popupUrl);
      await sleep(1000);
      const ids = await driver.executeScript(async (pageUrl) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const self = await browser.tabs.getCurrent();
        const page = (await browser.tabs.query({ windowId: self.windowId })).find(t => t.url === pageUrl);
        await browser.tabs.update(page.id, { active: true });
        await wait(500);
        await browser.tabs.update(self.id, { active: true });
        await wait(500);
        return { self: self.id, page: page.id };
      }, pageUrl);
      await driver.navigate().refresh();
      await sleep(1500);
      return ids;
    }

    // With an empty search, the current tab is listed first and the previous tab is selected
    try {
      const ids = await loadPopupAfterVisiting('http://127.0.0.1:8080/3');
      const selfTitle = await driver.executeScript(async (id) => (await browser.tabs.get(id)).title, ids.self);
      const titles = await getTabRowTitles(driver);
      const selected = await getSelectedIndex(driver);

      const name = 'With an empty search, the current tab is first and the previously used tab is selected';
      if (titles[0] === selfTitle && titles[1] === 'Dolphin' && selected === 1) results.pass(name);
      else results.fail(name, JSON.stringify({ titles: titles.slice(0, 3), selfTitle, selected }));

    } catch (e) {
      results.error('Previously used tab is selected on load', e);
    }

    // Typing selects the first match, and clearing the search selects the previous tab again
    try {
      await setSearchQuery(driver, 'Alpaca');
      const typed = await getSelectedIndex(driver);
      await setSearchQuery(driver, '');
      const cleared = await getSelectedIndex(driver);

      const name = 'Typing selects the first match, and clearing the search selects the previous tab again';
      if (typed === 0 && cleared === 1) results.pass(name);
      else results.fail(name, JSON.stringify({ typed, cleared }));

    } catch (e) {
      results.error('Selection after typing and clearing the search', e);
    }

    // Enter straight after the popup opens switches to the previously used tab
    try {
      const ids = await loadPopupAfterVisiting('http://127.0.0.1:8080/4');
      await driver.executeScript(() => { window.close = () => {}; });
      await pressKey(driver, 'Enter');
      await sleep(500);
      const active = await driver.executeScript(async (selfId) => {
        const self = await browser.tabs.get(selfId);
        const [tab] = await browser.tabs.query({ active: true, windowId: self.windowId });
        await browser.tabs.update(selfId, { active: true });
        return tab.id;
      }, ids.self);
      await sleep(500);

      const name = 'Pressing Enter straight after the popup opens switches to the previously used tab';
      if (active === ids.page) results.pass(name);
      else results.fail(name, JSON.stringify({ active, ids }));

    } catch (e) {
      results.error('Enter switches to the previously used tab', e);
    }

    // With only one tab listed, that tab is selected. The popup is opened in a new window
    // of its own, with "Current window only", so it lists just its own tab.
    try {
      await driver.get(popupUrl);
      await sleep(1000);
      await driver.executeScript(() => browser.storage.local.set({ tabScope: 'currentWindow' }));
      const mainHandle = await driver.getWindowHandle();
      const before = await driver.getAllWindowHandles();
      await driver.executeScript((url) => browser.windows.create({ url }), popupUrl);
      await sleep(1500);
      const handle = (await driver.getAllWindowHandles()).find(h => !before.includes(h));
      await driver.switchTo().window(handle);
      await sleep(500);
      const rows = (await getTabRowTitles(driver)).length;
      const selected = await getSelectedIndex(driver);
      await driver.executeScript(() => browser.storage.local.remove('tabScope'));
      await driver.close();
      await driver.switchTo().window(mainHandle);

      const name = 'With only one tab listed, that tab is selected';
      if (rows === 1 && selected === 0) results.pass(name);
      else results.fail(name, JSON.stringify({ rows, selected }));

    } catch (e) {
      results.error('Selection with only one tab', e);
    }

    await driver.get(popupUrl);
    await sleep(1500);


    // Check that down arrow moves selection down and up arrow moves it back up. The
    // selection starts on the previously used tab, the second row.
    try {

      await pressKey(driver, 'ArrowDown');
      await sleep(200);

      const idx = await getSelectedIndex(driver);

      if (idx === 2) results.pass('Down arrow moves selection');
      else results.fail('Down arrow moves selection', idx);

    } catch (e) {
      results.error('Down arrow navigation', e);
    }

    try {

      await pressKey(driver, 'ArrowUp');
      await sleep(200);

      const idx = await getSelectedIndex(driver);

      if (idx === 1) results.pass('Up arrow moves selection');
      else results.fail('Up arrow moves selection', idx);

    } catch (e) {
      results.error('Up arrow navigation', e);
    }

    try {

      for (let i = 0; i < 12; i++) {
        await pressKey(driver, 'ArrowDown');
        await sleep(100);
      }

      const idx = await getSelectedIndex(driver);

      if (idx >= 10) results.pass('Arrow navigation beyond viewport');
      else results.fail('Arrow navigation beyond viewport', idx);

    } catch (e) {
      results.error('Arrow navigation beyond viewport', e);
    }

    //Check that selection remains visible (scrolls if needed) when navigating with arrow keys
    try {

      // Rows scroll smoothly, so wait for the last scroll to finish
      await sleep(500);
      const visible = await isSelectedVisible(driver);

      if (visible)
        results.pass('Selected item visible after scroll');
      else
        results.fail('Selected item visible after scroll');

    } catch (e) {
      results.error('Selected item visible after scroll', e);
    }

    console.log('----- Popup Height -----');

    // Opens the popup in a frame, whose height can be changed the way Firefox changes the
    // height of the real popup: to fit its content, up to 600px. Then runs `steps`, a function
    // that gets the frame and a function that fits it, and returns its result.
    async function inPopupFrame(steps) {
      await driver.get(popupUrl);
      await sleep(1000);
      return driver.executeScript(`
        return (async () => {
          const frame = document.createElement('iframe');
          frame.style.cssText = 'position: fixed; top: 0; left: 0; width: 536px; height: 600px; border: 0';
          frame.src = location.href;
          document.body.append(frame);
          await new Promise(r => frame.addEventListener('load', r, { once: true }));
          await new Promise(r => setTimeout(r, 1000));
          const fit = () => {
            const height = frame.contentDocument.body.getBoundingClientRect().height;
            frame.style.height = Math.min(600, Math.ceil(height)) + 'px';
          };
          return (${steps})(frame, fit);
        })();
      `);
    }

    // The full list comes back while the popup is still as short as the filtered list. This
    // used to scroll the page, which left the search box partly hidden.
    try {
      const state = await inPopupFrame(async (frame, fit) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const win = frame.contentWindow;
        const input = frame.contentDocument.getElementById('search');
        const search = (text) => {
          input.value = text;
          input.dispatchEvent(new win.Event('input', { bubbles: true }));
        };
        search('qqqqq');
        fit();
        await wait(200);
        const shortHeight = win.innerHeight;
        search('');
        await wait(600);
        const scrolledWhileShort = win.scrollY;
        fit();
        await wait(200);
        return { shortHeight, scrolledWhileShort, scrolled: win.scrollY, top: input.getBoundingClientRect().top };
      });

      if (state.shortHeight < 200 && state.scrolledWhileShort === 0 && state.scrolled === 0 && state.top > 0)
        results.pass('Clearing the search keeps the search box visible');
      else
        results.fail('Clearing the search keeps the search box visible', JSON.stringify(state));

    } catch (e) {
      results.error('Clearing the search keeps the search box visible', e);
    }

    try {
      const state = await inPopupFrame(async (frame) => {
        const win = frame.contentWindow;
        const doc = frame.contentDocument;
        const input = doc.getElementById('search');
        const list = doc.getElementById('results');
        // Rows wider than the list, as with a long title, add a horizontal scrollbar
        doc.styleSheets[0].insertRule('#results li { width: 900px; }', doc.styleSheets[0].cssRules.length);
        for (let i = 0; i < list.children.length; i++) {
          input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowDown' }));
        }
        await new Promise(r => setTimeout(r, 1000));
        return {
          listScrolls: list.scrollHeight > list.clientHeight,
          lastSelected: list.lastElementChild.classList.contains('selected'),
          rowBottom: list.lastElementChild.getBoundingClientRect().bottom,
          listBottom: list.getBoundingClientRect().top + list.clientHeight,
          contentHeight: doc.documentElement.scrollHeight,
          scrolled: win.scrollY
        };
      });

      if (state.listScrolls && state.lastSelected && state.rowBottom <= state.listBottom + 1 &&
          state.contentHeight <= 600 && state.scrolled === 0)
        results.pass('The last row can be reached without scrolling the page');
      else
        results.fail('The last row can be reached without scrolling the page', JSON.stringify(state));

    } catch (e) {
      results.error('The last row can be reached without scrolling the page', e);
    }

    // The first selected tab makes the selection bar appear, which moves the list down
    try {
      const state = await inPopupFrame(async (frame) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const win = frame.contentWindow;
        const doc = frame.contentDocument;
        const input = doc.getElementById('search');
        const list = doc.getElementById('results');
        const press = (key) => input.dispatchEvent(new win.KeyboardEvent('keydown', { key }));
        // Once the list has scrolled, the highlighted row is the lowest visible one
        for (let i = 0; i < list.children.length && list.scrollTop === 0; i++) {
          press('ArrowDown');
          await wait(300);
        }
        const scrolledFirst = list.scrollTop > 0;
        press('Tab');
        await wait(800);
        const row = list.querySelector('li.selected');
        const result = {
          scrolledFirst,
          barShown: !doc.getElementById('selectionBar').hidden,
          ticked: row.classList.contains('in-selection'),
          rowBottom: row.getBoundingClientRect().bottom,
          listBottom: list.getBoundingClientRect().top + list.clientHeight
        };
        press('Escape'); // clears the selection for the tests that follow
        await wait(200);
        return result;
      });

      if (state.scrolledFirst && state.barShown && state.ticked && state.rowBottom <= state.listBottom + 1)
        results.pass('Selecting the lowest visible row with Tab keeps it visible');
      else
        results.fail('Selecting the lowest visible row with Tab keeps it visible', JSON.stringify(state));

    } catch (e) {
      results.error('Selecting the lowest visible row with Tab keeps it visible', e);
    }

    console.log('----- Activating Search Results -----');

    // The popup page is an extension page, so it can read tabs with browser.tabs directly.
    // (Bridge calls only work while WebDriver is on a page where the bridge is injected.)
    async function getActiveTabTitle() {
      return driver.executeScript(async () => {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        return tab ? tab.title : null;
      });
    }

    // Runs a query in the popup, activates the first result, and returns the active tab's title.
    // window.close is stubbed because the popup is opened as a normal tab here,
    // and closing it would end the WebDriver session.
    async function activateFirstResult(query, activate) {
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();
      await driver.executeScript(() => { window.close = () => {}; });
      await setSearchQuery(driver, query);
      await activate();
      await sleep(500);
      return getActiveTabTitle();
    }

    try {
      const title = await activateFirstResult('giraffe', () => pressKey(driver, 'Enter'));

      if (title === 'Giraffe') results.pass('Enter switches to the matched tab');
      else results.fail('Enter switches to the matched tab', title);

    } catch (e) {
      results.error('Enter switches to the matched tab', e);
    }

    // "al" used to select "Sort tabs by URL" (keyword "alphabetical"), so Enter reordered tabs
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();
      const before = await getTabOrder(driver);
      const firstRow = await (async () => {
        await setSearchQuery(driver, 'al');
        return driver.executeScript(() => {
          const span = document.querySelector('#results li div > span');
          return span ? span.textContent : null;
        });
      })();

      const title = await activateFirstResult('al', () => pressKey(driver, 'Enter'));
      const after = await getTabOrder(driver);
      const orderSame = JSON.stringify(before) === JSON.stringify(after);

      if (firstRow && /al/i.test(firstRow) && title === firstRow && orderSame)
        results.pass('"al" + Enter switches to the matched tab without sorting');
      else
        results.fail('"al" + Enter switches to the matched tab without sorting',
          JSON.stringify({ firstRow, activated: title, orderSame }));

    } catch (e) {
      results.error('"al" + Enter switches to the matched tab without sorting', e);
    }

    try {
      const title = await activateFirstResult('dolphin', () =>
        driver.executeScript(() => document.querySelector('#results li').click()));

      if (title === 'Dolphin') results.pass('Click switches to the matched tab');
      else results.fail('Click switches to the matched tab', title);

    } catch (e) {
      results.error('Click switches to the matched tab', e);
    }

    console.log('----- Sorting with Pinned Tabs -----');

    // Opens a new window with the given tabs, pins some of them, sorts that window with
    // sortWindow() from tab-actions.js, and returns the result. Also reports whether the
    // popup's own window kept its tab order.
    async function sortInNewWindow(specs, comparatorName) {
      await driver.get(popupUrl);
      await sleep(1500);
      return driver.executeScript(async (specs, comparatorName) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const mainBefore = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);

        const win = await browser.windows.create({ url: specs.map(s => s.url) });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === specs.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }

        const created = await browser.tabs.query({ windowId: win.id });
        for (let i = 0; i < specs.length; i++) {
          if (specs[i].pinned) await browser.tabs.update(created[i].id, { pinned: true });
        }

        await sortWindow(window[comparatorName], win.id);

        const after = (await browser.tabs.query({ windowId: win.id }))
          .map(t => ({ title: t.title, host: new URL(t.url).hostname, pinned: t.pinned }));
        const mainAfter = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);
        await browser.windows.remove(win.id);

        return { after, mainUnchanged: JSON.stringify(mainBefore) === JSON.stringify(mainAfter) };
      }, specs, comparatorName);
    }

    const page = (name, pinned = false) => ({ url: `http://127.0.0.1:8080/${name}`, pinned });

    const sortCases = [
      {
        name: 'Sort by title keeps pinned tabs first and sorts each group',
        specs: [page('z-pin-b', true), page('z-pin-a', true), page('charlie'), page('alpha'), page('bravo')],
        comparator: 'byTitle',
        expected: r => r.map(t => `${t.title}${t.pinned ? '*' : ''}`).join(',') ===
          'z-pin-a*,z-pin-b*,alpha,bravo,charlie'
      },
      {
        name: 'Sort by domain keeps pinned tabs first and sorts each group',
        specs: [
          { url: 'http://localhost:8080/d1', pinned: true },
          { url: 'http://127.0.0.1:8080/d2', pinned: true },
          { url: 'http://localhost:8080/d3', pinned: false },
          { url: 'http://127.0.0.1:8080/d4', pinned: false }
        ],
        comparator: 'byDomain',
        expected: r => r.map(t => `${t.host}${t.pinned ? '*' : ''}`).join(',') ===
          '127.0.0.1*,localhost*,127.0.0.1,localhost'
      },
      {
        name: 'Sort works with no pinned tabs',
        specs: [page('charlie'), page('alpha'), page('bravo')],
        comparator: 'byTitle',
        expected: r => r.map(t => `${t.title}${t.pinned ? '*' : ''}`).join(',') === 'alpha,bravo,charlie'
      },
      {
        name: 'Sort works when every tab is pinned',
        specs: [page('charlie', true), page('alpha', true), page('bravo', true)],
        comparator: 'byTitle',
        expected: r => r.map(t => `${t.title}${t.pinned ? '*' : ''}`).join(',') === 'alpha*,bravo*,charlie*'
      }
    ];

    for (const c of sortCases) {
      try {
        const result = await sortInNewWindow(c.specs, c.comparator);

        if (c.expected(result.after) && result.mainUnchanged) results.pass(c.name);
        else results.fail(c.name, JSON.stringify(result));

      } catch (e) {
        results.error(c.name, e);
      }
    }

    console.log('----- Tab Order Across Windows -----');

    // Firefox reports the current time as lastAccessed for the selected tab of every
    // window, so the popup orders tabs by the times the background script records.
    // This uses two windows: A (the popup's own tab, P) and a new window B.
    //   1. B opens with b1 and b2, then b2 is selected (so b1 was seen before b2)
    //   2. A gets focus, and a tab "bg" is opened there without selecting it
    //   3. a1 is opened and selected in A, then P is selected again
    // With nothing typed, the popup should list P, then a1, bg, b2, b1. "bg" is never
    // selected, so it has no recorded time and is placed by Firefox's lastAccessed.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const ids = await driver.executeScript(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const url = (name) => `http://127.0.0.1:8080/${name}`;
        const self = await browser.tabs.getCurrent();

        const winB = await browser.windows.create({ url: [url('order-b1'), url('order-b2')] });
        await wait(1000);
        const [b1, b2] = await browser.tabs.query({ windowId: winB.id });
        await browser.tabs.update(b2.id, { active: true });
        await wait(300);

        await browser.windows.update(self.windowId, { focused: true });
        await wait(300);
        const bg = await browser.tabs.create({ windowId: self.windowId, url: url('order-bg'), active: false });
        await wait(300);
        const a1 = await browser.tabs.create({ windowId: self.windowId, url: url('order-a1'), active: true });
        await wait(1000);
        await browser.tabs.update(self.id, { active: true });
        await wait(300);

        const selfTitle = (await browser.tabs.get(self.id)).title;
        return { winB: winB.id, a1: a1.id, bg: bg.id, selfTitle };
      });

      await driver.navigate().refresh();
      await sleep(1500);
      const titles = await getTabRowTitles(driver);
      await driver.executeScript(async (ids) => {
        await browser.windows.remove(ids.winB);
        await browser.tabs.remove([ids.a1, ids.bg]);
      }, ids);

      const got = titles.filter(t => t.startsWith('order-')).map(t => t.slice('order-'.length)).join(',');
      const name = 'With several windows open, the current tab comes first and the rest are in the order they were used';
      if (got === 'a1,bg,b2,b1' && titles[0] === ids.selfTitle) results.pass(name);
      else results.fail(name, `got ${got}, first row is "${titles[0]}"`);

    } catch (e) {
      results.error('Tab order across windows', e);
    }

    // Tabs to show setting in the popup. A new window holds "scope-other". The popup's
    // own window gets "scope-here". With no setting (the default) and with "all", both
    // are listed. With "currentWindow", only "scope-here" is listed and found by search.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const ids = await driver.executeScript(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const url = (name) => `http://127.0.0.1:8080/${name}`;
        const self = await browser.tabs.getCurrent();
        const other = await browser.windows.create({ url: url('scope-other') });
        await wait(1000);
        await browser.windows.update(self.windowId, { focused: true });
        const here = await browser.tabs.create({ windowId: self.windowId, url: url('scope-here'), active: false });
        await wait(1000);
        return { other: other.id, here: here.id };
      });

      const scopeTitles = async (settings) => {
        await driver.executeScript(() => browser.storage.local.remove('tabScope'));
        await loadPopupWithSettings(driver, popupUrl, settings);
        const listed = (await getTabRowTitles(driver)).filter(t => t.startsWith('scope-')).sort().join(',');
        await setSearchQuery(driver, 'scope');
        const found = (await getTabRowTitles(driver)).filter(t => t.startsWith('scope-')).sort().join(',');
        return { listed, found };
      };

      const byDefault = await scopeTitles({});
      const all = await scopeTitles({ tabScope: 'all' });
      const current = await scopeTitles({ tabScope: 'currentWindow' });

      await driver.executeScript(async (ids) => {
        await browser.storage.local.remove('tabScope');
        await browser.windows.remove(ids.other);
        await browser.tabs.remove(ids.here);
      }, ids);

      const both = 'scope-here,scope-other';
      const checks = [
        ['By default the popup lists and searches tabs from every window', byDefault, both],
        ['With "All windows" the popup lists and searches tabs from every window', all, both],
        ['With "Current window only" the popup lists and searches only the current window\'s tabs', current, 'scope-here'],
      ];
      for (const [name, got, want] of checks) {
        if (got.listed === want && got.found === want) results.pass(name);
        else results.fail(name, JSON.stringify(got));
      }

    } catch (e) {
      results.error('Tabs to show setting in the popup', e);
    }

    // "Sort tabs by last accessed" uses the same times. In a new window, tabs t1, t2, t3
    // are selected in the order t2, t3, t1, so sorting should give t1, t3, t2.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const sorted = await driver.executeScript(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const url = (name) => `http://127.0.0.1:8080/${name}`;
        const win = await browser.windows.create({ url: [url('t1'), url('t2'), url('t3')] });
        await wait(1000);
        const [t1, t2, t3] = await browser.tabs.query({ windowId: win.id });
        for (const tab of [t2, t3, t1]) {
          await wait(200);
          await browser.tabs.update(tab.id, { active: true });
        }
        await wait(300);

        await sortWindow(byLastUsed, win.id);
        const after = (await browser.tabs.query({ windowId: win.id })).map(t => new URL(t.url).pathname.slice(1));
        await browser.windows.remove(win.id);
        return after.join(',');
      });

      const name = 'Sort by last accessed puts the most recently used tabs first';
      if (sorted === 't1,t3,t2') results.pass(name);
      else results.fail(name, sorted);

    } catch (e) {
      results.error('Sort by last accessed puts the most recently used tabs first', e);
    }

    console.log('----- Copying -----');

    // Runs a copy command with real key presses, so the popup gets the user activation it
    // needs to write to the clipboard, then pastes into a text box to read the clipboard.
    // Returns the status row text, whether the popup closed, the pasted text, and the
    // current tab's title and URL.
    async function runCopyCommand(query) {
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();
      await driver.executeScript(() => { window.__closed = false; window.close = () => { window.__closed = true; }; });

      const search = await driver.findElement(By.id('search'));
      await search.sendKeys(query);
      await sleep(300);
      await search.sendKeys(Key.ENTER);
      await sleep(300);

      const status = await driver.executeScript(() => {
        const items = document.querySelectorAll('#results li');
        return items.length === 1 && items[0].classList.contains('status') ? items[0].textContent : null;
      });
      const closedEarly = await driver.executeScript(() => window.__closed);
      await sleep(1000);
      const closed = await driver.executeScript(() => window.__closed);

      await driver.executeScript(() => {
        const box = document.createElement('textarea');
        box.id = 'pasteBox';
        document.body.appendChild(box);
        box.focus();
      });
      await driver.findElement(By.id('pasteBox')).sendKeys(Key.chord(IS_MAC ? Key.COMMAND : Key.CONTROL, 'v'));
      await sleep(300);

      const info = await driver.executeScript(async () => {
        const self = await browser.tabs.getCurrent();
        return { pasted: document.getElementById('pasteBox').value, title: self.title, url: self.url };
      });
      return { status, closedEarly, closed, ...info };
    }

    for (const [query, expected] of [
      ['>copy url', (r) => r.url],
      ['>copy title', (r) => `${r.title}\n${r.url}`],
      ['>md', (r) => `[${r.title}](${r.url})`]
    ]) {
      const name = `"${query}" + Enter copies the current tab and shows "Copied"`;
      try {
        const r = await runCopyCommand(query);

        if (r.status === '✓ Copied' && !r.closedEarly && r.closed && r.url && r.pasted === expected(r))
          results.pass(name);
        else
          results.fail(name, JSON.stringify(r));

      } catch (e) {
        results.error(name, e);
      }
    }

    // The Markdown link escapes the characters that would break it
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const links = await driver.executeScript(() => [
        markdownLink({ title: '[WIP] Fix\nthe  bug', url: 'https://example.com/a' }),
        markdownLink({ title: 'Python', url: 'https://en.wikipedia.org/wiki/Python_(programming_language)' }),
        markdownLink({ title: 'C:\\temp', url: 'https://example.com/a b' }),
        markdownLink({ title: '', url: 'https://example.com/untitled' })
      ]);
      const expected = [
        '[\\[WIP\\] Fix the bug](https://example.com/a)',
        '[Python](https://en.wikipedia.org/wiki/Python_%28programming_language%29)',
        '[C:\\\\temp](https://example.com/a%20b)',
        '[https://example.com/untitled](https://example.com/untitled)'
      ];

      if (JSON.stringify(links) === JSON.stringify(expected))
        results.pass('Markdown link escapes brackets, parentheses and line breaks');
      else
        results.fail('Markdown link escapes brackets, parentheses and line breaks', JSON.stringify(links));

    } catch (e) {
      results.error('Markdown link escapes brackets, parentheses and line breaks', e);
    }

    // If the clipboard write fails, the popup says so instead of "Copied"
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(() => {
        window.close = () => {};
        navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
      });
      await setSearchQuery(driver, '>copy url');
      await pressKey(driver, 'Enter');
      await sleep(300);

      const status = await driver.executeScript(() => {
        const li = document.querySelector('#results li.status');
        return li ? li.textContent : null;
      });

      if (status === "Couldn't copy to the clipboard")
        results.pass('A failed copy shows "Couldn\'t copy to the clipboard"');
      else
        results.fail('A failed copy shows "Couldn\'t copy to the clipboard"', status);

    } catch (e) {
      results.error('A failed copy shows "Couldn\'t copy to the clipboard"', e);
    }

    console.log('----- Search This Page on Hacker News -----');

    // discussionSearchUrl() cleans the page URL and builds the Algolia search, or returns
    // null for pages that aren't http or https. No test loads Hacker News or Algolia.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const cases = [
        ['https://www.paulgraham.com/greatwork.html', 'paulgraham.com/greatwork.html'],
        ['http://paulgraham.com/greatwork.html', 'paulgraham.com/greatwork.html'],
        ['https://WWW.example.com/a', 'example.com/a'],
        ['https://www2.example.com/a', 'www2.example.com/a'],
        ['https://www.example.com/post?utm_source=x&id=7#comments', 'example.com/post?id=7'],
        ['https://example.com/a#intro', 'example.com/a'],
        ['https://example.com/a?utm_medium=m&UTM_CAMPAIGN=c&utm_content=z', 'example.com/a'],
        ...['fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid', 'igshid', '_hsenc',
          '_hsmi', 'ref', 'source', 't', 'list', 'index']
          .map(p => [`https://example.com/a?${p}=1&keep=2`, 'example.com/a?keep=2']),
        ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42&list=PL1', 'youtube.com/watch?v=dQw4w9WgXcQ'],
        ['https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&pp=abc', 'youtube.com/watch?v=dQw4w9WgXcQ'],
        ['https://play.google.com/store/apps/details?id=org.mozilla.firefox&hl=en', 'play.google.com/store/apps/details?id=org.mozilla.firefox&hl=en'],
        ['https://danluu.com/', 'danluu.com/'],
        ['https://example.com:8443/a?', 'example.com:8443/a']
      ];
      const nullUrls = ['about:blank', 'about:addons', 'file:///Users/me/notes.html',
        'moz-extension://abc/popup/popup.html', 'view-source:https://example.com/', 'ftp://example.com/a', '', undefined];

      const got = await driver.executeScript((urls, nulls) => ({
        built: urls.map(u => discussionSearchUrl(u)),
        nulls: nulls.map(u => discussionSearchUrl(u))
      }), cases.map(c => c[0]), nullUrls);

      const expected = cases.map(c => 'https://hn.algolia.com/?query=' + encodeURIComponent(c[1]) +
        '&type=story&dateRange=all&restrictSearchableAttributes=url');
      const wrong = cases
        .map((c, i) => ({ url: c[0], got: got.built[i], want: expected[i] }))
        .filter(r => r.got !== r.want);

      if (wrong.length === 0 && got.nulls.every(v => v === null))
        results.pass('discussionSearchUrl() cleans the URL and returns null for non-http pages');
      else
        results.fail('discussionSearchUrl() cleans the URL and returns null for non-http pages',
          JSON.stringify({ wrong, nulls: got.nulls }));

    } catch (e) {
      results.error('discussionSearchUrl() cleans the URL and returns null for non-http pages', e);
    }

    // The popup is opened as a tab here, so the current tab is the moz-extension: popup
    // page, which can't be searched for. The command is still found, greyed out with the
    // reason, and no row is selected.
    for (const query of ['>hn', '>hacker', '>news']) {
      const name = `"${query}" on a moz-extension: page shows the command greyed out with the reason`;
      try {
        await loadPopupOver('self');
        await setSearchQuery(driver, query);
        const rows = await driver.executeScript(() =>
          Array.from(document.querySelectorAll('#results li')).map(li => ({
            title: li.querySelector('.command-title')?.textContent,
            reason: li.querySelector('.command-reason')?.textContent,
            unavailable: li.classList.contains('unavailable'),
            selected: li.classList.contains('selected')
          })));

        if (rows.length === 1 && rows[0].title === 'Search this page on Hacker News' &&
            rows[0].reason === 'Only works on web pages' && rows[0].unavailable && !rows[0].selected)
          results.pass(name);
        else
          results.fail(name, JSON.stringify(rows));

      } catch (e) {
        results.error(name, e);
      }
    }

    // On such a page, Enter, the arrow keys and a click can't select or run the
    // greyed-out command
    try {
      await loadPopupOver('self');
      await driver.executeScript(() => {
        window.__hnRuns = 0;
        window.openDiscussionSearch = () => { window.__hnRuns++; };
        window.__closed = false;
        window.close = () => { window.__closed = true; };
      });
      await setSearchQuery(driver, '>hn');
      await driver.findElement(By.id('search')).sendKeys(Key.ENTER);
      await pressKey(driver, 'ArrowDown');
      await pressKey(driver, 'ArrowUp');
      const selected = await getSelectedIndex(driver);
      await driver.executeScript(() => document.querySelector('#results li.unavailable').click());
      await sleep(300);
      const r = await driver.executeScript(() => ({ runs: window.__hnRuns, closed: window.__closed }));

      const name = 'The greyed-out Hacker News command can\'t be selected or run';
      if (r.runs === 0 && !r.closed && selected === -1) results.pass(name);
      else results.fail(name, JSON.stringify({ ...r, selected }));

    } catch (e) {
      results.error('The greyed-out Hacker News command can\'t be selected or run', e);
    }

    // In the full list on such a page, the command is listed greyed out in its place and
    // the arrow keys skip over it
    try {
      await loadPopupOver('self');
      await setSearchQuery(driver, '>');
      const rows = await driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li.command')).map(li => ({
          title: li.querySelector('.command-title').textContent,
          unavailable: li.classList.contains('unavailable')
        })));
      const titles = rows.map(r => r.title);
      const greyed = rows.filter(r => r.unavailable).map(r => r.title);

      // The arrow keys skip greyed-out rows, so count only the ones that can be selected
      const before = titles.indexOf('Copy page details as Markdown');
      const steps = before - greyed.filter(t => titles.indexOf(t) < before).length;
      for (let i = 0; i < steps; i++) await pressKey(driver, 'ArrowDown');
      const startTitle = await driver.executeScript(() =>
        document.querySelector('#results li.selected .command-title')?.textContent);
      await pressKey(driver, 'ArrowDown');
      const down = await driver.executeScript(() =>
        document.querySelector('#results li.selected .command-title')?.textContent);
      await pressKey(driver, 'ArrowUp');
      const up = await driver.executeScript(() =>
        document.querySelector('#results li.selected .command-title')?.textContent);

      const name = 'On a page that can\'t be searched for, ">" lists the Hacker News command greyed out and the arrow keys skip it';
      if (JSON.stringify(titles) === JSON.stringify(ALL_COMMANDS) &&
          // Only one window is open here, so "Merge all windows" is greyed out too
          JSON.stringify(greyed) === JSON.stringify(['Merge all windows into this one', 'Search this page on Hacker News']) &&
          startTitle === 'Copy page details as Markdown' && down === 'Open settings' &&
          up === 'Copy page details as Markdown')
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ titles, greyed, startTitle, down, up }));

    } catch (e) {
      results.error('On a page that can\'t be searched for, ">" lists the Hacker News command greyed out', e);
    }

    // With the setting off, the command is hidden on such a page too
    try {
      await driver.executeScript(() => browser.storage.local.set({ hnSearchEnabled: false }));
      await loadPopupOver('self');
      await setSearchQuery(driver, '>hn');
      const onlyNoCommands = await driver.executeScript(() => {
        const items = document.querySelectorAll('#results li');
        return items.length === 1 && items[0].classList.contains('no-commands');
      });
      await driver.executeScript(() => browser.storage.local.remove('hnSearchEnabled'));

      const name = 'With the setting off, the Hacker News command is hidden on a page that can\'t be searched for';
      if (onlyNoCommands) results.pass(name);
      else results.fail(name, 'the command was listed');

    } catch (e) {
      results.error('With the setting off, the Hacker News command is hidden on a page that can\'t be searched for', e);
    }

    // Returns the command titles shown for `query`
    async function commandTitlesFor(query) {
      await setSearchQuery(driver, query);
      return driver.executeScript(() =>
        [...document.querySelectorAll('#results li.command .command-title')].map(el => el.textContent));
    }

    const HN_TITLE = 'Search this page on Hacker News';

    // Over an http page, the command is found by each keyword, isn't greyed out, and
    // sits after the copy commands and before "Open settings"
    try {
      await loadPopupOver('page');
      const found = {};
      for (const q of ['>hn', '>hacker', '>news']) found[q] = await commandTitlesFor(q);
      const all = await commandTitlesFor('>');
      const i = all.indexOf(HN_TITLE);
      const greyed = await driver.executeScript((title) =>
        [...document.querySelectorAll('#results li.unavailable .command-title')]
          .filter(el => el.textContent === title).length, HN_TITLE);

      if (Object.values(found).every(list => list.includes(HN_TITLE)) && greyed === 0 &&
          i > 0 && all[i - 1] === 'Copy page details as Markdown' && all[i + 1] === 'Open settings')
        results.pass('Over an http page, ">hn", ">hacker" and ">news" find the command, listed before "Open settings"');
      else
        results.fail('Over an http page, ">hn", ">hacker" and ">news" find the command, listed before "Open settings"',
          JSON.stringify({ found, all }));

    } catch (e) {
      results.error('Over an http page, ">hn", ">hacker" and ">news" find the command, listed before "Open settings"', e);
    }

    // The setting hides the command. hnSearchUnavailable() is checked directly too: it
    // gives a reason only for pages that aren't http or https.
    try {
      const direct = await driver.executeScript(() => [
        hnSearchUnavailable({ id: 1, index: 0, url: 'https://example.com/post' }),
        hnSearchUnavailable({ id: 1, index: 0, url: 'http://example.com/post' }),
        hnSearchUnavailable({ id: 1, index: 0, url: 'about:blank' }),
        hnSearchUnavailable(null)
      ]);

      await driver.executeScript(() => browser.storage.local.set({ hnSearchEnabled: false }));
      await loadPopupOver('page');
      const whenOff = await commandTitlesFor('>hn');

      await driver.executeScript(() => browser.storage.local.set({ hnSearchEnabled: true }));
      await loadPopupOver('page');
      const whenOn = await commandTitlesFor('>hn');

      await driver.executeScript(() => browser.storage.local.remove('hnSearchEnabled'));

      if (JSON.stringify(direct) === JSON.stringify([null, null, 'Only works on web pages', 'Only works on web pages']) &&
          !whenOff.includes(HN_TITLE) && whenOn.includes(HN_TITLE))
        results.pass('Turning off the Hacker News setting hides the command');
      else
        results.fail('Turning off the Hacker News setting hides the command', JSON.stringify({ direct, whenOff, whenOn }));

    } catch (e) {
      results.error('Turning off the Hacker News setting hides the command', e);
    }

    // Gives or withdraws the "browsingActivity" data consent from the extension page
    // that is open. Firefox only accepts a consent request during real user input, so a
    // key is typed into a box whose handler makes the request. The prompt is accepted
    // automatically because of the preference set when the browser started.
    async function setDataConsent(granted) {
      if (!granted) {
        await driver.executeScript(() => browser.permissions.remove({ data_collection: ['browsingActivity'] }));
        return;
      }
      await driver.executeScript(() => {
        const box = document.createElement('input');
        box.id = 'consentBox';
        box.addEventListener('keydown', () => {
          browser.permissions.request({ data_collection: ['browsingActivity'] });
        }, { once: true });
        document.body.appendChild(box);
      });
      await driver.findElement(By.id('consentBox')).sendKeys('a');
      await sleep(500);
      await driver.executeScript(() => document.getElementById('consentBox').remove());
    }

    const hasDataConsent = () => driver.executeScript(() =>
      browser.permissions.contains({ data_collection: ['browsingActivity'] }));

    // Replaces browser.tabs.create in the background script with a stub that records
    // its arguments, so a search opened from there doesn't load anything
    async function stubBackgroundTabsCreate() {
      await driver.executeScript(async () => {
        const bg = await browser.runtime.getBackgroundPage();
        bg.__created = [];
        bg.browser.tabs.create = async (props) => { bg.__created.push(props); return { id: -1 }; };
      });
    }

    const backgroundCreated = () => driver.executeScript(async () =>
      (await browser.runtime.getBackgroundPage()).__created);

    // Runs the Hacker News command with a real Enter key press, after stubbing the
    // popup's browser.tabs.create. Returns the current tab and the popup's create calls.
    async function runHnCommand() {
      const page = await driver.executeScript(async () => {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        window.__created = [];
        browser.tabs.create = async (props) => { window.__created.push(props); return { id: -1 }; };
        window.close = () => {};
        return { id: tab.id, index: tab.index, url: tab.url };
      });
      await setSearchQuery(driver, '>hacker news');
      await driver.findElement(By.id('search')).sendKeys(Key.ENTER);
      await sleep(1000);
      const popupCreated = await driver.executeScript(() => window.__created);
      return { page, popupCreated };
    }

    const expectedSearchTab = (page) => ({
      url: 'https://hn.algolia.com/?query=' + encodeURIComponent(page.url.replace(/^http:\/\//, '')) +
        '&type=story&dateRange=all&restrictSearchableAttributes=url',
      index: page.index + 1,
      active: true,
      openerTabId: page.id
    });

    const sameProps = (a, b) => !!a && Object.keys(b).length === Object.keys(a).length &&
      Object.keys(b).every(k => a[k] === b[k]);

    // Without consent, running the command asks Firefox for it, and the background
    // script opens the search once it is given
    try {
      await loadPopupOver('page');
      await setDataConsent(false);
      await loadPopupOver('page');
      await stubBackgroundTabsCreate();
      const { page, popupCreated } = await runHnCommand();
      const bgCreated = await backgroundCreated();
      const consent = await hasDataConsent();

      if (consent === true && popupCreated.length === 0 && bgCreated.length === 1 &&
          sameProps(bgCreated[0], expectedSearchTab(page)))
        results.pass('Without consent, the Hacker News command asks for it and opens the search once given');
      else
        results.fail('Without consent, the Hacker News command asks for it and opens the search once given',
          JSON.stringify({ consent, popupCreated, bgCreated, want: expectedSearchTab(page) }));

    } catch (e) {
      results.error('Without consent, the Hacker News command asks for it and opens the search once given', e);
    }

    // If consent is refused, nothing opens and the background script forgets the search
    try {
      await setDataConsent(false);
      await loadPopupOver('page');
      await stubBackgroundTabsCreate();
      await driver.executeScript(() => {
        window.__requests = 0;
        browser.permissions.request = async () => { window.__requests++; return false; };
      });
      const { popupCreated } = await runHnCommand();
      const r = await driver.executeScript(async () => {
        const bg = await browser.runtime.getBackgroundPage();
        return { requests: window.__requests, pending: bg.takePendingSearch(), bgCreated: bg.__created };
      });
      const consent = await hasDataConsent();

      if (r.requests === 1 && r.pending === null && r.bgCreated.length === 0 &&
          popupCreated.length === 0 && consent === false)
        results.pass('If consent is refused, the Hacker News command opens nothing');
      else
        results.fail('If consent is refused, the Hacker News command opens nothing', JSON.stringify({ ...r, popupCreated, consent }));

    } catch (e) {
      results.error('If consent is refused, the Hacker News command opens nothing', e);
    }

    // A search waiting for consent is dropped after a minute
    try {
      const r = await driver.executeScript(async () => {
        const bg = await browser.runtime.getBackgroundPage();
        const props = { url: 'https://hn.algolia.com/?query=x', index: 1, active: true, openerTabId: 1 };
        await browser.runtime.sendMessage({ type: 'openAfterConsent', props });
        const late = bg.takePendingSearch(Date.now() + 61 * 1000);
        await browser.runtime.sendMessage({ type: 'openAfterConsent', props });
        const inTime = bg.takePendingSearch(Date.now() + 30 * 1000);
        const again = bg.takePendingSearch();
        return { late, inTime: inTime && inTime.url, again };
      });

      if (r.late === null && r.inTime === 'https://hn.algolia.com/?query=x' && r.again === null)
        results.pass('A Hacker News search waiting for consent is dropped after a minute');
      else
        results.fail('A Hacker News search waiting for consent is dropped after a minute', JSON.stringify(r));

    } catch (e) {
      results.error('A Hacker News search waiting for consent is dropped after a minute', e);
    }

    // The settings page explains the consent and shows whether it was given
    try {
      await driver.get(optionsUrl);
      await sleep(1000);
      await setDataConsent(false);
      await sleep(300);
      const statusText = () => driver.executeScript(() => {
        const el = document.getElementById('hnConsentStatus');
        return el.hidden ? null : el.textContent;
      });
      const before = await statusText();
      await setDataConsent(true);
      await sleep(300);
      const after = await statusText();

      if (before && before.includes('ask for your permission the first time') &&
          after && after.includes('You have allowed'))
        results.pass('The settings page explains the Hacker News consent and shows whether it was given');
      else
        results.fail('The settings page explains the Hacker News consent and shows whether it was given', JSON.stringify({ before, after }));

    } catch (e) {
      results.error('The settings page explains the Hacker News consent and shows whether it was given', e);
    }

    // With consent, running the command opens one new active tab after the current tab,
    // opened by it. browser.tabs.create is replaced with a stub, so nothing is loaded.
    try {
      await loadPopupOver('page');
      await setDataConsent(true);
      await loadPopupOver('page');
      await stubBackgroundTabsCreate();
      const { page, popupCreated } = await runHnCommand();
      const bgCreated = await backgroundCreated();

      // The test pages are served from http://127.0.0.1:8080/, with no parameters or fragment
      if (page.url.startsWith('http://127.0.0.1:8080/') && popupCreated.length === 1 &&
          sameProps(popupCreated[0], expectedSearchTab(page)) && bgCreated.length === 0)
        results.pass('Running the Hacker News command opens the search in one active tab after the current tab');
      else
        results.fail('Running the Hacker News command opens the search in one active tab after the current tab',
          JSON.stringify({ page, popupCreated, bgCreated, want: expectedSearchTab(page) }));

    } catch (e) {
      results.error('Running the Hacker News command opens the search in one active tab after the current tab', e);
    }

    console.log('----- Pop Out and Full Screen -----');

    // Opens a new window with the given tabs, pins some, activates the tab at `active`,
    // then runs popOutCurrentTab() from tab-actions.js on it. Returns the titles left in that
    // window, the windows that were created, and their tabs.
    async function popOutInNewWindow(specs, active) {
      await driver.get(popupUrl);
      await sleep(1500);
      return driver.executeScript(async (specs, active) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const win = await browser.windows.create({ url: specs.map(s => s.url) });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === specs.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }
        const created = await browser.tabs.query({ windowId: win.id });
        for (let i = 0; i < specs.length; i++) {
          if (specs[i].pinned) await browser.tabs.update(created[i].id, { pinned: true });
        }
        await browser.tabs.update(created[active].id, { active: true });
        await wait(100);

        const windowsBefore = (await browser.windows.getAll()).map(w => w.id);
        await popOutCurrentTab(win.id);
        await wait(500);

        const newWindows = (await browser.windows.getAll({ populate: true }))
          .filter(w => !windowsBefore.includes(w.id))
          .map(w => ({ id: w.id, focused: w.focused, tabs: w.tabs.map(t => ({ title: t.title, active: t.active })) }));
        const left = (await browser.tabs.query({ windowId: win.id })).map(t => t.title);

        for (const w of newWindows) await browser.windows.remove(w.id);
        await browser.windows.remove(win.id);
        return { left, newWindows };
      }, specs, active);
    }

    try {
      const r = await popOutInNewWindow([page('a'), page('b'), page('c')], 1);
      const w = r.newWindows[0];

      if (r.left.join(',') === 'a,c' && r.newWindows.length === 1 && w.focused &&
          w.tabs.length === 1 && w.tabs[0].title === 'b' && w.tabs[0].active)
        results.pass('Pop out moves only the current tab into a new, focused window');
      else
        results.fail('Pop out moves only the current tab into a new, focused window', JSON.stringify(r));

    } catch (e) {
      results.error('Pop out moves only the current tab into a new, focused window', e);
    }

    for (const [name, specs, active, left] of [
      ['Pop out does nothing when the current tab is pinned', [page('a', true), page('b')], 0, 'a,b'],
      ['Pop out does nothing when the current tab is the only tab', [page('a')], 0, 'a']
    ]) {
      try {
        const r = await popOutInNewWindow(specs, active);

        if (r.left.join(',') === left && r.newWindows.length === 0) results.pass(name);
        else results.fail(name, JSON.stringify(r));

      } catch (e) {
        results.error(name, e);
      }
    }

    // Goes through the real command in the popup's own window: ">full" + Enter enters
    // full screen, the reopened popup offers "Exit full screen", and running that puts
    // the window back in the state it had before.
    try {
      const windowState = () => driver.executeScript(async () => (await browser.windows.getCurrent()).state);
      const runFull = async () => {
        await driver.get(popupUrl);
        await sleep(1500);
        await refocusPopupTab();
        await driver.executeScript(() => { window.close = () => {}; });
        await setSearchQuery(driver, '>full');
        const rows = await getCommandRows();
        await pressKey(driver, 'Enter');
        await sleep(1500);
        return rows.titles;
      };

      await driver.get(popupUrl);
      await sleep(1000);
      const before = await windowState();
      const firstTitles = await runFull();
      const during = await windowState();
      const secondTitles = await runFull();
      const after = await windowState();

      if (before !== 'fullscreen' && during === 'fullscreen' && after === before &&
          firstTitles.join() === 'View current tab in full screen' &&
          secondTitles.join() === 'Exit full screen')
        results.pass('">full" enters full screen, and "Exit full screen" restores the window');
      else
        results.fail('">full" enters full screen, and "Exit full screen" restores the window',
          JSON.stringify({ before, during, after, firstTitles, secondTitles }));

    } catch (e) {
      results.error('">full" enters full screen, and "Exit full screen" restores the window', e);
    }

    // A maximized window goes back to maximized, not to "normal"
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const states = await driver.executeScript(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const win = await browser.windows.create({ url: 'http://127.0.0.1:8080/fs', state: 'maximized' });
        await wait(1000);
        const state = async () => (await browser.windows.get(win.id)).state;
        const before = await state();
        await toggleFullscreen(win.id);
        await wait(1000);
        const during = await state();
        await toggleFullscreen(win.id);
        await wait(1000);
        const after = await state();
        await browser.windows.remove(win.id);
        return { before, during, after };
      });

      if (states.before === 'maximized' && states.during === 'fullscreen' && states.after === 'maximized')
        results.pass('Leaving full screen puts a maximized window back to maximized');
      else
        results.fail('Leaving full screen puts a maximized window back to maximized', JSON.stringify(states));

    } catch (e) {
      results.error('Leaving full screen puts a maximized window back to maximized', e);
    }

    console.log('----- Closing Tabs -----');

    // Opens a new window with the given tabs, pins some of them, activates the tabs in
    // `activate` one after another (the last one is the current tab), then runs
    // closeTabs() from tab-actions.js with the named selector on that window. Returns a label
    // for each remaining tab ("path#hash", with "*" for pinned tabs), and whether the
    // popup's own window was left alone.
    async function closeInNewWindow(specs, selectorName, activate) {
      await driver.get(popupUrl);
      await sleep(1500);
      return driver.executeScript(async (specs, selectorName, activate) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const mainBefore = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);

        const win = await browser.windows.create({ url: specs.map(s => s.url) });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === specs.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }

        const created = await browser.tabs.query({ windowId: win.id });
        for (let i = 0; i < specs.length; i++) {
          if (specs[i].pinned) await browser.tabs.update(created[i].id, { pinned: true });
        }
        // Spaced out so each activation gets a later lastAccessed time
        for (const i of activate) {
          await wait(100);
          await browser.tabs.update(created[i].id, { active: true });
        }
        await wait(100);

        await closeTabs(window[selectorName], win.id);
        await wait(300);

        const label = (t) => {
          const u = new URL(t.url);
          return `${u.protocol === 'about:' ? t.url : u.pathname.slice(1) + u.hash}${t.pinned ? '*' : ''}`;
        };
        const after = (await browser.tabs.query({ windowId: win.id })).map(label);
        const mainAfter = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);
        await browser.windows.remove(win.id);

        return { after, mainUnchanged: JSON.stringify(mainBefore) === JSON.stringify(mainAfter) };
      }, specs, selectorName, activate);
    }

    const local = (name, pinned = false) => ({ url: `http://localhost:8080/${name}`, pinned });

    const closeCases = [
      {
        name: 'Close duplicate tabs keeps the current tab and ignores the part after "#"',
        specs: [page('dup', true), page('dup'), page('other'), page('dup#two'), page('dup')],
        selector: 'duplicateTabs',
        activate: [3],
        expected: 'dup*,other,dup#two'
      },
      {
        name: 'Close duplicate tabs keeps the most recently used copy when the current tab has none',
        specs: [page('dup'), page('dup#b'), page('dup'), page('other')],
        selector: 'duplicateTabs',
        activate: [1, 3],
        expected: 'dup#b,other'
      },
      {
        name: 'Close duplicate tabs does nothing when there are no duplicates',
        specs: [page('alpha'), page('bravo'), page('charlie')],
        selector: 'duplicateTabs',
        activate: [1],
        expected: 'alpha,bravo,charlie'
      },
      {
        name: 'Close tabs from this domain closes unpinned tabs on the current domain only',
        specs: [local('p1', true), local('p2'), page('q1'), local('p3'), page('q2')],
        selector: 'sameDomainTabs',
        activate: [3],
        expected: 'p1*,q1,q2'
      },
      {
        name: 'Close tabs from this domain does nothing from a page without a domain',
        specs: [{ url: 'about:blank' }, { url: 'about:blank' }, page('q1')],
        selector: 'sameDomainTabs',
        activate: [0],
        expected: 'about:blank,about:blank,q1'
      },
      {
        name: 'Close tabs to the right closes only the tabs right of the current tab',
        specs: [page('a', true), page('b'), page('c'), page('d'), page('e')],
        selector: 'tabsToRight',
        activate: [2],
        expected: 'a*,b,c'
      },
      {
        name: 'Close tabs to the right leaves pinned tabs open when the current tab is pinned',
        specs: [page('a', true), page('b', true), page('c'), page('d')],
        selector: 'tabsToRight',
        activate: [0],
        expected: 'a*,b*'
      },
      {
        name: 'Close tabs to the left closes only unpinned tabs left of the current tab',
        specs: [page('a', true), page('b', true), page('c'), page('d'), page('e')],
        selector: 'tabsToLeft',
        activate: [3],
        expected: 'a*,b*,d,e'
      },
      {
        name: 'Close other tabs leaves only the current tab and pinned tabs',
        specs: [page('a', true), page('b'), page('c'), page('d')],
        selector: 'otherTabs',
        activate: [2],
        expected: 'a*,c'
      }
    ];

    for (const c of closeCases) {
      try {
        const result = await closeInNewWindow(c.specs, c.selector, c.activate);

        if (result.after.join(',') === c.expected && result.mainUnchanged) results.pass(c.name);
        else results.fail(c.name, JSON.stringify(result));

      } catch (e) {
        results.error(c.name, e);
      }
    }

    // Opens a window with a pinned tab, the current tab and `count` other tabs, then runs
    // the "Close other tabs" selector through closeTabs() on it. If the popup asks for
    // confirmation, presses Enter after moving down `choiceIndex` rows. Returns the rows
    // the popup showed and how many tabs are left in the window.
    async function closeOthersWithCount(count, choiceIndex = 0) {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(() => { window.close = () => {}; });

      const shown = await driver.executeScript(async (urls) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const win = await browser.windows.create({ url: urls });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === urls.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }
        const created = await browser.tabs.query({ windowId: win.id });
        await browser.tabs.update(created[0].id, { pinned: true });
        await browser.tabs.update(created[1].id, { active: true });
        window.__closeWindowId = win.id;

        await closeTabs(otherTabs, win.id);
        await wait(500);
        return Array.from(document.querySelectorAll('#results li')).map(li => li.textContent);
      }, Array.from({ length: count + 2 }, (_, i) => page(`c${i}`).url));

      if (shown.some(t => t.includes('Yes, close'))) {
        for (let i = 0; i < choiceIndex; i++) await pressKey(driver, 'ArrowDown');
        await pressKey(driver, 'Enter');
        await sleep(800);
      }

      return driver.executeScript(async (shown) => {
        const id = window.__closeWindowId;
        const left = (await browser.tabs.query({ windowId: id })).length;
        await browser.windows.remove(id);
        return { shown, left };
      }, shown);
    }

    try {
      const r = await closeOthersWithCount(8);
      if (r.left === 2 && !r.shown.some(t => t.includes('Yes, close')))
        results.pass('Closing 8 tabs closes them straight away');
      else
        results.fail('Closing 8 tabs closes them straight away', JSON.stringify(r));
    } catch (e) {
      results.error('Closing 8 tabs closes them straight away', e);
    }

    try {
      const r = await closeOthersWithCount(9, 0);
      const asked = r.shown.length === 2 && r.shown[0].startsWith('Yes, close 9 tabs') &&
        r.shown[1].startsWith('No, go back');
      if (asked && r.left === 2)
        results.pass('Closing 9 tabs asks first, and Enter closes them');
      else
        results.fail('Closing 9 tabs asks first, and Enter closes them', JSON.stringify(r));
    } catch (e) {
      results.error('Closing 9 tabs asks first, and Enter closes them', e);
    }

    try {
      const r = await closeOthersWithCount(9, 1);
      if (r.left === 11)
        results.pass('"No, go back" closes no tabs');
      else
        results.fail('"No, go back" closes no tabs', JSON.stringify(r));
    } catch (e) {
      results.error('"No, go back" closes no tabs', e);
    }

    console.log('----- Moving Tabs to a New Window -----');

    // Opens a new window with the given tabs, pins some of them, activates the tab at
    // `active`, then runs moveTabsToNewWindow() from tab-actions.js with the named selector on
    // that window. Returns a label for each tab left behind and for each tab in every
    // window the command created ("name", with "*" for pinned and "^" for the active tab),
    // and whether the popup's own window was left alone.
    async function moveInNewWindow(specs, selectorName, active) {
      await driver.get(popupUrl);
      await sleep(1500);
      return driver.executeScript(async (specs, selectorName, active) => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        const mainBefore = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);

        const win = await browser.windows.create({ url: specs.map(s => s.url) });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === specs.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }
        const created = await browser.tabs.query({ windowId: win.id });
        for (let i = 0; i < specs.length; i++) {
          if (specs[i].pinned) await browser.tabs.update(created[i].id, { pinned: true });
        }
        await browser.tabs.update(created[active].id, { active: true });
        await wait(100);

        // In the toolbar popup, the new window takes focus and Firefox closes the popup,
        // which stops its script. Stand in for that by never letting the popup's own
        // windows.create() call return, so the move has to finish without the popup.
        const create = browser.windows.create;
        browser.windows.create = (...args) => { create(...args); return new Promise(() => {}); };

        const windowsBefore = (await browser.windows.getAll()).map(w => w.id);
        moveTabsToNewWindow(window[selectorName], win.id);
        await wait(1500);
        browser.windows.create = create;

        const label = (t) => `${new URL(t.url).pathname.slice(1)}${t.pinned ? '*' : ''}${t.active ? '^' : ''}`;
        const newWindows = (await browser.windows.getAll({ populate: true }))
          .filter(w => !windowsBefore.includes(w.id))
          .map(w => w.tabs.map(label).join(','));
        const left = (await browser.tabs.query({ windowId: win.id })).map(label).join(',');
        const mainAfter = (await browser.tabs.query({ currentWindow: true })).map(t => t.id);

        for (const w of await browser.windows.getAll()) {
          if (!windowsBefore.includes(w.id) || w.id === win.id) await browser.windows.remove(w.id);
        }
        return { left, newWindows, mainUnchanged: JSON.stringify(mainBefore) === JSON.stringify(mainAfter) };
      }, specs, selectorName, active);
    }

    const moveCases = [
      {
        name: 'Move tabs to the right moves the current tab and the tabs right of it, in order, with the current tab active',
        specs: [page('a', true), page('b'), page('c'), page('d'), page('e')],
        selector: 'currentAndTabsToRight',
        active: 2,
        left: 'a*,b^',
        moved: ['c^,d,e']
      },
      {
        name: 'Move tabs to the right leaves a pinned current tab and moves only the unpinned tabs right of it',
        specs: [page('a', true), page('b', true), page('c'), page('d')],
        selector: 'currentAndTabsToRight',
        active: 0,
        left: 'a*^,b*',
        moved: ['c^,d']
      },
      {
        name: 'Move tabs to the left moves only unpinned tabs left of the current tab, in order',
        specs: [page('a', true), page('b', true), page('c'), page('d'), page('e'), page('f')],
        selector: 'tabsToLeft',
        active: 4,
        left: 'a*,b*,e^,f',
        moved: ['c^,d']
      },
      {
        name: 'Move tabs from this domain moves the current tab and unpinned tabs on its domain',
        specs: [local('p1', true), page('q1'), local('p2'), page('q2'), local('p3'), local('p4')],
        selector: 'sameDomainTabs',
        active: 4,
        left: 'p1*,q1,q2^',
        moved: ['p2,p3^,p4']
      },
      {
        name: 'Move tabs to the right from the last tab moves just that tab',
        specs: [page('a'), page('b')],
        selector: 'currentAndTabsToRight',
        active: 1,
        left: 'a^',
        moved: ['b^']
      },
      {
        name: 'Move tabs to the left does nothing when only pinned tabs are on the left',
        specs: [page('a', true), page('b')],
        selector: 'tabsToLeft',
        active: 1,
        left: 'a*,b^',
        moved: []
      },
      {
        name: 'Move tabs from this domain does nothing from a pinned tab with no other tabs on its domain',
        specs: [local('p1', true), page('q1')],
        selector: 'sameDomainTabs',
        active: 0,
        left: 'p1*^,q1',
        moved: []
      }
    ];

    for (const c of moveCases) {
      try {
        const r = await moveInNewWindow(c.specs, c.selector, c.active);

        if (r.left === c.left && JSON.stringify(r.newWindows) === JSON.stringify(c.moved) && r.mainUnchanged)
          results.pass(c.name);
        else
          results.fail(c.name, JSON.stringify(r));

      } catch (e) {
        results.error(c.name, e);
      }
    }

    console.log('----- Merging Windows -----');

    // Opens a window for each list of specs and waits for its pages to load. Pinned specs
    // are pinned. Returns the new window ids, in order. Runs in the popup page.
    const OPEN_WINDOWS = async (windowSpecs) => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const ids = [];
      for (const specs of windowSpecs) {
        const win = await browser.windows.create({ url: specs.map(s => s.url) });
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query({ windowId: win.id });
          if (tabs.length === specs.length && tabs.every(t => t.status === 'complete')) break;
          await wait(200);
        }
        const tabs = await browser.tabs.query({ windowId: win.id });
        for (let i = 0; i < specs.length; i++) {
          if (specs[i].pinned) await browser.tabs.update(tabs[i].id, { pinned: true });
        }
        ids.push(win.id);
      }
      return ids;
    };

    // Labels a tab as its URL path, with "*" when pinned and "^" when active
    const LABEL = (t) => `${t.url.startsWith('http') ? new URL(t.url).pathname.slice(1) : 'popup'}${t.pinned ? '*' : ''}${t.active ? '^' : ''}`;

    // With only the popup's window open, the command is greyed out with a note, and the
    // arrow keys skip it. With a second window open, it can be selected.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const windowsOpen = await driver.executeScript(async () => (await browser.windows.getAll()).length);
      await setSearchQuery(driver, '>merge');
      const alone = await driver.executeScript(() => {
        const li = document.querySelector('#results li.command');
        return { unavailable: li.classList.contains('unavailable'), reason: li.querySelector('.command-reason')?.textContent };
      });
      const aloneSelected = await getSelectedIndex(driver);

      const [other] = await driver.executeScript(`return (${OPEN_WINDOWS})(arguments[0])`, [[page('merge-x')]]);
      await driver.navigate().refresh();
      await sleep(1500);
      await setSearchQuery(driver, '>merge');
      const withOther = await driver.executeScript(() =>
        document.querySelector('#results li.command').classList.contains('unavailable'));
      const otherSelected = await getSelectedIndex(driver);
      await driver.executeScript((id) => browser.windows.remove(id), other);
      await sleep(500);

      const name = 'With one window open, "Merge all windows" is greyed out and can\'t be selected, and with two it can';
      if (windowsOpen === 1 && alone.unavailable && alone.reason === 'Only one window is open' && aloneSelected === -1 &&
          !withOther && otherSelected === 0)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ windowsOpen, alone, aloneSelected, withOther, otherSelected }));

    } catch (e) {
      results.error('"Merge all windows" greyed out with one window', e);
    }

    // Two windows are merged into the popup's window. Window B was used last, so its tabs
    // come first. A's pinned tab stays pinned, after the window's own pinned tabs.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const r = await driver.executeScript(`
        const OPEN_WINDOWS = ${OPEN_WINDOWS};
        const LABEL = ${LABEL};
        const specs = arguments[0];
        return (async () => {
          const wait = (ms) => new Promise(r => setTimeout(r, ms));
          const self = await browser.tabs.getCurrent();
          const before = (await browser.tabs.query({ windowId: self.windowId })).map(t => t.id);
          const [a, b] = await OPEN_WINDOWS(specs);
          for (const id of [a, b, self.windowId]) {
            await browser.windows.update(id, { focused: true });
            await wait(500);
          }
          await mergeAllWindows(self.windowId);
          await wait(1500);

          const tabs = await browser.tabs.query({ windowId: self.windowId });
          const added = tabs.filter(t => !before.includes(t.id));
          const pinnedEnd = tabs.filter(t => t.pinned).pop();
          const windows = (await browser.windows.getAll()).map(w => w.id);
          const result = {
            added: added.map(LABEL).join(','),
            lastPinned: pinnedEnd ? LABEL(pinnedEnd) : null,
            addedAtEnd: tabs.slice(tabs.length - added.filter(t => !t.pinned).length).every(t => added.includes(t)),
            windowsLeft: windows.filter(id => id === a || id === b).length,
            selfActive: (await browser.tabs.get(self.id)).active
          };
          await browser.tabs.remove(added.map(t => t.id));
          return result;
        })();
      `, [[page('a1', true), page('a2'), page('a3')], [page('b1'), page('b2')]]);

      const name = 'Merge all windows moves the other windows\' tabs in, most recently used window first, pinned tabs staying pinned, and closes the windows';
      if (r.added === 'a1*,b1,b2,a2,a3' && r.lastPinned === 'a1*' && r.addedAtEnd &&
          r.windowsLeft === 0 && r.selfActive)
        results.pass(name);
      else
        results.fail(name, JSON.stringify(r));

    } catch (e) {
      results.error('Merge all windows', e);
    }

    // Moving more than 8 tabs asks first, and Enter on "Yes, move 9 tabs" moves them
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const specs = Array.from({ length: 9 }, (_, i) => page(`m${i + 1}`));
      const [other] = await driver.executeScript(`return (${OPEN_WINDOWS})(arguments[0])`, [specs]);
      await driver.executeScript(() => { window.close = () => {}; });
      await driver.executeScript(async () => {
        const self = await browser.tabs.getCurrent();
        await browser.windows.update(self.windowId, { focused: true });
      });
      await driver.executeScript(() => { mergeAllWindows(); });
      await sleep(500);
      const rows = await driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li .command-title')).map(el => el.textContent));
      const stillOpen = await driver.executeScript(async (id) => (await browser.tabs.query({ windowId: id })).length, other);
      await pressKey(driver, 'Enter');
      await sleep(1500);
      const after = await driver.executeScript(async (id) => {
        const self = await browser.tabs.getCurrent();
        const moved = (await browser.tabs.query({ windowId: self.windowId })).filter(t => /\/m\d$/.test(t.url));
        const otherOpen = (await browser.windows.getAll()).some(w => w.id === id);
        await browser.tabs.remove(moved.map(t => t.id));
        return { moved: moved.length, otherOpen };
      }, other);

      const name = 'Merging 9 tabs asks first, and Enter moves them';
      if (JSON.stringify(rows) === JSON.stringify(['Yes, move 9 tabs', 'No, go back']) && stillOpen === 9 &&
          after.moved === 9 && !after.otherOpen)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ rows, stillOpen, after }));

    } catch (e) {
      results.error('Merging 9 tabs asks first', e);
    }

    // Private windows are never merged with normal windows, and the other way round. The
    // test profile can't open private windows, so the windows are stand-ins.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      const r = await driver.executeScript(async () => {
        const fake = [
          { id: 1, incognito: false, tabs: [] }, { id: 2, incognito: false, tabs: [] },
          { id: 3, incognito: true, tabs: [] }, { id: 4, incognito: true, tabs: [] }
        ];
        const { get, getAll } = browser.windows;
        let asked = null;
        browser.windows.get = async (id) => fake.find(w => w.id === id);
        browser.windows.getAll = async (info) => { asked = info; return fake; };
        try {
          return {
            fromNormal: (await windowsToMerge(1)).map(w => w.id),
            fromPrivate: (await windowsToMerge(3)).map(w => w.id),
            asked
          };
        } finally {
          browser.windows.get = get;
          browser.windows.getAll = getAll;
        }
      });

      const name = 'Merge all windows only takes tabs from normal windows of the same kind, private or not';
      if (JSON.stringify(r.fromNormal) === '[2]' && JSON.stringify(r.fromPrivate) === '[4]' &&
          JSON.stringify(r.asked.windowTypes) === '["normal"]')
        results.pass(name);
      else
        results.fail(name, JSON.stringify(r));

    } catch (e) {
      results.error('Merge all windows and private windows', e);
    }

    console.log('----- Reloading Tabs -----');

    // Opens a window with `count` test pages (the first one pinned) and a second window
    // with two pages, then runs reloadAllTabs() from tab-actions.js on the first window. If the
    // popup asks for confirmation, presses Enter after moving down `choiceIndex` rows.
    // Watches tabs.onUpdated for tabs starting to load again. Returns how many tabs
    // reloaded in each window, the rows the popup showed, and the rows after answering.
    async function reloadInNewWindow(count, choiceIndex = 0) {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(() => { window.close = () => {}; });

      const shown = await driver.executeScript(async (target, other) => {
        const wait = (ms) => new Promise(res => setTimeout(res, ms));
        const openWindow = async (urls) => {
          const win = await browser.windows.create({ url: urls });
          for (let i = 0; i < 50; i++) {
            const tabs = await browser.tabs.query({ windowId: win.id });
            if (tabs.length === urls.length && tabs.every(t => t.status === 'complete')) return tabs;
            await wait(200);
          }
          return browser.tabs.query({ windowId: win.id });
        };

        const targetTabs = await openWindow(target);
        const otherTabs = await openWindow(other);
        await browser.tabs.update(targetTabs[0].id, { pinned: true });
        await wait(300);

        const reloaded = new Set();
        browser.tabs.onUpdated.addListener((id, change) => {
          if (change.status === 'loading') reloaded.add(id);
        });
        window.__reload = { targetTabs, otherTabs, reloaded };

        await reloadAllTabs(targetTabs[0].windowId);
        await wait(1000);
        return Array.from(document.querySelectorAll('#results li')).map(li => li.textContent);
      }, Array.from({ length: count }, (_, i) => page(`r${i}`).url), [page('x').url, page('y').url]);

      let after = null;
      if (shown.some(t => t.includes('Yes, reload'))) {
        for (let i = 0; i < choiceIndex; i++) await pressKey(driver, 'ArrowDown');
        await pressKey(driver, 'Enter');
        await sleep(1500);
        after = await driver.executeScript(() =>
          Array.from(document.querySelectorAll('#results li')).map(li => li.textContent));
      }

      return driver.executeScript(async (shown, after) => {
        const { targetTabs, otherTabs, reloaded } = window.__reload;
        const result = {
          target: targetTabs.filter(t => reloaded.has(t.id)).length,
          other: otherTabs.filter(t => reloaded.has(t.id)).length,
          shown, after
        };
        await browser.windows.remove(targetTabs[0].windowId);
        await browser.windows.remove(otherTabs[0].windowId);
        return result;
      }, shown, after);
    }

    try {
      const r = await reloadInNewWindow(8);
      if (r.target === 8 && r.other === 0 && !r.shown.some(t => t.includes('Yes, reload')))
        results.pass('Reload all tabs reloads 8 tabs straight away, pinned included, and no others');
      else
        results.fail('Reload all tabs reloads 8 tabs straight away, pinned included, and no others', JSON.stringify(r));
    } catch (e) {
      results.error('Reload all tabs reloads 8 tabs straight away, pinned included, and no others', e);
    }

    try {
      const r = await reloadInNewWindow(9, 0);
      const asked = r.shown.length === 2 && r.shown[0].startsWith('Yes, reload all 9 tabs') &&
        r.shown[1].startsWith('No, go back');
      if (asked && r.target === 9 && r.other === 0)
        results.pass('Reload all tabs asks first for 9 tabs, and Enter reloads them all');
      else
        results.fail('Reload all tabs asks first for 9 tabs, and Enter reloads them all', JSON.stringify(r));
    } catch (e) {
      results.error('Reload all tabs asks first for 9 tabs, and Enter reloads them all', e);
    }

    try {
      const r = await reloadInNewWindow(9, 1);
      if (r.target === 0 && r.other === 0 && Array.isArray(r.after) &&
          !r.after.some(t => t.includes('Yes, reload')))
        results.pass('"No, go back" reloads nothing and leaves the confirmation');
      else
        results.fail('"No, go back" reloads nothing and leaves the confirmation', JSON.stringify(r));
    } catch (e) {
      results.error('"No, go back" reloads nothing and leaves the confirmation', e);
    }

    // Goes through the real ">dup" command in the popup's own window. Earlier tests can
    // leave other duplicates open (such as a second popup tab), so the test checks that
    // one of the two tabs added here closed, that every closed tab still has a copy
    // open, and that the current tab stayed open.
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(async () => {
        for (const hash of ['#first', '#second']) {
          await browser.tabs.create({ url: `http://127.0.0.1:8080/e2e-dup${hash}`, active: false });
        }
      });
      await sleep(1000);
      await refocusPopupTab();

      const getTabs = () => driver.executeScript(async () =>
        (await browser.tabs.query({ currentWindow: true })).map(t => ({ id: t.id, url: t.url })));
      const before = await getTabs();
      const selfId = await driver.executeScript(async () => (await browser.tabs.getCurrent()).id);

      await driver.executeScript(() => { window.close = () => {}; });
      await setSearchQuery(driver, '>dup');
      await pressKey(driver, 'Enter');
      await sleep(1000);

      const after = await getTabs();
      const afterIds = new Set(after.map(t => t.id));
      const withoutHash = (url) => url.split('#')[0];
      const remainingUrls = new Set(after.map(t => withoutHash(t.url)));
      const closed = before.filter(t => !afterIds.has(t.id));
      const dupesLeft = after.filter(t => t.url.includes('/e2e-dup')).length;
      const e2eClosed = closed.filter(t => t.url.includes('/e2e-dup')).length;

      if (e2eClosed === 1 && dupesLeft === 1 && afterIds.has(selfId) &&
          closed.every(t => remainingUrls.has(withoutHash(t.url))))
        results.pass('">dup" + Enter closes the duplicate tab and leaves the other tabs open');
      else
        results.fail('">dup" + Enter closes the duplicate tab and leaves the other tabs open',
          JSON.stringify({ closed, dupesLeft, selfOpen: afterIds.has(selfId) }));

    } catch (e) {
      results.error('">dup" + Enter closes the duplicate tab and leaves the other tabs open', e);
    }

    console.log('----- Bookmarks -----');

    // Describes the result rows: their kind, title, detail line and right-hand label
    async function getResultRows() {
      return driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li')).map(li => {
          const kind = ['tab', 'bookmark', 'section', 'hint', 'bookmark-notice', 'web-search', 'command']
            .find(c => li.classList.contains(c)) || 'other';
          const spans = li.querySelectorAll('.tab-text > span');
          return {
            kind,
            title: spans[0] ? spans[0].textContent : li.textContent.trim(),
            detail: spans[1] ? spans[1].textContent : '',
            label: li.querySelector('.bookmark-label')?.textContent || '',
            star: li.querySelector('.command-icon[data-icon="bookmark"]') !== null
          };
        }));
    }

    const hasBookmarksPermission = () => driver.executeScript(() =>
      browser.permissions.contains({ permissions: ['bookmarks'] }));

    // The permission is optional, so installing or updating the extension doesn't ask for it
    try {
      const manifest = await driver.executeScript(() => browser.runtime.getManifest());
      if ((manifest.optional_permissions || []).includes('bookmarks') &&
          !manifest.permissions.includes('bookmarks'))
        results.pass('"bookmarks" is an optional permission');
      else
        results.fail('"bookmarks" is an optional permission', JSON.stringify(manifest.permissions));
    } catch (e) {
      results.error('"bookmarks" is an optional permission', e);
    }

    // Without the permission, a "*" search offers to allow bookmark search, and a search
    // that matches no tab offers it below the web search row, which stays selected
    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(() => browser.permissions.remove({ permissions: ['bookmarks'] }));
      await driver.get(popupUrl);
      await sleep(1500);

      await setSearchQuery(driver, '*quokka');
      const starRows = await getResultRows();
      const starSelected = await getSelectedIndex(driver);

      await setSearchQuery(driver, 'quokka');
      const plainRows = await getResultRows();
      const plainSelected = await getSelectedIndex(driver);

      await setSearchQuery(driver, 'giraffe');
      const matchRows = await getResultRows();

      if (starRows.length === 1 && starRows[0].kind === 'bookmark-notice' && starSelected === 0 &&
          plainRows.map(r => r.kind).join() === 'web-search,bookmark-notice' && plainSelected === 0 &&
          !matchRows.some(r => r.kind === 'bookmark-notice'))
        results.pass('Without permission, the popup offers to allow bookmark search');
      else
        results.fail('Without permission, the popup offers to allow bookmark search',
          JSON.stringify({ starRows, starSelected, plainRows, plainSelected, matchRows }));
    } catch (e) {
      results.error('Without permission, the popup offers to allow bookmark search', e);
    }

    // Choosing that row with a real key press asks Firefox for the permission. The prompt
    // is accepted automatically because of the preference set when the browser started.
    try {
      await setSearchQuery(driver, '*quokka');
      await driver.findElement(By.id('search')).sendKeys(Key.ENTER);
      await sleep(1000);

      const granted = await hasBookmarksPermission();
      const rows = await getResultRows();

      if (granted && !rows.some(r => r.kind === 'bookmark-notice'))
        results.pass('Choosing "Search your bookmarks too" asks for and gets the permission');
      else
        results.fail('Choosing "Search your bookmarks too" asks for and gets the permission',
          JSON.stringify({ granted, rows }));
    } catch (e) {
      results.error('Choosing "Search your bookmarks too" asks for and gets the permission', e);
    }

    // Test bookmarks, in a folder that is removed at the end:
    // - seven "Quokka" pages, to check that only 5 are listed
    // - "Giraffe facts", for a search that matches a tab and a bookmark
    // - pages open in tabs opened here, one bookmarked with a fragment and trailing slash
    // - a bookmarklet and a file: page, which aren't listed
    // - the same page bookmarked twice, which is listed once
    let folderId = null;
    try {
      folderId = await driver.executeScript(async () => {
        for (const page of ['open-a', 'open-b']) {
          await browser.tabs.create({ url: `http://127.0.0.1:8080/${page}`, active: false });
        }
        const toolbar = (await browser.bookmarks.getTree())[0].children
          .find(c => c.id === 'toolbar_____');
        const folder = await browser.bookmarks.create({ parentId: toolbar.id, title: 'JK Test' });
        const sub = await browser.bookmarks.create({ parentId: folder.id, title: 'Animals' });
        const add = (title, url, parentId = sub.id) => browser.bookmarks.create({ parentId, title, url });
        for (let i = 1; i <= 7; i++) await add(`Quokka page ${i}`, `http://127.0.0.1:8080/quokka-${i}`);
        await add('Giraffe facts', 'http://127.0.0.1:8080/giraffe-facts');
        await add('Siberia travel guide', 'http://127.0.0.1:8080/siberia');
        await add('Liberia news', 'http://127.0.0.1:8080/liberia');
        await add('Debian wiki', 'http://127.0.0.1:8080/debian');
        await add('TV series list', 'http://127.0.0.1:8080/series');
        await add('Alpaca bookmarked', 'http://127.0.0.1:8080/open-a');
        await add('Bobcat bookmarked', 'http://127.0.0.1:8080/open-b/#top');
        await add('Narwhal bookmarklet', 'javascript:alert(1)');
        await add('Narwhal file', 'file:///tmp/narwhal.html');
        await add('Okapi twice', 'http://127.0.0.1:8080/okapi', folder.id);
        await add('Okapi twice', 'http://127.0.0.1:8080/okapi');
        return folder.id;
      });
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();
      await driver.navigate().refresh();
      await sleep(1500);
    } catch (e) {
      results.error('Create test bookmarks', e);
    }

    // A search matching no tab lists 5 bookmarks under a "Bookmarks" heading, with the
    // first bookmark selected, and the web search row last
    try {
      await setSearchQuery(driver, 'quokka');
      const rows = await getResultRows();
      const selected = await getSelectedIndex(driver);
      const bookmarks = rows.filter(r => r.kind === 'bookmark');
      const first = bookmarks[0] || {};

      if (rows[0] && rows[0].kind === 'section' && rows[0].title === 'Bookmarks' &&
          bookmarks.length === 5 && rows.length === 7 && rows[6].kind === 'web-search' && selected === 1 &&
          first.star && first.label === 'Bookmark' && first.title.startsWith('Quokka page') &&
          first.detail.startsWith('Bookmarks Toolbar › JK Test › Animals · http://127.0.0.1:8080/quokka-'))
        results.pass('Matching bookmarks are listed in their own section, at most 5, with the web search last');
      else
        results.fail('Matching bookmarks are listed in their own section, at most 5, with the web search last',
          JSON.stringify({ rows, selected }));
    } catch (e) {
      results.error('Matching bookmarks are listed in their own section, at most 5, with the web search last', e);
    }

    // The "Bookmarks to show" setting raises the limit, in normal and "*" searches. There
    // are seven "Quokka" bookmarks.
    try {
      const count = async (query) => {
        await setSearchQuery(driver, query);
        return (await getResultRows()).filter(r => r.kind === 'bookmark').length;
      };
      const before = { plain: await count('quokka'), star: await count('*quokka') };
      await loadPopupWithSettings(driver, popupUrl, { maxBookmarks: 10 });
      const raised = { plain: await count('quokka'), star: await count('*quokka') };

      if (before.plain === 5 && before.star === 5 && raised.plain === 7 && raised.star === 7)
        results.pass('The "Bookmarks to show" setting changes how many bookmarks are listed');
      else
        results.fail('The "Bookmarks to show" setting changes how many bookmarks are listed',
          JSON.stringify({ before, raised }));
    } catch (e) {
      results.error('The "Bookmarks to show" setting changes how many bookmarks are listed', e);
    } finally {
      await driver.executeScript(() => browser.storage.local.remove('maxBookmarks'));
      await driver.navigate().refresh();
      await sleep(1500);
    }

    // Open tabs come first, then the bookmarks. The first tab stays selected.
    try {
      await setSearchQuery(driver, 'giraffe');
      const rows = await getResultRows();
      const selected = await getSelectedIndex(driver);

      if (rows.map(r => r.kind).join() === 'tab,section,bookmark' &&
          rows[0].title === 'Giraffe' && rows[2].title === 'Giraffe facts' && selected === 0)
        results.pass('Open tabs are listed before bookmarks');
      else
        results.fail('Open tabs are listed before bookmarks', JSON.stringify({ rows, selected }));
    } catch (e) {
      results.error('Open tabs are listed before bookmarks', e);
    }

    // Bookmarks of open pages are listed in a "*" search, which shows no tabs, but left out
    // of a normal search
    try {
      const titlesFor = async (query) => {
        await setSearchQuery(driver, query);
        return (await getResultRows()).filter(r => r.kind === 'bookmark').map(r => r.title);
      };
      const star = { alpaca: await titlesFor('*alpaca'), bobcat: await titlesFor('*bobcat') };
      const plain = { alpaca: await titlesFor('alpaca'), bobcat: await titlesFor('bobcat') };

      if (JSON.stringify(star.alpaca) === '["Alpaca bookmarked"]' &&
          JSON.stringify(star.bobcat) === '["Bobcat bookmarked"]' &&
          plain.alpaca.length === 0 && plain.bobcat.length === 0)
        results.pass('Bookmarks of open pages are listed only in a "*" search');
      else
        results.fail('Bookmarks of open pages are listed only in a "*" search', JSON.stringify({ star, plain }));
    } catch (e) {
      results.error('Bookmarks of open pages are listed only in a "*" search', e);
    }

    // Bookmarklets and file: pages are left out, and a page bookmarked twice is listed once
    try {
      const titlesFor = async (query) => {
        await setSearchQuery(driver, query);
        return (await getResultRows()).filter(r => r.kind === 'bookmark').map(r => r.title);
      };
      const narwhal = await titlesFor('*narwhal');
      const okapi = await titlesFor('*okapi');

      if (narwhal.length === 0 && JSON.stringify(okapi) === '["Okapi twice"]')
        results.pass('Bookmarklets, file: pages and repeats are not listed as bookmarks');
      else
        results.fail('Bookmarklets, file: pages and repeats are not listed as bookmarks',
          JSON.stringify({ narwhal, okapi }));
    } catch (e) {
      results.error('Bookmarklets, file: pages and repeats are not listed as bookmarks', e);
    }

    // Bookmarks are matched more strictly than tabs: a word with two wrong letters doesn't
    // match, but one typo still does
    try {
      const titlesFor = async (query) => {
        await setSearchQuery(driver, query);
        return (await getResultRows()).filter(r => r.kind === 'bookmark').map(r => r.title);
      };
      const serbia = await titlesFor('serbia');
      const siberia = await titlesFor('*sibera');
      const giraffe = await titlesFor('*girafe');

      if (serbia.length === 0 && JSON.stringify(siberia) === '["Siberia travel guide"]' &&
          JSON.stringify(giraffe) === '["Giraffe facts"]')
        results.pass('Bookmarks only match with at most one typo');
      else
        results.fail('Bookmarks only match with at most one typo', JSON.stringify({ serbia, siberia, giraffe }));
    } catch (e) {
      results.error('Bookmarks only match with at most one typo', e);
    }

    // "*" searches bookmarks only. "*" on its own shows a hint that can't be selected.
    try {
      await setSearchQuery(driver, '*giraffe');
      const rows = await getResultRows();
      await setSearchQuery(driver, '*');
      const empty = await getResultRows();
      const emptySelected = await getSelectedIndex(driver);
      await setSearchQuery(driver, '*zzzqqq');
      const none = await getResultRows();

      if (rows.map(r => r.kind).join() === 'section,bookmark' && rows[1].title === 'Giraffe facts' &&
          empty.length === 1 && empty[0].kind === 'hint' && emptySelected === -1 &&
          none.length === 1 && none[0].title === 'No matching bookmarks')
        results.pass('"*" searches bookmarks only');
      else
        results.fail('"*" searches bookmarks only', JSON.stringify({ rows, empty, emptySelected, none }));
    } catch (e) {
      results.error('"*" searches bookmarks only', e);
    }

    // Enter on a bookmark opens it in a new active tab right after the current tab
    try {
      const current = await driver.executeScript(async () => {
        const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
        window.__created = [];
        window.__closed = false;
        browser.tabs.create = async (props) => { window.__created.push(props); return { id: -1 }; };
        window.close = () => { window.__closed = true; };
        return { index: tab.index, windowId: tab.windowId };
      });
      await setSearchQuery(driver, 'giraffe facts');
      const rows = await getResultRows();
      const selected = await getSelectedIndex(driver);
      await pressKey(driver, 'Enter');
      await sleep(500);
      const r = await driver.executeScript(() => ({ created: window.__created, closed: window.__closed }));
      const want = { url: 'http://127.0.0.1:8080/giraffe-facts', active: true, index: current.index + 1, windowId: current.windowId };

      if (rows[selected]?.title === 'Giraffe facts' && r.closed && r.created.length === 1 &&
          sameProps(r.created[0], want))
        results.pass('Enter on a bookmark opens it in a new tab next to the current tab');
      else
        results.fail('Enter on a bookmark opens it in a new tab next to the current tab',
          JSON.stringify({ rows, selected, r, want }));
    } catch (e) {
      results.error('Enter on a bookmark opens it in a new tab next to the current tab', e);
    }

    // Long bookmark URLs are cut off with an ellipsis instead of widening the popup
    try {
      await driver.navigate().refresh();
      await sleep(1500);
      await setSearchQuery(driver, '*quokka');
      const fits = await driver.executeScript(() => {
        const li = document.querySelector('#results li.bookmark');
        const label = li.querySelector('.bookmark-label').getBoundingClientRect();
        return label.right <= document.getElementById('results').getBoundingClientRect().right + 1;
      });
      if (fits) results.pass('Bookmark rows fit the popup width with the label on the right');
      else results.fail('Bookmark rows fit the popup width with the label on the right');
    } catch (e) {
      results.error('Bookmark rows fit the popup width with the label on the right', e);
    }

    // With the setting off, no bookmarks are listed, and "*" says the feature is off
    try {
      await loadPopupWithSettings(driver, popupUrl, { bookmarksEnabled: false });
      await setSearchQuery(driver, 'quokka');
      const plain = await getResultRows();
      await setSearchQuery(driver, '*quokka');
      const star = await getResultRows();
      // A "*" typed after other text stays where it is
      await driver.executeScript(() => {
        const input = document.getElementById('search');
        input.focus();
        input.value = 'quokka';
      });
      await driver.findElement(By.id('search')).sendKeys('*');
      const typedStar = await driver.executeScript(() => document.getElementById('search').value);
      const placeholder = await driver.executeScript(() => document.getElementById('search').placeholder);
      await driver.executeScript(() => browser.storage.local.remove('bookmarksEnabled'));
      await driver.navigate().refresh();
      await sleep(1500);
      const placeholderOn = await driver.executeScript(() => document.getElementById('search').placeholder);

      if (plain.map(r => r.kind).join() === 'web-search' &&
          star.length === 1 && star[0].kind === 'bookmark-notice' && star[0].title === 'Bookmark search is turned off' &&
          typedStar === 'quokka*' &&
          !placeholder.includes('*') && placeholderOn.includes('* for bookmarks'))
        results.pass('Turning off the bookmarks setting hides bookmarks');
      else
        results.fail('Turning off the bookmarks setting hides bookmarks',
          JSON.stringify({ plain, star, typedStar, placeholder, placeholderOn }));
    } catch (e) {
      results.error('Turning off the bookmarks setting hides bookmarks', e);
    }

    // The number of bookmarks to show is 5 by default, the choice is saved, and it can't be
    // changed while bookmark search is off
    try {
      const read = async () => {
        await driver.get(optionsUrl);
        await sleep(1000);
        return driver.executeScript(() => document.getElementById('maxBookmarks').value);
      };
      const initial = await read();
      await driver.findElement(By.css('#maxBookmarks option[value="20"]')).click();
      await sleep(300);
      const saved = await driver.executeScript(async () =>
        (await browser.storage.local.get('maxBookmarks')).maxBookmarks);
      const reloaded = await read();
      const disabled = await driver.executeScript(() => {
        const toggle = document.getElementById('bookmarksToggle');
        const select = document.getElementById('maxBookmarks');
        const states = [select.disabled];
        toggle.click();
        states.push(select.disabled);
        toggle.click();
        states.push(select.disabled);
        return states;
      });
      await sleep(300);
      await driver.executeScript(() => browser.storage.local.remove(['maxBookmarks', 'bookmarksEnabled']));

      if (initial === '5' && saved === 20 && reloaded === '20' && disabled.join() === 'false,true,false')
        results.pass('Bookmarks to show defaults to 5 and remembers the choice');
      else
        results.fail('Bookmarks to show defaults to 5 and remembers the choice',
          JSON.stringify({ initial, saved, reloaded, disabled }));
    } catch (e) {
      results.error('Bookmarks to show defaults to 5 and remembers the choice', e);
    }

    // The settings page has the setting, on by default, and says whether access was given
    try {
      await driver.get(optionsUrl);
      await sleep(1000);
      const read = () => driver.executeScript(() => ({
        checked: document.getElementById('bookmarksToggle').checked,
        status: document.getElementById('bookmarksPermissionStatus').textContent
      }));
      const before = await read();
      await driver.findElement(By.id('bookmarksToggle')).click();
      await sleep(300);
      const stored = await driver.executeScript(async () =>
        (await browser.storage.local.get('bookmarksEnabled')).bookmarksEnabled);
      await driver.executeScript(() => browser.storage.local.remove('bookmarksEnabled'));
      await driver.executeScript(() => browser.permissions.remove({ permissions: ['bookmarks'] }));
      await sleep(300);
      const after = await read();

      if (before.checked && before.status.includes('You have allowed') && stored === false &&
          after.status.includes('Firefox will ask'))
        results.pass('The settings page turns bookmark search on and off and shows the permission');
      else
        results.fail('The settings page turns bookmark search on and off and shows the permission',
          JSON.stringify({ before, stored, after }));
    } catch (e) {
      results.error('The settings page turns bookmark search on and off and shows the permission', e);
    }

    // Clean up: the test bookmarks are removed with the permission given back briefly
    try {
      await driver.get(popupUrl);
      await sleep(1000);
      if (folderId) {
        await driver.findElement(By.id('search')).sendKeys('*');
        await sleep(300);
        await driver.findElement(By.id('search')).sendKeys(Key.ENTER);
        await sleep(1000);
        await driver.executeScript((id) => browser.bookmarks.removeTree(id), folderId);
        await driver.executeScript(async () => {
          const tabs = (await browser.tabs.query({})).filter(t => /\/open-[ab]$/.test(t.url));
          await browser.tabs.remove(tabs.map(t => t.id));
        });
      }

      // Bookmarks that finish loading during a web search don't move the selection back to
      // the default engine. Removing the permission makes the popup reload the bookmarks.
      await setSearchQuery(driver, '?quokka');
      await pressKey(driver, 'ArrowDown');
      const selectedBefore = await getSelectedIndex(driver);
      await driver.executeScript(() => browser.permissions.remove({ permissions: ['bookmarks'] }));
      await sleep(500);
      const selectedAfter = await getSelectedIndex(driver);
      if (selectedBefore === 1 && selectedAfter === 1)
        results.pass('Reloading bookmarks keeps the selected search engine');
      else
        results.fail('Reloading bookmarks keeps the selected search engine',
          JSON.stringify({ selectedBefore, selectedAfter }));
    } catch (e) {
      results.error('Remove test bookmarks', e);
    }

    // Runs last because it pins and reorders tabs in the popup's own window.
    // Goes through the real ">title" command to cover the path users take.
    console.log('----- Selecting Tabs -----');

    // Opens the tabs for the selection tests, all with URLs (and so titles) starting
    // "selq", which no other test tab matches:
    //   main window (the popup's): selqa-4, not selected in the tab bar
    //   window 2: selqp-pin (pinned), selqa-1, selqa-2, selqb-1
    //   window 3: selqa-3, selqb-2
    // Window 2 is focused after window 3, so it counts as more recently used. Its pinned
    // tab, which opened first, is its active tab, so of the "selqa" tabs selqa-3 was seen
    // most recently. Then the popup's tab is in front again. Runs in the popup page.
    const SELECT_SETUP = async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const url = (name) => `http://127.0.0.1:8080/${name}`;
      const loaded = async (query, count) => {
        for (let i = 0; i < 50; i++) {
          const tabs = await browser.tabs.query(query);
          if (tabs.length === count && tabs.every(t => t.status === 'complete')) return tabs;
          await wait(200);
        }
        return browser.tabs.query(query);
      };
      const self = await browser.tabs.getCurrent();
      const windowsBefore = (await browser.windows.getAll()).map(w => w.id);

      const qa4 = await browser.tabs.create({ windowId: self.windowId, url: url('selqa-4'), active: false });
      const w2 = await browser.windows.create({ url: [url('selqp-pin'), url('selqa-1'), url('selqa-2'), url('selqb-1')] });
      const w2tabs = await loaded({ windowId: w2.id }, 4);
      await browser.tabs.update(w2tabs[0].id, { pinned: true });
      const w3 = await browser.windows.create({ url: [url('selqa-3'), url('selqb-2')] });
      await loaded({ windowId: w3.id }, 2);
      await loaded({ windowId: self.windowId, url: url('selqa-4') }, 1);

      await browser.windows.update(w2.id, { focused: true });
      await wait(300);
      await browser.windows.update(self.windowId, { focused: true });
      await browser.tabs.update(self.id, { active: true });
      await wait(300);
      return { windowsBefore, mainWindow: self.windowId, w2: w2.id, w3: w3.id, qa4: qa4.id, self: self.id };
    };

    // The windows open before the selection tests. Cleaning up closes any others.
    await driver.get(popupUrl);
    await sleep(1000);
    const selectBaseline = await driver.executeScript(async () => (await browser.windows.getAll()).map(w => w.id));

    // Closes every window the selection tests opened and the "selq" tabs left in the main
    // window. Each test also runs this first, so a test that failed part way through
    // doesn't leave tabs behind for the next one.
    async function selectCleanup() {
      await driver.executeScript(async (baseline) => {
        for (const w of await browser.windows.getAll()) {
          if (!baseline.includes(w.id)) await browser.windows.remove(w.id);
        }
        const left = (await browser.tabs.query({})).filter(t => t.url.includes('/selq'));
        if (left.length) await browser.tabs.remove(left.map(t => t.id));
        const self = await browser.tabs.getCurrent();
        await browser.windows.update(self.windowId, { focused: true });
        await browser.tabs.update(self.id, { active: true });
      }, selectBaseline);
      await sleep(500);
    }

    // Opens the test tabs, then loads the popup so it lists them. The popup's window.close
    // only records that it was called, so the test page stays open.
    async function selectSetup() {
      await driver.get(popupUrl);
      await sleep(1000);
      await selectCleanup();
      const setup = await driver.executeScript(`return (${SELECT_SETUP})()`);
      await reopenPopup();
      return setup;
    }

    async function reopenPopup() {
      await driver.get(popupUrl);
      await sleep(1500);
      await driver.executeScript(() => { window.__closed = false; window.close = () => { window.__closed = true; }; });
    }

    // Types keys into the search box with real key presses, so "!" arrives as typed text
    async function typeKeys(keys) {
      await driver.findElement(By.id('search')).sendKeys(keys);
      await sleep(300);
    }

    // The selected tabs (by URL path, sorted), the search text, the selection bar's count
    // and help text (null when hidden) and the hint row's text (null when there is none)
    async function selectionState() {
      return driver.executeScript(() => {
        const bar = document.getElementById('selectionBar');
        const hint = document.querySelector('#results li.hint');
        return {
          tabs: selectedTabs().map(t => new URL(t.url).pathname.slice(1)).sort(),
          value: document.getElementById('search').value,
          bar: bar.hidden ? null : document.getElementById('selectionCount').textContent,
          help: bar.hidden ? null : bar.querySelector('.selection-help').textContent,
          hint: hint ? hint.textContent : null
        };
      });
    }

    // The result rows as labels: "## title" for a section, "[x] title" for a selected tab
    // row, "[ ] title" for an unselected tab row with a box, and "title" for one without
    async function resultRowLabels() {
      return driver.executeScript(() =>
        Array.from(document.querySelectorAll('#results li')).map(li => {
          if (li.classList.contains('section')) return `## ${li.textContent}`;
          const title = li.querySelector('.tab-text > span')?.textContent ?? li.textContent;
          const box = li.querySelector('.select-box');
          if (!box) return title;
          return `${li.classList.contains('in-selection') && box.textContent === '✓' ? '[x]' : '[ ]'} ${title}`;
        }));
    }

    // Labels a tab as its URL path, with "*" when pinned and "^" when active
    const SEL_LABEL = (t) => `${t.url.startsWith('http') ? new URL(t.url).pathname.slice(1) : 'popup'}${t.pinned ? '*' : ''}${t.active ? '^' : ''}`;

    // The tabs of each window, by label. The popup's own window is "main".
    async function windowLabels(setup) {
      return driver.executeScript(async (setup, label) => {
        const toLabel = new Function(`return (${label})`)();
        const out = {};
        for (const w of await browser.windows.getAll({ populate: true })) {
          const name = w.id === setup.mainWindow ? 'main' : w.id === setup.w2 ? 'w2' : w.id === setup.w3 ? 'w3'
            : setup.windowsBefore.includes(w.id) ? `other${w.id}` : 'new';
          // Which tab Firefox puts in front after the active tab moves away is up to
          // Firefox, so the windows the tabs came from are labelled without "^"
          const labels = w.tabs.filter(t => name !== 'main' || t.url.includes('/selq') || t.active).map(toLabel);
          out[name] = (name === 'w2' || name === 'w3' ? labels.map(l => l.replace('^', '')) : labels).join(',');
        }
        return out;
      }, setup, SEL_LABEL.toString());
    }

    // The selection tests use exact search, so a query matches only the tabs it names
    await loadPopupWithSettings(driver, popupUrl, { searchMode: 'exact' });

    // "!" selects the matching unpinned tabs and clears the box, and a second "!" adds more
    try {
      const setup = await selectSetup();
      await typeKeys('selqa!');
      const first = await selectionState();
      const rows = await resultRowLabels();
      await typeKeys('selqb!');
      const second = await selectionState();
      await selectCleanup();

      const name = 'Typing "!" after a search selects the matching unpinned tabs, clears the box, adds to the selection, and the bar says Tab selects a row';
      const rowsOk = rows[0] === '## Selected' &&
        JSON.stringify(rows.slice(1, 5).sort()) === JSON.stringify(['[x] selqa-1', '[x] selqa-2', '[x] selqa-3', '[x] selqa-4']) &&
        rows[5] === '## Other tabs' && rows.slice(6).every(r => r.startsWith('[ ] '));
      if (first.tabs.join(',') === 'selqa-1,selqa-2,selqa-3,selqa-4' && first.value === '' &&
          first.bar === '4 tabs selected' && first.help === 'Tab selects a row · > for commands' && rowsOk &&
          second.tabs.join(',') === 'selqa-1,selqa-2,selqa-3,selqa-4,selqb-1,selqb-2' &&
          second.value === '' && second.bar === '6 tabs selected')
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ first, rows, second }));
    } catch (e) {
      results.error('Typing "!" selects the matching tabs', e);
    }

    // "!" in a pasted text, and inside ">", "*" and "?" searches, selects nothing
    try {
      const setup = await selectSetup();
      const wrong = [];
      const pasted = await driver.executeScript(() => {
        const input = document.getElementById('search');
        input.value = 'selqa!';
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: 'selqa!' }));
        return input.value;
      });
      await sleep(200);
      let state = await selectionState();
      if (pasted !== 'selqa!' || state.tabs.length) wrong.push({ pasted, state });

      for (const start of ['>sel', '*selqa', '?selqa']) {
        await setSearchQuery(driver, '');
        await typeKeys(`${start}!`);
        state = await selectionState();
        if (state.value !== `${start}!` || state.tabs.length || state.bar !== null) wrong.push({ start, state });
      }
      await selectCleanup();

      const name = 'A pasted "!", or "!" inside a ">", "*" or "?" search, selects nothing';
      if (wrong.length === 0) results.pass(name);
      else results.fail(name, JSON.stringify(wrong));
    } catch (e) {
      results.error('"!" inside other searches', e);
    }

    // When nothing can be selected, the search text stays, without the "!", and a hint says why
    try {
      const setup = await selectSetup();
      const got = {};
      for (const query of ['', 'zzqnomatch', 'selqp']) {
        await setSearchQuery(driver, query);
        await typeKeys('!');
        got[query] = await selectionState();
      }
      await selectCleanup();

      const name = '"!" with an empty box, no matching tab or only pinned matches selects nothing and shows a hint';
      const ok = (s, value, hint) => s.value === value && s.hint === hint && s.tabs.length === 0 && s.bar === null;
      if (ok(got[''], '', 'Type a search, then ! to select the tabs it finds') &&
          ok(got.zzqnomatch, 'zzqnomatch', 'No open tabs match, so nothing was selected') &&
          ok(got.selqp, 'selqp', "Pinned tabs can't be selected"))
        results.pass(name);
      else
        results.fail(name, JSON.stringify(got));
    } catch (e) {
      results.error('"!" that selects nothing shows a hint', e);
    }

    // Tab, Ctrl/Cmd+click and clicking the box each select a tab row or unselect it.
    // A Ctrl/Cmd+click doesn't switch to the tab.
    try {
      const setup = await selectSetup();
      await setSearchQuery(driver, 'selqb');
      const selectedTitle = async () => driver.executeScript(() =>
        document.querySelector('#results li.selected .tab-text > span').textContent);
      const firstTitle = await selectedTitle();
      await typeKeys(Key.TAB);
      const afterTab = await selectionState();
      const focusKept = await driver.executeScript(() => document.activeElement.id);
      await typeKeys(Key.TAB);
      const afterSecondTab = await selectionState();

      const modifier = IS_MAC ? Key.COMMAND : Key.CONTROL;
      const rows = await driver.findElements(By.css('#results li.tab'));
      await driver.actions().keyDown(modifier).click(rows[1]).keyUp(modifier).perform();
      await sleep(300);
      const afterClick = await selectionState();
      const closedAfterClick = await driver.executeScript(() => window.__closed);

      await driver.findElement(By.css('#results li.in-selection .select-box')).click();
      await sleep(300);
      const afterBox = await selectionState();
      const closedAfterBox = await driver.executeScript(() => window.__closed);
      await selectCleanup();

      const name = 'Tab, Ctrl/Cmd+click and clicking the box select or unselect a tab row without switching tabs';
      if (afterTab.tabs.join(',') === firstTitle && afterTab.bar === '1 tab selected' && focusKept === 'search' &&
          afterSecondTab.tabs.length === 0 && afterSecondTab.bar === null &&
          afterClick.tabs.length === 1 && afterClick.tabs[0] !== firstTitle && !closedAfterClick &&
          afterBox.tabs.length === 0 && !closedAfterBox)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ firstTitle, afterTab, focusKept, afterSecondTab, afterClick, closedAfterClick, afterBox }));
    } catch (e) {
      results.error('Tab and Ctrl/Cmd+click select a tab row', e);
    }

    // The bar's Clear button and Esc both clear the selection. With nothing selected, Esc
    // is left to Firefox, which closes the popup.
    try {
      const setup = await selectSetup();
      await typeKeys('selqa!');
      const before = await selectionState();
      await driver.findElement(By.id('clearSelection')).click();
      await sleep(300);
      const afterClear = await selectionState();
      const clearRows = await resultRowLabels();

      await typeKeys('selqa!');
      await typeKeys(Key.ESCAPE);
      const afterEsc = await selectionState();
      const escLeftAlone = await driver.executeScript(() => {
        const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
        document.getElementById('search').dispatchEvent(e);
        return !e.defaultPrevented;
      });
      await selectCleanup();

      const name = 'The Clear button and Esc clear the selection, and Esc with nothing selected is left alone';
      if (before.bar === '4 tabs selected' && afterClear.tabs.length === 0 && afterClear.bar === null &&
          !clearRows.some(r => r.startsWith('[') || r.startsWith('##')) &&
          afterEsc.tabs.length === 0 && afterEsc.bar === null && escLeftAlone)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ before, afterClear, clearRows, afterEsc, escLeftAlone }));
    } catch (e) {
      results.error('Clearing the selection', e);
    }

    // The "Selected" commands are listed first only while tabs are selected, with counts
    try {
      const setup = await selectSetup();
      await setSearchQuery(driver, '>');
      const without = (await getCommandRows()).titles;
      await setSearchQuery(driver, '');
      await typeKeys('selqa!');
      await setSearchQuery(driver, '>');
      const withSelection = (await getCommandRows()).titles;
      const selected = await getSelectedIndex(driver);
      await setSearchQuery(driver, '>selected');
      const filtered = (await getCommandRows()).titles;

      await setSearchQuery(driver, '>clear the');
      await pressKey(driver, 'Enter');
      await sleep(300);
      const afterClear = await selectionState();
      const closed = await driver.executeScript(() => window.__closed);
      await selectCleanup();

      const expected = [
        'Move all 4 selected tabs to a new window',
        'Move the 3 selected tabs from other windows into this window',
        'Close all 4 selected tabs',
        'Copy the URLs of all 4 selected tabs',
        'Copy all 4 selected tabs as Markdown links',
        "Highlight the 1 selected tab in this window's tab bar",
        'Clear the selection'
      ];
      const name = 'While tabs are selected, ">" lists the "Selected" commands first, with counts, and Clear empties the selection';
      if (JSON.stringify(without) === JSON.stringify(ALL_COMMANDS) &&
          JSON.stringify(withSelection) === JSON.stringify([...expected, ...ALL_COMMANDS]) && selected === 0 &&
          JSON.stringify(filtered) === JSON.stringify(expected) &&
          afterClear.tabs.length === 0 && afterClear.value === '' && afterClear.bar === null && !closed)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ without, withSelection, selected, filtered, afterClear, closed }));
    } catch (e) {
      results.error('"Selected" commands in the command list', e);
    }

    // The titles say which selected tabs each command acts on, so two move commands with
    // different counts make sense together, and no title says "0". "Move into this
    // window" is hidden when every selected tab is already in this window. Private tabs
    // can't be opened in this test, so this checks the rules with stand-in tabs.
    try {
      await reopenPopup();
      const r = await driver.executeScript(() => {
        const current = { id: 1, windowId: 10, incognito: false };
        const tab = (id, windowId, incognito = false) => ({ id, windowId, incognito });
        const here = [2, 3, 4, 5, 6].map(id => tab(id, 10));
        const elsewhere = [7, 8, 9, 10, 11].map(id => tab(id, 11));
        const describe = (tabs) => ({
          newWindow: [newWindowTitle(tabs, current), newWindowUnavailableReason(tabs, current)],
          thisWindow: showThisWindowCommand(tabs, current)
            ? [thisWindowTitle(tabs, current), thisWindowUnavailableReason(tabs, current)] : 'hidden',
          highlight: [highlightTitle(tabs, current), highlightUnavailableReason(tabs, current)]
        });
        return {
          allHere: describe(here),
          mixed: describe([...here, ...elsewhere]),
          allElsewhere: describe(elsewhere),
          privateElsewhere: describe([tab(12, 12, true)]),
          somePrivate: describe([tab(13, 11), tab(14, 12, true)])
        };
      });

      const expected = {
        allHere: {
          newWindow: ['Move all 5 selected tabs to a new window', null],
          thisWindow: 'hidden',
          highlight: ['Highlight all 5 selected tabs in the tab bar', null]
        },
        mixed: {
          newWindow: ['Move all 10 selected tabs to a new window', null],
          thisWindow: ['Move the 5 selected tabs from other windows into this window', null],
          highlight: ["Highlight the 5 selected tabs in this window's tab bar", null]
        },
        allElsewhere: {
          newWindow: ['Move all 5 selected tabs to a new window', null],
          thisWindow: ['Move all 5 selected tabs into this window', null],
          highlight: ['Highlight all 5 selected tabs in the tab bar', 'None of the selected tabs are in this window']
        },
        privateElsewhere: {
          newWindow: ['Move 1 selected tab to a new window', "Private and normal tabs can't be moved together"],
          thisWindow: ['Move 1 selected tab into this window', "Private and normal tabs can't be moved together"],
          highlight: ['Highlight 1 selected tab in the tab bar', 'None of the selected tabs are in this window']
        },
        somePrivate: {
          newWindow: ['Move 1 of 2 selected tabs to a new window', null],
          thisWindow: ['Move the 1 selected tab from other windows into this window', null],
          highlight: ['Highlight both selected tabs in the tab bar', 'None of the selected tabs are in this window']
        }
      };
      // Selenium returns objects with their keys sorted, so compare them with sorted keys
      const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v))
        ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
      const name = 'Selected-tab command titles say which tabs they act on, never "0", and skip the other private or normal kind';
      if (JSON.stringify(sorted(r)) === JSON.stringify(sorted(expected))) results.pass(name);
      else results.fail(name, JSON.stringify(r));
    } catch (e) {
      results.error('Selected-tab command titles', e);
    }

    // Types `query` and "!" to select its tabs, then filters the command list with
    // `filter` and presses Enter, if the first command is titled `title`. Returns whether
    // it was. The "Selected" commands come first, so the filter only has to leave the
    // wanted one first.
    async function runSelectedCommand(query, filter, title) {
      await typeKeys(`${query}!`);
      await setSearchQuery(driver, `>${filter}`);
      const first = await driver.executeScript(() =>
        document.querySelector('#results li.command .command-title')?.textContent);
      if (first !== title) return first;
      await pressKey(driver, 'Enter');
      await sleep(1500);
      return true;
    }

    // Moving to a new window takes the selected tabs from every window: the popup's window
    // first, then window 2 (used more recently than window 3), each in its own order
    try {
      const setup = await selectSetup();
      const index = await runSelectedCommand('selqa', 'to a new window', 'Move all 4 selected tabs to a new window');
      const after = await windowLabels(setup);
      const closed = await driver.executeScript(() => window.__closed);
      await selectCleanup();

      const name = 'Moving selected tabs to a new window takes them from every window in order and leaves the rest';
      if (index === true && after.new === 'selqa-4,selqa-1,selqa-2,selqa-3^' &&
          after.w2 === 'selqp-pin*,selqb-1' && after.w3 === 'selqb-2' && after.main === 'popup^' && closed)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ index, after, closed }));
    } catch (e) {
      results.error('Moving selected tabs to a new window', e);
    }

    // Moving into this window takes the selected tabs from the other windows and leaves
    // the ones already in it where they are. The current tab stays in front.
    try {
      const setup = await selectSetup();
      await typeKeys('selqa-4!');
      const index = await runSelectedCommand('selqb', 'into this window', 'Move the 2 selected tabs from other windows into this window');
      const after = await windowLabels(setup);
      await selectCleanup();

      const name = 'Moving selected tabs into this window adds those from other windows at the end';
      if (index === true && after.main === 'popup^,selqa-4,selqb-1,selqb-2' &&
          after.w2 === 'selqp-pin*,selqa-1,selqa-2' && after.w3 === 'selqa-3' && after.new === undefined)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ index, after }));
    } catch (e) {
      results.error('Moving selected tabs into this window', e);
    }

    // Closing closes only the selected tabs, including ones closed by hand being skipped
    try {
      const setup = await selectSetup();
      await typeKeys('selqb!');
      // A selected tab closed after it was selected is skipped
      await driver.executeScript(async () => {
        const tab = (await browser.tabs.query({})).find(t => t.url === 'http://127.0.0.1:8080/selqb-2');
        await browser.tabs.remove(tab.id);
      });
      const index = await runSelectedCommand('selqa', 'close all 6', 'Close all 6 selected tabs');
      const after = await windowLabels(setup);
      await selectCleanup();

      const name = 'Closing selected tabs closes only them, and skips a selected tab that was already closed';
      // Window 3 loses all its tabs. Depending on a Firefox setting, the window closes or
      // keeps a new blank tab, which is labelled "popup" here.
      if (index === true && after.main === 'popup^' && after.w2 === 'selqp-pin*' &&
          (after.w3 === undefined || after.w3 === 'popup'))
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ index, after }));
    } catch (e) {
      results.error('Closing selected tabs', e);
    }

    // Closing more than 8 selected tabs asks first
    try {
      await driver.get(popupUrl);
      await sleep(1000);
      await selectCleanup();
      const win = await driver.executeScript(async () => {
        const urls = Array.from({ length: 9 }, (_, i) => `http://127.0.0.1:8080/selqc-${i + 1}`);
        const w = await browser.windows.create({ url: urls });
        await new Promise(r => setTimeout(r, 2000));
        const self = await browser.tabs.getCurrent();
        await browser.windows.update(self.windowId, { focused: true });
        return w.id;
      });
      await reopenPopup();
      await typeKeys('selqc!');
      await setSearchQuery(driver, '>close all 9');
      await pressKey(driver, 'Enter');
      await sleep(500);
      const confirm = await getCommandRows();
      const countBefore = await driver.executeScript(async (id) => (await browser.tabs.query({ windowId: id })).length, win);
      await pressKey(driver, 'Enter');
      await sleep(1000);
      const left = await driver.executeScript(async () =>
        (await browser.tabs.query({})).filter(t => t.url.includes('/selqc-')).length);
      await selectCleanup();

      const name = 'Closing 9 selected tabs asks first, and Enter closes them';
      if (JSON.stringify(confirm.titles) === JSON.stringify(['Yes, close 9 tabs', 'No, go back']) &&
          countBefore === 9 && left === 0)
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ confirm, countBefore, left }));
    } catch (e) {
      results.error('Closing 9 selected tabs asks first', e);
    }

    // Both copy commands copy the selected tabs in selection order, one per line. Real key
    // presses give the popup the user activation it needs to write to the clipboard.
    for (const [command, expected] of [
      ['copy the url', ['selqa-4', 'selqa-1', 'selqa-2', 'selqa-3'].map(n => `http://127.0.0.1:8080/${n}`).join('\n')],
      ['as markdown', ['selqa-4', 'selqa-1', 'selqa-2', 'selqa-3'].map(n => `[${n}](http://127.0.0.1:8080/${n})`).join('\n')]
    ]) {
      const name = `">${command}" copies the selected tabs in order, one per line`;
      try {
        const setup = await selectSetup();
        await typeKeys('selqa!');
        await typeKeys(`>${command}`);
        await typeKeys(Key.ENTER);
        await sleep(1200);
        await driver.executeScript(() => {
          const box = document.createElement('textarea');
          box.id = 'pasteBox';
          document.body.appendChild(box);
          box.focus();
        });
        await driver.findElement(By.id('pasteBox')).sendKeys(Key.chord(IS_MAC ? Key.COMMAND : Key.CONTROL, 'v'));
        await sleep(300);
        const pasted = await driver.executeScript(() => document.getElementById('pasteBox').value);
        await selectCleanup();

        if (pasted === expected) results.pass(name);
        else results.fail(name, JSON.stringify({ pasted, expected }));
      } catch (e) {
        results.error(name, e);
      }
    }

    // The highlight command multi-selects the selected tabs of the current window in the
    // tab bar. The current tab is selected too, so it stays in front. Tabs selected in
    // other windows are left alone.
    try {
      const setup = await selectSetup();
      await driver.executeScript(async () => { toggleTabSelection(await getCurrentTab()); });
      const index = await runSelectedCommand('selqa', 'tab bar', "Highlight the 2 selected tabs in this window's tab bar");
      const highlighted = await driver.executeScript(async (setup) => {
        const names = async (windowId) => (await browser.tabs.query({ windowId, highlighted: true }))
          .map(t => `${t.url.startsWith('http') ? new URL(t.url).pathname.slice(1) : 'popup'}${t.active ? '^' : ''}`).join(',');
        return { main: await names(setup.mainWindow), w2: await names(setup.w2), w3: await names(setup.w3) };
      }, setup);
      await selectCleanup();

      const name = 'Highlighting selected tabs multi-selects those in this window and keeps the current tab in front';
      if (index === true && highlighted.main === 'popup^,selqa-4' && highlighted.w2 === 'selqp-pin^' && highlighted.w3 === 'selqa-3^')
        results.pass(name);
      else
        results.fail(name, JSON.stringify({ index, highlighted }));
    } catch (e) {
      results.error('Highlighting selected tabs', e);
    }

    await driver.executeScript(() => browser.storage.local.remove('searchMode'));

    console.log('----- Running a Command -----');

    try {
      await driver.get(popupUrl);
      await sleep(1500);
      await refocusPopupTab();

      // Pin two tabs so the command has to keep them in front
      await driver.executeScript(async () => {
        const tabs = await browser.tabs.query({ currentWindow: true });
        for (const t of tabs.filter(t => t.title === 'Lemur' || t.title === 'Bobcat')) {
          await browser.tabs.update(t.id, { pinned: true });
        }
      });

      await driver.executeScript(() => { window.close = () => {}; });
      await setSearchQuery(driver, '>title');
      await pressKey(driver, 'Enter');
      await sleep(2000);

      const tabs = await driver.executeScript(async () =>
        (await browser.tabs.query({ currentWindow: true }))
          .map(t => ({ title: t.title || '', pinned: t.pinned })));

      const isSorted = (list) => list.every((t, i) => i === 0 || list[i - 1].title.localeCompare(t.title) <= 0);
      const pinned = tabs.filter(t => t.pinned);
      const unpinned = tabs.filter(t => !t.pinned);
      const pinnedFirst = tabs.findIndex(t => !t.pinned) === pinned.length;

      if (pinned.map(t => t.title).join(',') === 'Bobcat,Lemur' &&
          pinnedFirst && isSorted(pinned) && isSorted(unpinned) && unpinned.length > 1)
        results.pass('">title" + Enter sorts tabs by title and keeps pinned tabs first');
      else
        results.fail('">title" + Enter sorts tabs by title and keeps pinned tabs first', JSON.stringify(tabs));

    } catch (e) {
      results.error('">title" + Enter sorts tabs by title and keeps pinned tabs first', e);
    }

  } catch (e) {
    results.error('Test Suite', e);

  } finally {
    await cleanupBrowser(browser);
    if (geckodriver) await geckodriver.kill();
    server.close();
  }

  console.log('');
  results.summary();
  process.exit(results.exitCode());
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
