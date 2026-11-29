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

// Sets the highlight preference and reloads the popup, since the popup reads it on load
async function loadPopupWithHighlight(driver, popupUrl, enabled) {
  // Open the popup first: browser.storage only exists on extension pages
  await driver.get(popupUrl);
  await sleep(500);
  await driver.executeScript((on) =>
    browser.storage.local.set({ highlightEnabled: on }), enabled);
  await driver.get(popupUrl);
  await sleep(1500);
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
      extensions: [EXT_DIR]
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

    await driver.get(popupUrl);
    await sleep(1500);

    // Typing "sort" shows the sorting command rows (prepended)
    try {
      await setSearchQuery(driver, 'sort');

      const commandTitles = await driver.executeScript(() => {
        const rows = Array.from(document.querySelectorAll('#results li.command .command-row'));
        return rows.map(r => (r.textContent || '').replace(/^⚡\s*/u, '').trim());
      });

      const expected = [
        'Sort tabs by URL',
        'Sort tabs by domain',
        'Sort tabs by title',
        'Sort tabs by last accessed'
      ];

      const firstIsCommand = await driver.executeScript(() => {
        const first = document.querySelector('#results li');
        return !!first && first.classList.contains('command');
      });

      if (!firstIsCommand) {
        results.fail('Sort commands prepended to results', 'First item not a command');
      } else {
        results.pass('Sort commands prepended to results');
      }

      if (commandTitles.length >= expected.length &&
          expected.every((t, i) => commandTitles[i] === t)) {
        results.pass('Typing "sort" shows 4 sorting commands');
      } else {
        results.fail('Typing "sort" shows 4 sorting commands', JSON.stringify({ commandTitles }));
      }

    } catch (e) {
      results.error('Typing "sort" shows sorting commands', e);
    }

    // Short query "s" should not show any commands
    try {
      await setSearchQuery(driver, 's');

      const commandCount = await driver.executeScript(() =>
        document.querySelectorAll('#results li.command').length
      );

      if (commandCount === 0) results.pass('Short query does not show commands');
      else results.fail('Short query does not show commands', commandCount);

    } catch (e) {
      results.error('Short query does not show commands', e);
    }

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
          imgCount: li.querySelectorAll('img').length,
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
          row.imgCount === 1 &&                       // only the favicon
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

    // Reset the preference so later tests start from the default
    await loadPopupWithHighlight(driver, popupUrl, false);

    console.log('----- Keyboard Navigation -----');

    await driver.get(popupUrl);
    await sleep(1500);


    // Check that down arrow moves selection down and up arrow moves it back up
    try {

      await pressKey(driver, 'ArrowDown');
      await sleep(200);

      const idx = await getSelectedIndex(driver);

      if (idx === 1) results.pass('Down arrow moves selection');
      else results.fail('Down arrow moves selection', idx);

    } catch (e) {
      results.error('Down arrow navigation', e);
    }

    try {

      await pressKey(driver, 'ArrowUp');
      await sleep(200);

      const idx = await getSelectedIndex(driver);

      if (idx === 0) results.pass('Up arrow moves selection');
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

      const visible = await isSelectedVisible(driver);

      if (visible)
        results.pass('Selected item visible after scroll');
      else
        results.fail('Selected item visible after scroll');

    } catch (e) {
      results.error('Selected item visible after scroll', e);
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

    // Brings the popup's own tab back to the front so each test starts from the same state
    async function refocusPopupTab() {
      await driver.executeScript(async () => {
        const self = await browser.tabs.getCurrent();
        await browser.tabs.update(self.id, { active: true });
      });
      await sleep(300);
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

    try {
      const title = await activateFirstResult('dolphin', () =>
        driver.executeScript(() => document.querySelector('#results li').click()));

      if (title === 'Dolphin') results.pass('Click switches to the matched tab');
      else results.fail('Click switches to the matched tab', title);

    } catch (e) {
      results.error('Click switches to the matched tab', e);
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
