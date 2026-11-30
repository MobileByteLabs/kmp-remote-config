# CLI

> rconfig from the terminal and CI.

```text
rconfig init [--key rck_…] [--package id] [--dry-run]   wire the SDK into this project
rconfig apps list
rconfig params list|set|delete       params set <key> <value> --type string|boolean|number|json
rconfig conditions list|set|delete   conditions set <name> --predicate '<json>'
rconfig overrides set|delete         overrides set <param-key> <condition-name> <value>
rconfig publish [--message text]
rconfig rollback <version>
rconfig versions | snapshot | export [-o file] | import <file> [--firebase] [--mode merge|replace]
```

Options `--app <id|slug>`, `--env dev|staging|prod`, `--json`. Auth: `RCONFIG_TOKEN` or `rconfig login`.
Every change is a draft until `publish`. Exit codes: 0 ok · 1 refused · 2 usage.
