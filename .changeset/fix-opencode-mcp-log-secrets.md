---
"a2a-opencode": patch
---

Security fix: MCP server configs are no longer written to the log. `${VAR}` references in MCP `environment`, `headers`, `command` and `url` are substituted before registration, so the info-level lines "MCP server '<name>' config", "mcpAdd payload" and (OpenCode 1.x) "mcp.add request" contained the real tokens. The log now shows the server's type, its executable or host (URL credentials and query string removed), and the names of the environment variables and headers that are set. If your logs were shipped anywhere, rotate the secrets your MCP servers use.
