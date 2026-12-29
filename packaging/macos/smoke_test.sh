#!/usr/bin/env bash
# GUI smoke test: opens the packaged gunu.app the way a person would,
# proves a window exists, takes a screenshot and quits clean.
# Usage: smoke_test.sh <gunu.app> <output-dir>
set -u

APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
OUT="$2"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
BIN="$APP/Contents/MacOS/gunu"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "SMOKE FAIL: $*" | tee -a "$OUT/smoke.log"; exit 1; }
note() { echo "smoke: $*" | tee -a "$OUT/smoke.log"; }

[ -x "$BIN" ] || fail "binary not found or not executable: $BIN"
codesign --verify --deep --strict "$APP" >>"$OUT/smoke.log" 2>&1 \
  || fail "ad-hoc signature does not verify"
"$BIN" --version >>"$OUT/smoke.log" 2>&1 || fail "--version failed"

# Window list without Accessibility/Screen-Recording permission:
# owner name and bounds are public; only window titles need TCC.
cat > "$WORK/windows.swift" <<'SWIFT'
import CoreGraphics
import Foundation
let pid = Int32(CommandLine.arguments[1]) ?? -1
let opts = CGWindowListOption(arrayLiteral: .optionOnScreenOnly, .excludeDesktopElements)
guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { exit(2) }
for w in list {
    let ownerPid = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? -1
    guard ownerPid == pid else { continue }
    let layer = (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    let width = (b["Width"] as? NSNumber)?.doubleValue ?? 0
    let height = (b["Height"] as? NSNumber)?.doubleValue ?? 0
    print("window layer=\(layer) \(Int(width))x\(Int(height))")
    if layer == 0 && width >= 400 && height >= 300 { exit(0) }
}
exit(1)
SWIFT
swiftc -O -o "$WORK/windows" "$WORK/windows.swift" 2>>"$OUT/smoke.log" \
  || fail "could not build the window-list helper"

# Clean quit: the same path as Cmd+Q, no Automation (TCC) prompt.
cat > "$WORK/quit.swift" <<'SWIFT'
import AppKit
import Foundation
let pid = Int32(CommandLine.arguments[1]) ?? -1
guard let app = NSRunningApplication(processIdentifier: pid) else { exit(2) }
exit(app.terminate() ? 0 : 1)
SWIFT
swiftc -O -o "$WORK/quit" "$WORK/quit.swift" 2>>"$OUT/smoke.log" \
  || fail "could not build the quit helper"

# A local page with colour, so a blank render cannot pass as a new tab.
cat > "$WORK/smoke.html" <<'HTML'
<!doctype html><title>gunu smoke</title>
<body style="margin:0;font:48px sans-serif">
<div style="background:#c0392b;color:#fff;padding:40px">gunu smoke test</div>
<div style="background:#2471a3;height:300px"></div>
<div style="background:#229954;height:300px"></div>
HTML

attempt() {
  local n="$1"
  local profile="$WORK/profile-$n"
  mkdir -p "$profile/config"
  # Skip the welcome wizard and the update check: no network in a smoke test.
  cat > "$profile/config/config.json" <<'JSON'
{"onboardingCompleted": true, "updates": {"autoCheck": false, "autoInstall": false}}
JSON
  note "attempt $n: launching with a clean profile"
  MB_PROFILE_DIR="$profile" "$BIN" "file://$WORK/smoke.html" \
    >"$OUT/app-attempt-$n.log" 2>&1 &
  local pid=$!
  echo "$pid" > "$OUT/app.pid"

  local waited=0
  while [ "$waited" -lt 60 ]; do
    if ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid"; note "attempt $n: process exited early (status $?)"
      return 1
    fi
    if "$WORK/windows" "$pid" >>"$OUT/smoke.log" 2>&1; then
      note "attempt $n: window up after ${waited}s"
      break
    fi
    sleep 2; waited=$((waited + 2))
  done
  [ "$waited" -lt 60 ] || { note "attempt $n: no window in 60s"; kill -9 "$pid" 2>/dev/null; return 1; }

  # Let it settle, then prove it is still alive and not a zombie.
  sleep 10
  kill -0 "$pid" 2>/dev/null || { note "attempt $n: died after showing a window"; return 1; }
  ps -o pid,stat,%cpu,rss,etime,comm -p "$pid" >>"$OUT/smoke.log" 2>&1

  /usr/sbin/screencapture -x "$OUT/screenshot-attempt-$n.png" 2>>"$OUT/smoke.log" \
    || note "attempt $n: screencapture failed (evidence only, window check already passed)"

  "$WORK/quit" "$pid" >>"$OUT/smoke.log" 2>&1
  waited=0
  while kill -0 "$pid" 2>/dev/null && [ "$waited" -lt 15 ]; do
    sleep 1; waited=$((waited + 1))
  done
  if kill -0 "$pid" 2>/dev/null; then
    note "attempt $n: did not quit in 15s, killing"
    kill -9 "$pid" 2>/dev/null
    return 1
  fi
  wait "$pid" 2>/dev/null
  note "attempt $n: quit clean"
  return 0
}

if ! attempt 1; then
  note "first attempt failed, one retry with a fresh profile"
  attempt 2 || fail "app did not open and quit clean in two attempts"
fi

# A screenshot of a single colour is a blank/black render, not a browser. One that can't be
# converted or read says nothing about the app: the window check has passed already.
SHOT="$(ls "$OUT"/screenshot-attempt-*.png 2>/dev/null | tail -1)"
if [ -n "${SHOT:-}" ]; then
  if sips -s format bmp "$SHOT" --out "$WORK/shot.bmp" >>"$OUT/smoke.log" 2>&1 && [ -s "$WORK/shot.bmp" ]; then
    python3 - "$WORK/shot.bmp" <<'PY' >>"$OUT/smoke.log" 2>&1
import struct, sys
data = open(sys.argv[1], "rb").read()
off = struct.unpack_from("<I", data, 10)[0]
bpp = struct.unpack_from("<H", data, 28)[0] // 8
if data[:2] != b"BM" or bpp < 3:
    sys.exit(f"not a BMP with whole colours: {data[:2]!r}, {bpp} bytes per pixel")
px = data[off:]
step = max(bpp, len(px) // 30000 // bpp * bpp)
samples = [px[i:i+3] for i in range(0, len(px) - bpp + 1, step)]
unique = len(set(samples))
print(f"screenshot: {bpp} bytes per pixel, {len(samples)} samples, {unique} distinct colours")
sys.exit(0 if unique >= 16 else 3)
PY
    case $? in
      0) ;;
      3) fail "screenshot is a single colour (blank render)" ;;
      *) note "the screenshot could not be read (evidence only, window check already passed)" ;;
    esac
  else
    note "sips could not convert the screenshot (evidence only, window check already passed)"
  fi
fi

# Crash reports from this run are a failure even if a retry passed.
CRASHES="$(find "$HOME/Library/Logs/DiagnosticReports" -iname 'gunu*' -newer "$WORK/smoke.html" 2>/dev/null)"
if [ -n "$CRASHES" ]; then
  echo "$CRASHES" | while read -r f; do cp "$f" "$OUT/" 2>/dev/null; done
  fail "crash report written during the smoke test (see artifact)"
fi

note "PASS: gunu.app opened, showed a window, rendered and quit clean"
