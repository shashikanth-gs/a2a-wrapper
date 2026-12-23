---
"@a2a-wrapper/core": minor
---

Per-turn run options. The message metadata key `urn:a2a-wrapper:run-options:v1` (`RUN_OPTIONS_META_KEY`, listed in `WIRE_EXTENSIONS`) carries `{ model?, effort? }`; core parses it with `parseRunOptions` into the new `CoreRequest.runOptions` (`CoreRunOptions`) for the message that starts a turn. A value that is not an object, fields that are not non-empty strings and unknown fields are dropped without an error, and providers that do not opt in ignore it. New `agentCard.extensions` (`AgentCardExtensionConfig`: `uri`, `description`, optional `required`) lets a provider add entries to `capabilities.extensions` on the v1.0 and the legacy v0.3 card.
