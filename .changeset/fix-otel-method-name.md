---
"@a2a-wrapper/core": patch
---

`a2a.method.name` on the request span is now the method the caller used: `message/stream` for a streamed request (JSON-RPC `message/stream` or `SendStreamingMessage`, or REST), `message/send` otherwise. It was always `message/send`.
