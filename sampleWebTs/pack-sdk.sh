#!/usr/bin/env bash
# Builds the web SDK from this repo and packs it into vendor/ — the npm tarball this sample installs.
# Nothing is published to a registry.
set -euo pipefail
cd "$(dirname "$0")/.."
./gradlew :cmp-remote-config:jsBrowserProductionLibraryDistribution -q
mkdir -p sampleWebTs/vendor
tgz=$(cd cmp-remote-config/build/dist/js/productionLibrary && npm pack --silent --pack-destination ../../../../../sampleWebTs/vendor)
mv "sampleWebTs/vendor/$tgz" sampleWebTs/vendor/mobilebytelabs-rconfig.tgz
echo "packed sampleWebTs/vendor/mobilebytelabs-rconfig.tgz (from $tgz)"
