#!/bin/zsh
# Builds bin/person-detect, the helper that finds people in camera pictures for auto tracking
# (Apple's Vision framework). mac/build.sh and mac/package.sh run this. Tries each installed macOS SDK.
cd "$(dirname "$0")"
mkdir -p ../bin
setopt null_glob
TMP="$(mktemp -d "${TMPDIR:-/tmp}/person-detect-build.XXXXXX")" || { echo "Could not make a temporary folder"; exit 1; }
trap 'rm -rf "$TMP"' EXIT
for SDK in $(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX*.sdk 2>/dev/null | sort -r); do
  ok=1
  for ARCH in arm64 x86_64; do
    swiftc -O -swift-version 5 -sdk "$SDK" -module-cache-path "$TMP/cache" -target $ARCH-apple-macos12.0 -o "$TMP/pd-$ARCH" person-detect.swift 2>$TMP/err.txt || { ok=0; break; }
  done
  if [ $ok = 1 ]; then
    lipo -create $TMP/pd-arm64 $TMP/pd-x86_64 -output ../bin/person-detect && codesign --force --sign - ../bin/person-detect 2>/dev/null
    echo "Built bin/person-detect with $SDK"; exit 0
  fi
done
cat $TMP/err.txt
echo "Couldn't build the auto tracking helper — install the Xcode Command Line Tools (xcode-select --install)"; exit 1
