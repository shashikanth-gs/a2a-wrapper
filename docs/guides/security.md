# Security Guide

An `a2a-*` wrapper turns a coding agent — one that can read files, edit files and often run shell commands — into an HTTP service. Treat it like exposing a shell, not like exposing a chatbot. This page describes what the wrappers do and do not protect you from, so you can deploy them safely.

> Found a vulnerability? Please report it privately — see [SECURITY.md](../../SECURITY.md).

## The short version

1. **The A2A endpoint has no built-in authentication.** The server is built with `UserBuilder.noAuthentication` (see `packages/core/src/server/factory.ts`). Anyone who can reach the port can send the agent tasks.
2. **The native wrappers default to `0.0.0.0`** (all interfaces). The ACP bridge defaults to `127.0.0.1`. Choose the bind address before starting an agent.
3. **Put the agent in a workspace you can afford to lose** — a scratch clone, a container, or a VM — and keep secrets out of it.
4. **Use the narrowest permission / sandbox mode that still does the job.**
5. **The native wrappers run headless by default.** Their default `interactions.mode` is `auto`: there is no permission prompt, and what the agent may do is decided by the backend's own settings (a2a-copilot approves every request; a2a-opencode allows everything). `interactions.mode: "allow-all"` is a deliberate opt-in that goes further and is never the default: see [`allow-all`](#allow-all-no-permissions-at-all).

> [!WARNING]
> **a2a-copilot out of the box = remote code execution for whoever can reach the port.** It binds `0.0.0.0` with no authentication, and in the default `auto` mode it approves every permission request (shell commands and file writes included), as the user and with the GitHub token of the process. Bind to `127.0.0.1` (`--hostname 127.0.0.1`), or run it in a container and publish the port on loopback only, as in [Docker](docker.md).

## 1. Network exposure

| Situation | Do this |
|---|---|
| Local development, agents only talk to each other on one machine | Set `"server": { "hostname": "127.0.0.1" }` in the agent config (or pass `--hostname 127.0.0.1`) |
| Agents on different hosts | Keep the agent on a private network and put a reverse proxy in front that enforces authentication (bearer token, mTLS, or your SSO) and TLS |
| Public internet | Don't expose the agent directly. If you must, authenticate at a gateway first |

`server.hostname` controls the bind address. `server.advertiseHost` / `advertiseProtocol` only change the URLs written into the agent card; they do not restrict who can connect.

For native wrappers, the bind address can also come from the `BIND_HOST` environment variable, which overrides the config file (the `--hostname` flag overrides both). The older `HOSTNAME` variable is read only when it holds an IP address or `localhost`; the machine or container name that Docker and many shells put there is ignored. The bind address in effect is logged at startup (`A2A server started` with `bind`).

Every route is unauthenticated, not only the A2A transports: the agent card, `/health`, and the wrapper routes such as `/context` and OpenCode's `/mcp/status`. `POST /context/build` is an **experimental** endpoint for internal testing. It is not part of the A2A interface and must not be exposed outside: keep it unreachable from outside the host or network, or put a gateway in front that blocks it. It starts a model run, and on a2a-copilot it does so in its own session, which is not subject to `interactions`. In a2a-codex, `POST /context/build` also **writes a file into the workspace**: the model's answer replaces `codex.contextFile` (default `context.md`), and the request may carry its own prompt. So anyone who can reach the port can spend a model turn and overwrite that one file with text they steer. The path is fixed by the config, must be inside the workspace, and is refused when a symlink or junction takes it outside; `GET /context` serves the same file under the same rule. Whoever can reach the port can also cancel a task, answer a pending question and steer a running task.

A request that arrives over loopback must name this machine in its `Host` header: an IP address, `localhost`, a `*.localhost` name, the machine's hostname, `host.docker.internal`, `host.containers.internal` or `server.advertiseHost`. Anything else gets HTTP 403. This stops DNS rebinding, where a web page points its own domain at `127.0.0.1` to drive an agent on the visitor's machine. If a reverse proxy or tunnel on the same machine forwards a public name, list that name in `server.allowedHosts` (`["*"]` turns the check off). A request over loopback that a browser marks as coming from another web site (`Sec-Fetch-Site: cross-site`) is also refused unless it is a `GET`, `HEAD` or `OPTIONS`, so a page cannot start work by posting to `http://127.0.0.1`. Neither check is authentication.

