---
"a2a-opencode": patch
---

Security fix: with `interactions.mode: "ask"`, MCP tool calls (and web fetches, and on OpenCode 2.x sub-agent launches) ran **without
asking**. The session rules named permissions that OpenCode never uses (`mcp`, `fetch`; and `task`, which 2.x calls `subagent`), so
the calls fell through to the server's default, which allows. This affected OpenCode 1.x and 2.x. Shell commands and edits were
not affected.

Behaviour change in `ask` mode: new sessions now ask for every tool of every MCP server (one `<server>_*` rule per server, taken from
`mcp` and from what the OpenCode server reports), for `webfetch`/`websearch`/`codesearch`, and on 2.x for sub-agents (`subagent`). An
MCP request reaches the A2A client as "Allow <server>_<tool>?" with `action: "mcp"` (so `autoAnswer` rules with `match.action: "mcp"` now
match it; `match.tool` is the full `<server>_<tool>` name). If your A2A client or `autoAnswer` rules did not expect these requests, tasks
that use MCP tools now stop at `input-required`. `auto` mode (the default) is unchanged.

Sessions created before this release keep their old rules: use a new context to get the fix. A server added to OpenCode after a session
was created is not covered by that session. On a 1.x server a sub-agent's own tools are not asked (1.x gives sub-sessions no parent
rules); see the README.
