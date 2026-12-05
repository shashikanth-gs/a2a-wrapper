---
"@a2a-wrapper/core": patch
"a2a-claude": patch
---

Fix: with `otel.backend.claude.enableTelemetry` on and no `claude.marketplaces`, the Claude subprocess was started with an environment that held only the OTel variables, so it lost `ANTHROPIC_API_KEY`, `PATH` and `HOME`. `buildClaudeOtelEnv` now starts from the process environment when the caller gives no base map.
