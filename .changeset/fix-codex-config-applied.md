---
"a2a-codex": minor
---

Four things the config or the HTTP surface promised and the code did not do:

- **`codex.developerInstructions` is now applied.** It is passed to Codex as the `developer_instructions` config override. A blank value is ignored; `codex.configOverrides.developer_instructions` wins when both are set. *Behaviour change for configs that set it: it was silently ignored before.*
- **`POST /context/build` writes the context file.** The Codex thread is read-only, so the wrapper writes its answer to `codex.contextFile` in the workspace; before, the call answered "Context file built successfully" and `GET /context` still returned 404. An empty answer now fails the call, and `codex.contextFile` must name a file inside the workspace.
- **The JSON schema no longer offers values the server rejects at startup**: `approvalPolicy: "on-request"` and MCP entries of any `type` (such as `sse`). The TypeScript types `CodexConfig["approvalPolicy"]` and `McpServerConfig` are narrowed the same way. The start-up errors for hand-written configs are unchanged.
- **`agent_finished` carries `taskUsage`**: what the task spent, in the shape of `x-usage`. `usage` stays Codex's own reading, which is a running total of the whole thread.
