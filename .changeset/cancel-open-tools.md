---
"@a2a-wrapper/core": patch
---

When a task is canceled, a tool call that was still running is reported with state `canceled` before the task's final status. Before, clients never heard how it ended.
