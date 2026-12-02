#!/bin/zsh
# Rebuilds bin/ndi-bridge (only needed if you change ndi-bridge.c). Tries each installed macOS SDK.
cd "$(dirname "$0")"
mkdir -p ../bin
setopt null_glob
for SDK in $(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX*.sdk /Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX*.sdk 2>/dev/null | sort -r); do
  if clang -O2 -Wall -isysroot "$SDK" -mmacosx-version-min=12.0 -arch arm64 -arch x86_64 -o ../bin/ndi-bridge ndi-bridge.c \
      -framework CoreFoundation -framework CoreGraphics -framework ImageIO 2>/dev/null; then
    echo "Built bin/ndi-bridge with $SDK"; exit 0
  fi
done
echo "Build failed — install the Xcode Command Line Tools (xcode-select --install)"; exit 1
