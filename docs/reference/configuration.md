# Configuration reference

The endpoints and defaults below cover the native wrappers and the ACP bridge. The config sections, environment variables and CLI flags that follow apply to the native wrappers. Backend-specific keys are in each native wrapper's README ([a2a-copilot](../../a2a-copilot/README.md), [a2a-claude](../../a2a-claude/README.md), [a2a-opencode](../../a2a-opencode/README.md), [a2a-codex](../../a2a-codex/README.md), [a2a-antigravity](../../a2a-antigravity/README.md)), and each native package ships a JSON schema in `schemas/agent-config.schema.json`. See [ACP bridge](#acp-bridge) for `a2a-acp` settings.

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

`workspace.directory` names the workspace folder in every package. The last column is the package's own setting for it, which still works; two different folders in one config file are an error.

| Package | Port | Bind address | Workspace setting |
|---|---|---|---|
| a2a-copilot | 3000 | `0.0.0.0` | `copilot.workspaceDirectory` |
| a2a-claude | 3030 | `0.0.0.0` | `claude.workingDirectory` |
| a2a-opencode | 3000 | `0.0.0.0` | `opencode.projectDirectory` |
| a2a-codex | 3020 | `0.0.0.0` | `codex.workingDirectory` |
| a2a-antigravity | 3040 | `0.0.0.0` | `antigravity.workingDirectory` |
| a2a-acp | 3050 | `127.0.0.1` | `acp.workingDirectory` |

The agent card advertises `localhost` by default.

## Where settings come from

For native wrappers, later sources win. Objects are merged key by key; arrays are replaced as a whole.

```mermaid
flowchart LR
    d["Built-in defaults"] --> f["Config file<br/>--config"] --> e["Environment<br/>variables"] --> c["CLI flags"] --> r["Effective config"]
```

- The config file is plain JSON. It is **not validated against the schema** when loaded: an unknown or misspelled key is ignored without a message, except in `workspace`, where it is an error. Point your editor at the schema to catch mistakes.
- **Unknown CLI flags are ignored too**, without an error.
- `${VAR}` in a value is replaced from the environment in specific fields only: MCP `args`, `env` and `headers`, sub-agent `auth.token`, `events.httpUrl` and `events.httpHeaders`, `otel.exporter.headers`, and a few backend fields named in each wrapper README. It is not a general template feature.
- Secrets belong in the environment, referenced as `${VAR}`, not in the file.

## Config sections

