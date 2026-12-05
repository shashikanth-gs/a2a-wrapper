---
"@a2a-wrapper/core": minor
"a2a-copilot": minor
"a2a-opencode": minor
"a2a-claude": patch
---

A turn that reaches `timeouts.prompt` now **fails** the task in a2a-copilot and a2a-opencode (code `timeout`, message "Prompt timed out after N ms."), and the backend turn is stopped (`session.abort()` in Copilot, the session abort on the OpenCode server). Before, the task ended `completed` with the text received so far and the backend kept working. *Behaviour change.* a2a-claude and a2a-antigravity already failed such a task.

- core: new `promptTimeoutFailure(timeoutMs)` and `PromptTimeoutError`, so every provider reports the timeout the same way. a2a-claude uses it (same message as before).
- a2a-opencode: the polling fallback fails the same way when it runs out of time; the dead `300000` fallback and the schema text for `timeouts.prompt` now say the real default, `600000`.
- Not changed: a timeout error raised by the Copilot SDK itself (a `session.error` whose message contains "timeout") still completes the task with a truncation note.
