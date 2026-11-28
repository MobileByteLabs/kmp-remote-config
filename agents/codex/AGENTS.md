## rconfig (remote config)

When asked to integrate rconfig, use the `rconfig` MCP server tools in this order:
`detect_project` → `integrate_project` with `dry_run: true` (show the patch) → `integrate_project` →
wire the setup's `start` call, the template host and a visible `welcomeMessage()` → build →
`verify_integration` (must return `welcome_message`). An rck_ publishable key is public and may live in source;
an rcp_ access token is secret — never write it to a file. Docs: https://rconfig.mobilebytesensei.com/llms-full.txt
