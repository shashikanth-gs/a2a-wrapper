---
"@a2a-wrapper/core": patch
"a2a-codex": patch
"a2a-antigravity": patch
---

Security: a project in which the server is started can no longer bring its own programs.

- a2a-antigravity: the check for the Python SDK at start, and `a2a-antigravity setup`, no longer load Python modules from the current folder. Before, a `google/antigravity/__init__.py` there was run, on every system.
- Windows: `python3` (a2a-antigravity) and `codex` (a2a-codex: to list the models when the model is `auto`, and with `codex.codexPathOverride` set to a name without a path) are looked up in the `PATH` alone. Before, a file with that name in the current folder or in the workspace was run instead.
- Core has `findProgram` for this.
