# rconfig for AI agents

One prompt plus one credential integrates rconfig into any project:

> Integrate rconfig into this project. Token: rcp_…

(or `Key: rck_…` when the product already exists — the agent then wires the code but cannot change config).

| Agent | Install the MCP server | Then |
|---|---|---|
| Claude Code | `claude mcp add rconfig -e RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` | copy `claude/rconfig-integrate/` into your project's Claude skills folder (or your user-level one) |
| Codex | `codex mcp add rconfig --env RCONFIG_ACCESS_TOKEN=rcp_… -- npx -y @mobilebytelabs/rconfig-mcp` (or `codex/config.toml`) | append `codex/AGENTS.md` to your AGENTS.md |
| Cursor · Windsurf · any MCP client | `generic/mcp.json` | — |

Until the packages are published, point the command at this repository instead of `npx -y …`:
`node <repo>/mcp/dist/index.js` (run `npm ci && npm run build` in `mcp/` once).

What the agent does: `detect_project` → `integrate_project` (dry run, shows you the patch) → `integrate_project`
(creates the product, key and a published `welcome_message` when given a token; adds the dependency, a setup
file and a sample read) → builds the project → `verify_integration` (a real `/v1-configs` request with the key).
Full docs for agents: https://rconfig.mobilebytesensei.com/llms-full.txt
