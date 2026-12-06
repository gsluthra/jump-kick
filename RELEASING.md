# Release checklist

Follow these steps to publish a new version of Jump-Kick to addons.mozilla.org (AMO) and GitHub Releases. Agents should go through every step in order and tell the user about any step that was skipped or failed.

Releases are named `jump-kick-v<version>`, for example `jump-kick-v2.1`. The version must match `version` in `extension/manifest.json`.

## 1. Decide what goes into the release

- [ ] List the merged pull requests since the last release: `git log <last-tag>..main --merges --oneline`. Find the last tag with `gh release list --limit 1`.
- [ ] Check open issues with `gh issue list --state open` and ask the user whether any of them should be finished before releasing.
- [ ] Agree on the new version number with the user. Use a minor bump (2.0 to 2.1) for new features and a patch bump (2.1 to 2.1.1) for fixes only.

## 2. Prepare the release branch

- [ ] Create a branch from an up-to-date `main`, for example `release-2.1`.
- [ ] Update `version` in `extension/manifest.json`. AMO rejects an upload whose version it has already seen.
- [ ] Check that `README.md` describes every new or changed feature, and update the screenshots in `screenshots/` if the popup looks different.
- [ ] If any new files were added under `extension/`, check that `zip-package.sh` lists them.
- [ ] If the manifest gained new permissions or data collection permissions since the last release, note them for the AMO reviewer notes in step 5. Compare with `git diff <last-tag>..main -- extension/manifest.json`.

## 3. Test

- [ ] Run `./run-tests.sh` and confirm every test passes.
- [ ] Load `extension/manifest.json` from `about:debugging` in Firefox and try the new features by hand. For a quick visual check, run `node preview-popup.js` in both light and dark mode.
- [ ] Commit the release changes, open a pull request, and wait for CI to pass. Merge only when the user approves.

## 4. Build the package

- [ ] On the merged `main`, run `./zip-package.sh` to create `jump-kick.zip`.
- [ ] Run `unzip -l jump-kick.zip` and check that it contains the manifest, the background, popup and options files, all icons, `LICENSE.md` and `NOTICE.md`, and nothing else (no `.DS_Store`, no source artwork).
- [ ] Don't commit the zip. It is ignored by git.

## 5. Publish on addons.mozilla.org

The user does this step, because it needs their AMO account. Agents should prepare the text below and hand it over.

- [ ] Upload `jump-kick.zip` as a new version at the AMO developer hub.
- [ ] Release notes: a short list of what changed, written for users.
- [ ] Reviewer notes: explain any new permissions or data collection, why they are needed, and whether they are optional.
- [ ] Update the AMO listing description and screenshots if the features changed.
- [ ] Wait for the AMO review to pass and the new version to appear on the listing page.

## 6. Publish the GitHub Release

- [ ] Ask the user for approval, then create the tag and release:

  ```sh
  gh release create jump-kick-v2.1 jump-kick.zip --target main \
    --title "v2.1: <short summary>" --notes-file <notes.md>
  ```

- [ ] Use the same release notes as on AMO. Mark new items with `[new]` and fixes with `[fix]`, matching earlier releases.

## 7. Announce on LinkedIn (optional)

Ask the user whether they want to announce the release. If they do, draft a post for them to review and publish themselves. Agents must not post on their behalf.

- [ ] Keep the post short: one or two sentences on what Jump-Kick does, then three to five of the most useful changes in plain language.
- [ ] Include the AMO link: https://addons.mozilla.org/en-US/firefox/addon/jump-kick-quick-tab-switcher/
- [ ] Optionally include the GitHub Release link and one screenshot or short screen recording of a new feature.
- [ ] Add a few relevant hashtags, for example `#Firefox #BrowserExtension #Productivity #OpenSource`.
- [ ] Give the user the draft as plain text so they can paste it into LinkedIn.

## 8. Wrap up

- [ ] Close any issues that shipped in this release, if they aren't closed already.
- [ ] Tell the user what was released, the version number, and links to the AMO listing and GitHub Release.
