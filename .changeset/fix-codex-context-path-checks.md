---
"a2a-codex": patch
---

`POST /context/build` checks the context file path before it runs Codex, so a refused path costs no turn, and refuses a path that a symlink or junction takes outside the workspace. `GET /context` does not serve such a file either.
