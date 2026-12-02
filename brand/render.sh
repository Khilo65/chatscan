#!/bin/sh
# Re-render every PNG of the ChatScan icon from brand/*.svg (macOS: Chrome + sips).
# Run from anywhere:   sh brand/render.sh
#
# Chrome shows an SVG at its own size whatever the window, so every file is
# rendered at 1024 and downscaled with sips.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT=$(mktemp -d)
M=$ROOT/apps/mobile/assets

render() {  # render <svg path> <transparent: 0|1> <out.png>  — always 1024×1024
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --no-first-run \
    --user-data-dir="$OUT/profile" --window-size=1024,1024 \
    --default-background-color="$([ "$2" = 1 ] && printf 00000000 || printf FFFFFFFF)" \
    --screenshot="$OUT/shot.png" "file://$1" >/dev/null 2>&1
  mv "$OUT/shot.png" "$3"
}
shrink() {  # shrink <in.png> <size> <out.png>
  sips -z "$2" "$2" "$1" --out "$3" >/dev/null
}

render "$ROOT/brand/icon.svg" 0 "$OUT/icon.png"                # the tile, fine brackets
render "$ROOT/brand/icon-small.svg" 0 "$OUT/icon-small.png"    # the tile, bold brackets
render "$ROOT/brand/glyph.svg" 1 "$OUT/glyph.png"              # the bold glyph alone, inside the adaptive-icon safe zone

cp "$OUT/icon.png" "$M/icon.png"                               # iOS app icon (opaque, 1024)
cp "$OUT/icon.png" "$ROOT/.claude-plugin/icon.png"             # Claude plugin icon (512–2048 px)
shrink "$OUT/icon-small.png" 512 "$ROOT/packages/mcp/icon.png" # announced by the MCP server in its handshake
shrink "$OUT/icon-small.png" 48 "$M/favicon.png"
cp "$OUT/glyph.png" "$M/splash-icon.png"                       # only used once a standalone build sets a splash
shrink "$OUT/glyph.png" 512 "$M/android-icon-foreground.png"   # Android adaptive icon
shrink "$OUT/glyph.png" 432 "$M/android-icon-monochrome.png"
printf '%s' '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#0B0B0C"/></svg>' > "$OUT/bg.svg"
render "$OUT/bg.svg" 0 "$OUT/bg.png"
shrink "$OUT/bg.png" 512 "$M/android-icon-background.png"
rm -rf "$OUT"
echo "rendered: apps/mobile/assets/{icon,splash-icon,favicon,android-icon-*}.png, .claude-plugin/icon.png, packages/mcp/icon.png"
