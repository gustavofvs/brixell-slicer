#!/usr/bin/env bash
# Tries the Linux setup from beginning to end with a real mouse, in a home of
# its own. Needs a display (CI: xvfb-run). Pictures go to target/setup-shots.
set -euo pipefail
cd "$(dirname "$0")/.."
setup=$PWD/target/release/bundle/Brixell-Slicer-Setup-Linux.run
shots=$PWD/target/setup-shots
mkdir -p "$shots"
HOME=$(mktemp -d)
export HOME LANG=pt_BR.UTF-8 WINIT_UNIX_BACKEND=x11
unset WAYLAND_DISPLAY XDG_DATA_HOME XDG_CONFIG_HOME XDG_CACHE_HOME
mkdir -p "$HOME/Desktop"
app=$HOME/.local/share/brixell-slicer/Brixell-Slicer.AppImage
entry=$HOME/.local/share/applications/com.brixell.slicer.desktop
fail() { echo "::error::$1"; exit 1; }
shot() { import -window root "$shots/linux-$1.png"; }
window() { timeout 20 xdotool search --sync --onlyvisible --class brixell-setup | tail -1; }
# Clicks a point of the window, which is 880 by 540.
click() { xdotool mousemove --window "$1" "$2" "$3" sleep 0.2 click 1; }

# A real key press: the window ignores the ones xdotool sends straight to it.
escape() { xdotool windowfocus "$1" sleep 0.2 key Escape 2>/dev/null || true; }

echo "Install with the window"
"$setup" &
w=$(window); sleep 1.5; shot 1-hello
click "$w" 665 356; sleep 0.8; shot 2-options   # Opções
click "$w" 740 369; sleep 0.4                    # Abrir quando terminar: off
shot 3-choices
click "$w" 520 450; sleep 0.5; shot 4-busy       # Instalar
for _ in $(seq 40); do [ -f "$HOME/Desktop/com.brixell.slicer.desktop" ] && break; sleep 0.25; done
sleep 2.5; shot 5-done
escape "$w"; wait
[ -x "$app" ] || fail "the app is not there"
desktop-file-validate "$entry" || fail "bad menu entry"
grep -q "MimeType=model/stl" "$entry" || fail "no file types"

echo "Install again without a window, then see what the window says"
"$setup" --silent
"$setup" & w=$(window); sleep 1.5; shot 6-again; escape "$w"; wait

echo "Remove with the window"
mkdir -p "$HOME/.local/share/com.brixell.slicer"
"$(dirname "$app")/uninstall" &
w=$(window); sleep 1.5; shot 7-remove
click "$w" 520 386; sleep 0.4; shot 8-removing   # Remover
sleep 3; shot 9-removed
escape "$w"; wait
[ ! -e "$(dirname "$app")" ] && [ ! -e "$entry" ] || fail "something stayed behind"
[ -d "$HOME/.local/share/com.brixell.slicer" ] || fail "the settings are gone"
echo "All good"
