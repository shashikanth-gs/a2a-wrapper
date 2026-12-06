---
"a2a-claude": minor
---

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): runs with
`permissionMode: "bypassPermissions"` (`dangerouslyAllowBypassPermissions` is implied) and without the `AskUserQuestion` tool,
so nobody is ever asked; `allowedTools` / `disallowedTools` still apply. An explicit `claude.permissionMode` other than
`bypassPermissions`, an explicit `dangerouslyAllowBypassPermissions: false`, or an `autoAnswer` rule that is not an explicit approval (bypass never asks, so a decline could not be honoured; use
`disallowedTools`) is refused at
start-up with a message naming both settings. Logs a warning and the effective access at start-up: use it only in a container
or VM. The default (`auto`) behaves as before.
