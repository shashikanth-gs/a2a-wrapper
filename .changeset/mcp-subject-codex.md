---
"a2a-codex": minor
---

The `interactions.autoAnswer` config type and schema accept the new `mcpServer` and `mcpTool` match fields (from core). Codex never asks, so
there is nothing to match on it; the fields matter for configs shared with the other wrappers.
