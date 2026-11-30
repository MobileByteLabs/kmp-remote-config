# One prompt to integrate

> Give an AI agent a token and one sentence.

Add the MCP server to your agent, then ask:

> Integrate rconfig into this project. Token: rcp_…

The agent will: detect the project type (KMP, Android, iOS, desktop or web) → create the product and issue a key (or use
the `rck_` key you gave it) → register the package → add the dependency, init code and defaults → add one sample
parameter read → build → call `verify_integration`, which fetches live and reports the values.

| Agent | Set up |
|---|---|
| Claude Code | `claude mcp add rconfig -e RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` |
| Codex | `codex mcp add rconfig --env RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` |
| Cursor / Windsurf / other | `{"mcpServers":{"rconfig":{"command":"npx","args":["-y","@mobilebytelabs/rconfig-mcp"],"env":{"RCONFIG_ACCESS_TOKEN":"rcp_…"}}}}` |

No agent? `RCONFIG_TOKEN=rcp_… npx @mobilebytelabs/rconfig-cli init` does the same from the terminal
(or `rconfig init --key rck_…` when the product already exists).
