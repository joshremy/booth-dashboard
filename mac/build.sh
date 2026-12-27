#!/bin/zsh
# Rebuilds the menu bar app inside "Booth Dashboard.app" (only needed if you change BoothDashboardMenu.swift).
# mac/package.sh passes the full path of another app to build into instead.
cd "$(dirname "$0")"
setopt null_glob
APP="${1:-../Booth Dashboard.app}"
# the source version also needs the auto tracking helper (mac/package.sh builds its own copy)
[ -z "$1" ] && { zsh ../vision/build.sh || echo "(Auto tracking won't work until the helper builds.)"; }
mkdir -p "$APP/Contents/MacOS"
OUT="$APP/Contents/MacOS/BoothDashboard"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/booth-dashboard-build.XXXXXX")" || { echo "Could not make a temporary folder"; exit 1; }
trap 'rm -rf "$TMP"' EXIT
for SDK in $(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX*.sdk 2>/dev/null | sort -r); do
  ok=1
  for ARCH in arm64 x86_64; do
    swiftc -O -swift-version 5 -sdk "$SDK" -module-cache-path "$TMP/cache" -target $ARCH-apple-macos12.0 -o "$TMP/bdm-$ARCH" BoothDashboardMenu.swift 2>$TMP/err.txt || { ok=0; break; }
  done
  if [ $ok = 1 ]; then
    lipo -create $TMP/bdm-arm64 $TMP/bdm-x86_64 -output "$OUT" && rm -f $TMP/bdm-arm64 $TMP/bdm-x86_64
    /usr/libexec/PlistBuddy -c "Set :CFBundleExecutable BoothDashboard" "$APP/Contents/Info.plist"
    rm -f "$APP/Contents/MacOS/launcher"
    codesign --force --sign - "$APP" 2>/dev/null
    echo "Built the menu bar app with $SDK"; exit 0
  fi
done
cat $TMP/err.txt
echo "Build failed — install the Xcode Command Line Tools (xcode-select --install)"; exit 1
