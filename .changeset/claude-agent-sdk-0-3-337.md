---
"a2a-claude": patch
---

Upgrade `@anthropic-ai/claude-agent-sdk` from `0.3.330` to `0.3.337` (bundled Claude Code `2.1.337`). No config or API
change in the wrapper; a patch release because only the backend moved.

Behaviour that comes with the new bundled Claude Code (from the SDK changelog):

- Auto-compact's default on most current 1M-context models is now near 400K tokens. It is rolling out, and is already on
  with third-party providers.
- The `tool_call_end` output of the built-in sub-agent (`Agent`) tool no longer opens with the list of tools the sub-agent
  called.

If you set `claude.executablePathOverride`, nothing changes: MCP servers are still passed to your executable on its command
line, although the SDK's own default is now to send them in the initialize request.
