#!/usr/bin/env bash
# launch-regression.sh — install the sample APK on a connected Android device and run the launch
# regression flow: the app starts, renders, and the server accepts its signing certificate.
#
#   ./gradlew :sampleAndroidApp:assembleDebug && bash scripts/launch-regression.sh
#
# Run locally against a real device (or a local emulator), signed with the debug key whose
# fingerprint is registered for the sample app. It used to run on a GitHub-hosted emulator; that
# was removed — a runner signs with a fresh random debug key (so the server always answers
# cert_mismatch), and the software-rendered emulator was slow and flaky.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

adb install -r sampleAndroidApp/build/outputs/apk/debug/sampleAndroidApp-debug.apk

# Output is PINNED to the canonical captures directory (RULE-TEST-OUTPUT-LAYOUT-001). A bare
# `maestro test` scatters screenshots and device logs into ~/.maestro/tests and the working
# directory, which on a runner vanish with the VM — exactly when a failure most needs its evidence.
RUN_ID="ci-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
OUT="idea-layer/testers/captures/${RUN_ID}"
mkdir -p "$OUT"
maestro test --test-output-dir "$OUT" idea-layer/testers/flows/sample/android-launch-regression.yaml
