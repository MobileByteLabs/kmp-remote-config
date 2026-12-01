#!/usr/bin/env bash
# =============================================================================
# deploy.sh — ship rconfig to production end to end, in order, from this machine.
# =============================================================================
#
#   1 PREFLIGHT   branch is dev/release, tree clean, HEAD pushed to the canonical remote; tools present
#   2 MIGRATIONS  pending = supabase/migrations/NNN_*.sql not yet recorded on prod
#                 → destructive-SQL scan (refused unless --allow-destructive)
#                 → schema backup → each pending file in ONE transaction with its tracking row
#                 → verify nothing is left pending
#   3 FUNCTIONS   every supabase/functions/<name> (config.toml supplies verify_jwt)
#   4 DASHBOARD   dashboard/scripts/deploy.sh → Cloudflare Pages
#   5 SMOKE       the dashboard answers, and the live SDK contract passes against prod
#   6 PUBLISH     only with --publish: the Publish workflow (Maven, then npm) + npm from here. Skipped for a
#                 version that is already released. Publishing is permanent.
#
# Order is the contract: schema before the code that reads it, server before the dashboard,
# nothing published until production is proven. Any failure stops the chain.
#
#   bash scripts/deploy.sh                                   # DRY RUN — plan only, changes nothing
#   bash scripts/deploy.sh --apply --confirm-production      # phases 1-5 for real
#   bash scripts/deploy.sh --apply --confirm-production --publish   # … then release the version
#
#   --only <phase>        run one phase (preflight|migrations|functions|dashboard|smoke|publish)
#   --allow-destructive   permit DROP TABLE/SCHEMA/COLUMN or TRUNCATE in a pending migration
#   --baseline <NNN>      ONE-TIME: create the tracking table and record 001..NNN as applied.
#                         For a database migrated by hand before this script existed.
#
# Tracking table: supabase_migrations.schema_migrations (the Supabase CLI's own), version = NNN.
# Database and functions go through the framework's core/scripts/supabase-connect.sh
# (RULE-SUPABASE-ACCESS-001); no secret is read into this script or printed.
set -uo pipefail

TARGET="mbs/kmp-remote-config"
DASHBOARD_URL="https://rconfig.mobilebytesensei.com"
SUPABASE_CLI_VERSION="3.4.0"   # config.toml uses CLI-3 keys ([local_smtp]); same pin as control-plane.yml
PHASES="preflight migrations functions dashboard smoke publish"

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FW="$REPO"
while [ "$FW" != "/" ] && [ ! -f "$FW/core/scripts/supabase-connect.sh" ]; do FW=$(dirname "$FW"); done
[ -f "$FW/core/scripts/supabase-connect.sh" ] || { echo "❌ framework root not found above $REPO" >&2; exit 2; }

APPLY=0; CONFIRM=0; PUBLISH=0; ALLOW_DESTRUCTIVE=0; ONLY=""; BASELINE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --confirm-production) CONFIRM=1 ;;
    --publish) PUBLISH=1 ;;
    --allow-destructive) ALLOW_DESTRUCTIVE=1 ;;
    --only) shift; ONLY="${1:-}"; case " $PHASES " in *" $ONLY "*) ;; *) echo "❌ --only: one of: $PHASES" >&2; exit 2 ;; esac ;;
    --baseline) shift; BASELINE="${1:-}"; [[ "$BASELINE" =~ ^[0-9]{3}$ ]] || { echo "❌ --baseline needs NNN" >&2; exit 2; } ;;
    -h|--help) sed -n 2,30p "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "❌ unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
if [ "$APPLY" = 1 ] && [ "$CONFIRM" = 0 ]; then
  echo "❌ --apply changes PRODUCTION; add --confirm-production" >&2; exit 2
fi

step() { echo; echo "▶ $1"; }
ok()   { echo "   ✅ $1"; }
plan() { echo "   ☐ $1"; }
die()  { echo "   ❌ $1" >&2; exit 1; }
wants() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }
sbc()  { ( cd "$FW" && bash core/scripts/supabase-connect.sh "$@" --target "$TARGET" ); }
# One value out of psql's aligned output: the query tags it as R:<value>.
sql_value() { sbc psql -- "$1" 2>/dev/null | grep -oE 'R:[^ |]*' | head -1 | cut -c3-; }

WORK=$(mktemp -d); chmod 700 "$WORK"; trap 'rm -rf "$WORK"' EXIT
BRANCH=$(git -C "$REPO" branch --show-current)
VERSION=$(grep -E '^kmpremoteconfig.version=' "$REPO/gradle.properties" | cut -d= -f2)
MODE=$([ "$APPLY" = 1 ] && echo "APPLY (production)" || echo "DRY RUN")
echo "rconfig deploy · $TARGET · version $VERSION · $MODE"

# Supabase CLI 3, pinned, ahead of whatever is installed. Consent to hosted changes is
# SUPABASE_YES, exported only for an --apply --confirm-production run.
mkdir -p "$WORK/bin"
printf '#!/usr/bin/env bash\nexec npx -y supabase@%s "$@"\n' "$SUPABASE_CLI_VERSION" > "$WORK/bin/supabase"
chmod +x "$WORK/bin/supabase"; export PATH="$WORK/bin:$PATH"
[ "$APPLY" = 1 ] && export SUPABASE_YES=1

