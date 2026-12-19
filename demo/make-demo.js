// Records the demo GIF shown in README.md: the real popup code, inside a drawn browser
// window with 25 sample tabs (stage.html). The popup gets a stand-in `browser` object
// (stub.js) backed by the stage, so tabs switch and move on screen. Each frame is a
// screenshot taken after a real key press, with its own display time.
//
// Everything shown is sample data from stage.html. Nothing is read from your own
// browser, and only the stage page is captured, not the screen.
//
// Usage: node demo/make-demo.js [output.gif]   (default: screenshots/demo.gif)
// Set DUMP=<folder> to also save every frame as a PNG, for checking them one by one.
// Run `npx playwright install firefox` once before the first use.
const http = require('http');
const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const ROOT = path.join(HERE, '..');
const OUTPUT = process.argv[2] || path.join(ROOT, 'screenshots/demo.gif');
const { firefox } = require('playwright');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const { PNG } = require('pngjs');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    let file;
    if (url === '/stage.html') file = path.join(HERE, 'stage.html');
    else if (url.startsWith('/popup/') || url.startsWith('/icons/')) file = path.join(ROOT, 'extension', url);
    if (!file || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const server = await serve();
  const port = server.address().port;
  const browser = await firefox.launch();
  const frames = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, colorScheme: 'light' });
    await page.addInitScript({ path: path.join(HERE, 'stub.js') });
    await page.goto(`http://127.0.0.1:${port}/stage.html`);
    await page.waitForTimeout(300);

    const wait = (ms) => page.waitForTimeout(ms);
    const snap = async (delay) => frames.push({ png: await page.screenshot(), delay });
    const stage = (fn, ...args) => page.evaluate(([fn, args]) => window.stage[fn](...args), [fn, args]);
    const caption = (html) => stage('caption', html);
    const popup = () => page.frame({ url: /\/popup\/popup\.html/ });

    // Shows the shortcut badge, then opens the popup with the search box focused
    async function openPopup() {
      await stage('keys', true);
      await snap(450);
      await stage('openPopup');
      await wait(400);
      await popup().focus('#search');
      await stage('keys', false);
      await snap(350);
    }

    // Types `text` one key at a time, with a frame after each key
    async function type(text, perKey = 70) {
      for (const ch of text) {
        await page.keyboard.type(ch);
        await wait(40);
        await snap(perKey);
      }
    }

    async function press(key) {
      await page.keyboard.press(key);
      await wait(250);
    }

    // The problem: too many tabs to read
    await caption('25 tabs open. Where was that one?');
    await snap(1500);

    // 1. Find a tab: "bbc" lists the BBC tabs, "anthropic" narrows to one
    await caption('<b>1</b>Press <kbd>⌘⇧Space</kbd> and type');
    await openPopup();
    await type('bbc');
    await snap(800);
    await type(' anthropic');
    await snap(900);
    await press('Enter');
    await snap(1000);

    // 2. Select every Anthropic tab with "!"
    await caption('<b>2</b>Type <kbd>!</kbd> to select every match');
    await openPopup();
    await type('anthropic');
    await snap(600);
    await type('!');
    await snap(1500);

    // 3. Move them into a new window
    await caption('<b>3</b>Type <kbd>&gt;</kbd> and Enter to move them to a new window');
    await type('>');
    await snap(1100);
    await press('Enter');
    await snap(500);
    await page.evaluate(() => window.demo.finishMove());
    for (let i = 1; i <= 8; i++) {
      await stage('showSecondWindow', i / 8);
      await snap(i === 8 ? 1500 : 40);
    }

    // 4. Bookmarks
    await caption('<b>4</b>Type <kbd>*</kbd> to search your bookmarks');
    await openPopup();
    await type('*claude cheat');
    await snap(1100);
    await press('Enter');
    await snap(1200);

    await stage('endcard');
    await snap(3000);
  } finally {
    await browser.close();
    server.close();
  }

  if (process.env.DUMP) {
    fs.mkdirSync(process.env.DUMP, { recursive: true });
    frames.forEach((f, i) => fs.writeFileSync(path.join(process.env.DUMP, `f${String(i).padStart(2, '0')}-${f.delay}.png`), f.png));
  }
  const { width, height } = PNG.sync.read(frames[0].png);
  const gif = GIFEncoder();
  for (const f of frames) {
    const { data } = PNG.sync.read(f.png);
    const palette = quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: f.delay });
  }
  gif.finish();
  fs.writeFileSync(OUTPUT, gif.bytes());
  const seconds = frames.reduce((s, f) => s + f.delay, 0) / 1000;
  console.log(`Saved ${OUTPUT}: ${frames.length} frames, ${seconds.toFixed(1)} s, ${(fs.statSync(OUTPUT).size / 1e6).toFixed(2)} MB`);
})();
