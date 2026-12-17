---
"@a2a-wrapper/core": minor
---

A request that arrives over loopback is now refused (HTTP 403) when its `Host` header is a DNS name that does not belong to the server, which protects a local agent against DNS rebinding. IP addresses, `localhost`, the machine's hostname, Docker's host names and `server.advertiseHost` work as before. If a reverse proxy or tunnel on the same machine forwards a public name, add it to the new `server.allowedHosts`.
