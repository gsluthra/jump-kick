#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/jump-kick.zip"
rm -f "$OUT"

# List every file explicitly so stray files (.DS_Store, source artwork) never ship.
cd "$ROOT/extension"
zip -r "$OUT" \
  manifest.json \
  background/background.js \
  popup/popup.html popup/popup.css popup/fuse.min.js \
  popup/search.js popup/bookmarks.js popup/tab-actions.js popup/hn-search.js popup/web-search.js popup/selection.js popup/commands.js popup/popup.js \
  options/options.html options/options.js options/options.css \
  icons/icon-16.png icons/icon-32.png icons/icon-48.png icons/icon-96.png icons/icon-128.png

cd "$ROOT"
zip -j "$OUT" LICENSE.md NOTICE.md
