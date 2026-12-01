# MCP server

> Manage rconfig from Claude, Codex, Cursor and other agents.

The MCP server exposes every admin op as a tool, plus project integration tools:
`detect_project`, `integrate_project` (adds the SDK and init code to a codebase) and `verify_integration`
(fetches live with the key and reports the parameters). Run it with an access token:

```bash
claude mcp add rconfig -e RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp
```

Tools: `list_apps`, `onboard_app`, `issue_key`, `list_keys`, `revoke_key`, `list_parameters`, `create_parameter`,
`update_parameter`, `delete_parameter`, `explain_parameter`, `list_conditions`, `create_condition`, `update_condition`,
`delete_condition`, `add_override`, `update_override`, `delete_override`, `list_configs`, `create_config`,
`update_config`, `preview_for_device`, `list_versions`, `get_published_snapshot`, `export_template`, `import_template`,
`import_firebase_template`, `detect_project`, `integrate_project`, `verify_integration`.

Started with `RCONFIG_KEY=rck_…` instead of an access token, the server offers only the three integration tools —
nothing that can change or publish config. See [agents](agents.md), which has the step-by-step
playbook an agent follows to onboard an app (what to read from the project, which fingerprints to
register) and to add and publish configs.
