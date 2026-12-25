---
"a2a-copilot": patch
---

Security: commands in the workspace repository's `.github/hooks/*.json` no longer run. The Copilot runtime started them at the beginning of a session without a permission request, so `interactions.mode: "ask"` and `autoAnswer` rules did not apply to them. Repository hooks are now off in new sessions, resumed sessions and `/context/build`.
