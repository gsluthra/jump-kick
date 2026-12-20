# ![Jump-Kick Icon](extension/icons/icon-128.png) Jump-Kick: Quick Tab Switcher for Firefox

Jump-Kick is a Firefox extension that opens a search box over your tabs. Press a shortcut, type a few letters of a tab's title or URL, and press Enter to switch to it. The same box also runs commands on your tabs, such as close, move, sort and copy, and searches your bookmarks and the web.

I built it because I share my screen in meetings a lot. It lets me go straight to the tab I want to show without scrolling through the tab bar, and without briefly showing a window the audience shouldn't see.

[Install from Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/jump-kick-quick-tab-switcher/) · [Privacy](#privacy) · [License (Apache 2.0)](#license) · [All screenshots](screenshots/)

![Tests](https://github.com/gsluthra/jump-kick/actions/workflows/test.yml/badge.svg)

![Jump-Kick in action: typing "bbc anthropic" finds one tab among 25, "anthropic!" selects every Anthropic tab and ">" moves them to a new window, and "*claude cheat" finds a bookmark](screenshots/demo.gif)

## Contents

- [Install](#install)
- [How to use](#how-to-use)
- [Commands](#commands)
- [Settings](#settings)
- [Privacy](#privacy)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Install

1. Open the [Jump-Kick page on Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/jump-kick-quick-tab-switcher/) in Firefox and click **Add to Firefox**.
2. Press **Cmd+Shift+Space** on macOS, or **Ctrl+Shift+Space** on Windows and Linux, to open it.

To change the shortcut, open `about:addons`, click the gear icon in the top right corner, and choose **Manage Extension Shortcuts**.

Jump-Kick works best on Firefox 115 or later.

## How to use

Press the shortcut and start typing. Tabs are matched by title and URL, with small typos allowed, and listed most recently used first. When the popup opens, the tab you used before the current one is already selected, so the shortcut followed by **Enter** switches back and forth between two tabs.

| Type | To |
|---|---|
| a few letters | search your open tabs |
| `>` | list commands, for example `>close` or `>move` |
| `*` | search only your bookmarks, for example `*jira` |
| `?` | search the web with any of your Firefox search engines, for example `?tides` |
| `!` after a search | select the tabs it found, for example `atlassian!`, then type `>` to run a command on all of them |

Use ↑ and ↓ to pick a result, **Enter** to open it, **Tab** to select a tab, and **Esc** to close the popup.

Matching bookmarks are also listed below the matching tabs in a normal search. If nothing matches, the popup offers a web search instead.

<img src="screenshots/2_dark-theme-screenshot.jpg" alt="Matching tabs and bookmarks in the dark theme" width="536">

## Commands

- **Sort** the window's tabs by URL, domain, title or last accessed time.
- **Close** duplicate tabs, tabs from this domain, tabs to the right or left, or all other tabs.
- **Move** tabs to the right or left, or tabs from this domain, to a new window.
- **Merge** all windows into the current one.
- **Reload** all tabs in the window.
- **Pop out** the current tab into its own window, or view it in **full screen**.
- **Copy** the current tab's URL, its title and URL, or a Markdown link.
- **Search this page on Hacker News**, to find discussions of the page you're on.
- For selected tabs: move them to a new window or into this one, close them, copy their URLs or Markdown links, or highlight them in the tab bar.

Close and move commands never touch pinned tabs. When a command would close, move or reload more than 8 tabs, the popup asks first.

<img src="screenshots/7_command-list-light.png" alt="The command list shown after typing &quot;>&quot;, in the light theme" width="536">

## Settings

Open the settings with the gear button in the popup, or by typing `>settings`. You can choose:

- Fuzzy (default) or Exact search.
- Tabs from all windows (default) or only the current window.
- Whether `?` starts a web search anywhere in the search box or only at the start.
- Whether to highlight matched characters, show hints, and search bookmarks, and how many bookmarks to show.
- Whether to show the Hacker News command.

## Privacy

Jump-Kick doesn't collect any data, and has no analytics or tracking. Tab titles, URLs and bookmarks are searched locally, inside Firefox.

Something leaves your computer only when you ask for it:

- A **web search** sends your search to the search engine you pick.
- **Search this page on Hacker News** sends the current page's URL to hn.algolia.com. Firefox asks for your permission the first time.

Reading bookmarks is optional: Firefox asks for permission the first time you search them. You can withdraw either permission at any time in `about:addons`.

The extension uses the `tabs`, `activeTab`, `storage` and `search` permissions, plus the optional `bookmarks` permission. All the source code is in [`extension/`](extension/).

## Development

There is no build step. To load your local copy, open `about:debugging` in Firefox, choose **This Firefox**, click **Load Temporary Add-on**, and select `extension/manifest.json`.

To run the integration tests, install Firefox, then:

```sh
npm install
./run-tests.sh   # headless
node test.js     # shows the browser
```

The demo GIF is recorded by a script, so it can be made again when the popup changes:

```sh
npx playwright install firefox   # once
npm run demo
```

## Contributing

Ideas, improvements and pull requests are welcome. If you find a bug or have a feature idea, please [open an issue](https://github.com/gsluthra/jump-kick/issues).

## License

Jump-Kick is licensed under the Apache License, Version 2.0. See [LICENSE.md](LICENSE.md) and [NOTICE.md](NOTICE.md) for details.
