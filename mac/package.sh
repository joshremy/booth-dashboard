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
VERSION="${VERSION:-$(node -p "require('./package.json').version")}"   # VERSION=0.9.0 builds an "older" copy, to test Check for Updates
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
say "Building the auto tracking helper"
zsh vision/build.sh
cp bin/person-detect "$APP/Contents/MacOS/person-detect"

# 3. The server and the web app
say "Copying the server"
cp server.js live.js ndi.js tracker.js satellite.js companion-catalog.js updater.js package.json "$APP/Contents/Resources/app/"
node -e 'const [f, v] = process.argv.slice(1); const p = require(f); p.version = v; require("fs").writeFileSync(f, JSON.stringify(p, null, 2) + "\n")' "$APP/Contents/Resources/app/package.json" "$VERSION"
cp -R public "$APP/Contents/Resources/app/public"
cp LICENSE NOTICE.md "$APP/Contents/Resources/"
find "$APP/Contents/Resources" -name .DS_Store -delete

# 4. The Companion module
say "Packaging the Companion module"
MV=$(node -p 'require("./companion-module/package.json").version')
[[ "$MV" == $(node -p 'require("./companion-module/companion/manifest.json").version') ]] || { echo "companion-module: package.json and companion/manifest.json versions differ"; exit 1; }
grep -q "MODULE_VERSION = '$MV'" companion-module/src/client.js || { echo "companion-module: set MODULE_VERSION in src/client.js to $MV"; exit 1; }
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
codesign --force --sign - "$APP/Contents/MacOS/person-detect"
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"

# 7. The disk image: the app, a shortcut to Applications to drag it onto, the Terminal command,
#    and a background picture with the steps (mac/dmg/). Finder lays out the window, so the first
#    time macOS asks whether Terminal may control Finder: click OK.
say "Making the disk image"
VOL="Booth Dashboard"
MNT="/Volumes/$VOL"
[ -e "$MNT" ] && { echo "A disk called \"$VOL\" is open. Eject it in Finder, then run this again."; exit 1; }
WORK="$(mktemp -d "${TMPDIR:-/tmp}/booth-dashboard-dmg.XXXXXX")"
STAGE="$WORK/stage"
trap 'hdiutil detach "$MNT" -quiet -force 2>/dev/null; rm -rf "$WORK"' EXIT
mkdir -p "$STAGE/.background"
ditto "$APP" "$STAGE/Booth Dashboard.app"
ln -s /Applications "$STAGE/Applications"
cp "mac/dmg/Finish installing.html" "$STAGE/"
# The background picture, drawn at 1x and 2x (Retina) and combined into one TIFF
for SDK in $(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX*.sdk 2>/dev/null | sort -r); do
  swiftc -O -sdk "$SDK" -module-cache-path "$WORK/cache" -o "$WORK/draw" mac/dmg/background.swift 2>"$WORK/err.txt" && break
done
[ -x "$WORK/draw" ] || { cat "$WORK/err.txt"; echo "Couldn't build mac/dmg/background.swift"; exit 1; }
"$WORK/draw" "$WORK"
tiffutil -cathidpicheck "$WORK/background.png" "$WORK/background@2x.png" -out "$STAGE/.background/background.tiff" >/dev/null 2>&1

# A writable image to arrange, then a compressed copy of it to share
SIZE=$(( $(du -sm "$STAGE" | cut -f1) + 40 ))
hdiutil create -quiet -volname "$VOL" -srcfolder "$STAGE" -fs HFS+ -format UDRW -size ${SIZE}m "$WORK/rw.dmg"
hdiutil attach -quiet -readwrite -noverify -noautoopen "$WORK/rw.dmg"
# (perl alarm: give up after 5 minutes rather than hang, e.g. on a build machine with nobody to click OK)
perl -e 'alarm shift; exec @ARGV' 300 osascript <<APPLESCRIPT || echo "Warning: Finder couldn't lay out the window (was Terminal allowed to control Finder?). The disk image still works, with a plain window."
tell application "Finder"
  tell disk "$VOL"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 920, 588}
    set opts to the icon view options of container window
    set arrangement of opts to not arranged
    set icon size of opts to 88
    set text size of opts to 13
    set background picture of opts to file ".background:background.tiff"
    set position of item "Booth Dashboard.app" of container window to {190, 165}
    set position of item "Applications" of container window to {530, 165}
    set position of item "Finish installing.html" of container window to {600, 338}
    set extension hidden of item "Finish installing.html" of container window to true
    update without registering applications
    delay 1
    close
    open
    delay 1
    close
  end tell
end tell
APPLESCRIPT
for i in {1..20}; do [ -f "$MNT/.DS_Store" ] && break; sleep 0.5; done
rm -rf "$MNT/.fseventsd" "$MNT/.Trashes"
chmod -Rf go-w "$MNT" 2>/dev/null || true
sync
hdiutil detach "$MNT" -quiet || { sleep 2; hdiutil detach "$MNT" -quiet -force; }
rm -f "$DMG"
hdiutil convert "$WORK/rw.dmg" -quiet -format UDZO -imagekey zlib-level=9 -o "$DMG"

say "Done"
du -sh "$APP" "$DMG" "$OUT"/booth-dashboard-companion-module-*.tgz
shasum -a 256 "$DMG" "$OUT"/booth-dashboard-companion-module-*.tgz
