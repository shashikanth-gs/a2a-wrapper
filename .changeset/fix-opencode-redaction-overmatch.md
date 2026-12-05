---
"a2a-opencode": patch
---

MCP log redaction no longer treats ordinary config values (a flag such as `true`, a number, a word shorter than 8 characters) as secrets, which blanked those words out of every MCP log line.
