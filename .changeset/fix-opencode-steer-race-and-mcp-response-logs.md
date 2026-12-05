---
"a2a-opencode": patch
---

A `steer` whose turn ends while it waits for the server's delivery signal is answered `rejected` (`no-active-turn`) and taken out of the inbox, instead of `queued` with a handle nobody settles (the task stayed `working`). What the OpenCode server answers to `mcp.add`, `mcp.connect` and `mcp.status` is no longer logged raw: URL credentials and query strings, `Bearer`/`Basic` tokens and the configured secret values are redacted in every MCP log line.