# ── 1 PREFLIGHT ──────────────────────────────────────────────────────────────
if wants preflight; then
  step "1 PREFLIGHT"
  case "$BRANCH" in dev|release) ok "branch $BRANCH" ;; *)
    [ "$APPLY" = 1 ] && die "deploy from dev or release, not $BRANCH" || plan "on $BRANCH — an --apply run needs dev or release" ;; esac
  [ -z "$(git -C "$REPO" status --porcelain)" ] && ok "working tree clean" || {
    [ "$APPLY" = 1 ] && die "working tree has uncommitted changes" || plan "working tree has uncommitted changes"; }
  REMOTE=$(git -C "$REPO" remote | grep -qx upstream && echo upstream || echo origin)
  git -C "$REPO" fetch -q "$REMOTE" "$BRANCH" 2>/dev/null
  if [ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse "$REMOTE/$BRANCH" 2>/dev/null)" ]; then
    ok "HEAD is $REMOTE/$BRANCH ($(git -C "$REPO" rev-parse --short HEAD))"
  else
    [ "$APPLY" = 1 ] && die "HEAD is not $REMOTE/$BRANCH — deploy only what is pushed" || plan "HEAD differs from $REMOTE/$BRANCH"
  fi
  for t in node npm npx curl gh; do command -v "$t" >/dev/null || die "$t not installed"; done
  sbc --deps-check >/dev/null 2>&1 || die "psql missing (supabase-connect.sh --deps-check)"
  ok "tools: node npm curl gh psql · supabase CLI $SUPABASE_CLI_VERSION (npx)"
fi

