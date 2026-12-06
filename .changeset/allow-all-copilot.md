---
"a2a-copilot": minor
---

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): every permission request is
approved, `ask_user` is not offered, nobody is ever asked. Explicit `autoAnswer` decline rules are honoured in this mode
(the pre-tool hook then leaves the decision to the permission handler; in `auto` mode the hook still approves every tool call
first, so rules do not apply to those, unchanged). Logs a warning and the effective access at start-up: use it only in a
container or VM. The default (`auto`) behaves as before.
