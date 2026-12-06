---
"a2a-opencode": minor
---

An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
`{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core.
