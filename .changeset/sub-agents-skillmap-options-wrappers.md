---
"a2a-antigravity": minor
"a2a-claude": minor
"a2a-codex": minor
"a2a-copilot": minor
"a2a-opencode": minor
---

`subAgents`: the tools of a sub-agent are always named `{name}__{skillId}` after the `name` in this config, whatever the agent
calls itself in its card. New optional settings in the config schema: `agents[].allowedHosts`, `agents[].cardTimeoutMs`,
`agents[].requestTimeoutMs`, `options.requireAllAgents` and `options.cardRefreshMs` (see the sub-agents guide). A sub-agent
`name` longer than 32 characters is accepted with a warning, and that agent's tools are named after its agent card. An
`options.syncBudgetMs` that is not a whole number from 0 to 2147483647 stops start-up.
