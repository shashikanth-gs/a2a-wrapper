---
"a2a-antigravity": minor
---

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): `antigravity.policies.mode` is
effectively `allowAll` and the model's `ask_question` is not enabled, so nobody is ever asked. `policies.mode: "custom"` with
only `deny` rules, and `autoAnswer` decline rules, still deny (the bridge then holds each call that could act and core accepts
it). An explicit `policies.mode: "denyAll"` or a custom list with an `allow` rule is refused at start-up with a message naming
both settings. Logs a warning and the effective access at start-up: use it only in a container or VM. The default (`auto`)
behaves as before.
