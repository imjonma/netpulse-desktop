#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

echo "==> Generating AppIcon.icns..."
mkdir -p macos/AppIcon.iconset
swift macos/gen_icon.swift macos/icon_1024.png
sips -z 16 16     macos/icon_1024.png --out macos/AppIcon.iconset/icon_16x16.png >/dev/null
sips -z 32 32     macos/icon_1024.png --out macos/AppIcon.iconset/icon_16x16@2x.png >/dev/null
sips -z 32 32     macos/icon_1024.png --out macos/AppIcon.iconset/icon_32x32.png >/dev/null
sips -z 64 64     macos/icon_1024.png --out macos/AppIcon.iconset/icon_32x32@2x.png >/dev/null
sips -z 128 128   macos/icon_1024.png --out macos/AppIcon.iconset/icon_128x128.png >/dev/null
sips -z 256 256   macos/icon_1024.png --out macos/AppIcon.iconset/icon_128x128@2x.png >/dev/null
sips -z 256 256   macos/icon_1024.png --out macos/AppIcon.iconset/icon_256x256.png >/dev/null
sips -z 512 512   macos/icon_1024.png --out macos/AppIcon.iconset/icon_256x256@2x.png >/dev/null
sips -z 512 512   macos/icon_1024.png --out macos/AppIcon.iconset/icon_512x512.png >/dev/null
cp macos/icon_1024.png macos/AppIcon.iconset/icon_512x512@2x.png
iconutil -c icns macos/AppIcon.iconset -o macos/AppIcon.icns

echo "==> Packaging NetPulse.app..."
rm -rf NetPulse.app
mkdir -p NetPulse.app/Contents/MacOS NetPulse.app/Contents/Resources
cp macos/Info.plist NetPulse.app/Contents/Info.plist
cp macos/AppIcon.icns NetPulse.app/Contents/Resources/AppIcon.icns
cp server.mjs NetPulse.app/Contents/Resources/server.mjs
cp -R public NetPulse.app/Contents/Resources/public

echo "==> Compiling Swift WKWebView host..."
swiftc -O macos/NetPulseApp.swift -o NetPulse.app/Contents/MacOS/NetPulse -framework Cocoa -framework WebKit

echo "==> Signing NetPulse.app (ad-hoc)..."
codesign --force --deep --sign - NetPulse.app

echo "==> Build complete: $ROOT_DIR/NetPulse.app"
