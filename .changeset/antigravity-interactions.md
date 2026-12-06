---
"a2a-antigravity": minor
---

Permission prompts and model questions can go to the A2A client (`interactions`, `--interactions ask`,
`INTERACTIONS_MODE`), as in a2a-claude, a2a-copilot and a2a-opencode. The default (`auto` with no `autoAnswer` rules)
behaves as before. `auto` WITH `autoAnswer` rules does change behaviour: every call that could act is held for the rules,
and what no rule answers is denied, even under `policies.mode: "allowAll"`. In `ask`
mode every tool call that could act is held until it is explicitly allowed, explicit policy denies stay denied, and the
SDK's `ask_question` is enabled (with interactive agent behavior).

The private bridge protocol is now version 3: a custom `antigravity.bridgePath` must be updated, and a custom
`BridgeLike` implementation needs `answer()`.

An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
`{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core
(reads `low`, fetches and MCP tools `medium`, shell, edits, sub-agents and schedules `high`).
