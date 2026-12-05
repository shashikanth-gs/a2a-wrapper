---
"@a2a-wrapper/core": minor
"a2a-copilot": minor
"a2a-claude": minor
"a2a-opencode": minor
"a2a-codex": minor
"a2a-antigravity": minor
---

Two start-up traps in every wrapper, now handled once in core (`commonEnvOverrides`, `agentCardOverride`):

- **`HOSTNAME` is no longer taken as the bind address when it holds a machine or container name.** Docker sets `HOSTNAME` to the container id and many shells export the machine name, so a wrapper in a container tried to listen on that name instead of `server.hostname`. `HOSTNAME` is still honoured when its value is an IP address or `localhost` (so `HOSTNAME=127.0.0.1` keeps working). The new `BIND_HOST` variable sets the bind address without that ambiguity and wins over `HOSTNAME`. *Behaviour change: a `HOSTNAME` holding a DNS name you meant as the bind address is now ignored; use `BIND_HOST` or `--hostname`.*
- **`AGENT_NAME` without `AGENT_DESCRIPTION` (or the reverse) no longer replaces the other with an empty string.** The same for `--agent-name` / `--agent-description` in a2a-claude, a2a-codex and a2a-antigravity. Each sets only its own field.
- A `PORT` that is not a number is ignored instead of becoming `NaN`.
