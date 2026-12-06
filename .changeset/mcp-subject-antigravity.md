---
"a2a-antigravity": minor
---

An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
`{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core.

Reads (`view_file`, `list_directory`, `search_directory`, `find_file`) are now `risk: "low"` (they were `medium`), like on
every other wrapper: an `autoAnswer` rule on `risk: "low"` now also matches them.
