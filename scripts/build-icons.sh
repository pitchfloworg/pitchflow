#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f "build/icon-1024.png" ]]; then
  echo "Error: build/icon-1024.png not found" >&2
  exit 1
fi

if [[ ! -f "build/dmg-raw.png" ]]; then
  echo "Error: build/dmg-raw.png not found" >&2
  exit 1
fi

# Ensure icon-1024.png is exact 1024x1024 PNG
sips -s format png -z 1024 1024 build/icon-1024.png --out build/icon-1024.png >/dev/null

rm -rf build/icon.iconset
mkdir -p build/icon.iconset src/renderer/public

for size in 16 32 128 256 512; do
  sips -z "$size" "$size" build/icon-1024.png --out "build/icon.iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" build/icon-1024.png --out "build/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done

iconutil -c icns build/icon.iconset -o build/icon.icns
sips -s format png -z 64 64 build/icon-1024.png --out src/renderer/public/favicon.png >/dev/null
rm -rf build/icon.iconset

# Resize DMG backdrop to exact 2x (1320x800) and 1x (660x400)
sips -s format png -z 800 1320 build/dmg-raw.png --out build/dmg-background@2x.png >/dev/null
sips -s format png -z 400 660 build/dmg-background@2x.png --out build/dmg-background.png >/dev/null

echo "✓ Built build/icon.icns, src/renderer/public/favicon.png, build/dmg-background.png (660x400), build/dmg-background@2x.png (1320x800)"
