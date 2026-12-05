---
"a2a-copilot": patch
---

An error that merely contains the word "permission" (a file the agent may not read, a denied tool) is no longer reported as "GITHUB_TOKEN not set". Only the Copilot SDK's missing-permission-handler start-up error gets that hint; other errors keep their own text with code `backend`.
