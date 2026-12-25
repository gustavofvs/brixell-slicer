#!/usr/bin/env bash
# Opens the packed app the way a person would, and fails when it does not stay open.
# For CI and the release only: it installs the app on this computer, and on macOS it puts Homebrew
# out of reach for a moment, so a library that only this computer has does not hide a broken app.
# Usage: scripts/open-packed-app.sh <folder with the bundles, e.g. target/release/bundle>
set -euo pipefail

bundle=${1:?folder with the bundles}
seconds=20
if [ "${CI:-}" != "true" ]; then
  echo "This script changes the computer it runs on. Run it on CI." >&2
  exit 1
fi

stays_open() {
  local name=$1
  shift
  echo "Opening $name"
  "$@" &
  local pid=$!
  sleep "$seconds"
  if ! kill -0 "$pid" 2>/dev/null; then
    local code=0
    wait "$pid" || code=$?
    echo "::error::$name closed by itself (exit code $code)."
    exit 1
  fi
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  echo "$name stayed open."
}

case "$(uname -s)" in
  Darwin)
    app=$(find "$bundle/macos" -maxdepth 1 -name '*.app' | head -1)
    binary=$(find "$app/Contents/MacOS" -type f | head -1)
    # Without Xcode 26 Tauri leaves the layered icon (AppIcon.icon) out and only logs it.
    icon=$(plutil -extract CFBundleIconName raw "$app/Contents/Info.plist" || true)
    layers=$(xcrun assetutil --info "$app/Contents/Resources/Assets.car" || true)
    if [ -z "$icon" ] || [[ "$layers" != *IconImageStack* ]] || [[ "$layers" != *NSAppearanceNameDarkAqua* ]]; then
      echo "::error::The app was packed without its layered macOS icon."
      exit 1
    fi
    echo "The app has its layered icon ($icon)."
    # Homebrew lives here on Apple Silicon and on Intel.
    hidden=()
    restore() { for dir in ${hidden[@]+"${hidden[@]}"}; do sudo mv "$dir.away" "$dir"; done; }
    trap restore EXIT
    for dir in /opt/homebrew /usr/local/opt /usr/local/Cellar; do
      if [ -e "$dir" ]; then
        sudo mv "$dir" "$dir.away"
        hidden+=("$dir")
      fi
    done
    for cpu in $(lipo -archs "$binary"); do
      if arch "-$cpu" /usr/bin/true 2>/dev/null; then
        stays_open "the macOS app ($cpu)" arch "-$cpu" "$binary"
      else
        echo "::warning::This computer cannot run $cpu apps, so that part was not opened."
      fi
    done
    ;;
  Linux)
    sudo apt-get install -y "$(realpath "$(find "$bundle/deb" -name '*.deb' | head -1)")"
    stays_open "the .deb" xvfb-run -a brixell-desktop
    # Ending xvfb-run leaves the app behind, and a second one would hand over to it and close.
    pkill -x brixell-desktop || true
    while pgrep -x brixell-desktop >/dev/null; do sleep 0.2; done
    # By name: the packing tools are AppImages too, and can be left in the same folder.
    image=$(realpath "$(find "$bundle/appimage" -name 'Brixell*.AppImage' | head -1)")
    chmod +x "$image"
    stays_open "the AppImage" xvfb-run -a "$image" --appimage-extract-and-run
    ;;
  *)
    setup=$(find "$bundle/nsis" -name '*-setup.exe' | head -1)
    # Git Bash would turn /S into a path.
    MSYS_NO_PATHCONV=1 "$setup" /S
    exe=$(find "$(cygpath "$LOCALAPPDATA")/Brixell Slicer" -maxdepth 1 -name 'brixell-desktop.exe' | head -1)
    stays_open "the Windows app" "$exe"
    ;;
esac
