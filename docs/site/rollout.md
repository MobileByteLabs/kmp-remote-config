# Staged rollout

> Release to a percentage of devices.

A config or condition can target a percentage of devices. Buckets are a stable hash of the app, the key and the
device id, so a device stays in or out as you raise the percentage — going from 10% to 50% only adds devices.
