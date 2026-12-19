# ![Jump-Kick Icon](extension/icons/icon-128.png) Jump-Kick: Lightning Fast Tab Switcher for Firefox

**Jump-Kick** lets you instantly jump to any open tab using a powerful fuzzy search — just like a command palette for your browser.

Hit a shortcut, type a few letters, and *kick* straight to the tab you want. You can also use this for triggering commands like Close, Move, Full screen, Search the web, etc. with a few key strokes! 

This plugin is very useful when you are sharing your screen in a meeting, and want to quickly switch over to the tab that supports your narrative - without the interruption of hunting for the right tab, or inadvertently sharing a window whose content you didn't want this audience to see. It also is an antidote to my OCD. Give it a try. Its opensource, safe and quick!

![Tests](https://github.com/gsluthra/jump-kick/actions/workflows/test.yml/badge.svg)

![Jump-Kick in action: typing "bbc anthropic" finds one tab among 25, "anthropic!" selects every Anthropic tab and ">" moves them to a new window, and "*claude cheat" finds a bookmark](screenshots/demo.gif)

---

## 📦 Install from the Firefox Add-ons Store

1. Open firefox.
2. Go to URL: https://addons.mozilla.org/en-US/firefox/addon/jump-kick-quick-tab-switcher/
3. Click on "Add to Firefox" button.
4. Select "Pin to toolbar" (so you can always see it).
5. You should now be able to use the Extension (Cmd+Shift+Space on mac, or Control+Shift+Space on windows).

Jump-Kick works best on Firefox 115 or later. On older versions it still works, but with several windows open the list may not be in the exact order you last used your tabs. The settings page shows a note when this applies.

---

## ⚡ Features

- 🔍 **Fuzzy Search Across All Tabs**  
  Find tabs by partial words, small typos, or fragments of URLs. Each word you type is matched on its own, in any order, so `git jum` finds "GitHub - gsluthra/jump-kick". A single letter matches tabs that have a word starting with it, so `j` finds "jump-kick" but not "Ninja", and `git j` narrows the results for `git` as you type. The part of a URL after `?` or `#` isn't searched, so tracking parameters and ids don't cause false matches.

- ↩️ **Jump Back to the Previous Tab**  
  When the popup opens, the tab you used before the current one is already selected. Press the shortcut and then **Enter** to switch back to it, and do it again to return.

- 🕒 **Smart Ordering**  
  Recently used tabs appear first, so the ones you care about are always on top.

- ↕️ **Commands (type `>`)**  
  Type `>` to list commands: sort the current window's tabs by **URL**, **domain**, **title**, or **last accessed**, close groups of tabs, move groups of tabs to a new window, merge all windows into one, reload every tab in the window, pop the current tab out into its own window, view it in full screen, copy its URL, search Hacker News for discussions of it, or open the settings page. Type more after `>` to filter, for example `>dom`, `>close`, `>move`, `>merge`, `>reload` or `>copy`.

- ☑️ **Select Tabs (type `!`)**  
  Type `!` after a search to select the tabs it found, for example `atlassian!`. Search again to add more, then type `>` to move, close or copy all the selected tabs at once. See [Selecting tabs](#selecting-tabs).

- ⭐ **Bookmarks (type `*`)**  
  Matching bookmarks are listed in their own section below the matching tabs, so you can reopen a page you closed. Type `*` to search only bookmarks, for example `*jira`. See [Searching your bookmarks](#searching-your-bookmarks).

- 🌐 **Web Search (type `?`)**  
  Type `?` to search the web, for example `?tides`. Firefox’s default search engine comes first, with your other search engines below it. If no open tab matches a normal search, the web search is offered as well. See [Searching the web](#searching-the-web).

- 🎚️ **Exact Search Mode**  
  With many tabs open, switch to Exact mode in Settings to show only tabs that contain what you typed. With several words, for example `github pulls`, a tab must contain all of them.

- ⌨️ **Keyboard First**  
  Navigate results with arrow keys and press **Enter** to switch.

- 🚀 **Zero Distractions**  
  No tracking. Tab search runs locally; nothing is sent anywhere unless you choose to search the web or run the Hacker News command.

- 🌓 **Auto Light/Dark Mode**  
  Matches your Firefox theme automatically.

- 🎯 **Optional Match Highlighting**  
  Highlight matched characters (can be toggled in Settings).

---

## ⌨️ Keyboard Shortcut

Default shortcut:

**Mac:** `Command + Shift + Space`  
**Windows/Linux:** `Ctrl + Shift + Space`

You can change this anytime:

Open `about:addons`, click the gear icon ⚙ in the top right corner, and choose **Manage Extension Shortcuts**.

---

## 🖱 How to Use

1. Press the shortcut  
2. Start typing part of a tab’s title or URL (the part before any `?` or `#`)  
   - Or type `>` to see commands, and keep typing to filter them (for example `>title`)
   - Or type `*` to search only your bookmarks (for example `*jira`)
   - Or type `?` to search the web (for example `?tides`)
   - Or type `!` after a search to select the tabs it found (for example `atlassian!`), then `>` for commands on them
   - If you already typed something, type `>`, `*` or `?` after it to switch: `move` followed by `>` becomes `>move`. For `?`, you can turn this off in the settings
3. Use ↑ ↓ arrow keys to select  
4. Press **Enter** to jump

---

## 🧠 Screenshots

### Searching your tabs

Before you type anything, the popup lists the open tabs from all your windows (or only the current window, if you choose that in the settings), starting with the tab you're on and then the rest, most recently used first. The second row, the tab you used before the current one, is selected, so pressing **Enter** straight away switches back to it. Type a few letters and only the matching tabs are shown, with the first match selected. Press **Enter** to switch to the selected tab, or click the gear in the top right corner to open the settings page. A tab without its own icon, such as an `about:` page, shows a grey globe, as in Firefox's tab bar.

<img src="screenshots/1_light-theme-screenshot.jpg" alt="Searching tabs in the light theme" width="536">

### Dark theme

The popup follows your Firefox theme, so it switches to dark colours when Firefox uses a dark theme. Here, `gith` matches three open tabs, with matching bookmarks listed below them.

<img src="screenshots/2_dark-theme-screenshot.jpg" alt="Matching tabs and bookmarks in the dark theme" width="536">

### Match highlighting

With highlighting turned on in the settings, the text that matches each word of your search is marked in each tab's title and URL. When a word only matches with a typo, the closest matching part is marked instead.

<img src="screenshots/4_light_theme_with_Highlights_on.jpg" alt="Search results with matched letters highlighted" width="536">

### Commands

Type `>` to see the commands. Keep typing to filter the list. Each command has an icon for its type and shows its group name on the right, with a line between groups. A row of hints under the list shows the keys: ↑ and ↓ to move, Enter to run the selected command, and Esc to close the popup.

The commands are grouped by type:

- **Sort** the current window's tabs by URL, domain, title or last accessed time.
- **Close** tabs in the current window. If a command would close more than 8 tabs, the popup asks first: choose **Yes, close** (selected, so Enter confirms) or **No, go back**.
  - **Close duplicate tabs** keeps one tab for each URL. URLs that differ only in the part after `#` count as the same. The current tab is kept if it has duplicates, and otherwise the most recently used copy is kept.
  - **Close tabs from this domain** closes every tab on the current tab's domain, including the current tab.
  - **Close tabs to the right** and **Close tabs to the left** close the tabs on that side of the current tab.
  - **Close other tabs** closes every tab except the current tab.
- **Move** tabs from the current window into one new window. The moved tabs keep their order. If there is nothing to move, no window is opened.
  - **Move tabs to the right to a new window** moves the current tab and the tabs to its right, and the current tab stays active in the new window. From the last tab, it moves just that tab. A pinned current tab stays where it is, and only the tabs to its right move.
  - **Move tabs to the left to a new window** moves the tabs to the left of the current tab. The current tab stays where it is.
  - **Move tabs from this domain to a new window** moves every tab on the current tab's domain, including the current tab.
- **Merge all windows into this one** moves the tabs from all your other windows to the end of the current window, and the emptied windows close. The most recently used window's tabs come first, and each window's tabs keep their order. Pinned tabs stay pinned. Private windows are only merged with other private windows, and normal windows with normal windows. If more than 8 tabs would move, the popup asks first: choose **Yes, move** (selected, so Enter confirms) or **No, go back**. With only one window open, the command is shown greyed out with the note "Only one window is open". Filter for it with `>merge`.
- **Reload all tabs in this window** reloads every tab in the current window, including pinned tabs. Tabs in other windows aren't reloaded. If the window has more than 8 tabs, the popup asks first: choose **Yes, reload all** (selected, so Enter confirms) or **No, go back**.
- **Pop out current tab into a new window** moves the current tab into a window of its own. It does nothing for a pinned tab or for the only tab in a window.
- **View current tab in full screen** puts the window into full screen, the same as pressing F11. While the window is in full screen, the command is called **Exit full screen** and puts the window back the way it was.
- **Copy** the current tab's details to the clipboard:
  - **Copy URL** copies the URL.
  - **Copy title and URL** copies the title on one line and the URL on the next.
  - **Copy page details as Markdown** copies a Markdown link on one line, such as `[Page title](https://example.com/page)`.
- **Search this page on Hacker News** opens a new tab, next to the current one, with a search on [hn.algolia.com](https://hn.algolia.com/) for Hacker News stories submitted with the current page's URL. Filter for it with `>hn`. Before searching, the URL is cleaned up so it matches how it was most likely submitted: the `https://`, a leading `www.`, the part after `#` and tracking parameters such as `utm_source` are removed. On a site's home page the search shows stories from across the whole site. The command only works on `http` and `https` pages. On other pages, such as a new tab or an `about:` page, it is shown greyed out with the note "Only works on web pages", and it can't be selected. You can hide it completely in the settings.
- **Open settings** opens the settings page.

#### Why Firefox asks for permission before the Hacker News search

Running **Search this page on Hacker News** sends the current page's URL to hn.algolia.com, in the address of the tab it opens. Jump-Kick doesn't send anything else, and doesn't contact any site on its own. Firefox counts page URLs as "browsing activity", so Jump-Kick lists it as optional data, and Firefox asks for your permission the first time you run the command. If you say yes, the search opens. If you say no, nothing is sent and nothing opens. You can change your answer at any time in `about:addons`, on Jump-Kick's page. The settings page also shows whether you have given permission.

The close and move commands never close or move pinned tabs, and sorting keeps pinned tabs in front of the others. Merging windows is the exception: it brings pinned tabs along and keeps them pinned.

Here, `>sort` shows only the sort commands.

<img src="screenshots/5_sort-tabs-command-options.jpg" alt="The sort commands shown after typing &quot;>sort&quot;" width="536">

Typing `>` on its own lists all the commands, grouped by type. Scroll down, or keep pressing ↓, to reach the last ones: **Copy page details as Markdown**, **Search this page on Hacker News** and **Open settings**.

<img src="screenshots/7_command-list-light.png" alt="The command list shown after typing &quot;>&quot;, in the light theme" width="536">

Here, `>re` narrows the list to the commands that match, including **Reload all tabs in this window**.

<img src="screenshots/8_reload-command-filter-dark.png" alt="The commands matching &quot;>re&quot;, in the dark theme" width="536">

### Selecting tabs

You can select several tabs and then run one command on all of them, for example to move all your Atlassian tabs into a window of their own.

1. Type a search, then `!`. For example, `atlassian!` selects every open tab that matches "atlassian", and the search box clears.
2. To add more tabs, search again and type `!`, for example `jira!`.
3. Type `>`. The commands for the selected tabs are listed first, so pressing **Enter** moves them to a new window.

While tabs are selected:

- A bar under the search box shows how many tabs are selected, a reminder that **Tab** selects a row and `>` lists the commands, and a **Clear** button.
- Each tab row has a box, ticked for selected tabs. With nothing typed, the selected tabs are listed first, under **Selected**.
- Press **Tab** to select or unselect the highlighted row, or Ctrl+click it (Cmd+click on macOS). Clicking a row's box does the same.
- Press **Esc** to clear the selection. With nothing selected, Esc closes the popup as usual.

The selection lasts until the popup closes. Pinned tabs can't be selected. `!` only selects tabs when you type it in a tab search. In a `>`, `*` or `?` search, or in pasted text, it is an ordinary character. If nothing matches, nothing is selected and the popup says why.

The commands for selected tabs are in the **Selected** group. Each title says how many tabs it acts on. When a command acts on only some of the selected tabs, the title says which ones, for example **Move the 5 selected tabs from other windows into this window**.

- **Move selected tabs to a new window** moves them into one new window. They can come from any window. The tabs from the most recently used window come first, and the tabs from each window keep their order.
- **Move selected tabs into this window** moves the selected tabs from other windows to the end of the current window. Selected tabs already in the current window stay where they are. When every selected tab is already in the current window, this command isn't listed.
- **Close selected tabs** closes them. If more than 8 tabs would close, the popup asks first.
- **Copy the URLs of selected tabs** and **Copy selected tabs as Markdown links** copy one line for each tab, in the same order as the move commands.
- **Highlight selected tabs in the tab bar** multi-selects the selected tabs of the current window in Firefox's tab bar, as if you had Ctrl+clicked them. You can then drag them together, or right-click one to use Firefox's own tab menu. Firefox always includes the tab in front in a multi-selection, so if the current tab isn't selected, one of the selected tabs comes to the front. Firefox can't multi-select tabs in more than one window, so selected tabs in other windows are left out.
- **Clear the selection** unselects every tab.

Firefox can't move tabs between private and normal windows, so the move commands only take the selected tabs of the same kind as the current window.

### Searching your bookmarks

When you type a search, up to 5 matching bookmarks (or more, if you change this in the settings) are listed under a **Bookmarks** heading, below the matching tabs. Open tabs always come first. Each bookmark row has a star icon, the bookmark's title, its folder and URL (for example `Bookmarks Toolbar › Work · https://jira.example.com/board`) and a **Bookmark** label on the right. Press **Enter** on a bookmark to open it in a new tab next to the current one. If no tabs match, the first bookmark is selected, and the **Search the web** row is still listed below the bookmarks, in case they aren't what you were looking for.

To search only bookmarks, start the search with `*`. Here, `*jump` finds a bookmark in the Work folder.

<img src="screenshots/10_bookmark-search.png" alt="A bookmark found by typing &quot;*jump&quot;" width="536">

Bookmarks are searched the same way as tabs, using the Fuzzy or Exact search mode. In a normal search, a bookmark whose page is already open in a tab is not listed, because the tab is listed instead. A `*` search lists it, since it shows no tabs. Only `http` and `https` bookmarks are listed, so bookmarklets, saved searches and `file:` or `about:` pages are left out.

#### Why Firefox asks for permission before searching bookmarks

Jump-Kick only reads your bookmarks once you allow it. Until then, a `*` search, or a search that matches no tabs, shows a **Search your bookmarks too** row. Choose it and Firefox asks whether Jump-Kick may read your bookmarks. Your bookmarks stay in Firefox and are not sent anywhere. You can withdraw the permission at any time in `about:addons`, on Jump-Kick's page, and you can turn bookmark search off in the settings.

### Searching the web

Start the search with `?` to search the web, for example `?tides`, and press **Enter**. The first row, already selected, uses Firefox's default search engine. In a private window that row says "the web" instead of the engine's name, because Firefox can use a different default there. The rows below it are the other search engines set up in Firefox, so press ↓ to pick one of those instead. You can add or remove engines, and change the default, in Firefox's own search settings. This works even when open tabs match what you typed. Everything after the `?` is searched as you typed it, so `>`, `*` and `?` have no special meaning there.

<img src="screenshots/9_web-search-prefix.png" alt="The search engines listed after typing &quot;?tides&quot;, with the default engine selected" width="536">

Any search engine you add to Firefox is listed under `?` too. For example, to search Hacker News stories, open Firefox's settings, go to **Search**, and under **Search Shortcuts** choose **Add**. Give it a name and the URL `https://hn.algolia.com/?query=%s&type=story`. Then type `?rust async` and pick the Hacker News row to search Hacker News for "rust async".

Typing `?` after other text also switches to a web search, so `tides` followed by `?` becomes `?tides`. If you often type question marks when searching for tabs, choose **Only at the start** in the settings, and a `?` typed after other text stays part of the tab search.

If none of your open tabs match, the popup offers to search the web for what you typed, using Firefox's default search engine. When bookmarks match, the web search row comes after them.

<img src="screenshots/6_web-search-if-no-results.jpg" alt="The web search row shown when no tab matches" width="536">

### Settings

The settings page shows your keyboard shortcut and lets you choose the search mode (Fuzzy or Exact), choose whether the popup shows tabs from all windows or only the current one, choose whether `?` starts a web search anywhere in the search box or only at the start, turn match highlighting on or off, turn hints on or off, turn bookmark search on or off, choose how many bookmarks to show, and hide the "Search this page on Hacker News" command.

<img src="screenshots/3_preferences-screenshot3.jpg" alt="The settings page" width="536">

---

## ⚙️ Settings

Open the settings page in any of these ways:

- Click the gear button in the top right corner of the popup
- Type `>settings` in the popup and press **Enter**
- **about:addons → Jump-Kick → Preferences**

Available options:

- Search mode: **Fuzzy** (default) or **Exact**
- Tabs to show: **All windows** (default) or **Current window only**. With **Current window only**, the popup lists and searches only the tabs of the window you opened it from. Commands such as sort, close, move and reload always act on the current window either way.
- Typing `?` to search the web: **Anywhere** (default) or **Only at the start**
- Toggle highlighting of matched search characters
- **Show hints**: on (default) or off
- Turn **Search bookmarks** on or off (on by default)
- **Bookmarks to show, at most**: 5 (default), 10, 20 or 50. This applies to normal and `*` searches.
- Show or hide the **Search this page on Hacker News** command (shown by default)

---

## 🗼 Why Jump-Kick?

Browsers make it easy to open tabs…  
but hard to *find* the one you need.

Jump-Kick gives you:

- The speed of Spotlight  
- The feel of VS Code’s command palette  
- The simplicity of a single shortcut

---

## 🔒 Privacy

Jump-Kick:

- Does **not** collect data  
- Reads tab titles and URLs **locally** to power search  
- Reads your bookmarks **locally**, only after you allow it, to list them in search results  
- Sends your search to a search engine only when you choose a **web search** row. Firefox runs the search with its default engine, or with the one you pick  
- Sends the current page's URL to hn.algolia.com only when you run **Search this page on Hacker News**. Firefox versions with built-in data consent ask for your permission first

---

## 🧩 Local Development Install

1. In firefox, open a new tab and type `about:debugging`
2. On the left side, select: **This Firefox**
3. Click **Load Temporary Add-on**
4. Select `extension/manifest.json` (inside this repository)
5. You should now be able to use the Extension.

---


## 🛠 Development

This extension is built using the Firefox WebExtensions API.

Main components (under `extension/`):

- `extension/popup/` — Popup UI (`popup.html`, `popup.css`, and the scripts `popup.js`, `search.js`, `bookmarks.js`, `commands.js`, `tab-actions.js`, `selection.js`, `hn-search.js` and `web-search.js`)  
- `extension/background/` — Keyboard shortcut + tooltip (`background.js`)  
- `extension/options/` — Settings page (`options.html`, `options.js`, `options.css`)  
- `fuse.min.js` (in `extension/popup/`) — Fuse.js fuzzy search library

To run the integration tests, install Firefox, then:

```sh
npm install
./run-tests.sh   # headless
node test.js     # shows the browser
```

The demo GIF at the top of this README is recorded by a script, so it can be made again when the popup changes. It runs the real popup code in a drawn browser window with sample tabs, and saves `screenshots/demo.gif`:

```sh
npx playwright install firefox   # once
npm run demo
```

---

## 🌟 Contributing

Ideas, improvements, and pull requests are welcome!

If you find a bug or have a feature idea, open an issue.

---

## 📄 License

Licensed under the Apache License, Version 2.0.  
See the LICENSE.md and NOTICE.md file for details.

---

Made with ⚡ for people who live in too many tabs.