---
"a2a-codex": minor
---

New `interactions` config section with `mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): runs
with `sandboxMode: "danger-full-access"`, `approvalPolicy: "never"`, `networkAccessEnabled: true`, and every enabled MCP server that sets no approval mode gets
`defaultToolsApprovalMode: "approve"` (an explicit mode is kept; one other than `approve` is refused). The Docker image config
still spells the three codex settings out and adds `interactions.mode: "allow-all"`. An explicit `read-only` or `workspace-write`
sandbox, `networkAccessEnabled: false`, a non-`approve` MCP approval mode or an `autoAnswer` rule that is not an explicit
approval is refused at
start-up with a message naming both settings. Codex never asks anybody, so `mode: "ask"` runs as `auto` with a warning. Logs a
warning and the effective access at start-up: use it only in a container or VM. The default behaves as before.
