---
"@a2a-wrapper/core": minor
---

New interaction mode `interactions.mode: "allow-all"` ("no permissions, accept everything, nobody is ever asked"). In this
mode the run runtime never presents an interaction: `autoAnswer` rules are evaluated first (an explicit `decline` still
denies), a permission or confirm interaction no rule answers is answered `allow_once` by core, and anything that cannot be
accepted (a question, a form, a sign-in) is `unavailable` with the new code `policy-allow-all`. `CoreRequest.interactionMode`
and `InteractionPolicy.mode` can now be `"allow-all"`. New helpers for wrappers: `INTERACTION_MODES`, `parseInteractionMode`,
`allowAllAnswer`, `ALLOW_ALL_WARNING`, `logAllowAll` (the start-up warning and effective-access line) and
`assertNoAllowAllConflict` (refuse a provider setting that contradicts the mode, naming both settings), `isAllowAll`, and
`isApprovingRule` / `nonApprovingRuleConflicts` (for a backend that cannot ask: refuse an `autoAnswer` rule that is not an
explicit approval). `CoreRequest.autoAnswerRules` reports how many rules the runtime's policy has, next to `interactionMode`.
Wrappers parse `INTERACTIONS_MODE` and `--interactions` with `parseInteractionMode`, so a typo (`allow_all`) is an error, not
ignored. The default stays `auto`.
