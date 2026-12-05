---
"a2a-copilot": patch
---

Races around the end of a Copilot turn. The idle of a timed-out, aborted run no longer completes the next message on the context with an empty answer. When the prompt times out while Copilot holds a steered message, the queue is emptied before the abort and the held message does not start, so no partial answer is published for a failed task. A `steer` whose turn ends (or times out) while it waits for Copilot's delivery report is answered `rejected` (`no-active-turn`) instead of `queued` with a handle nobody settles, which left the task `working` for ever. With `copilot.streaming: false`, only the wrapper's own timer is a prompt timeout (an error that merely mentions "timeout" keeps its text and code `backend`), and that timer is now paused while a permission or question waits, as it already was in streaming mode.
