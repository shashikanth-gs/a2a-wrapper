---
"a2a-codex": minor
---

New `interactions` config section with `mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): runs
with `sandboxMode: "danger-full-access"`, `approvalPolicy: "never"`, `networkAccessEnabled: true` and every MCP server's tools
pre-approved (what the Docker image config set by hand; it now uses `allow-all`). An explicit `read-only` or `workspace-write`
sandbox, `networkAccessEnabled: false`, a non-`approve` MCP approval mode or an `autoAnswer` decline rule is refused at
start-up with a message naming both settings. Codex never asks anybody, so `mode: "ask"` runs as `auto` with a warning. Logs a
warning and the effective access at start-up: use it only in a container or VM. The default behaves as before.
