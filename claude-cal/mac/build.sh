#!/bin/bash
# Builds "Claude Cal.app" on a Mac with Apple's command line tools. Run `npm ci && npm run build` first.
set -euo pipefail
cd "$(dirname "$0")/.."
APP="dist/Claude Cal.app"
rm -rf "$APP" dist/icon.iconset
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" dist/icon.iconset
for a in arm64 x86_64; do swiftc -O -swift-version 5 -target "$a-apple-macos13.0" mac/main.swift -o "dist/ClaudeCal-$a"; done
lipo -create dist/ClaudeCal-arm64 dist/ClaudeCal-x86_64 -output "$APP/Contents/MacOS/ClaudeCal"
cp mac/Info.plist "$APP/Contents/Info.plist"
cp dist/index.html "$APP/Contents/Resources/index.html"
for s in 16 32 128 256; do
  sips -z $s $s ../icon-512.png --out "dist/icon.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) ../icon-512.png --out "dist/icon.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns dist/icon.iconset -o "$APP/Contents/Resources/AppIcon.icns"
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"
"$APP/Contents/MacOS/ClaudeCal" --self-test
(cd dist && ditto -c -k --keepParent "Claude Cal.app" "Claude Cal.zip")
