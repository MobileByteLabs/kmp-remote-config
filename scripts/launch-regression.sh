#!/usr/bin/env bash
# launch-regression.sh — install the sample APK on the running emulator and run the launch
# regression flow. Called by .github/workflows/android-launch-regression.yml.
#
# A file rather than the workflow's `script:` block: reactivecircus/android-emulator-runner runs
# EACH LINE of `script:` in its own shell, so a variable set on one line is empty on the next —
# OUT was "" and `mkdir -p ""` failed every run — and a `\` continuation splits mid-command.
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
