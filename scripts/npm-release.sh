#!/usr/bin/env bash
# npm-release.sh — build, pack and install-test the four npm packages; publish only when asked.
#
#   bash scripts/npm-release.sh                       # build + pack into build/npm + smoke-install. Publishes nothing.
#   NPM_TOKEN_FILE=<file> bash scripts/npm-release.sh --publish
#
# Packages: @mobilebytelabs/rconfig (web SDK, from cmp-remote-config's JS target),
# @mobilebytelabs/rconfig-server, @mobilebytelabs/rconfig-mcp, @mobilebytelabs/rconfig-cli.
#
# Publishing is irreversible (a version can never be reused), so it needs BOTH --publish and a token
# file (an npm automation token for the account that owns the @mobilebytelabs scope). The token is
# written to a private temporary .npmrc and never printed. A version already on npm is skipped.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT=$PWD
OUT=$ROOT/build/npm
PUBLISH=0
[ "${1:-}" = "--publish" ] && PUBLISH=1

rm -rf "$OUT"; mkdir -p "$OUT"
REPO_URL="git+https://github.com/therajanmaurya/kmp-remote-config.git"

echo "▸ web SDK (@mobilebytelabs/rconfig)"
./gradlew :cmp-remote-config:jsBrowserProductionLibraryDistribution -q
WEB=cmp-remote-config/build/dist/js/productionLibrary
(cd "$WEB" && npm pkg set license=Apache-2.0 "repository.type=git" "repository.url=$REPO_URL" \
  "repository.directory=cmp-remote-config" homepage=https://rconfig.mobilebytesensei.com/docs \
  "publishConfig.access=public" \
  "description=rconfig web SDK — remote config, experiments and server-driven UI for TypeScript / JavaScript apps." \
  && npm pack --silent --pack-destination "$OUT" >/dev/null)

for pkg in server-sdk mcp cli; do
  echo "▸ $pkg"
  (cd "$pkg" && npm ci --silent && npm run build --silent >/dev/null && npm pack --silent --pack-destination "$OUT" >/dev/null)
done
ls -1 "$OUT"

echo "▸ smoke: install every tarball into an empty project"
SMOKE=$(mktemp -d)
trap 'rm -rf "$SMOKE"' EXIT
(
  cd "$SMOKE"
  npm init -y >/dev/null
  npm install --silent "$OUT"/*.tgz typescript@5 @types/node@22 >/dev/null
  node --input-type=module -e '
    const s = await import("@mobilebytelabs/rconfig-server"); if (typeof s.createServerConfig !== "function") throw new Error("server: no createServerConfig")
    const w = await import("@mobilebytelabs/rconfig"); if (!w.RConfig) throw new Error("web: no RConfig")
    await import("@modelcontextprotocol/sdk/server/mcp.js"); await import("zod")   // the MCP server resolves its dependencies
    console.log("  imports ok")'
  # A consumer's TypeScript resolves the published declarations.
  cat > check.ts <<'TS'
import { createServerConfig, type Evaluation } from "@mobilebytelabs/rconfig-server"
const rc = createServerConfig({ appId: "a", token: "rcp_x", defaults: { n: 1 } })
const e: Evaluation = rc.evaluate({ platform: "web", device: "d" })
const n: number = e.getNumber("n"); rc.track("d", "purchase"); void n
TS
  npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --skipLibCheck false check.ts
  echo "  types ok"
  npx rconfig --help >/dev/null 2>&1 || { echo "✗ rconfig --help failed" >&2; exit 1; }
  echo "  rconfig CLI runs"
  test -x node_modules/.bin/rconfig-mcp || { echo "✗ rconfig-mcp bin missing" >&2; exit 1; }
  echo "  rconfig-mcp bin installed"
)

[ "$PUBLISH" = 1 ] || { echo "✓ packed and smoke-tested in build/npm — nothing published (pass --publish)"; exit 0; }

[ -s "${NPM_TOKEN_FILE:-}" ] || { echo "✗ --publish needs NPM_TOKEN_FILE (an npm automation token for the @mobilebytelabs scope)" >&2; exit 2; }
NPMRC_DIR=$(mktemp -d); chmod 700 "$NPMRC_DIR"
trap 'rm -rf "$SMOKE" "$NPMRC_DIR"' EXIT
printf '//registry.npmjs.org/:_authToken=%s\n' "$(cat "$NPM_TOKEN_FILE")" > "$NPMRC_DIR/npmrc"
chmod 600 "$NPMRC_DIR/npmrc"
for tgz in "$OUT"/*.tgz; do
  name=$(tar -xOzf "$tgz" package/package.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);console.log(p.name+"@"+p.version)})')
  if npm view "$name" version --userconfig "$NPMRC_DIR/npmrc" >/dev/null 2>&1; then
    echo "  = $name already on npm — skipped"
  else
    # The org stages publishes: a version is accepted here and goes live once approved on
    # npmjs.com. Until then `npm view` cannot see it, so a re-run lands on the E409 below.
    if out=$(npm publish "$tgz" --access public --userconfig "$NPMRC_DIR/npmrc" 2>&1); then
      echo "  ↑ published $name (approve it on npmjs.com if the org stages publishes)"
    elif grep -q "previously staged version" <<<"$out"; then
      echo "  = $name is staged, waiting for approval on npmjs.com — skipped"
    else
      echo "$out" >&2; exit 1
    fi
  fi
done
