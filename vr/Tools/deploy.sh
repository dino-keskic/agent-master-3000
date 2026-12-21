#!/usr/bin/env bash
# Install Agent Master VR on a connected Meta Quest 3, configure USB reverse or
# Wi-Fi/Tailscale endpoint, grant mic permission, and launch the app.
#
# Usage:
#   Tools/deploy.sh [--port 3001] [--url http://192.168.1.50:3002] [--token <secret>] [--demo]
set -euo pipefail

cd "$(dirname "$0")/.."
ADB="${ADB:-/Volumes/MagicStuff/unity/6000.5.7f1/PlaybackEngines/AndroidPlayer/SDK/platform-tools/adb}"
APK="Build/AgentMasterVR.apk"
PACKAGE="com.agentmaster3000.vr"

PORT=3001
BOARD_URL=""
BOARD_TOKEN=""
PREFER_DEMO=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --url) BOARD_URL="$2"; shift 2 ;;
    --token) BOARD_TOKEN="$2"; shift 2 ;;
    --demo) PREFER_DEMO=true; shift ;;
    *)
      echo "Unknown flag: $1"
      exit 2
      ;;
  esac
done

if [[ ! -f "$APK" ]]; then
  echo "APK missing at $APK — run Tools/build.sh apk first."
  exit 1
fi

"$ADB" install -r "$APK"
"$ADB" shell pm grant "$PACKAGE" android.permission.RECORD_AUDIO || true

if [[ -z "$BOARD_URL" ]]; then
  "$ADB" reverse "tcp:${PORT}" "tcp:${PORT}"
  BOARD_URL="http://127.0.0.1:${PORT}"
  echo "Configured USB adb reverse tcp:${PORT} -> tcp:${PORT}"
fi

TMP_CFG="$(mktemp)"
cat > "$TMP_CFG" <<EOF
{"url":"${BOARD_URL}","token":"${BOARD_TOKEN}","preferDemo":${PREFER_DEMO}}
EOF
"$ADB" shell mkdir -p "/sdcard/Android/data/${PACKAGE}/files"
"$ADB" push "$TMP_CFG" "/sdcard/Android/data/${PACKAGE}/files/board_config.json" >/dev/null
rm -f "$TMP_CFG"
echo "Pushed board_config.json -> ${BOARD_URL}"

"$ADB" shell am force-stop "$PACKAGE"
"$ADB" shell monkey -p "$PACKAGE" -c android.intent.category.LAUNCHER 1 >/dev/null
echo "Launched $PACKAGE"
