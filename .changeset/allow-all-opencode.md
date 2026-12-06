---
"a2a-opencode": minor
---

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): `autoApprovePermissions` and
`autoAnswerQuestions` are effectively on and new sessions get the allow-all ruleset, so nobody is ever asked. With `autoAnswer`
rules, sessions get the ask ruleset and core answers each request (a decline denies, the rest is accepted). An explicit
`autoApprovePermissions: false` or `autoAnswerQuestions: false` is refused at start-up. Logs a warning and the effective access
at start-up: use it only in a container or VM. The default (`auto`) behaves as before.
