#!/bin/zsh
# Builds the standalone Booth Dashboard app (with Node.js inside it) and a .dmg to share, in build/.
#   zsh mac/package.sh
# Needs Apple's command line tools (xcode-select --install), Node.js and npm (to build the Companion module),
# and an internet connection the first time (it downloads the official Node.js builds from nodejs.org).
set -e
setopt null_glob
cd "$(dirname "$0")/.."
ROOT="$PWD"
NODE_VERSION="${NODE_VERSION:-24.23.0}"      # the Node.js version put inside the app
MIN_MACOS="13.5"                             # the oldest macOS that Node.js $NODE_VERSION runs on
VERSION="$(node -p "require('./package.json').version")"
OUT="$ROOT/build"
APP="$OUT/Booth Dashboard.app"
CACHE="$OUT/node-cache"
DMG="$OUT/Booth-Dashboard-$VERSION.dmg"
say() { print -P "%B== $1%b"; }

say "Booth Dashboard $VERSION, with Node.js $NODE_VERSION"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app" "$APP/Contents/Resources/companion-module" "$CACHE"

# 1. The app's outline: Info.plist (with this version) and icon
cp "Booth Dashboard.app/Contents/Info.plist" "$APP/Contents/Info.plist"
cp "Booth Dashboard.app/Contents/Resources/AppIcon.icns" "$APP/Contents/Resources/"
PB=/usr/libexec/PlistBuddy
$PB -c "Set :CFBundleVersion $VERSION" "$APP/Contents/Info.plist"
$PB -c "Delete :CFBundleShortVersionString" "$APP/Contents/Info.plist" 2>/dev/null || true
$PB -c "Add :CFBundleShortVersionString string $VERSION" "$APP/Contents/Info.plist"
$PB -c "Delete :LSMinimumSystemVersion" "$APP/Contents/Info.plist" 2>/dev/null || true
$PB -c "Add :LSMinimumSystemVersion string $MIN_MACOS" "$APP/Contents/Info.plist"
$PB -c "Delete :NSHumanReadableCopyright" "$APP/Contents/Info.plist" 2>/dev/null || true
$PB -c "Add :NSHumanReadableCopyright string $(sed -n 3p LICENSE). MIT License." "$APP/Contents/Info.plist"

# 2. The menu bar program and the NDI helper
say "Building the menu bar app"
zsh mac/build.sh "$APP"
say "Building the NDI helper"
zsh ndi/build.sh
cp bin/ndi-bridge "$APP/Contents/MacOS/ndi-bridge"

# 3. The server and the web app
say "Copying the server"
cp server.js live.js ndi.js satellite.js companion-catalog.js package.json "$APP/Contents/Resources/app/"
cp -R public "$APP/Contents/Resources/app/public"
cp LICENSE NOTICE.md "$APP/Contents/Resources/"
find "$APP/Contents/Resources" -name .DS_Store -delete

# 4. The Companion module
say "Packaging the Companion module"
( cd companion-module && { [ -d node_modules ] || npm install --no-audit --no-fund; } && rm -f *.tgz && npm run package >/dev/null )
MODULE=(companion-module/booth-dashboard-*.tgz)
cp "$MODULE[1]" "$APP/Contents/Resources/companion-module/"
cp "$MODULE[1]" "$OUT/booth-dashboard-companion-module-${MODULE[1]:t:r:s/booth-dashboard-/}.tgz"

# 5. Node.js: the official builds for Apple silicon and Intel, checked against nodejs.org's published checksums.
#    They stay exactly as Node.js signed them; the app runs the one that matches the Mac.
say "Adding Node.js $NODE_VERSION"
BASE="https://nodejs.org/dist/v$NODE_VERSION"
curl -fsSL "$BASE/SHASUMS256.txt" -o "$CACHE/SHASUMS256-$NODE_VERSION.txt"
for ARCH in arm64 x64; do
  TAR="node-v$NODE_VERSION-darwin-$ARCH.tar.gz"
  [ -f "$CACHE/$TAR" ] || curl -fL --progress-bar "$BASE/$TAR" -o "$CACHE/$TAR"
  ( cd "$CACHE" && grep " $TAR\$" "SHASUMS256-$NODE_VERSION.txt" | shasum -a 256 -c - ) \
    || { echo "Checksum mismatch for $TAR - deleting it. Run this script again."; rm -f "$CACHE/$TAR"; exit 1; }
  tar -xzf "$CACHE/$TAR" -C "$CACHE" "node-v$NODE_VERSION-darwin-$ARCH/bin/node" "node-v$NODE_VERSION-darwin-$ARCH/LICENSE"
  cp "$CACHE/node-v$NODE_VERSION-darwin-$ARCH/bin/node" "$APP/Contents/MacOS/node-$ARCH"
done
cp "$CACHE/node-v$NODE_VERSION-darwin-arm64/LICENSE" "$APP/Contents/Resources/Node.js-LICENSE"
"$APP/Contents/MacOS/node-$(uname -m | sed 's/x86_64/x64/')" --version >/dev/null

# 6. Sign: the NDI helper, then the whole app (ad-hoc: no Apple Developer ID, see the README)
say "Signing (ad-hoc)"
xattr -cr "$APP"
codesign --force --sign - "$APP/Contents/MacOS/ndi-bridge"
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"

# 7. The disk image: the app and a shortcut to Applications to drag it onto
say "Making the disk image"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/booth-dashboard-dmg.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/Booth Dashboard.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -quiet -volname "Booth Dashboard" -srcfolder "$STAGE" -fs HFS+ -format UDZO -imagekey zlib-level=9 "$DMG"

say "Done"
du -sh "$APP" "$DMG" "$OUT"/booth-dashboard-companion-module-*.tgz
shasum -a 256 "$DMG" "$OUT"/booth-dashboard-companion-module-*.tgz
