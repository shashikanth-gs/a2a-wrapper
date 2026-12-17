# Configuration reference

What all five wrappers share: HTTP endpoints, ports, the config file layout, environment variables and CLI flags. Backend-specific keys are in each wrapper's README ([a2a-copilot](../../a2a-copilot/README.md), [a2a-claude](../../a2a-claude/README.md), [a2a-opencode](../../a2a-opencode/README.md), [a2a-codex](../../a2a-codex/README.md), [a2a-antigravity](../../a2a-antigravity/README.md)), and each package ships a JSON schema in `schemas/agent-config.schema.json`.

## Endpoints

| Method and path | Purpose |
|---|---|
| `GET /.well-known/agent-card.json` | Agent card. v1.0 card with `A2A-Version: 1.0`, v0.3 card otherwise |
| `GET /.well-known/agent.json` | Older alias of the agent card |
| `POST /a2a/jsonrpc` | JSON-RPC binding (v0.3 and v1.0 methods) |
| `/a2a/rest/...` | HTTP+JSON binding. v1.0: `POST /message:send`, `POST /message:stream`, `GET /tasks`, `GET /tasks/:id`, `POST /tasks/:id:cancel`. v0.3: the same under `/v1/` |
| `GET /health` | `{ "status": "healthy", "agent": "<name>" }` |
| `GET /context`, `POST /context/build` | a2a-copilot, a2a-claude, a2a-opencode, a2a-codex: read or generate a project context summary. `build` is experimental, for internal testing, and must not be exposed outside; it runs a model turn |
| `GET /mcp/status` | a2a-opencode: state of the registered MCP servers |

**No route is authenticated.** `/context/build` is experimental and must not be exposed outside. See the [Security Guide](../guides/security.md).

## Defaults

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| Port | 3000 | 3030 | 3000 | 3020 | 3040 |
| Bind address | `0.0.0.0` | `0.0.0.0` | `0.0.0.0` | `0.0.0.0` | `0.0.0.0` |
| Advertised host in the agent card | `localhost` | `localhost` | `localhost` | `localhost` | `localhost` |
| Backend section | `copilot` | `claude` | `opencode` | `codex` | `antigravity` |
| Workspace setting | `copilot.workspaceDirectory` | `claude.workingDirectory` | `opencode.projectDirectory` | `codex.workingDirectory` | `antigravity.workingDirectory` |

## Where settings come from

Later sources win. Objects are merged key by key; arrays are replaced as a whole.

```mermaid
flowchart LR
    d["Built-in defaults"] --> f["Config file<br/>--config"] --> e["Environment<br/>variables"] --> c["CLI flags"] --> r["Effective config"]
```

- The config file is plain JSON. It is **not validated against the schema** when loaded: an unknown or misspelled key is ignored without a message. Point your editor at the schema to catch mistakes.
- **Unknown CLI flags are ignored too**, without an error.
- `${VAR}` in a value is replaced from the environment in specific fields only: MCP `args`, `env` and `headers`, sub-agent `auth.token`, `events.httpUrl` and `events.httpHeaders`, `otel.exporter.headers`, and a few backend fields named in each wrapper README. It is not a general template feature.
- Secrets belong in the environment, referenced as `${VAR}`, not in the file.

## Config sections

