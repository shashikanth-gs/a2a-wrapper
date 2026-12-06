---
"a2a-antigravity": minor
---

Permission prompts and model questions can go to the A2A client (`interactions`, `--interactions ask`,
`INTERACTIONS_MODE`), as in a2a-claude, a2a-copilot and a2a-opencode. The default (`auto`) behaves as before. In `ask`
mode every tool call that could act is held until it is explicitly allowed, explicit policy denies stay denied, and the
SDK's `ask_question` is enabled (with interactive agent behavior).

The private bridge protocol is now version 3: a custom `antigravity.bridgePath` must be updated, and a custom
`BridgeLike` implementation needs `answer()`.
