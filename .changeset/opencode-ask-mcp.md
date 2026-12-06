---
"a2a-opencode": patch
---

Security fix: with `interactions.mode: "ask"`, MCP tool calls, web fetches and (on OpenCode 2.x) sub-agent launches ran **without
asking**. The session rules named permissions OpenCode never uses (`mcp`, `fetch`; `task` is `subagent` on 2.x), so the calls fell
through to the agent default, which allows everything not listed. This affected OpenCode 1.x and 2.x. Shell commands and edits were not
affected.

Behaviour changes in `ask` mode (the default `auto` mode is unchanged):

- New sessions fail closed: they start from `*: ask` and allow only `read` (`*.env` files still ask), `glob`, `grep`, `list`,
  `todowrite`/`todoread`, `lsp`, `skill` and `question`. Every MCP tool (also of servers only the OpenCode server knows), web fetch,
  search and sub-agent launch now stops the task at `input-required`. If your client or `autoAnswer` rules did not expect these requests,
  tasks that use them will wait for an answer.
- An MCP request reads "Allow <server>_<tool>?" and has `action: "mcp"` for `autoAnswer` (`match.tool` is the full `<server>_<tool>`
  name). A rule on `action: "mcp"` only applies in `ask` mode: in `auto` mode MCP calls are not asked at all.
- A context bound to a session that was created without these rules (in `auto` mode, or by an earlier release) gets a new OpenCode
  session on its next message instead of resuming the old one.
- `POST /context/build` is refused with HTTP 403 in `ask` mode: its session allowed every tool and answered its own requests, on an
  unauthenticated route.
- On a 1.x server the sub-agent's own tools are not asked (1.x gives sub-sessions none of the parent's rules); the "Allow task?"
  question now says so. 2.x sub-agents ask. Tools that never ask OpenCode for a permission (custom or plugin tools) cannot be gated.
