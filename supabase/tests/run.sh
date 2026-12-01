#!/usr/bin/env bash
# Runs every SQL assertion against the LOCAL stack. Exits non-zero on the first failure.
# Order matters: harness proves the hardening posture the rest depend on, and rls_test
# runs last because it asserts the combined effect of every policy above it.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 2

TESTS=(
  harness_test.sql
  app_test.sql
  app_key_test.sql
  template_test.sql
  config_test.sql
  impression_test.sql
  rate_limit_test.sql
  custom_template_test.sql
  publish_test.sql
  parameter_test.sql
  settings_test.sql
  rollout_test.sql
  # Added 2026-10-09: both existed but were never listed here, so ~25 assertions covering
  # access tokens and the authorization funnel had never run in the suite.
  access_token_test.sql
  rconfig_api_test.sql
  # 027: SQL condition_matches against contract/condition-vectors.json (the TS evaluator's table).
  condition_vectors_test.sql
  # 030: authoring as a signed-in owner — every other test runs as the superuser.
  parameter_authoring_test.sql
  # 031: audit log — actor, via, before/after, redaction, members-only read.
  audit_test.sql
  # 033: signed webhooks — queue, sign, dispatch, backoff, dead-letter.
  webhook_test.sql
  webhook_channels_test.sql
  # 034: dev / staging / prod isolation, promotion, per-environment versions.
  environment_test.sql
  # 035: events, dedupe, rollups, DAU, purge, members-only metrics.
  analytics_test.sql
  # 036: publish/rollback broadcast {version, changed_keys} on the app's realtime topic.
  realtime_test.sql
  # 037: rconfig_api CRUD, export/import, snapshot; environment-aware ops.
  rconfig_api_crud_test.sql
  # 09: SQL resolve_parameters held to contract/resolve-vectors.json (generated).
  resolve_vectors_test.sql
  # 038: experiments — validation, publish gate, freeze, exposures, conversions, results, roll-out.
  experiment_test.sql
  registration_test.sql
  invitation_test.sql
  # 044–047: member roles, native ads and their sizes.
  member_roles_test.sql
  native_ad_test.sql
  native_ad_sizes_test.sql
  # 048: server-only parameters; the backend snapshot carries experiments and bandit weights.
  server_only_parameters_test.sql
  # 049: a backend records exposures and goal events (events permission).
  server_events_test.sql
  # 051: security audit — resolve_parameters membership gate, token revoke caller check.
  security_hardening_test.sql
  # 052: advisor hardening — pinned search_path, once-per-statement auth.uid() in policies.
  advisor_hardening_test.sql
  # 053: plans — free owns at most 5 apps, by every creation path.
  plan_limits_test.sql
  # 054: an edit to what a device sees bumps config.version (dismissals are per version).
  config_version_test.sql
  # 055: issuing a key registers the app; registration is no longer optional.
  registration_required_test.sql
  rls_test.sql
)

# Regenerated every run, so the SQL copy of the vectors can never be staler than the JSON.
deno run --allow-read --allow-write supabase/tests/gen_condition_vectors.ts >/dev/null || exit 2
deno run --allow-read --allow-write supabase/tests/gen_resolve_vectors.ts >/dev/null || exit 2
# contract/experiment-vectors.json — the Kotlin server evaluator's experiment truth table.
deno run --allow-read --allow-write supabase/tests/gen_experiment_vectors.ts >/dev/null || exit 2

fail=0
for f in "${TESTS[@]}"; do
  printf '  %-22s ' "$f"
  if out=$(bash supabase/tests/psql.sh "supabase/tests/$f" 2>&1); then
    echo "PASS"
  else
    echo "FAIL"
    printf '%s\n' "$out" | sed 's/^/      /'
    fail=1
  fi
done

if [ "$fail" -eq 0 ]; then
  echo "✓ all ${#TESTS[@]} SQL assertions passed"
else
  echo "✗ SQL assertions FAILED" >&2
fi
exit "$fail"
