# Security Guide

An `a2a-*` wrapper turns a coding agent — one that can read files, edit files and often run shell commands — into an HTTP service. Treat it like exposing a shell, not like exposing a chatbot. This page describes what the wrappers do and do not protect you from, so you can deploy them safely.

> Found a vulnerability? Please report it privately — see [SECURITY.md](../../SECURITY.md).

## The short version

1. **The A2A endpoint has no built-in authentication.** The server is built with `UserBuilder.noAuthentication` (see `packages/core/src/server/factory.ts`). Anyone who can reach the port can send the agent tasks.
2. **The default bind address is `0.0.0.0`** (all interfaces) in every wrapper. Change it unless you mean to expose the agent.
3. **Put the agent in a workspace you can afford to lose** — a scratch clone, a container, or a VM — and keep secrets out of it.
4. **Use the narrowest permission / sandbox mode that still does the job.**

## 1. Network exposure

| Situation | Do this |
|---|---|
| Local development, agents only talk to each other on one machine | Set `"server": { "hostname": "127.0.0.1" }` in the agent config (or pass `--hostname 127.0.0.1`) |
| Agents on different hosts | Keep the agent on a private network and put a reverse proxy in front that enforces authentication (bearer token, mTLS, or your SSO) and TLS |
| Public internet | Don't expose the agent directly. If you must, authenticate at a gateway first |

`server.hostname` controls the bind address. `server.advertiseHost` / `advertiseProtocol` only change the URLs written into the agent card; they do not restrict who can connect.

The bind address can also come from the `BIND_HOST` environment variable, which overrides the config file (the `--hostname` flag overrides both). The older `HOSTNAME` variable is read only when it holds an IP address or `localhost`; the machine or container name that Docker and many shells put there is ignored. The bind address in effect is logged at startup (`A2A server started` with `bind`).

Every route is unauthenticated, not only the A2A transports: the agent card, `/health`, and the wrapper routes such as `/context`, `POST /context/build` (which starts a model run) and OpenCode's `/mcp/status`. In a2a-codex, `POST /context/build` also **writes a file into the workspace**: the model's answer replaces `codex.contextFile` (default `context.md`), and the request may carry its own prompt. So anyone who can reach the port can spend a model turn and overwrite that one file with text they steer. The path is fixed by the config, must be inside the workspace, and is refused when a symlink or junction takes it outside; `GET /context` serves the same file under the same rule. Whoever can reach the port can also cancel a task, answer a pending question and steer a running task.

Behind a reverse proxy, set `server.trustProxy` (Express's `trust proxy` value) only to the proxies you control. It decides whether the caller address comes from `X-Forwarded-For`; that address is used by `otel.propagation.trustedPeers`, which limits who may attach to your traces. It is not an access control for the agent itself.

Outbound calls are a separate matter: when a wrapper calls *another* A2A agent (sub-agents), you can attach a bearer token or an API-key header per agent (`"auth": { "mode": "bearer", "token": "${TOKEN}" }`), read from the environment. Keep tokens in environment variables, not in config files.

## 2. What the agent is allowed to do

Each wrapper has its own guardrails. They limit what the *backend* may do inside the workspace; they are not a substitute for network controls.

| Wrapper | Control | Safe choice | Dangerous choice |
|---|---|---|---|
| `a2a-claude` | `claude.permissionMode` | `plan` (read-only), or the default `acceptEdits` | `bypassPermissions` (needs `dangerouslyAllowBypassPermissions: true`; logs a warning at startup). Only `acceptEdits`, `dontAsk`, `plan` and `bypassPermissions` are accepted; `default` is accepted only when something can answer (`interactions.mode: "ask"` or `interactions.autoAnswer` rules), and anything else (`auto`) is rejected at startup |
| `a2a-codex` | `codex.sandboxMode` | `read-only`, or the default `workspace-write` with `networkAccessEnabled: false` (also the default) | `danger-full-access` |
| `a2a-copilot` | `interactions.mode` (default `auto`: **every permission request is approved**) | `interactions.mode: "ask"` so a client decides, in a container with a scratch workspace | Mounting your home directory or real credentials |
| `a2a-opencode` | `--auto-approve` / `AUTO_APPROVE` (**on by default**) | `--no-auto-approve`, with `interactions.mode: "ask"` where a human can approve, otherwise a container with a scratch workspace | Leaving auto-approve on with a real workspace and a network-reachable port |
| `a2a-antigravity` | `antigravity.policies` (see "Command Policy and `run_command`" in its README) | Keep `run_command` disabled unless the workspace is trusted, or use `interactions.mode: "ask"` | Enabling `run_command` on untrusted input |

Every wrapper also accepts `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): nobody is ever asked and everything is accepted (Claude `bypassPermissions`, Codex `danger-full-access` with network on, Antigravity `allowAll`, OpenCode and Copilot approve everything). It logs a warning at start-up and is for containers and VMs only; settings that contradict it are refused at start-up. See [Permission prompts and questions](running-tasks.md#allow-all-no-permissions-at-all).

`a2a-codex` never asks the A2A client. With `interactions.mode: "ask"` (Claude, Copilot, OpenCode, Antigravity) remember that the endpoint is unauthenticated: whoever can reach it can answer.

See each package README for the exact options.

## 3. Workspace and secrets hygiene

- **Point the workspace (`WORKSPACE_DIR`; `DIRECTORY` for `a2a-opencode`) at a dedicated checkout**, not at `~` and not at a repo holding production credentials.
- **Never store credentials in config files.** Use `${ENV_VAR}` placeholders, as the shipped examples do. Substitution is applied to specific fields only (MCP server `args`, `env` and `headers`, sub-agent `auth.token`, `events.httpUrl` / `httpHeaders`, `otel.exporter.headers`, and a few backend fields), not to the whole file; elsewhere use the wrapper's environment variables.
- **OpenCode 2.x servers are password-protected.** Give the wrapper the password through `OPENCODE_SERVER_PASSWORD`, never `opencode.password` in a committed config. This password protects the OpenCode server from the wrapper's side only; it does not add authentication to the wrapper's own A2A endpoint. The password travels as HTTP Basic auth, so keep the wrapper and OpenCode on the same host (or a private network), or put TLS in front of OpenCode, rather than sending it over plain HTTP across an untrusted network.
- **Assume prompt injection.** An agent reading untrusted files, web pages or issue text can be steered by that content. Combined with shell access, this is the main real-world risk. Don't point an agent with write access at untrusted input and then let it touch anything valuable.
- **Keep your own API keys private.** Anyone who can reach an unauthenticated agent spends your model quota.
- **Prefer containers.** Every wrapper ships a [Dockerfile](docker.md); run them with a read-only root filesystem where possible and mount only the workspace.

## 4. Multi-agent setups

In a planner → implementer → tester chain, each agent is another entry point. Give every agent its own workspace or branch, bind them all to loopback or a private network, and remember that an injected instruction in one agent's output becomes input to the next.

## Checklist before you expose an agent

- [ ] Bound to `127.0.0.1` or behind an authenticating proxy
- [ ] Runs in a container or disposable workspace
- [ ] Narrowest permission / sandbox mode that works
- [ ] No secrets in the workspace or config files
- [ ] Model-provider key has a spending limit
