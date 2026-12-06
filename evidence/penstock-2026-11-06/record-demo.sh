#!/bin/bash
# Record the Penstock before/after run.
#
# Hiding the other apps did not hold: Codex is Electron and re-shows itself, so
# two takes caught it instead of the terminal. Full screen is the reliable answer,
# because a full-screen Terminal covers the desktop and nothing sits above it.
set -u
cd ~/Projects/clearance/evidence/penstock-2026-11-06

OUT=~/Projects/clearance/evidence/penstock-2026-11-06/demo
mkdir -p "$OUT"
rm -f "$OUT"/penstock-before-after.mov

show_hermes () {
  osascript -e 'tell application "System Events" to set visible of every process whose name contains "Hermes" to true' >/dev/null 2>&1
}
trap show_hermes EXIT

# Terminal forward, then full screen: one window, whole display, nothing above it.
osascript <<'AS' >/dev/null 2>&1
tell application "Terminal"
  activate
  set custom title of window 1 to "penstock"
end tell
delay 1
tell application "System Events"
  keystroke "f" using {control down, command down}
end tell
AS
sleep 5

# a clean prompt, on an empty screen
osascript <<'AS' >/dev/null 2>&1
tell application "Terminal"
  do script "export VIRTUAL_ENV_DISABLE_PROMPT=1; function precmd() { PROMPT='\$ ' }; PROMPT='\$ '; clear" in window 1
end tell
AS
sleep 2

screencapture -v -V720 -x "$OUT"/penstock-before-after.mov &
REC=$!
sleep 5

osascript <<'AS' >/dev/null 2>&1
tell application "Terminal"
  do script "cd ~/Projects/clearance/evidence/penstock-2026-11-06 && python3 demo-before-after.py" in window 1
end tell
AS

wait $REC

# back out of full screen
osascript <<'AS' >/dev/null 2>&1
tell application "System Events"
  keystroke "f" using {control down, command down}
end tell
AS

echo "wrote $OUT/penstock-before-after.mov"
ls -la "$OUT"/penstock-before-after.mov
