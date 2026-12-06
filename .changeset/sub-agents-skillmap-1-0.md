---
"@a2a-wrapper/core": minor
"a2a-antigravity": minor
"a2a-claude": minor
"a2a-codex": minor
"a2a-copilot": minor
"a2a-opencode": minor
---

Sub-agents run on `a2a-mcp-skillmap` 1.0.0 (was 0.2.1).

**Behaviour change: sub-agent tools are renamed.** The tools the parent's model sees are now `{name}__{skillId}`, with the
`name` from the parent's `subAgents` config. Before, the prefix was derived from the name on the sub-agent's card. Where the two
differ, update what names the tools: the parent's `systemPrompt` and skills, `allowedTools` / `disallowedTools` lists,
`interactions.autoAnswer` rules that match `mcpTool`, and tests. No setting keeps the old names. A sub-agent whose `name` is
longer than 32 characters keeps its card-derived tool names.

What else changes for a parent agent:

- Every successful tool result carries the sub-agent's answer in both `content` and `structuredContent.text`, in every
  response mode, next to `status`, `sessionId` and, for tasks, `taskId`, `taskState`, `a2aTaskId` and `waiting`. The session
  and task fields are repeated as one JSON text block at the end of `content`, so read fields by name instead of counting
  text blocks. `responseMode: "compact"` returns the full answer, no longer a one-line summary.
- A sub-agent that pauses to ask for input or approval (`input-required`) comes back as a normal tool result: its message
  quoted as untrusted content, the choices the parent's model has, and `agent`, `requestId` and `waiting` (the sub-agent's own
  status message) in `structuredContent`. The new `task_reply` tool (`taskId`, `requestId`, and `message` and/or `data`) sends
  an ordinary A2A message on the same task; a `requestId` works once. The bridge never answers on its own, and it tells the
  model to answer only when already authorised, otherwise to ask its own user or caller, or to cancel. `auth-required` is
  sign-in with the sub-agent itself.
- Values the wrapper writes into the bridge config (tokens, URLs, header names) reach the bridge literally, also when they
  contain `${`: skillmap 1.0 substitutes environment references in its config file, and the wrapper escapes them.
- The bridge starts when at least one sub-agent answers, serves those tools and keeps retrying the others. It exits when no
  sub-agent answers (or, with `options.requireAllAgents`, when one does not); the parent then runs without sub-agent tools.
- A sub-agent whose card lists no skills gets one tool, `{name}__message`.
- A sub-agent whose card declares only text input (`text` or `text/plain`) receives the tool's `message` as a plain text part.
- A sub-agent whose card advertises its endpoint on another host or port than the configured URL needs that host in
  `agents[].allowedHosts`. Credentials from `agents[].auth` are sent to the configured URL's origin only.

See the sub-agents guide for the details.
