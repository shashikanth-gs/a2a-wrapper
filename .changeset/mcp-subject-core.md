---
"@a2a-wrapper/core": minor
---

The interaction subject has `mcpServer` and `mcpTool` for an MCP call, the same on every provider (`tool` stays
provider-native), and `autoAnswer` rules can `match` on them: one rule `{ "match": { "action": "mcp", "mcpServer": "vault" },
"answer": { "decline": true } }` works across wrappers. New `ACTION_RISK`, the one `risk` label per `action` (read `low`,
fetch and MCP `medium`; execute, edit, sub-agent and schedule `high`) that wrappers use so labels agree. A subject's
`mcpServer` / `mcpTool` must be non-empty strings.