Behind a reverse proxy, set `server.trustProxy` (Express's `trust proxy` value) only to the proxies you control. It decides whether the caller address comes from `X-Forwarded-For`; that address is used by `otel.propagation.trustedPeers`, which limits who may attach to your traces. It is not an access control for the agent itself.

Outbound calls are a separate matter: when a wrapper calls *another* A2A agent (sub-agents), you can attach a bearer token or an API-key header per agent (`"auth": { "mode": "bearer", "token": "${TOKEN}" }`), read from the environment. Keep tokens in environment variables, not in config files.

## 2. What the agent is allowed to do

The native wrappers and the ACP bridge each have their own guardrails. They limit what the *backend* may do inside the workspace; they are not a substitute for network controls.

| Package | Control | Safe choice | Dangerous choice |
|---|---|---|---|
| `a2a-claude` | `claude.permissionMode` | `plan` (read-only), or the default `acceptEdits` | `bypassPermissions` (needs `dangerouslyAllowBypassPermissions: true`; logs a warning at startup). Only `acceptEdits`, `dontAsk`, `plan` and `bypassPermissions` are accepted; `default` is accepted only when something can answer (`interactions.mode: "ask"` or `interactions.autoAnswer` rules), and anything else (`auto`) is rejected at startup |
| `a2a-codex` | `codex.sandboxMode` | `read-only`, or the default `workspace-write` with `networkAccessEnabled: false` (also the default) | `danger-full-access` |
| `a2a-copilot` | `interactions.mode` (default `auto`: **every permission request is approved**) | `interactions.mode: "ask"` so a client decides, in a container with a scratch workspace | Mounting your home directory or real credentials |
| `a2a-opencode` | `--auto-approve` / `AUTO_APPROVE` (**on by default**) | `--no-auto-approve`, with `interactions.mode: "ask"` where a human can approve, otherwise a container with a scratch workspace | Leaving auto-approve on with a real workspace and a network-reachable port |
| `a2a-acp` | The CLI's own tool policy decides when it asks; `interactions.mode` (default `ask`) decides what happens to the request | A CLI policy that asks before commands and edits, with the default `ask` | A CLI that auto-approves its own tools, or `interactions.mode: "allow-all"` |
| `a2a-antigravity` | `antigravity.policies` (see "Command Policy and `run_command`" in its README) | Keep `run_command` disabled unless the workspace is trusted, or use `interactions.mode: "ask"` | Enabling `run_command` on untrusted input |

`a2a-codex` never asks the A2A client (`interactions.mode: "ask"` has no effect there; it runs as `auto`, with a warning). With `interactions.mode: "ask"` (Claude, Copilot, OpenCode, Antigravity) remember that the endpoint is unauthenticated: whoever can reach it can answer.

`a2a-acp` forwards permission requests emitted by the local CLI. The CLI may allow an action under its own policy without requesting approval. It runs with the operator’s local privileges, and `acp.workingDirectory` sets the starting directory. Keep the endpoint on loopback for local use and configure tool permissions in the CLI. [ACP configuration](../reference/configuration.md#acp-bridge)

### Denying one thing: `autoAnswer` rules

`interactions.autoAnswer` rules answer without a person, first match wins, and a `decline` rule is the same on native wrappers that support these rules. For an MCP call, match on `mcpServer` (and `mcpTool`) instead of the provider-native `tool` name: `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }`. Things to know before you rely on a rule:

- A rule only fires where the wrapper asks about that call. a2a-opencode asks about MCP tools only in `ask` mode, and a2a-codex never asks.
- In `auto` mode with rules, whatever no rule answers is **denied** in a2a-claude (with `claude.permissionMode: "default"`, the mode in which something is asked at all) and a2a-antigravity, and still **approved** in a2a-copilot (since 3.0.0 a decline rule there really denies; before, the pre-tool hook approved the call first and the rule was ignored) and as `features.autoApprovePermissions` says in a2a-opencode.
- `match` is checked at start-up: an unknown key or a value that is not a string or a list of strings is refused (a typo like `mcpserver` would otherwise match everything).
- `mcpServer` and `mcpTool` are compared after turning every character outside `A-Za-z0-9_-` into `_` on both sides; two servers whose names differ only in such characters are not told apart.

### `allow-all`: no permissions at all

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) turns every permission off in one setting: nobody is ever asked and everything is accepted. **It is not the default** (the default stays `auto`) and it is meant for a container or VM you can throw away. Every native wrapper logs a loud warning and one line with the effective access at start-up.

| Wrapper | What it gives the agent |
|---|---|
| a2a-claude | `permissionMode: "bypassPermissions"`: even writes into `.git/` and `.claude/` run without a request. `allowedTools` / `disallowedTools` still apply, so use `disallowedTools` to keep something off |
| a2a-codex | `danger-full-access` sandbox, `approvalPolicy: "never"`, network on, every MCP tool pre-approved: the agent can run any command and reach any host |
| a2a-antigravity | `policies.mode: "allowAll"` (`run_command` included) and no model questions |
| a2a-opencode | Allow-all ruleset, auto-approved permissions, first option for every question |
| a2a-copilot | Every permission request approved (as `auto` already does), `ask_user` not offered |

Settings that contradict it (`claude.permissionMode: "plan"`, `codex.sandboxMode: "read-only"`, `features.autoApprovePermissions: false`, `antigravity.policies.mode: "denyAll"`, and so on) are refused at start-up, naming both settings; a typo such as `allow_all` is an error, not ignored. Details and the per-wrapper rules are in [Permission prompts and questions](running-tasks.md#allow-all-no-permissions-at-all).

Denials that still work in `allow-all`, and those that do not:

- **`autoAnswer` decline rules** are evaluated first and still deny in a2a-copilot, a2a-opencode and a2a-antigravity. a2a-claude and a2a-codex cannot honour them (nothing is asked there) and refuse a rule that is not an explicit approval at start-up: use `claude.disallowedTools`, or leave `allow-all` for Codex's own sandbox.
- **a2a-opencode, rules mode.** With `autoAnswer` rules, new sessions get the ask ruleset and core answers each request. That ruleset's `*: ask` takes precedence over a `deny` in the OpenCode server's own `opencode.json` (the wrapper cannot read that file), so **a denial configured only on the server stops applying**. State every denial as an `autoAnswer` decline rule; the wrapper logs a warning at start-up.
- **a2a-antigravity.** The bridge holds the tool calls that could act so that a decline or a `deny` can fire, but never `finish` and `ask_question`, nor a read-only tool whose paths are certainly inside a configured workspace or a skill the wrapper handed over, nor the lookup of such a skill. A rule on one of those never fires: switch it off with `antigravity.disabledTools` / `enabledTools`.

### a2a-opencode in `ask` mode

`interactions.mode: "ask"` is fail-closed since a2a-opencode 2.1.0. Before that release (1.x and 2.x alike) MCP tool calls, web fetches and, on OpenCode 2.x, sub-agent launches **ran without asking** in `ask` mode because the session rules named permissions OpenCode never uses. If you used `ask` mode to gate those, upgrade.

- New sessions start from `*: ask` and allow only reads (`*.env` files still ask), `glob`, `grep`, `list`, `todowrite`/`todoread`, `lsp`, `skill` and `question`. Every MCP tool, web fetch, search and sub-agent launch stops the task at `input-required`.
- **OpenCode 1.x does not give a sub-session its parent's rules.** Once "Allow task?" is approved, the sub-agent runs its shell commands, edits and MCP tools without asking. On 2.x they ask. Decline `task` with `{ "match": { "tool": "task" }, "answer": { "decline": true } }` if sub-agents must not run on 1.x.
- A tool that never asks OpenCode for a permission (a custom or plugin tool) cannot be gated by any rule.
- "Always allow" saves rules into the OpenCode project; a deny rejects every other pending request of that session.
- The experimental `POST /context/build` is refused with HTTP 403 in `ask` mode.

### a2a-antigravity: what the gate does not cover

With `interactions.mode: "ask"`, every tool call that could act is held until a client allows it. That gate is the SDK's policy callback, so:

- It is **not a sandbox**: an approved command can do anything the server's user can. In live tests with SDK 0.1.24 the harness did **not** keep file tools inside the configured workspaces, with or without `interactions`: use a container or VM for isolation and read the paths before you approve.
- Not asked: `finish`, `ask_question`, and the read tools (`view_file`, `list_directory`, `search_directory`, `find_file`) when a workspace is configured and every path of the call is an absolute local path inside it. Every other read is asked about.
- Explicit `antigravity.policies` denies stay denied and are not asked about; an `allow` rule does not skip the question.
- With the default `auto` and no rules, nothing is asked and `antigravity.policies` alone decides; a denial is visible to the model only.

See each package README for the exact options.

## 3. Workspace and secrets hygiene

- **Point the workspace (`WORKSPACE_DIR`; `DIRECTORY` for `a2a-opencode`) at a dedicated checkout**, not at `~` and not at a repo holding production credentials.
- **Never store credentials in config files.** Use `${ENV_VAR}` placeholders, as the shipped examples do. Substitution is applied to specific fields only (MCP server `args`, `env` and `headers`, sub-agent `auth.token`, `events.httpUrl` / `httpHeaders`, `otel.exporter.headers`, and a few backend fields), not to the whole file; elsewhere use the wrapper's environment variables.
- **OpenCode 2.x servers are password-protected.** Give the wrapper the password through `OPENCODE_SERVER_PASSWORD`, never `opencode.password` in a committed config. This password protects the OpenCode server from the wrapper's side only; it does not add authentication to the wrapper's own A2A endpoint. The password travels as HTTP Basic auth, so keep the wrapper and OpenCode on the same host (or a private network), or put TLS in front of OpenCode, rather than sending it over plain HTTP across an untrusted network.
- **Assume prompt injection.** An agent reading untrusted files, web pages or issue text can be steered by that content. Combined with shell access, this is the main real-world risk. Don't point an agent with write access at untrusted input and then let it touch anything valuable.
- **Keep your own API keys private.** Anyone who can reach an unauthenticated agent spends your model quota.
- **Skills are instructions your agent follows.** Use skills from sources you trust. For a repository you do not control, set `ref` to a commit, so that nobody else can change what the agent is told. Skills from Git repositories cannot approve tools or run hooks: `allowed-tools` and `hooks` in them are left out. A local skill folder counts as your own, and its `hooks` run commands. Set `A2A_UNTRUSTED_SKILLS=1` when the config comes from somebody else, for example in a program that starts agents for its users. For skills of the project, that depends on the wrapper: see [Workspace, instructions and skills](workspace-and-skills.md#what-a-skill-may-do).
- **The project's own files reach the agent.** With a `workspace` block, the agent reads the `CLAUDE.md`, `AGENTS.md` and skills of the project it works in. For a project with content you do not trust, that is untrusted input. Its hooks and settings are not applied by a2a-claude and a2a-copilot.
- **Hooks in the workspace repository.** `a2a-copilot` does not run the commands in a repository's `.github/hooks/*.json`. The Copilot runtime starts such commands without a permission request, so no `interactions` setting could stop them.
- **Prefer containers.** Each native wrapper ships a [Dockerfile](docker.md); run them with a read-only root filesystem where possible and mount only the workspace. Skills need one more folder that can be written: add `--tmpfs /tmp`, or set `A2A_WRAPPER_HOME` to a folder on a volume.

## 4. Multi-agent setups

In a planner → implementer → tester chain, each agent is another entry point. Give every agent its own workspace or branch, bind them all to loopback or a private network, and remember that an injected instruction in one agent's output becomes input to the next.

## Production checklist

Before an agent is reachable from another machine:

- [ ] Bound to `127.0.0.1` or behind an authenticating proxy
- [ ] Runs in a container or disposable workspace
- [ ] Narrowest permission / sandbox mode that works; `interactions.mode: "allow-all"` only in a container or VM you can throw away
- [ ] For a2a-copilot: not left on the default bind address and `auto` mode with a reachable port
- [ ] No secrets in the workspace or config files
- [ ] `POST /context/build` (experimental, for internal testing) is not reachable from outside: blocked at the gateway
- [ ] Model-provider key has a spending limit
