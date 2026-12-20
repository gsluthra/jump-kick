# AGENTS.md

Guidance for AI coding agents working in this repository. `CLAUDE.md` is a symlink to this file, so edit `AGENTS.md` only.

## Project

Jump-Kick is a Firefox extension (Manifest V2) for switching between open tabs with a fuzzy search popup. It is published on addons.mozilla.org as "Jump-Kick: Quick Tab Switcher".

There is no build step and no bundler. The files in `extension/` are loaded by Firefox exactly as written.

## Layout

- `extension/manifest.json`: extension manifest. The version here is the released version.
- `extension/popup/`: the popup UI. Its scripts are plain scripts that `popup.html` loads in order, sharing one global scope:
  - `search.js`: Fuse options, fuzzy and exact search, and match ranges for highlighting.
  - `bookmarks.js`: bookmark search, loading the bookmarks, and the optional "bookmarks" permission.
  - `tab-actions.js`: the tab and window operations behind the commands (sort, close, move, merge, reload, copy, pop out, full screen).
  - `hn-search.js`: the "Search this page on Hacker News" command and its data consent check.
  - `web-search.js`: the `?` web search and the list of search engines.
  - `selection.js`: selecting tabs with `!`, and the operations behind the commands for the selected tabs.
  - `commands.js`: the command list, its groups and icons, and the confirmation step.
  - `popup.js`: shared state, rendering, selection, keyboard handling and startup. It is loaded last and is the only script that runs code when it loads. The other files only define functions, constants and state, and may register event listeners. A new script goes before `popup.js` in `popup.html` and must also be added to `zip-package.sh`.
- `extension/popup/fuse.min.js`: vendored Fuse.js 7.1.0. Don't edit it.
- `extension/background/background.js`: opens the popup from the keyboard shortcut and sets the toolbar tooltip.
- `extension/options/`: the settings page. Settings are stored in `browser.storage.local`.
- `preview-popup.js`: Playwright script that screenshots the popup with sample tabs, for visual checks.
- `demo/`: records the demo GIF in `README.md` (`screenshots/demo.gif`). `make-demo.js` drives the real popup with key presses inside `stage.html`, a drawn browser window with sample tabs, and `stub.js` stands in for the `browser` API. It shows only the sample data in `stage.html`.
- `test.js`: Selenium integration tests that load the extension into a real Firefox.
- `zip-package.sh`: builds `jump-kick.zip` for uploading to addons.mozilla.org. It lists every packaged file explicitly, so add new extension files there. The zip is ignored by git: attach builds to GitHub Releases instead of committing them.
- `RELEASING.md`: the release checklist. Follow it when preparing a new version.
- `assets/`: source artwork that isn't shipped in the extension.
- `screenshots/`: images used by `README.md`. `screenshots/README.md` shows all of them with captions, and the main README links to it, so add new screenshots there.

## Running and testing

- Load the extension for manual testing: open `about:debugging` in Firefox, choose "This Firefox", click "Load Temporary Add-on", and select `extension/manifest.json`.
- Install test dependencies with `npm install`.
- Run the tests with `./run-tests.sh` (headless) or `node test.js` (shows the browser). Firefox must be installed.
- To check how the popup looks, run `node preview-popup.js [query] [light|dark] [output.png]`. It uses Playwright to open the popup in Firefox with sample tabs and saves a screenshot. Run `npx playwright install firefox` once first.
- To record the README demo GIF again after the popup changes, run `npm run demo`. Check the result before committing it.
- After running the tests or a Playwright script, check that no automated Firefox was left running: `ps -axo pid,command | grep -iE "marionette|juggler|geckodriver" | grep -v grep`. Selenium starts Firefox with `--marionette` and Playwright starts it with `-juggler`. A leftover one can stop the user from opening their own Firefox. Stop only the processes your own runs started, by their process id, and leave the user's own Firefox alone (it has neither flag).
- CI runs the same tests on every push and pull request to `main` (`.github/workflows/test.yml`).
- Add or update a test in `test.js` for every behavior change. A fix should come with a test that fails without it.

## Code conventions

- Use plain JavaScript with the `browser.*` WebExtensions API. Don't add frameworks or a build step.
- Insert tab titles, URLs and other page-controlled text with `textContent` or DOM APIs. Don't put them into `innerHTML`.
- Don't add manifest permissions unless the change needs them, and say why in the pull request.
- If a change affects what users see or do, update `README.md` to match.

## Git and GitHub

- Commit only when asked, and never push unless the request explicitly says to.
- Don't add any AI attribution to commits or pull requests. This means no `Co-Authored-By: Claude` trailer, no "Generated with Claude Code" line, and no similar text.
- Work on a branch, not directly on `main`.
- Other agent sessions may be working in this repository at the same time. Before creating or switching to a local branch, run `git status` and `git worktree list` and check that there are no changes you didn't make, and that no other session is working on the current branch (for example, a recent commit or open pull request you don't recognise). If you aren't sure, stop and ask the user before going on. Don't stash, reset or discard changes you didn't make.
- Issue titles start with the issue number in brackets, for example `[4] Match highlighting doesn't work on search results`. Create the issue first, then edit the title once the number is known.
- Add the `in-progress` label to an issue when work on it starts, and remove it when the issue is closed or work on it stops.
- Every issue has a "Done When" section with a checklist of things that can be verified. Before calling an issue finished, go through each item and confirm it, including a passing test run.
