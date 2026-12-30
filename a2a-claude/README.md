# a2a-claude

[![npm version](https://img.shields.io/npm/v/a2a-claude.svg)](https://www.npmjs.com/package/a2a-claude)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**: the same A2A server for GitHub Copilot, Claude, OpenCode, Codex and Antigravity. [Quickstart](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/quickstart.md) · [Choose a provider](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/choose-a-provider.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Security](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 0.4.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

Claude is Anthropic's model family, and the Claude Agent SDK gives it a production-grade agent loop. It handles repository navigation, multi-step planning, shell commands, file editing, and permission management — all the plumbing you'd spend months building from scratch.

**a2a-claude** exposes that agent as a standalone, interoperable agent via the [A2A protocol](https://a2a-protocol.org), using the [`@anthropic-ai/claude-agent-sdk`](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk). Drop a JSON config file in, get a fully spec-compliant A2A server out. Any orchestrator that speaks A2A can discover and call it — no Claude-specific integration code required.

> **The pattern:** MCP is the vertical rail — how agents access tools. A2A is the horizontal rail — how agents talk to each other. This library adds the horizontal rail to Claude.

**Features:**
- Native [A2A v1.0](https://a2a-protocol.org) protocol, backward compatible with v0.3.x clients — Agent Card, JSON-RPC, REST, streaming
- Powered by `@anthropic-ai/claude-agent-sdk` (exact pin `0.3.337`) — `claude-sonnet-5`, `claude-opus-4-8`, and any SDK-compatible model. With no model configured the SDK picks its own default
- Permission-mode guardrails — headless-safe modes only, with an explicit opt-in for unrestricted access
- MCP tool support — stdio and Streamable HTTP transports
- Base instructions and skills from local folders or Git repositories, added to what the project has (see [Workspace, instructions and skills](#workspace-instructions-and-skills))
- Structured JSON output (`claude.outputFormat`)
- Multi-turn context continuity — each A2A `contextId` is bound to a persistent Claude session (resumed via the SDK's `resume` option; after a restart only with your own persistent `runStore`, see [What survives a restart](#what-survives-a-restart))
- Cancellation (AbortController plus `query.interrupt()`), and steering of a running task (`steer`, `queue`, `interrupt`)
- Permission requests and `AskUserQuestion` can go to the A2A client (`interactions.mode: "ask"`)
- Multi-agent delegation via A2A sub-agents
- Sideband observability events — thinking summaries, tool calls, file changes, todo lists, rate limits, background tasks
- Token usage and per-turn cost on the task status (`x-usage`, see [Usage and cost](#usage-and-cost))
- Optional OpenTelemetry tracing, including pass-through to the Claude subprocess (see [Other top-level sections](#other-top-level-sections))
- JSON config file with layered overrides (JSON → env vars → CLI flags)
- A `Dockerfile` is included (built from the monorepo root; CI builds the image and checks that it starts on pull requests that touch code or Docker files; see [Docker](#docker))
- TypeScript source with full type declarations

> Using a coding CLI that speaks the Agent Client Protocol instead? [`a2a-acp`](../a2a-acp/README.md) serves it over A2A in the same way.

## Quick Start

Requires Node.js 20 or newer. From a checkout of the monorepo (run from the repository root):

```bash
export ANTHROPIC_API_KEY=sk-ant-...
export WORKSPACE_DIR=/path/to/your/repo   # must be an existing directory

npm install
# @a2a-wrapper/core's dist/ is git-ignored and is not produced by `npm install`
npm run build -w @a2a-wrapper/core
# npm runs the script inside a2a-claude/, so the config path is relative to that directory
npm run dev -w a2a-claude -- --config agents/example/config.json
```

Fetch the agent card:

```bash
curl -s http://localhost:3030/.well-known/agent-card.json | jq .
```

The CLI is also runnable directly:

```bash
npm install -g a2a-claude
export ANTHROPIC_API_KEY=sk-ant-... WORKSPACE_DIR=/path/to/your/repo
# the example config ships inside the package
a2a-claude --config "$(npm root -g)/a2a-claude/agents/example/config.json"
```

A config file is optional. With none, the built-in defaults apply (port `3030`, `permissionMode: "acceptEdits"`) and only
the workspace is needed:

```bash
a2a-claude --workspace /path/to/your/repo
```

The smallest useful config file names the agent and leaves the rest to the defaults:

```json
{
  "agentCard": { "name": "My Claude Agent", "description": "Works on my repository." },
  "claude": { "workingDirectory": "${WORKSPACE_DIR}" }
}
```

### Endpoints

| Path | What it is |
|---|---|
| `GET /.well-known/agent-card.json` | Agent card (also served at `/.well-known/agent.json`) |
| `POST /a2a/jsonrpc` | A2A JSON-RPC transport |
| `/a2a/rest` | A2A HTTP+JSON transport |
| `GET /health` | Health check |
| `GET /context` | The workspace's context file (`claude.contextFile`, default `context.md`) as Markdown; `404` when it does not exist |
| `POST /context/build` | Runs one read-only Claude turn (`plan` mode, `Write`/`Edit`/`NotebookEdit`/`Bash` disallowed) with the body's `prompt` (or `claude.contextPrompt`, or a built-in prompt) and writes the answer to the context file |

The server has no authentication of its own. `POST /context/build` is experimental, for internal testing, and must not be exposed outside; it calls the model (and costs money) for whoever can reach
it, so do not expose the port to untrusted networks. The context file is only written and served by these two routes; the
wrapper does not add it to prompts.

### CLI flags and environment variables

| Flag | Environment variable | Sets |
|---|---|---|
| `--config <path>`, `--agent-json <path>`, `-c` | | The JSON config file |
| `--port <n>`, `-p` | `PORT` | `server.port` (default `3030`) |
| `--hostname <addr>` | `BIND_HOST` | `server.hostname` (default `0.0.0.0`) |
| `--advertise-host <host>` | `ADVERTISE_HOST` | `server.advertiseHost` (default `localhost`) |
| `--workspace <path>`, `--working-dir <path>`, `-w` | `WORKSPACE_DIR` | `claude.workingDirectory` |
| `--model <model>`, `-m` | `CLAUDE_MODEL` | `claude.model` |
| | `CLAUDE_EFFORT` | `claude.effort` |
| `--permission-mode <mode>` | | `claude.permissionMode` |
| `--agent-name <name>` | `AGENT_NAME` | `agentCard.name` |
| `--agent-description <desc>` | `AGENT_DESCRIPTION` | `agentCard.description` |
| `--stream-artifacts`, `--no-stream-artifacts` | `STREAM_ARTIFACTS=true` | `features.streamArtifactChunks` |
| `--interactions <auto\|ask\|allow-all>` | `INTERACTIONS_MODE` | `interactions.mode` |
| `--log-level <level>` | `LOG_LEVEL` | `logging.level` (`debug`, `info`, `warn`, `error`) |
| `models [--json]` | | Nothing: lists the models you can use and exits, see [List the models](#list-the-models) |
| `--fetch-skills` | | Nothing: fetches and checks the skills of the `workspace` block, prints them and exits, see [Fetch skills ahead of time](#fetch-skills-ahead-of-time) |
| | `A2A_WRAPPER_HOME` | The folder for the wrapper's copies of skills (default: `.a2a-wrapper` in the home folder) |
| `--help`, `-h` / `--version`, `-v` | | Print usage / the package version |

Notes: unknown flags are ignored without an error. `HOSTNAME` is still read when it holds an IP address or `localhost`; a machine or container name in it (Docker and many shells set one) is ignored. `AGENT_NAME` /
`AGENT_DESCRIPTION` and the two flags each set only their own field.
`advertiseProtocol` and everything else has no flag or variable: use the config file.

### List the models

```bash
a2a-claude models          # for a person
a2a-claude models --json   # for a program
```

Prints the models Claude Code offers with your sign-in, and which one is used when none is set. No server is started and nothing is sent to a model, so it costs nothing. Claude Code is started with the sign-in and the config (`--config`) of the agent. `resolvesTo` is there for a name that moves with the releases of Claude: `sonnet` is always the newest Sonnet, so an agent set to it needs no change when a new one comes out.

With `--json` stdout has one line:

```json
{"schema":1,"agent":"a2a-claude","version":"…","ok":true,"models":[{"id":"sonnet","name":"…","description":"…","resolvesTo":"claude-sonnet-…"}],"default":"claude-…"}
```

It has one as well when there is no list. Then the exit code is `1`:

```json
{"schema":1,"agent":"a2a-claude","version":"…","ok":false,"code":"signed-out","message":"…"}
```

`auto` always works and is not in the list. `code` says why there is none: `signed-out`, `empty` (the account has no list), `unreachable` (the server of the config does not answer), `unsupported` (there is no way to list, so do not ask again) or `failed`.

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install a2a-claude` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install a2a-claude@canary` | Every merge to `main` that passes CI |

Canary builds publish automatically after each merge, versioned as the next release plus a timestamp. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-claude` always resolves to the latest stable release regardless of how many canaries have shipped since.

**New in 1.0.0** (not in 0.4.x):

- [Structured output](#structured-output) (`claude.outputFormat`)
- [Conversations and restarts](#conversations-and-restarts) (`runStore` / `taskStore` options; `0.4.1` keeps the `contextId` to session mapping in memory and has no such option)
- [Usage and cost](#usage-and-cost) (`0.4.1` reports usage only in the `agent_finished` sideband event; it has no `x-usage` status metadata)
- [Steering a running task](#steering-a-running-task) (`steer` / `queue` / `interrupt`, `timeouts.steerAck`)
- [Permissions and questions](#permissions-and-questions-interactions) (`interactions`, `permissionMode: "default"`, `--interactions`, `INTERACTIONS_MODE`)
- `session.idleTtl`, the `otel` section, `model: "auto"`, and a backend API error failing the task (in `0.4.1` such a task completes with the error text as its answer)
- [Programmatic use and migration](#programmatic-use-and-migration-breaking-release): `0.4.1` exports `ClaudeExecutor` and `SessionManager` and its `createA2AServer(config)` takes no options

Everything else in this README (the `claude` block except `outputFormat`, thinking and effort, permission modes other than
`default`, marketplace plugins, rate limits, background tasks, MCP servers, sub-agents, sideband events) was already in `0.4.1`.

## Authentication

`ANTHROPIC_API_KEY` is the primary and recommended authentication path — export it before starting the agent. The wrapper does not read `.env` files itself: `.env.example` lists the variables, load them into your shell (or pass them with `docker run --env-file`). When the variable is unset the wrapper only logs a warning at startup and starts anyway; requests then fail unless another auth path below is configured. A rejected key (HTTP 401 or 403 from the API) fails the task with code `auth`.

Bedrock, Vertex, and related Claude authentication environment variables (e.g. `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`, and related credentials) pass through untouched to the Claude Agent SDK — the wrapper never reads, validates, or stores them. Set whichever auth environment your deployment needs; a2a-claude only cares that the SDK's `query()` call can authenticate when invoked.

The API key (or any other credential) is **never** placed in `config.json`. Config fields that need a secret use `${ENV_VAR}` substitution instead (see MCP servers below).

## Configuration Reference

All settings live in a single JSON config file. Priority order: **built-in defaults ← config file ← environment variables ← CLI flags**.

### `claude` block fields

Most fields map 1:1 onto `@anthropic-ai/claude-agent-sdk` `Options`; `contextFile`, `contextPrompt`, `systemPromptAppend`, `customSystemPrompt`, `marketplaces` and `enabledPlugins` are the wrapper's own (source of truth: `src/config/types.ts`; a JSON Schema generated from it is in `schemas/agent-config.schema.json`).

| Field | Type | Description |
|---|---|---|
| `workingDirectory` | `string` | Path to the workspace Claude operates on (use an absolute path). Required: startup fails when it is unset, does not exist or is not a directory. `workspace.directory` sets it too. Supports `${ENV_VAR}`. |
| `model` | `string` | Model (e.g. `claude-sonnet-5`). Supports `${ENV_VAR}` (the examples use `${CLAUDE_MODEL}`). Omitted, empty, `auto`, `default`, or a `${VAR}` whose variable is unset all mean "SDK default": no model is passed. |
| `fallbackModel` | `string` | Fallback model when the primary is overloaded/unavailable. |
| `effort` | `"low" \| "medium" \| "high" \| "xhigh" \| "max"` | Reasoning effort level. Overridable with the `CLAUDE_EFFORT` env var. SDK default when omitted. |
| `thinking` | `{ type: "adaptive" }` \| `{ type: "enabled", budgetTokens?, display? }` \| `{ type: "disabled" }` | Extended thinking behavior. SDK default when omitted. |
| `outputFormat` | `{ type: "json_schema", schema: object }` | Request structured JSON output — see **Structured output** below. SDK default (freeform text) when omitted. |
| `permissionMode` | `"acceptEdits" \| "dontAsk" \| "plan" \| "bypassPermissions" \| "default"` | Permission mode. `"default"` is accepted only when `interactions` can answer (mode `ask`, or `autoAnswer` rules); `"auto"` is always rejected — see **Permission modes** below. Default: `"acceptEdits"`. |
| `allowedTools` | `string[]` | Tools auto-allowed without prompting. |
| `disallowedTools` | `string[]` | Tools removed from the model's context entirely. |
| `systemPromptAppend` | `string` | Appended to the `claude_code` preset system prompt. `workspace.instructions` come after it. |
| `customSystemPrompt` | `string` | Full system prompt replacement. Mutually exclusive with `systemPromptAppend`. `workspace.instructions` come after it. |
| `settingSources` | `Array<"user" \| "project" \| "local">` | Filesystem settings sources to load. Default `[]` = full isolation from host `~/.claude` and project settings. `"project"` loads the workspace's `CLAUDE.md`, skills and settings, hooks included — see **`settingSources` isolation** below. |
| `marketplaces` | `Record<string, { source: { source: string, ... } }>` | Plugin marketplaces to register, keyed by marketplace id. The SDK fetches and installs the plugins itself — see **Marketplace plugins** below. Every string field in `source` supports `${ENV_VAR}` substitution. |
| `enabledPlugins` | `Record<string, boolean>` | Plugins to enable, keyed `"<plugin-id>@<marketplace-id>"`. The marketplace id must appear in `marketplaces`. Startup fails if an enabled plugin does not load. |
| `maxTurns` | `number` | Max conversation turns per query (runaway protection). |
| `maxBudgetUsd` | `number` | Max budget in USD per query. |
| `additionalDirectories` | `string[]` | Additional directories Claude can access. Supports `${ENV_VAR}` per entry. |
| `sandbox` | `object` | Opaque SDK sandbox settings passthrough (OS-level command sandboxing). |
| `executablePathOverride` | `string` | Override the path to the Claude executable (default: the one bundled with the SDK). Supports `${ENV_VAR}`. With an override, MCP servers and the plugin with the skills are passed on the command line (`mcpServersDelivery` and `pluginDelivery`: `"argv"`) instead of in the initialize request, because an older binary may not support the latter. |
| `dangerouslyAllowBypassPermissions` | `boolean` | Must be `true` when `permissionMode` is `"bypassPermissions"`. |
| `contextFile` | `string` | Filename, within `workingDirectory`, of the file that `GET /context` serves and `POST /context/build` writes. Default `"context.md"`. |
| `contextPrompt` | `string` | Default prompt used when `buildContext()` (`POST /context/build`) is called without an explicit prompt. |

### Reasoning effort and extended thinking

`effort` and `thinking` are independent knobs that both affect how much the model reasons before answering.

```json
{
  "claude": {
    "effort": "high",
    "thinking": { "type": "adaptive" }
  }
}
```

**`thinking`** selects the mode:

| Value | Behavior |
|---|---|
| `{ "type": "adaptive" }` | Claude decides when and how much to think. Newer models only. |
| `{ "type": "enabled", "budgetTokens": 4096 }` | Fixed thinking token budget. `budgetTokens` is optional. |
| `{ "type": "disabled" }` | No extended thinking. |

`adaptive` and `enabled` also accept `display`, either `"summarized"` or `"omitted"`.

**`effort`** guides thinking depth, trading latency and token spend against answer quality. Models that do not support the requested level silently downgrade it, and `"max"` is available on select models only — so a level accepted at startup is not a guarantee that the model honors it.

#### Thinking summaries are requested automatically

The SDK leaves `display` at `"omitted"`, which makes the model emit thinking blocks whose text is an **empty string**. Nothing reaches the sideband, and `features.emitThinkingEvents` looks broken even though it is on.

So whenever `emitThinkingEvents` is enabled — the default — the wrapper asks for summaries:

| Your `claude.thinking` | Sent to the SDK |
|---|---|
| unset | `{ "type": "adaptive", "display": "summarized" }` |
| `{ "type": "adaptive" }` | `{ "type": "adaptive", "display": "summarized" }` |
| `{ "type": "enabled", "budgetTokens": 8000 }` | `{ "type": "enabled", "budgetTokens": 8000, "display": "summarized" }` |
| `{ "type": "adaptive", "display": "omitted" }` | unchanged — an explicit `display` always wins |
| `{ "type": "disabled" }` | unchanged |

Note the first row: with thinking events on and no `thinking` block of your own, the wrapper turns adaptive thinking **on**, which costs thinking tokens. Set `"thinking": { "type": "disabled" }` or `"emitThinkingEvents": false` to opt out.

Two more things worth knowing:

- `{ "type": "disabled" }` means no `thinking` sideband events can ever fire, regardless of `features.emitThinkingEvents`.
- Both values are validated at startup. An unsupported effort level or a malformed `thinking` object fails `initialize()` with a message naming the allowed values.

### Per-turn model and effort

A caller can choose the model and the reasoning effort of one turn, for example to carry on a conversation on another model after a model-specific rate limit. It is off by default; turn it on with `features.runOptions`:

```json
{
  "features": {
    "runOptions": true,
    "runOptionsAllowedModels": ["claude-sonnet-5", "claude-opus-4-8"]
  }
}
```

| Flag | Default | Meaning |
|---|---|---|
| `features.runOptions` | `false` | Honour the `urn:a2a-wrapper:run-options:v1` metadata key and advertise it in the agent card's `capabilities.extensions`. When `false` the key is ignored (the turn runs on the configured model, no error) and it is not on the card. |
| `features.runOptionsAllowedModels` | `[]` | The models a caller may choose, compared exactly (case-sensitive) after trimming and normalization (`auto` / `default` mean the configured model). Empty means any model. The configured `claude.model` is always allowed. Both flags are type-checked at startup. |

The caller sets the key on the metadata of the message that starts the turn:

```json
{
  "jsonrpc": "2.0", "id": "1", "method": "message/send",
  "params": { "message": {
    "kind": "message", "messageId": "m1", "role": "user",
    "parts": [{ "kind": "text", "text": "Carry on from where we stopped." }],
    "metadata": { "urn:a2a-wrapper:run-options:v1": { "model": "claude-sonnet-5", "effort": "high" } }
  } }
}
```

- `model` is any model name the CLI accepts; `auto` and `default` mean the configured model. `effort` is one of `low`, `medium`, `high`, `xhigh`, `max`.
- A field the message leaves out comes from `claude.model` / `claude.effort`. `{}`, `{ "model": "" }` and a whitespace-only value count as no value, and `model` and `effort` are trimmed.
- A value that is not an object, a field that is not a non-empty string and an unknown field are dropped without an error.
- A model outside a non-empty `runOptionsAllowedModels`, or an effort that is not one of the five levels, fails the turn with code `invalid_request` and `retryable: false`.
- Only the message that starts a turn counts. A message sent with `queue` carries its own options and they apply to the turn it starts; a message sent with `interrupt` starts its own turn with its options. The options of a message sent with `steer` are ignored when it is folded into the running turn; a steered message that core requeues (for example on an interrupt) runs as its own turn with its own options.
- Nothing persists between turns: a turn without the key runs on the configured model and effort. The session itself carries on, so the conversation continues on whichever model the latest turn used.
- `claude.thinking` is not changed by run options.
- `claude.fallbackModel` is dropped for a turn whose model equals it (the SDK refuses a fallback that is the model itself); other turns keep it.
- `x-usage` and the usage artifacts name the model the turn ran on, not the configured one.

### Structured output

- **`claude.outputFormat`** (object, optional) — Request structured JSON output.
  Maps 1:1 onto the Claude Agent SDK's `Options.outputFormat`. Shape:
  `{ "type": "json_schema", "schema": { ... } }`, where `schema` is a JSON
  Schema the model's output is constrained to match. When set, the parsed
  object is published as an `application/json` **data part** on the `response`
  artifact, alongside the usual text part (the text part is still emitted, so
  text-only clients are unaffected). Omit for freeform text (the SDK default).
  The shape is checked at startup (`type` must be `"json_schema"`, `schema` an
  object); the schema itself is not validated by the wrapper. If the model cannot
  produce matching output, the SDK ends the turn with
  `error_max_structured_output_retries` and the task fails ("Structured output
  retries exhausted."). New in 1.0.0.

### Full config reference

> `agentCard.protocolVersion` below is optional and kept only for backward
> compatibility with older config files — the server negotiates A2A v1.0 vs.
> v0.3.x automatically per request and no longer reads this field. See
> [Protocol Versions](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#protocol-versions) for how
> negotiation works.

```json
{
  "agentCard": {
    "name": "Claude Workspace Engineer",
    "description": "...",
    "version": "1.0.0",
    "protocolVersion": "0.3.0",
    "streaming": true,
    "defaultInputModes": ["text"],
    "defaultOutputModes": ["text"],
    "skills": [
      {
        "id": "workspace-engineering",
        "name": "Workspace Engineering",
        "description": "Inspect, modify, and validate code within the configured workspace.",
        "tags": ["code", "repository", "tests", "refactoring"]
      }
    ]
  },

  "server": {
    "port": 3030,
    "hostname": "0.0.0.0",
    "advertiseHost": "localhost",
    "advertiseProtocol": "http"
  },

  "claude": {
    "workingDirectory": "${WORKSPACE_DIR}",
    "model": "${CLAUDE_MODEL}",
    "effort": "high",
    "thinking": { "type": "adaptive" },
    "permissionMode": "acceptEdits",
    "settingSources": [],
    "additionalDirectories": [],
    "systemPromptAppend": "Operate only within the configured workspace."
  },

  "session": {
    "reuseByContext": true,
    "ttl": 0,
    "cleanupInterval": 0
  },

  "interactions": {
    "mode": "auto"
  },

  "events": {
    "enabled": true,
    "transport": "a2a"
  },

  "features": {
    "streamArtifactChunks": false,
    "emitThinkingEvents": true,
    "emitToolEvents": true,
    "emitFileChangeEvents": true,
    "emitTodoEvents": true,
    "emitRateLimitEvents": true,
    "holdTaskForBackgroundWork": true,
    "emitBackgroundTaskEvents": true,
    "runOptions": false,
    "runOptionsAllowedModels": []
  },

  "timeouts": {
    "prompt": 600000,
    "steerAck": 5000
  },

  "logging": {
    "level": "info"
  }
}
```

The values shown are the defaults, except `agentCard` (default name `"Claude A2A Agent"`, no skills), `claude.effort`,
`claude.thinking` and `claude.systemPromptAppend` (unset by default) and `claude.workingDirectory` / `claude.model` (no
default). `agentCard.pushNotifications` defaults to `false`. Only `agentCard.name` and `agentCard.description` are required
by the schema. A top-level `"$comment"` key, as the bundled example configs carry, is ignored at runtime but is not allowed by
`schemas/agent-config.schema.json` (`additionalProperties: false`), so strict schema validation of those files fails.

### Other top-level sections

- **`mcp`**: see [MCP Servers](#mcp-servers).
- **`subAgents`**: see [Sub-agents](#sub-agents).
- **`events`**: where sideband events go. `transport` is `"a2a"` (default: trace artifacts on the task), `"http"` (POST to
  `httpUrl`, with optional `httpHeaders` and `httpTimeout`) or `"both"`; `enabled: false` turns them off. See
  [Sideband Events](#sideband-events) and the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#event-transport).
- **`workspace`**: see [Workspace, instructions and skills](#workspace-instructions-and-skills). `memory` is its old name.
- **`otel`**: optional OpenTelemetry tracing of the wrapper (`enabled`, `exporter.endpoint`, `serviceName`, `spanNaming`,
  `compat`, `propagation`, ...), described in the [observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md). With `otel.enabled` and
  `otel.exporter.endpoint` the CLI starts an OTLP exporter itself; the `@opentelemetry/*` SDK packages are optional peers
  and are not installed with `a2a-claude`. `otel.backend.claude` (`enableTelemetry`, `otlpEndpoint`, `otlpProtocol`,
  `propagateTraceContext`) turns on the Claude subprocess's own telemetry by setting `CLAUDE_CODE_ENABLE_TELEMETRY`,
  `OTEL_EXPORTER_OTLP_*`, `OTEL_SERVICE_NAME` and `TRACEPARENT` in its environment. The rest of the
  environment (`ANTHROPIC_API_KEY`, `PATH`, `HOME`, ...) is passed on unchanged.

### Workspace, instructions and skills

The `workspace` block says which folder Claude works in, which base instructions it gets and which skills it has:

```json
{
  "workspace": {
    "directory": "./project",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }
    ]
  }
}
```

Relative paths start from the folder of the config file. `instructions` can also be `{ "text": "..." }`. The block is the
same for every wrapper; the [workspace guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md)
describes all of its settings, such as versions of Git skills and one block for several agents.

| Setting | How Claude gets it |
|---|---|
| `directory` | As its working directory. It is the same setting as `claude.workingDirectory`, and `WORKSPACE_DIR` and `--workspace` override it |
| `instructions` | In the system prompt, after `claude.systemPromptAppend` or `claude.customSystemPrompt`. Without `customSystemPrompt`, that is the Claude Code system prompt with your text at its end. Resumed conversations get the current text |
| `skills` | As a local plugin that the wrapper keeps outside the workspace. Claude lists the skills as `workspace:<name>` |

The wrapper writes nothing into the workspace for this.

#### What the project has stays active

These are read again for every message:

- `CLAUDE.md` and `.claude/CLAUDE.md` with the files they import, and the rules in `.claude/rules` that have no `paths`. Imports
  from outside the workspace are left out.
- `AGENTS.md`, when the workspace has no `CLAUDE.md`.
- When the workspace is a folder inside a Git repository: the `CLAUDE.md` of each folder above it, up to the root of the
  repository, or the `AGENTS.md` of a folder without `CLAUDE.md`. The wrapper puts their text in front of your instructions,
  without the files they import.
- The skills in `.claude/skills` and `.agents/skills`, of the workspace and of those folders above it, also as
  `workspace:<name>`. Their `allowed-tools` and `hooks` are left out.

The hooks, permissions and environment settings of the project's `.claude/settings.json` are not used. To use them, add
`"project"` to `claude.settingSources`. Claude then loads the project's instruction files, `.claude/skills` and settings by itself, and
the wrapper adds what your block names and the project's `.agents/skills`.

#### Checks at start

The wrapper asks Claude which skills it has loaded and lists them in the log. No model is called. The server does not start
when a configured skill is missing, or when the project has a different skill with the same name.

Loading a skill does not allow its scripts to run. With the default `permissionMode` Claude refuses them, and the wrapper logs
a warning. Allow them with a rule:

```json
{
  "claude": { "allowedTools": ["Bash(python *)"] }
}
```

A skill from a local folder can also allow them itself, with `allowed-tools: Bash(python *)` in its `SKILL.md`.

#### Several agents in one folder

Any number of agents can work in the same folder, also agents of other wrappers. Each Claude agent has only its own
instructions and skills, next to those of the project. Skills that another wrapper put into `.agents/skills` for its agent are
left out.

#### Limits

- Rules with `paths` and `CLAUDE.md` files in sub folders of the workspace are only loaded with `"project"` in
  `claude.settingSources`. The same goes for `.claude/rules` in the folders above the workspace.
- With the block, Claude also reads the `CLAUDE.md` of every folder in `claude.additionalDirectories`.
- `"Skill"` in `claude.disallowedTools` turns all skills off, so a config that has both does not start.
- A marketplace plugin with the name `workspace` cannot be enabled together with skills: the wrapper's own plugin has that name,
  and Claude loads only one of the two. The server does not start with both.

#### Fetch skills ahead of time

`--fetch-skills` fetches and checks everything the block names, prints it and exits with `0`, or prints the error and exits
with `1`. Run it while you build an image that starts without a network:

```bash
a2a-claude --config config.json --fetch-skills
```

#### The old `memory` block

`memory` is the old name for `instructions` and `skills`. It still works, without adding the project's own files. A missing file, or
a skill that Claude did not load, is only a warning with it.

Earlier versions copied the instructions and skills into the workspace. To Claude, these copies are files of the project. Delete
them when you move to `workspace`, or when `claude.settingSources` has `"project"`:

- `CLAUDE.md`, if its text is that of your instructions file. Otherwise Claude gets the text twice.
- The folder `.claude/skills/<name>` of each configured skill, if it has no `.a2a-wrapper.json` in it. With `workspace`, the server
  does not start while the old copy differs from the configured skill.

### Prompt timeout

`timeouts.prompt` bounds one turn of an A2A task, in milliseconds (default `600000`, ten minutes). A task is normally one turn; a message queued to a running task (see [Steering a running task](#steering-a-running-task)) runs as a further turn with its own timer. When it elapses the turn is aborted and the task is published as `failed` (code `timeout`).

The timer is armed once, when the turn starts, and is not re-armed between rounds. The one exception: it is stopped while a permission request or question waits for a person (`interactions.mode: "ask"`) and starts again from zero when the answer arrives. With `features.holdTaskForBackgroundWork` on (the default) a task can span several SDK turns, and this one budget covers all of them — including the idle gaps while Claude's background work runs elsewhere. See [Background tasks → Caveats](#caveats) before choosing a value.

Set it to `0` — or any value `<= 0` — to disable the bound entirely and let a task run until it completes. This is the right setting for agents whose turns legitimately run for hours.

Disabling it has one consequence worth knowing: turns are serialized per context, so a turn that never finishes holds its context's queue indefinitely and every later turn on the same `contextId` blocks behind it. Cancelling the task (`tasks/cancel`) still aborts the running turn and is the escape hatch. With background-task holding on, that escape hatch is the *only* release — see [Background tasks → Caveats](#caveats).

### Session lifetime

`session.ttl` is the **maximum age** of a context's Claude session. It
defaults to `0`, which disables expiry: a conversation resumes the same Claude
session indefinitely. A positive value expires a session that many milliseconds
after it was **created**: measured from the conversation's first message, never
extended by use, so an active conversation is reset on a fixed schedule rather
than after a period of inactivity. When a session expires, the next turn on that
`contextId` starts a brand-new Claude session with no memory of the conversation
so far (core deletes the context binding when it next resumes the context).

`session.idleTtl` (unset by default; new in 1.0.0) is an optional,
separate **idle** expiry: a context that was not used for that many milliseconds
starts a new session on its next message. `session.reuseByContext: false` gives
every turn its own session and binds nothing. `session.titlePrefix` is accepted
by the schema but not used.

Expiry only drops the wrapper's `contextId` binding. The Claude transcript itself
stays on disk (the SDK keeps sessions under `~/.claude/projects/`) and is never
deleted by the wrapper.

`session.cleanupInterval` is a background sweep that removes the bindings of
contexts that have been idle for longer than `ttl`, without waiting for them to
be used again. It defaults to `0` (disabled) and is only consulted when
`ttl > 0`. Without it an expired context is reclaimed when it is next used.
Both disabled states are logged at startup.

### Permission modes

The SDK's `permissionMode` controls whether tool calls are auto-approved. Headless A2A execution cannot show an interactive approval prompt to a human, so `default` and `auto` are rejected at startup, unless something can answer: with `interactions.mode: "ask"` (or `interactions.autoAnswer` rules) `default` is accepted and the prompts go to the A2A client, see [Permissions and questions](#permissions-and-questions-interactions).

| Mode | Behaviour | Headless-safe |
|---|---|---|
| `default` | Interactive approval per tool call | **Rejected**, unless `interactions.mode` is `ask` (then each prompt goes to the A2A client) or `interactions.autoAnswer` rules are set (then the rules answer and anything unmatched is denied). Not accepted at all before 1.0.0 |
| `auto` | Heuristic/classifier-based approval | **Rejected** — not supported for headless A2A |
| `acceptEdits` | Auto-approve file edits; other guardrails still apply | Yes (default) |
| `dontAsk` | Never prompt; broadest auto-approval short of bypass | Yes |
| `plan` | Read/analyze only — no mutating tool calls | Yes |
| `bypassPermissions` | Unrestricted tool access | Yes, **only** with `dangerouslyAllowBypassPermissions: true` |

The `--permission-mode` flag takes the same values (its help text does not list `default`).

Setting `permissionMode: "bypassPermissions"` without `dangerouslyAllowBypassPermissions: true` throws at startup. When bypass is enabled, the provider logs a loud warning on every startup as a reminder that Claude has unrestricted tool access — only use it inside an isolated container or VM.

### `settingSources` isolation

`settingSources` defaults to `[]`, meaning the SDK loads **no** host `~/.claude` user settings and **no** project `CLAUDE.md` / `.claude/settings.json` — every session starts from a clean, isolated slate driven entirely by `config.json`. A [`workspace` block](#workspace-instructions-and-skills) adds the project's `CLAUDE.md` and skills without changing that. Add `"project"` to `settingSources` to let Claude also use the project-level settings; the hooks in them run commands and their `env` block is applied, so do this only for repositories you trust. Add `"user"` to load the host user's `~/.claude` settings — only do this in trusted, single-tenant deployments, since it pulls in configuration outside the agent's config file.

`strictMcpConfig` is always enabled internally (not user-configurable) — Claude is only allowed to use MCP servers explicitly declared in `config.json`, never ones discovered from ambient settings.

### Marketplace plugins

`marketplaces` + `enabledPlugins` let the SDK fetch and install plugins itself, so nothing has to be baked into the image:

```json
"claude": {
  "marketplaces": {
    "superpowers-marketplace": {
      "source": { "source": "github", "repo": "obra/superpowers-marketplace", "ref": "v6.1.1" }
    }
  },
  "enabledPlugins": { "superpowers@superpowers-marketplace": true }
}
```

`source` is passed through to the SDK unchanged, so every source kind it supports works — `github` (`repo`), `git` (`url`), `git-subdir` (`url` + `path`, for monorepos), `url` (direct `marketplace.json`), `npm` (`package`), and local `directory`. Each accepts `ref` or `sha`.

**Pin every marketplace by `ref` or `sha`.** Plugin hooks and bundled MCP servers execute as code at the session's permission mode, so an unpinned marketplace means two sessions of the same agent can run different code.

These map to the SDK's *flag-tier* `settings`, which composes with `settingSources` rather than competing with it — marketplace plugins load even under the default `settingSources: []` isolation, and combining them with `["project"]` for `CLAUDE.md` works as expected.

Private marketplaces are cloned by `git`, so credentials must be supplied through the process environment (e.g. `GIT_ASKPASS`, or a configured credential helper) rather than per-source config.

#### Startup preflight

The SDK installs marketplace plugins **asynchronously by default** — with `CLAUDE_CODE_SYNC_PLUGIN_INSTALL` unset it installs nothing, reports no error, and loads zero plugins on every subsequent run too. The wrapper therefore sets that flag for sessions with marketplaces configured, and `initialize()` runs a preflight that verifies each enabled plugin actually loaded:

```
Configured plugin(s) did not load: superpowers@superpowers-marketplace. Check that each
marketplace source and ref/sha is correct and that the plugin name exists in that
marketplace's manifest.
```

The check diffs the session init message's plugin list, **not** the `plugin_install` events — those report per-marketplace status, so a marketplace that clones cleanly but contains no plugin by the configured name still reports `installed` and `completed`. The probe costs no tokens (the init message precedes any model call) and warms the plugin cache so the first task doesn't pay the clone.

The preflight has no timeout of its own: the SDK already bounds marketplace fetches (an unreachable host fails in ~75s), and the session still reaches init afterwards, so a fetch failure surfaces as the precise "did not load" error above rather than a generic timeout. Tune `CLAUDE_CODE_PLUGIN_GIT_TIMEOUT_MS` or `CLAUDE_CODE_SYNC_PLUGIN_INSTALL_TIMEOUT_MS` if you need different bounds.

### Rate limits

When Claude reports a rate-limit rejection, the wrapper ends the turn
immediately rather than waiting out the reset or letting the request decay into
a prompt timeout. The task is published as `failed`, with a message naming the
limit and its reset time, for example:

> Rate limit reached (5-hour limit). Resets at 2026-08-11T18:00:00.000Z. Retry
> on the same contextId to continue this conversation.

The same status carries machine-readable metadata for orchestrators that
schedule their own retry:

```json
{
  "reason": "rate_limit",
  "source": "rate_limit_event",
  "rateLimitType": "five_hour",
  "resetsAt": 1786471200000,
  "resetsAtIso": "2026-08-11T18:00:00.000Z",
  "utilization": 1
}
```

The task is terminal, and deliberately so. The Claude Agent SDK cannot resume an
interrupted turn — a follow-up message is a new prompt appended to the
conversation either way — so holding the task open with `input-required` would
promise a continuation that never happens, and would misuse a state that means
"I need information from you" for what is really exhausted quota.

Continuity does not come from the task. It comes from the `contextId` → Claude
session mapping, which is unaffected by how a task ends. Once the limit resets,
the client starts a **new task on the same `contextId`**: the Claude session is
resumed and no context is lost.

Rate limit details (`resetsAt`, `rateLimitType`) are only available under
claude.ai subscription auth. Under API key, Bedrock, or Vertex the wrapper still
ends the turn cleanly, but the message omits the reset time because the SDK does
not report one. Details are never invented: a limit type or reset time is
carried onto a later rejection only if the SDK had already reported that limit
under pressure, and a reset time that is not in the future is dropped rather
than printed.

A rejection whose overage window is still open (`overageStatus` of `allowed` or
`allowed_warning`) is treated as a warning, not a rejection — the request may
well proceed on overage credits, and if it does not, the assistant's own
`rate_limit` error still ends the turn. When the SDK reports
`errorCode: "credits_required"`, no reset will restore capacity, so the message
says additional credits are required and omits the reset clause entirely.

Warnings — approaching a limit, or an internal retry after a 429 — do not end
the turn. They surface as `rate_limit` sideband events, which can be disabled
with `features.emitRateLimitEvents: false`; that flag only suppresses the
sideband events, and the turn still ends on a rejection either way.

The SDK retries 429s internally before giving up, and the wrapper does not
shorten that: those retries still run to exhaustion inside the same
`timeouts.prompt` window. They are at least visible now, as `rate_limit`
sideband events with `action: "retrying"` carrying the SDK's `attempt`,
`maxRetries`, and `delayMs`. Set a lower `timeouts.prompt` if a retry storm
burning the window matters more to you than the retries succeeding.

### Background tasks

Claude can start work that outlives a single SDK turn — a background shell
process, a long-running build — and end its turn saying it's waiting on the
result. Left alone, an A2A Task has no way to represent that: the Task reaches
a terminal state the moment the turn ends, and A2A gives an agent no way to
open a new turn against a terminal Task, so the eventual follow-up report
would have nowhere to land.

`features.holdTaskForBackgroundWork` (default `true`) keeps the Task in
`working` for as long as Claude reports background work in flight, instead of
completing it at the first SDK result. Each SDK turn — a "round" — publishes
its own `response` artifact plus a non-final `working` status update whose
`metadata.backgroundTasks` lists what's still running (`taskId`, `type`, and
`description`, mirrored from the SDK's own `background_tasks_changed`
message). The Task only reaches a terminal state once a round ends with that
set empty. A chain of any length works as rounds of one Task rather than a
string of separate ones — check the build, kick off a deploy, report the
result.

Set `holdTaskForBackgroundWork: false` to complete the Task at the first SDK
result, as before, regardless of what Claude reports is still running.

The flag governs that completion decision and nothing else. Queries are issued
in streaming-input mode either way: with a plain string prompt the SDK closes
the CLI subprocess's stdin on the first result and the process exits, so
streaming input is what makes a second round possible at all. There is no
setting that reverts it.

`features.emitBackgroundTaskEvents` (default `true`) publishes a
`background_tasks` sideband event each time the live set changes, carrying the
same `taskId`/`type`/`description` list plus a `count`. See
[Sideband Events](#sideband-events).

#### Caveats

Four things worth knowing before relying on this.

**`claude.maxTurns` now spans rounds.** A held-open Task accumulates SDK turns
across every round it takes, so a chain that used to run as several Tasks
under several separate budgets is now one Task under one budget. A
`maxTurns` that was comfortable before can be exhausted mid-chain, ending the
Task with `error_max_turns`.

**Further messages on the same `contextId` queue behind a held-open Task.**
Turns are serialized per context — see [Prompt timeout](#prompt-timeout) —
so a Task that's waiting on background work blocks every later message on
that context, the same as any other slow turn would. To release it early,
cancel the task (`tasks/cancel`), or send a message to that task with
`urn:a2a-wrapper:delivery:v1` set to `interrupt` (see
[Steering a running task](#steering-a-running-task)).

**`timeouts.prompt` bounds the whole Task, not one round.** The timer is
armed once at turn start and is never re-armed, so it also covers the idle
gaps between rounds while Claude's background work runs elsewhere. If you run
with a non-zero prompt timeout, raise it: the ten-minute default is usually
too low for a chain that holds the Task open, and a Task that runs out the
budget ends `failed` even if every round up to that point succeeded.

**With `timeouts.prompt: 0`, a held-open Task has no automatic release.**
This is the sharpest edge of the four, and it applies directly to any
deployment that disables the prompt timeout. If the background-task set
never empties — and the SDK's `background_tasks_changed` level is the only
settle signal available, with no wake-up turn guaranteed to ever follow — the
Task stays in `working` indefinitely and holds its context's queue open with
it. Cancelling the task (`tasks/cancel`), or interrupting it with a new message,
is the only escape. This is a known limitation of the
current design; a non-timeout release mechanism is planned. Operators running
with the prompt timeout disabled should monitor for Tasks stuck in `working`.

## Conversations and restarts

Messages that carry the same `contextId` continue the same Claude session. The Claude session id is bound to the
`contextId` by core (`run.bind`, as soon as the CLI reports it, before the first output) and resumed with the SDK's
`resume` option on the next task, so the model remembers earlier turns. A session the CLI no longer has (it answers
"No conversation found") is not an error: core forgets the binding and runs the same turn on a fresh session.

### What survives a restart

- Core ships only an in-memory `RunStore` (the record of which Claude session belongs to which `contextId`). The `a2a-claude` CLI
  offers no persistent one, so **when run from the CLI nothing resumes after a restart**: the next message on a `contextId`
  starts a new Claude session.
- Resume works only when you embed the wrapper and pass your own persistent `runStore` (an implementation of core's
  `RunStore` interface), and only while the context's binding has not expired (see the `session` settings):

  <!-- snippet-prelude: declare const MyPersistentRunStore: new () => NonNullable<NonNullable<Parameters<typeof import("a2a-claude").createA2AServer>[1]>["runStore"]>; -->
  ```typescript
  import { createA2AServer, resolveConfig } from 'a2a-claude';

  const handle = await createA2AServer(resolveConfig('agent.json'), { runStore: new MyPersistentRunStore() });
  ```
- The A2A task store (what `tasks/get` and `tasks/list` read) is in memory unless you also pass your own `taskStore` (core's
  `TaskStore` interface, see the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
  taskStore })`. Task status, history and artifacts then survive a restart. Pass both: with a `taskStore` alone, a task the
  restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped. The CLI
  cannot configure either. One server process per task store.
- In-flight tasks do not survive a restart either way: the running turn is lost.
- A built-in persistent store is tracked in [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69).

What the binding also keeps: core stores the last cumulative usage reading of the session with it
(`ContextBinding.usageBaseline`), so `x-usage` cost stays the cost of the turn after a restart (see
[Usage and cost](#usage-and-cost)).

## Usage and cost

`x-usage` on the completed status is the usage of the task. Tokens come from the SDK result's `usage` (the turn, main loop
only). **Cost is the cost of the turn**: the SDK's `total_cost_usd` is a running total of the whole Claude session (it keeps
growing across turns and resumes), so the wrapper reports the difference between two readings of the same session instead
of the total. `0.4.1` had no `x-usage` at all (usage was only in the `agent_finished` sideband event). Canary
builds of 1.0.0 before this change put the running total in `x-usage` on every task, so a long conversation's later tasks
looked more and more expensive, and a held-open task counted the total once per round. A first turn of a session is
unchanged. Core's own usage key (`urn:a2a-wrapper:usage:v1`) next to it carries the per-model breakdown of the turn
(sub-agents and compaction included), from the same difference of the SDK's cumulative `modelUsage`.

**Which token count is authoritative.** Two measures are reported and they are not the same number:

- `x-usage` tokens (`inputTokens`, `outputTokens`, cache) come from the result's `usage`: the **main loop only**, sub-agents
  and compaction excluded. This is the measure the wrapper has always reported, and the one to use for "what did this
  conversation turn cost me in the model I called".
- The per-model breakdown in `urn:a2a-wrapper:usage:v1` (`byModel`) comes from `modelUsage`: **every model, including
  sub-agents and compaction**. Its cost per model, and its sum, is what Claude billed. Use it for cost and for the sub-agent
  share. Its token counts are larger than `x-usage` tokens whenever sub-agents or compaction ran.

The cost in `x-usage` is the difference of `total_cost_usd`, which includes sub-agents; so cost and `byModel` agree, and
`x-usage` tokens are the narrower, main-loop figure.

**Where the previous total lives.** Core diffs each reading against the previous reading of the same Claude session and keeps
that reading with the context binding (`run.reportUsage`), so a restart with a durable `RunStore` does not change the result.
A total that goes down (the session was reset) starts a new total, and a cost is never negative. If core has no previous reading
for a session that this turn **resumed** (the process died after the session was bound and before its first result, or the
binding came from a release that kept the total elsewhere), the wrapper cannot tell what the resumed total contains: that one
task reports no cost (`cost: null`, no per-model cost) instead of the whole session total, and the next task is exact. A session
this turn created is always counted in full.

**A task that ends in an error still reports what it spent.** An `error_max_turns`, `error_max_budget_usd` or
`error_during_execution` result carries `total_cost_usd` too. That cost belongs to the failed task: its failed status carries
`x-usage` and `urn:a2a-wrapper:usage:v1` (nothing is added when no result arrived, for example a crash or a rate limit before
the first result). Earlier canary builds left it out, so it was added to the next successful task of the session. An error
result that reports no cost (a crash or startup error, whose totals can be zero) contributes its tokens but no cost.

**Other things to know.** With `session.reuseByContext: false` there is no binding, so the wrapper diffs the readings of a
turn itself; every turn is a new session and its cost is counted in full. `reasoningTokens` is always `0` (the SDK result does
not report thinking tokens separately). The `agent_finished` sideband event is not adjusted: its `totalCostUsd` is the SDK's
`total_cost_usd` as reported, that is the running total of the session, and its `usage` is the SDK's raw `usage` object of the
last result. Read the cost of a turn from `x-usage`.

## Steering a running task

Send a second message to a task that is still running and choose what it means with the message metadata
`urn:a2a-wrapper:delivery:v1`:

| Delivery | What happens |
|---|---|
| `queue` (default) | The message waits and runs as the next turn of the same task, on the same session (a new query that resumes it). |
| `steer` | Pushed into the running query with the SDK's streaming-input `priority: "next"`: the CLI folds it into the running turn at the next tool boundary. The answer is `inserted` when the CLI says it folded the message in (a `command_lifecycle` `started` frame before the turn ends, or the message's uuid in the result's `user_message_uuids`), or `queued` (held by the CLI) when it did not say so in time (`timeouts.steerAck`, default 5 s) or the turn ended first. A queued message then runs as its own turn of the same task. |
| `interrupt` | Asks the CLI to end the running turn (`query.interrupt()`), ends that process and runs the message next, resuming the same session. |

The caller gets one `Message` carrying the result under `urn:a2a-wrapper:delivery-result:v1`. A cancel (`tasks/cancel`)
aborts the query at once (the Claude subprocess is ended through the SDK's `AbortController`, and `interrupt()` is also called);
the session stays on disk and the next message on the context resumes it. All three deliveries are native to this backend:
none falls back to another. Delivery modes are new in 1.0.0.

Known limitations:

- The run options (`urn:a2a-wrapper:run-options:v1`) of a steered message are ignored when it is folded into the running turn (one that core requeues runs as its own turn with its own options); a queued or interrupting message's apply to the turn it starts. See [Per-turn model and effort](#per-turn-model-and-effort).
- A `steer` answered `queued` splits the task into turns. If the CLI later folds the message into the turn in flight, the
  wrapper keeps that turn going (no split).
- The CLI's own queue lives in its process, so an `interrupt` (which replaces the process) would lose a steered message the
  CLI still held. The wrapper hands such a message to core (`settleSteer(handle, "requeue")`): it runs as the next turn of the
  task, right after the message that interrupted (which runs next) and ahead of messages queued with `queue`, in the order they were
  steered. Earlier releases dropped it. A cancel still drops it (the
  task is going away). Only text can be steered.
- A task with a held (queued) message publishes the first turn's result as a non-final `working` status, so `x-usage` can
  appear on a `working` status. Clients that read usage only from terminal metadata should read the completed status.
- In `streamArtifactChunks` mode the stored task holds the response text twice (the chunks, then the last-chunk marker with
  the full text, both appended). This is the behaviour of earlier releases and is kept.
- Every extra turn of a task (a queued message) publishes its own response artifact id (`response-<taskId>-t<n>-<round>`),
  numbered by core's per-task turn ordinal, which is persisted with the run record (a task that continues after a restart does
  not reuse the ids of its earlier turns).

## Permissions and questions (`interactions`)

By default the wrapper is headless: nobody is asked and `claude.permissionMode` decides (a tool call that needs
permission and is not pre-approved is denied by the CLI), exactly as it always has. Set `interactions.mode` to `ask` to
route permission requests and Claude's `AskUserQuestion` tool through the A2A client instead. This needs
`claude.permissionMode: "default"` (or `acceptEdits`/`plan`, where the CLI still prompts for shell commands and the like):

```json
{
  "claude": { "permissionMode": "default" },
  "interactions": {
    "mode": "ask",
    "timeoutMs": 600000,
    "onTimeout": "fail",
    "autoAnswer": [
      { "match": { "risk": "low" }, "answer": { "kind": "allow_once" } },
      { "match": { "tool": "Bash" }, "answer": { "decline": true } }
    ]
  }
}
```

- **`mode: "ask"`**: a permission request parks the task as `input-required`; the status message names it ("Use Bash", the
  command, the risk) and lists the options (`1. Allow`, `2. Deny`) with a short reply code. Reply with a new message on
  the same task: `1 K7M2` (the code is required to approve), `no`, or a structured reply `{ "interactionId": "...",
  "optionId": "allow" | "reject", "feedback": "..." }`. Only an explicit allow approves; a timeout, a cancel or any unusable
  reply denies, and the model is told (the `feedback` is what it sees). "Always allow" is not offered: it would make the SDK
  write rules into the project's settings files.
- **`AskUserQuestion`** arrives as a `question` interaction (header, options with descriptions, `multi`, free text
  accepted). Reply `{ "interactionId": "...", "answers": { "q0": { "optionIds": ["1"] } } }` (or free text); the answer goes
  back to Claude by question text. Question ids are `q0`, `q1`, ... and option ids are the zero-based position of the option
  (`"0"` is the first), while the text rendering numbers options from 1. Up to four questions arrive as one interaction.
- **`autoAnswer`**: rules answered without a person, first match wins, in both modes (with `mode: "auto"` and rules, what no
  rule answers is denied: nobody is asked). `match` fields are `kind`, `risk` (`low` for reads, `medium` for fetches and
  MCP tools, `high` for `Bash` and file edits), `tool` (the SDK tool name, for example `Bash`, `Write`,
  `mcp__server__tool`), `action` (`execute`, `edit`, `read`, `fetch`, `mcp`) and `mcpServer` and `mcpTool` (for an MCP call: the configured server and its tool, shared by the native wrappers that support these rules, so `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }` works everywhere). Risk labels are the same on every wrapper.
- `timeoutMs` (default 10 minutes) and `onTimeout`: `fail` (default) ends the task, `deny` lets the run go on with the
  request denied. The prompt timeout (`timeouts.prompt`) does not run while a person decides, and starts again afterwards.
  `authTimeoutMs` is accepted too but has no effect here: this wrapper raises no sign-in interactions.
- A request the CLI withdraws (the turn was interrupted: the SDK's abort signal) ends withdrawn, and a canceled task
  denies it and tells the SDK to stop.
- Also `--interactions ask` and `INTERACTIONS_MODE=ask`.
- After a restart a task waiting for an answer cannot continue (the pending SDK request lives in the CLI process). With
  persistent stores it is failed with "server restarted"; with the default in-memory stores the task is simply gone.

### `allow-all`: no permissions at all

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) means nobody is ever asked and everything is accepted.

> **Use it only inside a container or VM you can throw away.** The wrapper logs a loud warning and one line with the effective access at start-up.

| What it sets | |
|---|---|
| `claude.permissionMode` | `"bypassPermissions"` |
| `claude.dangerouslyAllowBypassPermissions` | Implied `true` (the loud warning replaces the extra flag) |
| `AskUserQuestion` | Added to `disallowedTools`, so no question can block a turn |
| `allowedTools` / `disallowedTools` | Still apply: `disallowedTools` is how a tool stays denied |

Refused at start-up, with a message naming both settings: an explicit `claude.permissionMode` other than `bypassPermissions` (`plan`, `default`, `dontAsk`, and also an explicit `acceptEdits`), an explicit `dangerouslyAllowBypassPermissions: false`, and any `autoAnswer` rule that is not an explicit approval (`kind: "allow_*"` or an approving `optionId`): a decline or `reject_*` rule is refused because `bypassPermissions` never asks, so it could not deny anything (use `claude.disallowedTools`). The shipped `agents/example/config.json` leaves `permissionMode` unset (the default is `acceptEdits`), so `INTERACTIONS_MODE=allow-all` works with it, in the Docker image too; `agents/read-only-reviewer` restricts access on purpose and is refused. Leaving `permissionMode` out is fine: the default `acceptEdits` is replaced. Checked live with the bundled Claude Code (agent SDK 0.3.337): under `bypassPermissions` even writes into `.git/` and `.claude/` run without any permission request, so nothing can hang waiting for an answer.

## Programmatic use and migration (breaking release)

`a2a-claude` is built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (only core does).

<!-- snippet-prelude: declare const runStore: NonNullable<NonNullable<Parameters<typeof import("a2a-claude").createA2AServer>[1]>["runStore"]>; declare const eventTransport: NonNullable<NonNullable<Parameters<typeof import("a2a-claude").createA2AServer>[1]>["eventTransport"]>; -->
```typescript
import { createA2AServer, resolveConfig } from 'a2a-claude';
const handle = await createA2AServer(resolveConfig('agent.json'), { runStore, eventTransport });
// handle.provider: the ClaudeProvider (a `ProviderExecutor` of @a2a-wrapper/core)
// handle.registry: core's run runtime (cancel, steering, interactions, bindings)
await handle.shutdown();
```

**Breaking changes and migration**

- `ClaudeExecutor` and `SessionManager` are removed from the public API (the `a2a-claude` entry point, which is the only
  one the package declares, and the `dist/claude/` files behind it), with no
  shim. Use `ClaudeProvider` (a `ProviderExecutor`: `run`, `steer`, `abort`, `probeSession`) behind core's run runtime. It is
  not an SDK `AgentExecutor`: there is no `execute(ctx, bus)` or `cancelTask`; cancel, steering and replies go through the
  A2A endpoints (or core's `RunRegistry`). `prompt-builder`'s `promptStream` is gone with it.
- `createA2AServer(config, options?)` takes `{ runStore?, taskStore?, eventTransport? }` and returns `{ provider, registry,
  server, app, shutdown }`: `provider` is the `ClaudeProvider`, `registry` core's run runtime. In `0.4.1` it took only `config`
  and returned a handle whose `executor` was the `ClaudeExecutor`. There is no `executor` any more; use
  `handle.provider.buildContext()` where you used `executor.buildContext()`. `config` is the fully resolved config
  (`Required<AgentConfig>`): get it from `resolveConfig(path?, overrides?)`. The server validates the config and listens
  before the promise resolves; a bad config rejects it.
- **No A2A SDK types in the public API.** `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (plain data; the card
  served over HTTP is unchanged), and the server handle has `app`, `server`, `provider`, `registry`, `eventTransport` and
  `shutdown()`: `handle.executor` is no longer part of the type. Cancel, steering and replies go through the A2A endpoints or
  `handle.registry`; code that needs the SDK-typed objects uses `@a2a-wrapper/core/legacy`.
- Custom event transports: pass `{ eventTransport }` (it used to be set on `executor.customTransport`).
- `ClaudeClientLike` (injected for tests) gained an optional `sessionExists`; `SDKUserMessageLike` gained `uuid` and `priority`.
- What a client sees is unchanged except: the redundant `submitted` status after the initial task snapshot is gone; the
  completed status carries `x-usage` and `urn:a2a-wrapper:usage:v1` (new relative to `0.4.1`; relative to earlier canary
  builds, `x-usage` **cost** changed from the session's running total to the cost of the turn, see [Usage and cost](#usage-and-cost));
  a failed status carries `code` (`backend`, `auth`, `timeout`, `rate_limit`), and a rate limit also `retryable`;
  a task that had a message steered in can carry `x-usage` on a non-final `working` status.
- A backend API error (rejected or forbidden key, overloaded service) now **fails** the task, with a fixed message
  ("Claude API error (HTTP 529)." and the like; the API's own text is not echoed) and code `auth` for HTTP 401/403, `backend`
  otherwise. In `0.4.1` such a task completed with the error text as its answer.
- The package no longer depends on `@a2a-js/sdk`, and the pinned `@anthropic-ai/claude-agent-sdk` moved from `0.3.245` to
  `0.3.330` (1.1.0 moved it to `0.3.337`, bundled Claude Code 2.1.337, with no config or API change). MCP servers are now sent to the bundled Claude executable in the initialize request instead of on its command line.
- `claude.model` values `auto` and `default` now mean "let the SDK choose" and are no longer passed to the SDK as a model name.

Also exported: `ClaudeProvider`, `buildAgentCard`, `interactionPolicyOf`, `registryOptionsOf`, `resolveConfig`,
`loadConfigFile`, `loadEnvOverrides`, `DEFAULTS`, `EventMapper`, `sanitizeMessage`, `createClaudeClient`,
`buildQueryOptions`, `CLAUDE_CAPABILITIES`, `CLAUDE_BACKEND_PATHS`, and the config types. `CLAUDE_CAPABILITIES` still says
`artifactStreaming: "buffered"` and `approvals: "headless"`; it is a static declaration and does not reflect
`features.streamArtifactChunks` or `interactions`. The `RunStore` and `TaskStore` interfaces to implement, and the in-memory
`InMemoryRunStore` / `InMemoryTaskStore`, come from `@a2a-wrapper/core`.

## Example Agents

| Config | Port | Permission mode | Description |
|---|---|---|---|
| `agents/example/config.json` | `3030` | `acceptEdits` | Workspace engineer — read + write access |
| `agents/read-only-reviewer/config.json` | `3031` | `plan` (+ `Write`/`Edit`/`NotebookEdit`/`Bash` disallowed) | Code reviewer — never modifies files or runs commands |

Each agent directory bundles a `start.sh` lifecycle script and a `workspace/` placeholder directory. `start.sh` delegates to
`a2a-claude/server.sh`, which runs `node dist/cli.js` (building first when `dist/` is missing), so it works from a repository
checkout (the paths below are relative to `a2a-claude/`). `server.sh` is not among the files published to npm, so the `start.sh` copies inside an
installed package do not work; with an installed package use `a2a-claude --config <path>` directly. Neither example config
sets `interactions`, `session.cleanupInterval` or the rate-limit and background-task feature flags; they take the defaults.

```bash
# Start in the background
agents/example/start.sh start

# Check status / health
agents/example/start.sh status

# Tail logs
agents/example/start.sh logs

# Stop
agents/example/start.sh stop

# Run in the foreground (useful for debugging / Docker)
agents/example/start.sh foreground
```

Point either agent at a real repository by overriding `WORKSPACE_DIR` before calling `start.sh`:

```bash
WORKSPACE_DIR=/path/to/repo agents/read-only-reviewer/start.sh start
```

Copy a directory to create your own agent: `cp -r agents/example agents/my-agent`.

## MCP Servers

MCP configuration is fixed at startup — all servers must be declared in `config.json` before the agent starts. Only `stdio` and Streamable `http` transports are supported (`"type": "sse"` and any other type are rejected at startup). `strictMcpConfig` is always on, so servers from `.mcp.json`, user settings or plugins are not used.

Fields that are honoured: `command`, `args`, `env` (stdio); `url`, `headers` (http); and `enabled` (`false` leaves the server out). `${ENV_VAR}` is substituted in `args`, `env` values, `headers` values and `url` (URL-encoded in the query string), not in `command`. The schema also accepts `startupTimeoutSec`, `toolTimeoutSec`, `enabledTools` and `disabledTools`, but the wrapper does not pass them on: they have no effect. Restrict tools with `claude.allowedTools` / `claude.disallowedTools` instead.

With the default `permissionMode` (`acceptEdits`) and nobody to ask, an MCP tool call is denied unless it is allowed. `claude.allowedTools` allows it: `mcp__<server>` covers every tool of that server, `mcp__<server>__<tool>` one tool. The example below allows every tool of each server, writes included; for read-only use, list the individual read tools instead.

```json
{
  "claude": { "allowedTools": ["mcp__filesystem", "mcp__linear"] },
  "mcp": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "${WORKSPACE_DIR}"]
    },
    "linear": {
      "type": "http",
      "url": "https://mcp.linear.app/mcp",
      "headers": { "Authorization": "Bearer ${LINEAR_API_KEY}" }
    }
  }
}
```

The key **`a2a-subagents`** is reserved for the sub-agent bridge described below — using it for a user-defined MCP server fails validation at startup.

## Sub-agents

Any `a2a-claude` agent can delegate to other A2A agents by declaring them under `subAgents` in `config.json`. The wrapper bootstraps [`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) as a stdio MCP server registered under the reserved `a2a-subagents` key, and each remote skill becomes a callable tool for Claude (`{name}__{skillId}`). MCP calls to `a2a-subagents` are enriched with `toolKind: "a2a_subagent"` and `delegation: true` in sideband events.

See the [root README's Sub-Agents section](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/sub-agents.md) for the full `subAgents` schema, auth modes, and a runnable example.

## Sideband Events

Sideband events are published through `AgentEventEmitter` for every Claude Agent SDK message. Use them for observability, tracing, and orchestration. Secrets are redacted (API keys, tokens, passwords, etc.) and tool output is truncated at 10,000 characters; file contents are never emitted, only path + operation kind.

| Event | Emitted when | Notes |
|---|---|---|
| `agent_started` | SDK `system`/`init` message | Includes `backend: "claude"` and the resolved model; emitted once per A2A Task, even across a held-open Task's several rounds — the SDK re-emits `init` on every background-task wake, so this bookend is deduplicated per Task rather than per SDK turn |
| `thinking` | Assistant `thinking` content block | Controlled by `features.emitThinkingEvents` |
| `tool_call_start` / `tool_call_end` | Assistant `tool_use` block / matching `tool_result` | `toolKind` is `"shell"` (Bash), `"mcp"`, `"a2a_subagent"` (mcp server `a2a-subagents`), or `"builtin"`; controlled by `features.emitToolEvents` |
| `decision` (`kind: "file_change"`) | `Edit` / `Write` / `NotebookEdit` tool call | Path and change kind only — never file contents; controlled by `features.emitFileChangeEvents` |
| `decision` (`kind: "todo_list"`) | `TodoWrite` tool call | Controlled by `features.emitTodoEvents` |
| `decision` (`kind: "permission_denied"`) | SDK `system`/`permission_denied` message | Tool name + sanitized message |
| `agent_finished` | SDK `result`/`success` message | Includes the SDK's `usage` object (sanitized), `totalCostUsd` and `numTurns` as the SDK reported them: `totalCostUsd` is the running total of the Claude session, not the cost of the turn (that is in `x-usage`, see [Usage and cost](#usage-and-cost)). Emitted once per turn of an A2A Task, on the round that finally completes it — not on every intermediate round of a held-open Task |
| `agent_error` | SDK `result` failure subtypes, or a `success` result flagged `is_error` (an API error) | Fixed message mapped from the SDK's failure subtype (e.g. max turns, max budget) or the HTTP status of the API error; the SDK's `errors` are added, sanitized, for failure subtypes |
| `rate_limit` | SDK `rate_limit_event`, `system`/`api_retry` with `error: "rate_limit"`, or an assistant `rate_limit` error | `action` is `"ended_turn"` (rejection — the turn stops), `"retrying"` (SDK internal retry, with the `retry` counters), or `"warning"`; carries `status` plus `rateLimitType` / `resetsAt` / `utilization` when the SDK reports them. Controlled by `features.emitRateLimitEvents` |
| `background_tasks` | SDK `system`/`background_tasks_changed` message | Level signal with replace semantics — each event carries the full live set (`taskId` / `type` / `description`) plus `count`, and is only emitted when membership actually changes. On the default `a2a` transport it arrives as a `trace.background_tasks` artifact. See [Background tasks](#background-tasks). Controlled by `features.emitBackgroundTaskEvents` |

> **Note:** `rate_limit` (and `context_window`) have no A2A trace-artifact
> mapping, so on the default `a2a` transport they are dropped rather than
> delivered. They are observable on the `http` transport or a custom one. This
> is a pre-existing gap, tracked separately.

## Docker

Build from the repository root with `docker build -f a2a-claude/Dockerfile -t a2a-claude .`. Sign-in, volumes and options are in the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md).

## Manual E2E Verification

The automated test suite (`npm test -w a2a-claude`) uses a fake SDK client and never calls the real Anthropic API. To validate the full stack against a real backend, run this one-shot check with a real `ANTHROPIC_API_KEY`:

```bash
export ANTHROPIC_API_KEY=sk-ant-... WORKSPACE_DIR=/path/to/scratch-repo
# from the repository root, after `npm install` and `npm run build -w @a2a-wrapper/core`
npm run dev -w a2a-claude -- --config agents/example/config.json &
curl -s -X POST http://localhost:3030/a2a/jsonrpc -H 'content-type: application/json' -d '{
  "jsonrpc": "2.0", "id": "1", "method": "message/send",
  "params": { "message": { "kind": "message", "messageId": "m1", "role": "user",
    "parts": [{ "kind": "text", "text": "List the files in this repository and summarize what it does." }] } }
}'
```

This is a manual, documented step — it is **not** part of automated CI and requires a funded Anthropic API key.

## Phase 2 Roadmap

The following are explicitly out of scope for this release and tracked as future work:

- hooks configuration
- native Claude subagents (`agents` option)
- session forking
- `canUseTool` always-allow rules and persisted permission rules
- file checkpointing/rewind
- plan-mode review workflows

## License

[MIT](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE) © Shashi Kanth
