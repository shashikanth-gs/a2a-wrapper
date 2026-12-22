---
"a2a-claude": minor
---

New `features.runOptions` (default `false`): a caller can choose the model and the reasoning effort of a turn with the `urn:a2a-wrapper:run-options:v1` message metadata key (`{ model?, effort? }`), for example to switch model mid-conversation after a model-specific rate limit. The key is advertised on the agent card only when the flag is on. `features.runOptionsAllowedModels` (default `[]`, any model) restricts the models; a model outside it, or an effort other than `low`, `medium`, `high`, `xhigh` or `max`, fails the turn with `invalid_request`. Only the message that starts a turn counts, nothing carries over to the next turn, `claude.thinking` is unchanged, and usage is reported under the model the turn ran on.
