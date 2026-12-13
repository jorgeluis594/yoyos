#!/usr/bin/env bash
# Runs this checkout's mobile app on the Android emulator against the checkout's own core, to check
# screens by hand and take screenshots. The device is driven with `orca emulator` (tap, type, gesture,
# button, ax); this script only prepares it and adds what those verbs lack.
# Usage: emulator.sh start          build the debug app when needed, boot the emulator, open the app
#        emulator.sh screen         print the texts on screen with their centre, to tap or type next
#        emulator.sh tap <text>     tap the element that shows <text>
#        emulator.sh shot <name>    save <name>.png into CAPTURE_DIR (default <root>/.implement-task/screenshots)
#        emulator.sh stop           stop Metro and shut the emulator down
# The app talks to the core of this checkout (WEB_PORT of the root .env, `docker compose up` first) and
# signs in with the seed account demo@yoyos.local / demo-password-123.
# One checkout at a time: there is one emulator and the debug app loads its code from port 8081.
# Requires: Orca with an Android AVD (EMULATOR_AVD, default pixel35), the Android SDK (ANDROID_HOME,
# default ~/Android/Sdk), Java 17 and Go on PATH for the build, pnpm with apps/mobile installed.
set -euo pipefail

mobile="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
root="$(cd "$mobile/../.." && pwd -P)"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
avd="${EMULATOR_AVD:-pixel35}"
package=com.yoyos.mobile
apk="$mobile/android/app/build/outputs/apk/debug/app-debug.apk"
metro_port=8081
metro_pid="$mobile/.expo/emulator-metro.pid"
metro_log="$mobile/.expo/emulator-metro.log"
web_port="$(awk -F= '$1 == "WEB_PORT" { print $2 }' "$root/.env" 2>/dev/null || true)"
web_port="${web_port:-3000}"

adb() { "$ANDROID_HOME/platform-tools/adb" -s "$serial" "$@"; }

attach() {
  serial="$(orca emulator attach "$avd" --json | sed -n 's/.*"deviceUdid": *"\([^"]*\)".*/\1/p' | head -1)"
  [ -n "$serial" ] || { echo "Could not attach the emulator '$avd'" >&2; exit 1; }
}

# The native shell changes only with these files; the screens come from Metro.
build_when_stale() {
  if [ -f "$apk" ] && [ -z "$(find "$mobile/package.json" "$mobile/app.json" "$mobile/app.config.js" "$mobile/modules" "$mobile/patches" -newer "$apk" -print -quit)" ]; then
    return
  fi
  echo "Building the debug app (a few minutes)..."
  # Prebuild rewrites the scripts of package.json; the copy puts them back.
  cp "$mobile/package.json" "$mobile/.expo/package.json.before-prebuild"
  ( cd "$mobile" && pnpm exec expo prebuild --platform android --no-install && cd android && ./gradlew assembleDebug ) > "$mobile/.expo/emulator-build.log" 2>&1 \
    || built=failed
  cp "$mobile/.expo/package.json.before-prebuild" "$mobile/package.json"
  if [ "${built:-}" = failed ]; then tail -30 "$mobile/.expo/emulator-build.log" >&2; exit 1; fi
}

start_metro() {
  if [ -f "$metro_pid" ] && kill -0 "$(cat "$metro_pid")" 2>/dev/null; then return; fi
  if curl -s "http://localhost:$metro_port/status" | grep -q running; then
    echo "Port $metro_port already serves another checkout's app; stop it there first (emulator.sh stop)." >&2; exit 1
  fi
  ( cd "$mobile" && EXPO_PUBLIC_CORE_URL="http://localhost:$web_port" CI=1 setsid nohup pnpm exec expo start --port "$metro_port" > "$metro_log" 2>&1 & echo $! > "$metro_pid" )
  for _ in $(seq 1 60); do
    curl -s "http://localhost:$metro_port/status" | grep -q running && return
    sleep 1
  done
  tail -20 "$metro_log" >&2; echo "Metro did not start" >&2; exit 1
}

# Prints "<x> <y> <text>" per visible text, x and y being the centre in 0..1.
screen() {
  orca emulator ax --json | node -e '
    const walk = (node, out) => {
      if (Array.isArray(node)) { for (const child of node) walk(child, out); return out; }
      if (!node || typeof node !== "object") return out;
      const text = node.text || node.contentDesc || node.contentDescription;
      if (text && node.bounds) out.push([node.bounds, text]);
      for (const value of Object.values(node)) walk(value, out);
      return out;
    };
    const tree = JSON.parse(require("fs").readFileSync(0, "utf8")).result;
    const full = tree.children[0].bounds;
    for (const [b, text] of walk(tree, []))
      console.log(((b.left + b.right) / 2 / full.right).toFixed(3), ((b.top + b.bottom) / 2 / full.bottom).toFixed(3), text.replace(/\s+/g, " "));'
}

mkdir -p "$mobile/.expo"
case "${1:-}" in
  start)
    curl -s -o /dev/null "http://localhost:$web_port/login" || { echo "The core of this checkout is not running on port $web_port (docker compose up -d)" >&2; exit 1; }
    ( cd "$root" && docker compose exec -T web pnpm seed >/dev/null 2>&1 )
    build_when_stale
    attach
    start_metro
    adb reverse "tcp:$web_port" "tcp:$web_port" >/dev/null
    adb install -r "$apk" >/dev/null 2>&1 || { adb uninstall "$package" >/dev/null; adb install "$apk" >/dev/null; }
    adb shell am force-stop "$package"
    orca emulator launch "$package" --json >/dev/null
    echo "App open on $serial against http://localhost:$web_port. Sign in with demo@yoyos.local / demo-password-123."
    ;;
  screen)
    screen
    ;;
  tap)
    [ -n "${2:-}" ] || { echo "Usage: $0 tap <text>" >&2; exit 2; }
    target="$(screen | awk -v text="$2" '{ shown = $0; sub(/^[^ ]+ [^ ]+ /, "", shown) } shown == text { print $1, $2; exit }')"
    [ -n "$target" ] || { echo "No element shows exactly: $2" >&2; screen >&2; exit 1; }
    # shellcheck disable=SC2086
    orca emulator tap $target --json >/dev/null
    ;;
  shot)
    [ -n "${2:-}" ] || { echo "Usage: $0 shot <name>" >&2; exit 2; }
    attach
    directory="${CAPTURE_DIR:-$root/.implement-task/screenshots}"
    mkdir -p "$directory"
    adb exec-out screencap -p > "$directory/$2.png"
    echo "$directory/$2.png"
    ;;
  stop)
    # Metro runs in its own session, so its children stop with it.
    if [ -f "$metro_pid" ]; then pkill -s "$(cat "$metro_pid")" 2>/dev/null || true; rm -f "$metro_pid"; fi
    orca emulator shutdown --json >/dev/null 2>&1 || true
    # The helper may already be detached, which leaves the device running.
    for device in $("$ANDROID_HOME/platform-tools/adb" devices | awk '/^emulator-/ { print $1 }'); do
      if "$ANDROID_HOME/platform-tools/adb" -s "$device" emu avd name 2>/dev/null | tr -d '\r' | grep -qx "$avd"; then
        "$ANDROID_HOME/platform-tools/adb" -s "$device" emu kill >/dev/null 2>&1 || true
      fi
    done
    ;;
  *)
    sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2; exit 2
    ;;
esac
