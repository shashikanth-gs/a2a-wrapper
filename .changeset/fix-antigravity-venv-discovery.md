---
"a2a-antigravity": minor
---

Python environment discovery:

- **`a2a-antigravity setup --venv-dir <path>` is now found by later server starts.** `setup` records the directory in a `venv-location` file next to the default environment; a plain `setup` goes back to the default. Before, the server only looked at the default place and silently ran `python3` from `PATH` instead.
- **`A2A_ANTIGRAVITY_VENV` (the exact directory) now wins over `A2A_ANTIGRAVITY_HOME`** when both are set. Before, `A2A_ANTIGRAVITY_HOME` won. *Behaviour change for setups that export both.*
- `--help`: `--python` no longer claims `python3` is the default (the environment made by `setup` is preferred when it exists).