# ── 2 MIGRATIONS ─────────────────────────────────────────────────────────────
if wants migrations; then
  step "2 MIGRATIONS"
  if [ -n "$BASELINE" ]; then
    if [ "$APPLY" = 1 ]; then
      { echo "CREATE SCHEMA IF NOT EXISTS supabase_migrations;"
        echo "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);"
        for f in "$REPO"/supabase/migrations/[0-9][0-9][0-9]_*.sql; do
          b=$(basename "$f" .sql); v=${b%%_*}; [ "$v" \> "$BASELINE" ] && continue
          echo "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('$v', '${b#*_}') ON CONFLICT DO NOTHING;"
        done; } > "$WORK/baseline.sql"
      sbc db-push "$WORK/baseline.sql" >/dev/null || die "baseline failed"
      ok "baseline: 001..$BASELINE recorded as applied"
    else
      plan "baseline: create the tracking table, record 001..$BASELINE as applied"
    fi
  fi
  HAS=$(sql_value "select 'R:' || (to_regclass('supabase_migrations.schema_migrations') is not null);")
  if [ "$HAS" != "true" ] && [ -z "$BASELINE" ]; then
    [ "$APPLY" = 1 ] && die "prod has no migration tracking yet — run once with --baseline <last applied NNN>"
    plan "no tracking table on prod yet — the first --apply needs --baseline <last applied NNN>"
    APPLIED="unknown"
  elif [ "$HAS" != "true" ]; then
    APPLIED=$(seq -f '%03g' 1 "$BASELINE" | tr '\n' ',')   # dry run: as the baseline would record
  else
    APPLIED=$(sql_value "select 'R:' || coalesce(string_agg(version, ',' order by version), '') from supabase_migrations.schema_migrations;")
  fi
  PENDING=()
  [ "$APPLIED" = unknown ] || for f in "$REPO"/supabase/migrations/[0-9][0-9][0-9]_*.sql; do
    v=$(basename "$f" | cut -c1-3)
    case ",$APPLIED," in *",$v,"*) ;; *) PENDING+=("$f") ;; esac
  done
  if [ "$APPLIED" = unknown ]; then
    :
  elif [ ${#PENDING[@]} -eq 0 ]; then
    ok "no pending migrations"
  else
    for f in "${PENDING[@]}"; do plan "pending: $(basename "$f")"; done
    DESTRUCTIVE=$(grep -liE '\b(drop[[:space:]]+(table|schema)|truncate)\b|alter[[:space:]]+table[^;]*[[:space:]]drop[[:space:]]+column' "${PENDING[@]}" | xargs -n1 basename 2>/dev/null)
    if [ -n "$DESTRUCTIVE" ]; then
      echo "   ⚠ destructive SQL in: $DESTRUCTIVE"
      [ "$ALLOW_DESTRUCTIVE" = 1 ] || { [ "$APPLY" = 1 ] && die "refused — review it, then pass --allow-destructive"; }
    fi
    if [ "$APPLY" = 1 ]; then
      BACKUP="$REPO/build/deploy/schema-$(date +%Y%m%d-%H%M%S).sql"; mkdir -p "$(dirname "$BACKUP")"
      sbc dump --schema-only > "$BACKUP" 2>/dev/null && [ -s "$BACKUP" ] || die "schema backup failed"
      ok "schema backup → ${BACKUP#$REPO/}"
      for f in "${PENDING[@]}"; do
        b=$(basename "$f" .sql)
        { cat "$f"; echo; echo "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('${b%%_*}', '${b#*_}');"; } > "$WORK/m.sql"
        sbc db-push "$WORK/m.sql" >/dev/null || die "$b failed — rolled back (one transaction); fix it and re-run"
        ok "applied $b"
      done
      LEFT=$(sql_value "select 'R:' || count(*) from supabase_migrations.schema_migrations;")
      ok "tracking now holds $LEFT migrations"
    fi
  fi
fi

# ── 3 FUNCTIONS ──────────────────────────────────────────────────────────────
if wants functions; then
  step "3 FUNCTIONS"
  for d in "$REPO"/supabase/functions/*/; do
    fn=$(basename "$d"); [ "${fn#_}" = "$fn" ] || continue
    if [ "$APPLY" = 1 ]; then
      sbc functions deploy "$fn" --project-dir "$REPO" >"$WORK/fn.log" 2>&1 || { tail -5 "$WORK/fn.log" >&2; die "deploy $fn failed"; }
      ok "deployed $fn"
    else
      plan "deploy $fn"
    fi
  done
fi

# ── 4 DASHBOARD ──────────────────────────────────────────────────────────────
if wants dashboard; then
  step "4 DASHBOARD"
  if [ "$APPLY" = 1 ]; then
    bash "$REPO/dashboard/scripts/deploy.sh" || die "dashboard deploy failed"
    ok "dashboard deployed"
  else
    plan "build + upload the dashboard (dashboard/scripts/deploy.sh) → $DASHBOARD_URL"
  fi
fi

# ── 5 SMOKE ──────────────────────────────────────────────────────────────────
if wants smoke; then
  step "5 SMOKE"
  if [ "$APPLY" = 1 ] || [ "$ONLY" = smoke ]; then
    code=$(curl -s -o /dev/null -w '%{http_code}' "$DASHBOARD_URL/auth/login")
    [ "$code" = 200 ] && ok "dashboard /auth/login → 200" || die "dashboard /auth/login → $code"
    # CI runs the SAME contract (same sentinel app + key on prod) on every push to dev, and a
    # deploy usually follows a merge — so two runs would seed and delete the same rows at once
    # (seen 2026-12-01: "app_key already exists"). Wait for CI's copy to finish first.
    while RUNNING=$(gh run list --repo MobileByteLabs/kmp-remote-config --workflow control-plane.yml --branch dev \
                      --status in_progress --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null) \
          && [ -n "$RUNNING" ]; do
      echo "   … CI live contract running (run $RUNNING) — waiting so the two do not collide"
      gh run watch "$RUNNING" --repo MobileByteLabs/kmp-remote-config --interval 20 >/dev/null 2>&1
    done
    bash "$REPO/supabase/tests/e2e_sdk_contract.sh" > "$WORK/e2e.log" 2>&1 || { tail -15 "$WORK/e2e.log" >&2; die "live SDK contract failed"; }
    ok "live SDK contract: deployed plane matches the shipped model"
  else
    plan "dashboard answers 200; live SDK contract against prod (supabase/tests/e2e_sdk_contract.sh)"
  fi
fi

# ── 6 PUBLISH ────────────────────────────────────────────────────────────────
if [ "$PUBLISH" = 1 ] && wants publish; then
  step "6 PUBLISH  $VERSION"
  if gh release view "v$VERSION" --repo MobileByteLabs/kmp-remote-config >/dev/null 2>&1; then
    ok "Maven: v$VERSION is already released — skipped (bump kmpremoteconfig.version to release again)"
  elif [ "$APPLY" = 1 ]; then
    gh workflow run publish.yml --repo MobileByteLabs/kmp-remote-config --ref "$BRANCH" || die "could not dispatch Publish"
    sleep 5
    RUN=$(gh run list --repo MobileByteLabs/kmp-remote-config --workflow publish.yml --limit 1 --json databaseId --jq '.[0].databaseId')
    gh run watch "$RUN" --repo MobileByteLabs/kmp-remote-config --exit-status --interval 30 >/dev/null || die "Publish run $RUN failed"
    ok "Maven: published $VERSION (run $RUN) — Central can take up to a few hours to list it"
  else
    plan "Maven: dispatch the Publish workflow for $VERSION"
  fi
  if [ "$APPLY" = 1 ]; then
    ( cd "$FW" && bash core/scripts/secrets-get.sh mbs-npm-token --to-file "$WORK/npm-token" ) >/dev/null 2>&1 || die "cannot read mbs-npm-token from the vault"
    NPM_TOKEN_FILE="$WORK/npm-token" bash "$REPO/scripts/npm-release.sh" --publish || die "npm publish failed"
    ok "npm: published (versions already on npm are skipped)"
  else
    plan "npm: build, smoke-install and publish the four packages (already-published versions skipped)"
  fi
fi

echo
if [ "$APPLY" = 1 ]; then echo "✅ deploy complete"
elif [ "$ONLY" = smoke ]; then echo "✅ smoke passed against production"
else echo "Dry run only. To ship: bash scripts/deploy.sh --apply --confirm-production"; fi
