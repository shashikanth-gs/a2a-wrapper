---
"@a2a-wrapper/core": patch
"a2a-codex": patch
"a2a-antigravity": patch
---

Security, Windows only: `codex` (asked for its models when the model is `auto`) and `python3` are looked up in the `PATH` alone. Before, a file with that name in the folder the server was started in was run instead, for example in a project somebody else wrote. Core has `startFromPath` for this.
