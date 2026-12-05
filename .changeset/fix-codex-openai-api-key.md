---
"a2a-codex": patch
---

`OPENAI_API_KEY` works on its own again. The Codex CLI does not read it when it runs a turn, so with only that variable set every request was sent without a key. The wrapper now passes it to Codex when there is no saved login and no `CODEX_API_KEY`.
