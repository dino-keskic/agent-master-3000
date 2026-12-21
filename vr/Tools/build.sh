#!/usr/bin/env bash
# Headless & Meta XR Simulator pipeline for Agent Master VR (Meta Quest 3).
# Usage: Tools/build.sh [setup|scene|test|sim|apk|all]   (default: all)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UNITY="${UNITY:-/Volumes/MagicStuff/unity/6000.5.7f1/Unity.app/Contents/MacOS/Unity}"
LOGS="$ROOT/Build/logs"
mkdir -p "$LOGS"

run_method() {
  local method="$1"
  local name="$2"
  shift 2
  echo "== $method"
  if ! "$UNITY" -batchmode -quit -nographics -projectPath "$ROOT" -buildTarget Android \
      -executeMethod "AgentMasterVR.EditorTools.$method" -logFile "$LOGS/$name.log" "$@"; then
    grep -E "error CS|Exception|Error|\[AgentMasterVR\]" "$LOGS/$name.log" | tail -40 || true
    echo "Failed; full log at $LOGS/$name.log"
    exit 1
  fi
  grep "\[AgentMasterVR\]" "$LOGS/$name.log" || true
}

run_tests() {
  echo "== EditMode tests"
  local xml="$LOGS/editmode-results.xml"
  rm -f "$xml"
  if ! "$UNITY" -batchmode -nographics -projectPath "$ROOT" \
      -runTests -testPlatform EditMode -testResults "$xml" -logFile "$LOGS/editmode.log"; then
    grep -E "error CS|Exception|Failed|\[AgentMasterVR\]" "$LOGS/editmode.log" | tail -40 || true
    echo "Tests failed; full log at $LOGS/editmode.log"
    exit 1
  fi
  if [ -f "$xml" ]; then
    grep -E "<test-run " "$xml" || true
  fi
}

run_sim() {
  echo "== SimulatorRun (Meta XR Simulator + screenshots)"
  if ! "$UNITY" -projectPath "$ROOT" -buildTarget Android -executeMethod "AgentMasterVR.EditorTools.SimulatorRun.Run" \
      -logFile "$LOGS/sim.log"; then
    grep -E "error CS|Exception|FAILED|\[Sim\]" "$LOGS/sim.log" | tail -40 || true
    echo "Simulator run failed; full log at $LOGS/sim.log"
    exit 1
  fi
  cat "$ROOT/Logs/Sim/report.txt" 2>/dev/null || true
}

step="${1:-all}"
case "$step" in
  setup) run_method ProjectSetup.Run setup ;;
  scene) run_method ProjectSetup.CreateMainScene scene ;;
  test) run_tests ;;
  sim) run_sim ;;
  apk) run_method BuildTools.Build apk ;;
  all)
    run_method ProjectSetup.Run setup
    run_method ProjectSetup.CreateMainScene scene
    run_tests
    run_method BuildTools.Build apk
    ;;
  *)
    echo "Unknown step: $step (expected setup|scene|test|sim|apk|all)"
    exit 2
    ;;
esac
