#!/usr/bin/env bash
# AppLens Android + iOS mobile automation prerequisites
set -euo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"

if [[ -x "$HOME/.local/jdk-17/Contents/Home/bin/java" ]]; then
  export JAVA_HOME="$HOME/.local/jdk-17/Contents/Home"
  export PATH="$JAVA_HOME/bin:$PATH"
fi

echo "==> Android (adb)"
if command -v adb >/dev/null 2>&1; then
  adb version | head -1
  adb devices -l
else
  echo "adb missing — brew install --cask android-platform-tools"
fi

echo
echo "==> iOS (simctl / Xcode)"
if xcrun simctl help >/dev/null 2>&1; then
  echo "simctl OK"
  xcrun simctl list devices available | head -40
else
  echo "simctl unavailable."
  echo "  Install full Xcode from the Mac App Store"
  echo "  Then: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
fi

if command -v idb >/dev/null 2>&1; then
  echo "idb OK (richer iOS UI automation)"
else
  echo "idb optional — for better iOS login tapping:"
  echo "  brew tap facebook/fb && brew install idb-companion"
  echo "  pipx install fb-idb"
fi

echo
echo "Open AppLens → Mobile Apps → pick Android or iOS → upload package → Install & automate."
