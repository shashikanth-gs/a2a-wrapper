---
"@a2a-wrapper/core": minor
---

Sub-agents: the generated `a2a-mcp-skillmap` bridge config sends each sub-agent's `name`, so the bridge names the tools
`{name}__{skillId}` after the parent's config instead of the agent card. New optional settings, passed to the bridge under the
same names and left out when unset: `subAgents.agents[].allowedHosts` (extra `host` or `host:port` values for a card that
advertises its endpoint elsewhere), `agents[].cardTimeoutMs`, `agents[].requestTimeoutMs`, `subAgents.options.requireAllAgents`
and `options.cardRefreshMs`. They are validated at start-up (`SubAgentValidationError` reasons `invalid_allowed_hosts`,
`invalid_timeout` and `invalid_option`; new export `validateSubAgentsOptions`). `options.syncBudgetMs` is validated the same way: it
must be a whole number of 0 or more (the bridge's rule). A fraction or a negative value, which was forwarded or ignored before,
now stops start-up with `invalid_option`.

A sub-agent `name` is now limited to 32 characters (`^[A-Za-z0-9_-]{1,32}$`, the bridge's own rule). A longer name stops
start-up with `invalid_name` and a message stating the length: shorten it.
