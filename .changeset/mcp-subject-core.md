---
"@a2a-wrapper/core": minor
---

The interaction subject has `mcpServer` and `mcpTool` for an MCP call, the same on every provider (`tool` stays
provider-native), and `autoAnswer` rules can `match` on them: one rule `{ "match": { "action": "mcp", "mcpServer": "vault" },
"answer": { "decline": true } }` works across wrappers. New `ACTION_RISK`, the one `risk` label per `action` (read `low`,
fetch and MCP `medium`; execute, edit, sub-agent and schedule `high`) that wrappers use so labels agree. A subject's
`mcpServer` / `mcpTool` must be non-empty strings.

`mcpServer` / `mcpTool` of a rule and of a subject are compared after turning every character outside `[A-Za-z0-9_-]` into `_`
on both sides (new `normalizeMcpName`), so `my.vault` matches however a provider spells it. A subject's `mcpServer` / `mcpTool`
needs `action: "mcp"` and a non-blank name. An `autoAnswer` rule with an unknown `match` key (a typo such as `mcpserver`
used to be an empty match, which matches everything) or a value that is not a string or a list of strings is now refused at
start-up with an error naming the rule.
