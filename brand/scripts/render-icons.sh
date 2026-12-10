#!/usr/bin/env bash
# Rasterize brand/icons/*.svg to PNG using headless Chrome (no extra deps).
# Usage: brand/scripts/render-icons.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
render() { # src.svg size out.png
  local src="$1" size="$2" out="$3"
  cat > "$TMP/r.html" <<HTML
<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}img{display:block;width:${size}px;height:${size}px}</style></head>
<body><img src="file://$src"></body></html>
HTML
  "$CHROME" --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --default-background-color=00000000 --allow-file-access-from-files \
    --window-size="${size},${size}" --screenshot="$out" "file://$TMP/r.html" >/dev/null 2>&1
  echo "wrote $out"
}
I="$DIR/icons"
render "$I/icon-16.svg"     16  "$I/icon-16.png"
render "$I/icon.svg"        32  "$I/icon-32.png"
render "$I/icon.svg"        48  "$I/icon-48.png"
render "$I/icon-store.svg" 128  "$I/icon-128.png"
render "$I/icon-off-16.svg" 16  "$I/icon-off-16.png"
render "$I/icon-off.svg"    32  "$I/icon-off-32.png"
render "$I/icon-off.svg"    48  "$I/icon-off-48.png"
render "$I/icon-off-store.svg" 128 "$I/icon-off-128.png"
rm -rf "$TMP"