| Section | What it holds | Owner |
|---|---|---|
| `agentCard` | `name`, `description` (the two required keys), `version`, `skills`, `streaming`, input and output modes, optional card signing | core |
| `server` | `port`, `hostname` (bind address), `advertiseHost`, `advertiseProtocol`, `trustProxy`, `allowedHosts` | core |
| `session` | `reuseByContext`, `ttl`, `cleanupInterval`, plus `idleTtl` or `maxAge` depending on the wrapper. See [Session lifetime settings](../guides/restarts-and-persistence.md#session-lifetime-settings) | core, wrapper |
| `features` | `streamArtifactChunks`, `trackUsage`, plus wrapper flags | core, wrapper |
| `timeouts` | `prompt`, plus wrapper timeouts such as `steerAck` | wrapper |
| `logging` | `level`: `debug`, `info`, `warn`, `error` | core |
| `mcp` | MCP servers by name. Entry shape depends on the backend. The key `a2a-subagents` is reserved | wrapper |
| `subAgents` | Other A2A agents as tools. See [Sub-agents](../guides/sub-agents.md) | core |
| `memory` | Instructions and skills written into the workspace at start-up, in the backend's own format | core |
| `events` | Sideband events: `enabled`, `transport` (`a2a`, `http`, `both`), `httpUrl`, `httpHeaders`, `httpTimeout` | core |
| `interactions` | Permission prompts: `mode` (`auto`, `ask`, `allow-all`), `timeoutMs`, `onTimeout`, `autoAnswer` (`match`: `kind`, `action`, `risk`, `tool`, `mcpServer`, `mcpTool`). `ask` is for a2a-copilot, a2a-claude, a2a-opencode and a2a-antigravity; a2a-codex only has `auto` and `allow-all` (`ask` there runs as `auto`, with a warning). `INTERACTIONS_MODE` and `--interactions` set `mode`; an unknown value is refused. The default is `auto`; `allow-all` is for containers and VMs (see the [Security Guide](../guides/security.md#allow-all-no-permissions-at-all)). A rule with an unknown `match` key is refused at start-up. See [Working with a running task](../guides/running-tasks.md#permission-prompts-and-questions) | core |
| `otel` | OpenTelemetry. See [Observability](../guides/observability.md) | core |
| `copilot`, `claude`, `opencode`, `codex`, `antigravity` | The backend: model, workspace, system prompt, permissions or sandbox, and so on | wrapper |

`agentCard.protocolVersion` appears in older examples. It is no longer read: the server always offers both protocol versions.

The model setting of every backend accepts `auto`: unset, empty, `auto` and `default` all mean "let the backend choose".

## Environment variables

Shared by all wrappers:

| Variable | Sets |
|---|---|
| `PORT` | `server.port` |
| `BIND_HOST` | `server.hostname`, the bind address. `HOSTNAME` is read too, but only when it holds an IP address or `localhost` |
| `ADVERTISE_HOST` | `server.advertiseHost` |
| `AGENT_NAME`, `AGENT_DESCRIPTION` | `agentCard.name`, `agentCard.description`. Each sets only its own field |
| `STREAM_ARTIFACTS` | `features.streamArtifactChunks`. Only the exact value `true` turns it on |
| `LOG_LEVEL` | `logging.level` |
| `A2A_EVENTS_TRANSPORT`, `A2A_EVENTS_HTTP_URL` | `events.transport`, `events.httpUrl` |
| `A2A_OTEL_*` | See [Observability](../guides/observability.md) |

Per wrapper:

| Wrapper | Variables |
|---|---|
| a2a-copilot | `GITHUB_TOKEN`, `COPILOT_MODEL`, `COPILOT_CLI_URL`, `WORKSPACE_DIR`, `COPILOT_PROVIDER_*` (BYOK), `MCP_<NAME>_URL`, `INTERACTIONS_MODE` |
| a2a-claude | `ANTHROPIC_API_KEY` (read by the SDK), `CLAUDE_MODEL`, `CLAUDE_EFFORT`, `WORKSPACE_DIR`, `INTERACTIONS_MODE` |
| a2a-opencode | `OPENCODE_URL`, `OPENCODE_MODEL`, `DIRECTORY` (not `WORKSPACE_DIR`), `OPENCODE_SERVER_PASSWORD`, `OPENCODE_API_VERSION`, `MCP_<NAME>_URL`, `INTERACTIONS_MODE` |
| a2a-codex | `CODEX_MODEL`, `WORKSPACE_DIR`, `CODEX_HOME`, `INTERACTIONS_MODE` (`auto` or `allow-all`) |
| a2a-antigravity | `GEMINI_API_KEY`, `GEMINI_MODEL`, `ANTIGRAVITY_AUTH_MODE`, `ANTIGRAVITY_PYTHON`, `GOOGLE_PROJECT`, `GOOGLE_LOCATION`, `WORKSPACE_DIR`, `INTERACTIONS_MODE` |

`HOSTNAME` deserves a note: Docker sets it to the container id and many shells export the machine name. Such a value is not a bind address and is ignored; only an IP address or `localhost` in `HOSTNAME` is used. Use `BIND_HOST` or `--hostname` to be explicit.

## CLI flags

Shared by all wrappers:

| Flag | Meaning |
|---|---|
| `--config <path>`, `-c`, `--agent-json <path>` | Config file |
| `--port <n>`, `-p` | Listen port |
| `--hostname <addr>` | Bind address |
| `--advertise-host <host>` | Host name in the agent card URLs |
| `--agent-name <name>`, `--agent-description <text>` | Agent card name and description; each sets only its own field |
| `--stream-artifacts`, `--no-stream-artifacts` | Send the answer in chunks, or as one artifact at the end (default) |
| `--log-level <level>` | `debug`, `info`, `warn`, `error` |
| `--help`, `-h`, `--version`, `-v` | |

Each wrapper adds its own: `--model`, a workspace flag (`--workspace`; `--directory` in a2a-opencode), `--interactions <auto|ask|allow-all>` (all five; `auto|allow-all` in a2a-codex), and backend flags such as `--permission-mode` (a2a-claude), `--opencode-url` and `--api-version` (a2a-opencode), `--auth-mode` and the `setup` subcommand (a2a-antigravity). Run `<wrapper> --help` for the list.

## Metadata keys on the wire

| Key | Where | Meaning |
|---|---|---|
| `x-usage` | Task metadata, and the final status event in a stream | Tokens (input, output, cache read and write, reasoning), calls, duration, model, cost if the backend reports one |
| `urn:a2a-wrapper:usage:v1` | Same | Versioned usage record, with a per-model breakdown where available |
| `urn:a2a-wrapper:delivery:v1` | Message metadata, from the client | `queue`, `steer` or `interrupt` for a message to a running task |
| `urn:a2a-wrapper:delivery-result:v1` | Metadata of the reply to such a message | What happened to it |
| `code`, `retryable` | Metadata of a failed status | Machine-readable failure reason |
| `urn:x-a2a:trace:v1` | Extension URI on `trace.*` artifacts | Marks sideband artifacts |
