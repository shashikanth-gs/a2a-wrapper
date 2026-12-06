---
"a2a-copilot": minor
---

An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
`{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper.

`autoAnswer` decline rules now work in `interactions.mode: "auto"` too: with rules the pre-tool hook leaves the decision to
the permission handler (as it already did in `allow-all`), so core answers them (a decline denies; what no rule answers is
still approved). Without rules nothing changes.
