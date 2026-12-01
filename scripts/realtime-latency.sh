#!/usr/bin/env bash
# Real-time latency on a physical Android device: publish → the SDK's RC_REALTIME_UPDATE log line.
#
#   RC_TOKEN=rcp_… RC_APP=<app uuid> bash scripts/realtime-latency.sh <adb-serial> [runs=10]
#
# Each run "publishes" by rolling back to the CURRENT live version: a new version with identical
# content, so the broadcast and the device's refetch are real but no served value changes — safe to
# run against production. Latency is measured from the version's server-side `published_at` to the
# marker's logcat timestamp, corrected by the device↔host clock offset, so the publish call's own
# round trip is not counted.
#
# RC_PUBLISH_CMD overrides the publisher: a command that publishes once and prints the new
# version's published_at as epoch milliseconds (used when no rcp_ token is at hand).
#
# Prerequisite: the sample (or any app with a config-update listener) is open on the device.
set -uo pipefail

SERIAL=${1:?adb serial}
RUNS=${2:-10}
API=${RC_API:-https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1/v1-admin}

admin() { # op args-json → response
  curl -s -X POST "$API" -H "Authorization: Bearer ${RC_TOKEN:?RC_TOKEN or RC_PUBLISH_CMD}" \
    -H "content-type: application/json" --data "{\"op\":\"$1\",\"args\":$2}"
}

publish() { # → published_at epoch ms
  if [ -n "${RC_PUBLISH_CMD:-}" ]; then eval "$RC_PUBLISH_CMD"; return; fi
  local live
  live=$(admin list_versions "{\"app_id\":\"${RC_APP:?}\"}" | jq -r '[.data[].version] | max')
  admin rollback "{\"app_id\":\"$RC_APP\",\"version\":$live}" >/dev/null
  admin list_versions "{\"app_id\":\"$RC_APP\"}" |
    jq -r '[.data[]] | max_by(.version) | .published_at' |
    python3 -c 'import sys,datetime; print(int(datetime.datetime.fromisoformat(sys.stdin.read().strip()).timestamp()*1000))'
}

offset_ms() { # device clock − host clock
  local h0 d h1
  h0=$(python3 -c 'import time; print(int(time.time()*1000))')
  d=$(adb -s "$SERIAL" shell date +%s%3N | tr -d '\r')
  h1=$(python3 -c 'import time; print(int(time.time()*1000))')
  echo $(( d - (h0 + h1) / 2 ))
}

results=()
for i in $(seq 1 "$RUNS"); do
  off=$(offset_ms)
  adb -s "$SERIAL" logcat -c
  pub=$(publish)
  marker=""
  for _ in $(seq 1 60); do
    marker=$(adb -s "$SERIAL" logcat -d -v epoch | grep -m1 'RC_REALTIME_UPDATE' || true)
    [ -n "$marker" ] && break
    sleep 0.5
  done
  if [ -z "$marker" ]; then echo "run $i: no RC_REALTIME_UPDATE within 30 s"; results+=(99999); continue; fi
  dev_ms=$(echo "$marker" | awk '{ split($1, a, "."); print a[1] * 1000 + substr(a[2] "000", 1, 3) }')
  elapsed=$(( dev_ms - off - pub ))
  echo "run $i: elapsed_ms=$elapsed  ($(echo "$marker" | grep -o 'RC_REALTIME_UPDATE.*'))"
  results+=("$elapsed")
  sleep 2
done

printf '%s\n' "${results[@]}" | sort -n | awk '{ a[NR] = $1 } END { printf "p50_ms=%d max_ms=%d runs=%d\n", a[int((NR + 1) / 2)], a[NR], NR }'
