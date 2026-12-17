---
"@a2a-wrapper/core": minor
---

Security: protect a locally running agent against DNS rebinding. A request that arrives over loopback is now refused (HTTP 403) when its `Host` header is a DNS name that does not belong to the server.

**Upgrade note:** nothing changes for requests to an IP address, `localhost`, the machine's hostname, `host.docker.internal`, `host.containers.internal` or `server.advertiseHost`, or for requests that do not arrive over loopback. If a reverse proxy or tunnel (nginx, Caddy, ngrok, cloudflared, ...) **on the same machine** forwards a public hostname to the agent, add that name before or while upgrading, or those requests get a 403:

```json
{ "server": { "allowedHosts": ["agents.example.com"] } }
```