| Section | What it holds | Owner |
|---|---|---|
| `agentCard` | `name`, `description` (the two required keys), `version`, `skills`, `streaming`, input and output modes, `extensions` (extra entries for the card's `capabilities.extensions`: `uri`, `description`, optional `required`), optional card signing | core |
| `server` | `port`, `hostname` (bind address), `advertiseHost`, `advertiseProtocol`, `trustProxy`, `allowedHosts` | core |
| `session` | `reuseByContext`, `ttl`, `cleanupInterval`, plus `idleTtl` or `maxAge` depending on the wrapper. See [Session lifetime settings](../guides/restarts-and-persistence.md#native-session-lifetime-settings) | core, wrapper |
| `features` | `streamArtifactChunks`, `trackUsage`, plus wrapper flags | core, wrapper |
| `timeouts` | `prompt`, plus wrapper timeouts such as `steerAck` | wrapper |
| `logging` | `level`: `debug`, `info`, `warn`, `error` | core |
| `mcp` | MCP servers by name. Entry shape depends on the backend. The key `a2a-subagents` is reserved | wrapper |
| `subAgents` | Other A2A agents as tools. See [Sub-agents](../guides/sub-agents.md) | core |
| `workspace` | `directory`, `instructions` and `skills`, the same for every wrapper and the ACP bridge. Also the path of a JSON file with the block. See [Workspace, instructions and skills](../guides/workspace-and-skills.md) | core |
| `memory` | The old name for the instructions and skills of `workspace`. Not in a2a-acp | core |
| `events` | Sideband events: `enabled`, `transport` (`a2a`, `http`, `both`), `httpUrl`, `httpHeaders`, `httpTimeout` | core |
| `interactions` | Permission prompts: `mode` (`auto`, `ask`, `allow-all`), `timeoutMs`, `onTimeout`, `autoAnswer` (`match`: `kind`, `action`, `risk`, `tool`, `mcpServer`, `mcpTool`). `ask` is for a2a-copilot, a2a-claude, a2a-opencode and a2a-antigravity; a2a-codex only has `auto` and `allow-all` (`ask` there runs as `auto`, with a warning). `INTERACTIONS_MODE` and `--interactions` set `mode`; an unknown value is refused. The default is `auto`; `allow-all` is for containers and VMs (see the [Security Guide](../guides/security.md#allow-all-no-permissions-at-all)). A rule with an unknown `match` key is refused at start-up. See [Working with a running task](../guides/running-tasks.md#permission-prompts-and-questions) | core |
| `otel` | OpenTelemetry. See [Observability](../guides/observability.md) | core |
| `copilot`, `claude`, `opencode`, `codex`, `antigravity` | The backend: model, workspace, system prompt, permissions or sandbox, and so on | wrapper |

`agentCard.protocolVersion` appears in older examples. It is no longer read: the server always offers both protocol versions.

The model setting of every backend accepts `auto`: unset, empty, `auto` and `default` all mean "let the backend choose".

## Environment variables

Shared by native wrappers:

| Variable | Sets |
|---|---|
| `PORT` | `server.port` |
| `BIND_HOST` | `server.hostname`, the bind address. `HOSTNAME` is read too, but only when it holds an IP address or `localhost` |
| `ADVERTISE_HOST` | `server.advertiseHost` |
| `AGENT_NAME`, `AGENT_DESCRIPTION` | `agentCard.name`, `agentCard.description`. Each sets only its own field |
| `STREAM_ARTIFACTS` | `features.streamArtifactChunks`. Only the exact value `true` turns it on |
| `LOG_LEVEL` | `logging.level` |
| `A2A_WRAPPER_HOME` | The folder for fetched skills. Default: `.a2a-wrapper` in the home folder |
| `A2A_UNTRUSTED_SKILLS` | `1`: no skill can approve tools or run hooks, also not one from a local folder. For programs that start agents from configs of other people. See [Workspace, instructions and skills](../guides/workspace-and-skills.md) |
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

Shared by native wrappers:

| Flag | Meaning |
|---|---|
| `--config <path>`, `-c`, `--agent-json <path>` | Config file |
| `--port <n>`, `-p` | Listen port |
| `--hostname <addr>` | Bind address |
| `--advertise-host <host>` | Host name in the agent card URLs |
| `--agent-name <name>`, `--agent-description <text>` | Agent card name and description; each sets only its own field |
| `--stream-artifacts`, `--no-stream-artifacts` | Send the answer in chunks, or as one artifact at the end (default) |
| `--log-level <level>` | `debug`, `info`, `warn`, `error` |
| `--fetch-skills` | Fetch and check the skills of the `workspace` block, print them and exit |
| `--help`, `-h`, `--version`, `-v` | |

Each wrapper adds its own: `--model`, a workspace flag (`--workspace`; `--directory` in a2a-opencode), `--interactions <auto|ask|allow-all>` (all five; `auto|allow-all` in a2a-codex), and backend flags such as `--permission-mode` (a2a-claude), `--opencode-url` and `--api-version` (a2a-opencode), `--auth-mode` and the `setup` subcommand (a2a-antigravity). Run `<wrapper> --help` for the list.

<a id="acp-provider"></a>

## ACP bridge

`a2a-acp` requires a JSON file. Use a [runnable profile](../../examples/acp/) or specify the following settings.

| Setting | Default | Purpose |
|---|---|---|
| `acp.command` | Required | Executable on `PATH` or an absolute executable path |
| `acp.args` | `[]` | Arguments passed directly to the process |
| `acp.workingDirectory` | Required, unless `workspace.directory` is set | Existing absolute workspace path |
| `acp.skillsDirectory` | `.agents/skills` | Folder in the workspace where this agent looks for skills, for example `.claude/skills` |
| `acp.inheritEnv` | `[]` | Additional environment variable names to pass to the child |
| `acp.initializeTimeoutMs` | 10000 | ACP handshake deadline in milliseconds |
| `acp.authMethod` | Unset | Id of an authentication method the agent advertises. The bridge calls ACP `authenticate` with it after the handshake. Unset: the CLI's own sign-in is used |
| `session.maxContexts` | 4 | Maximum number of owned ACP context processes |
| `session.idleTimeoutMs` | 300000 | Idle time before an ACP session is retired |
| `timeouts.sessionTimeoutMs` | 15000 | Deadline for establishing an ACP session |
| `timeouts.promptTimeoutMs` | 600000 | Deadline for a prompt to settle |
| `timeouts.cancelGraceMs` | 1500 | Time to wait for cancel confirmation, up to 2000 ms |
| `interactions` | `{ "mode": "ask" }` | What happens to the agent's permission requests: the shared [`interactions`](#config-sections) section. `ask` sends them to the A2A client, `allow-all` accepts them, `auto` declines what no rule answers |
| `features.emitFileContents` | `false` | Send the contents of file edits as `diff` events. Paths are sent either way |
| `events` | Core defaults | Sideband events, as in the native wrappers |
| `otel` | Off | OpenTelemetry, as in the native wrappers. See [Observability](../guides/observability.md) |

`agentCard`, `server` and [`workspace`](../guides/workspace-and-skills.md) are also accepted. Use `--agent-json` (or `--config` / `-c`) to select the file. `--port` / `-p` and `--hostname` override its server values. `--check` verifies the handshake without starting an HTTP server. `--fetch-skills` fetches and checks the skills of the `workspace` block and exits. `--help` / `-h` and `--version` / `-v` are available. Unknown CLI flags are errors.

The bridge starts the child without a shell (on Windows, a `.cmd` shim runs through `cmd.exe`) and passes a limited set of platform variables, including `PATH`, home, temporary-directory, locale, and XDG settings. List any additional credentials required by the CLI by name in `acp.inheritEnv`, and provide their values in the operator environment. On Windows, `NoDefaultCurrentDirectoryInExePath` is set too, so that `cmd` does not run a program of the project by its bare name: there, the agent writes `.\gradlew`, not `gradlew`, and so must scripts of the project that it runs, such as npm scripts. Configure model and tool policy in the CLI. The A2A card advertises streaming text. What a client receives for each kind of ACP update is listed in the [package README](../../a2a-acp/README.md#what-an-a2a-client-receives).

## Metadata keys on the wire

The usage keys apply to native wrappers when the backend reports usage.

| Key | Where | Meaning |
|---|---|---|
| `x-usage` | Task metadata, and the final status event in a stream | Tokens (input, output, cache read and write, reasoning), calls, duration, model, cost if the backend reports one |
| `urn:a2a-wrapper:usage:v1` | Same | Versioned usage record, with a per-model breakdown where available |
| `urn:a2a-wrapper:delivery:v1` | Message metadata, from the client | `queue`, `steer` or `interrupt` for a message to a running task |
| `urn:a2a-wrapper:delivery-result:v1` | Metadata of the reply to such a message | What happened to it |
| `urn:a2a-wrapper:run-options:v1` | Message metadata, from the client | `{ model?, effort? }` for the turn this message starts. Only wrappers that advertise it on the agent card honour it (a2a-claude with `features.runOptions`). See [a2a-claude](../../a2a-claude/README.md#per-turn-model-and-effort) |
| `code`, `retryable` | Metadata of a failed status | Machine-readable failure reason |
| `urn:x-a2a:trace:v1` | Extension URI on `trace.*` artifacts | Marks sideband artifacts |
