# REST API

> The device and admin endpoints.

The machine-readable contract is **[/openapi.yaml](/openapi.yaml)** (OpenAPI 3.1), checked against the deployed
functions by a contract test.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /v1-configs` | `X-RC-Key` publishable key | The published config for this device |
| `POST /v1-events` | `X-RC-Key` | Usage events, ≤ 100 per batch |
| `POST /v1-admin` | `Authorization: Bearer rcp_…` | Every management operation as `{ op, args }` |

Base URL `https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1`. Device calls also send `X-RC-Package`,
`X-RC-Platform`, `X-RC-SDK-Version`, `X-RC-App-Version`, `X-RC-Device` and on Android `X-RC-Cert`.

Admin ops: `list_apps`, `onboard_app`, `list_parameters`, `create_parameter`, `update_parameter`, `delete_parameter`,
`explain_parameter`, `add_override`, `update_override`, `delete_override`, `list_conditions`, `create_condition`,
`update_condition`, `delete_condition`, `list_configs`, `create_config`, `update_config`, `preview_for_device`,
`publish`, `rollback`, `list_versions`, `get_published_snapshot`, `export_template`, `import_template`, `list_keys`,
`issue_key`, `revoke_key`.

```bash
curl -s -X POST "$BASE/v1-admin" -H "Authorization: Bearer $RCONFIG_TOKEN" \
  -d '{"op":"list_parameters","args":{"app_id":"…"}}'
```
