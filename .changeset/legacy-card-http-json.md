---
"@a2a-wrapper/core": patch
---

The v0.3 agent card names the REST interface `HTTP+JSON` (the v0.3 `TransportProtocol` value) in `additionalInterfaces`. It said `REST`, so a v0.3 client that selects a transport from the card, such as the official Python `a2a-sdk`, could not find the REST endpoint and could only use JSON-RPC. The endpoint itself and the v1.0 card are unchanged.
