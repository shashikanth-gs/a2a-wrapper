---
"a2a-copilot": minor
---

An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
`{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. The `risk` of an MCP call is always `medium`;
`subject.detail.readOnly` carries what the backend says about the tool.

**Behaviour change:** `autoAnswer` decline rules were silently ignored in `interactions.mode: "auto"` (the pre-tool hook approved
every call before the rules could be consulted). They now deny: with rules the hook leaves the decision to the permission handler,
core answers them, and what no rule answers is still approved. If core cannot evaluate a request while rules exist, the call is
denied. Without rules nothing changes.
