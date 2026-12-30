# a2a-opencode

[![npm version](https://img.shields.io/npm/v/a2a-opencode.svg)](https://www.npmjs.com/package/a2a-opencode)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**: the same A2A server for GitHub Copilot, Claude, OpenCode, Codex and Antigravity. [Quickstart](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/quickstart.md) · [Choose a provider](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/choose-a-provider.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Security](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 1.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

[OpenCode](https://opencode.ai) is a production-grade agent runtime that supports Anthropic, OpenAI, GitHub Copilot, and more. It already handles multi-step planning, MCP tool execution, and streaming across any provider you configure.

**a2a-opencode** exposes it as a standalone, interoperable agent via the [A2A protocol](https://a2a-protocol.org). Drop a JSON config file in, get a fully spec-compliant A2A server out. Any orchestrator that speaks A2A can discover and call it — swap the LLM provider in one config line without changing orchestration code.

> **The pattern:** MCP is the vertical rail — how agents access tools. A2A is the horizontal rail — how agents talk to each other. This library adds the horizontal rail to OpenCode, making it vendor-neutral by default.

**Features:**
- Native [A2A v1.0](https://a2a-protocol.org) protocol, backward compatible with v0.3.x clients — Agent Card, JSON-RPC, REST, SSE streaming
- Powered by OpenCode with support for any LLM provider (Anthropic, OpenAI, GitHub Copilot, and more)
- MCP tool server support — HTTP, SSE, stdio, and OAuth transports
- Multi-turn conversations via persistent OpenCode sessions
- SSE event streaming with automatic reconnect and polling fallback
- Auto-approval of tool permissions by default, or permission requests and questions routed to the A2A client as `input-required` (`interactions.mode: "ask"`)
- Messages to a running task: `queue`, `steer` (native on OpenCode 2.x) and `interrupt`; cancel stops the OpenCode session's work
- Lifecycle and usage events (`agent_started` / `agent_finished` with token and cost summary) over the A2A sideband or an HTTP collector
- JSON config file with layered overrides (JSON → env vars → CLI flags)
- A Dockerfile for the wrapper process (OpenCode itself is not in the image)
- TypeScript source with full type declarations
- Postman collection in the repository for API exploration

<details>
<summary><strong>Table of Contents</strong></summary>

- [Why not just integrate the LLM provider API directly?](#why-not-just-integrate-the-llm-provider-api-directly)
- [Works with agent frameworks](#works-with-agent-frameworks)
- [Quick Start](#quick-start)
- [Tested With](#tested-with)
  - [OpenCode 1.x and 2.x](#opencode-1x-and-2x)
- [Architecture](#architecture)
- [Installation](#installation)
- [Release Channels](#release-channels)
- [Usage](#usage)
  - [CLI](#cli)
  - [Programmatic API](#programmatic-api)
- [Configuration](#configuration)
  - [JSON Config File](#json-config-file)
  - [Config keys and defaults](#config-keys-and-defaults)
  - [Environment Variables](#environment-variables)
- [Conversations and restarts](#conversations-and-restarts)
  - [What survives a restart](#what-survives-a-restart)
  - [Session lifetime](#session-lifetime)
- [Steering a running task](#steering-a-running-task)
- [Permissions and questions (`interactions`)](#permissions-and-questions-interactions)
- [Usage and cost](#usage-and-cost)
- [Programmatic use and migration (breaking release)](#programmatic-use-and-migration-breaking-release)
- [Bundled Agent Examples](#bundled-agent-examples)
  - [Example Agent (minimal)](#example-agent-minimal)
  - [Creating Your Own Agent](#creating-your-own-agent)
- [MCP Tool Servers](#mcp-tool-servers)
  - [Local server (stdio child process)](#local-server-stdio-child-process)
  - [Remote server (HTTP / SSE)](#remote-server-http--sse)
  - [Authenticated remote servers (custom headers)](#authenticated-remote-servers-custom-headers)
  - [Remote server with OAuth](#remote-server-with-oauth)
- [Workspace, instructions and skills](#workspace-instructions-and-skills)
- [Calling Other A2A Agents](#calling-other-a2a-agents)
- [Event Transport (Observability)](#event-transport-observability)
  - [Default (A2A sideband)](#default-a2a-sideband)
  - [HTTP collector](#http-collector)
  - [Events OpenCode emits](#events-opencode-emits)
  - [Custom transport (programmatic)](#custom-transport-programmatic)
  - [OpenTelemetry](#opentelemetry)
- [Docker](#docker)
- [A2A Protocol](#a2a-protocol)
  - [Protocol Versions](#protocol-versions)
- [API Reference (Postman)](#api-reference-postman)
- [Context Building](#context-building)
- [Related Packages](#related-packages)
- [Contributing](#contributing)
- [License](#license)

</details>

## Why not just integrate the LLM provider API directly?

Direct provider integrations work — but they create vendor lock-in at the integration layer. Switching from Claude to GPT-4.1 means rewriting SDK calls. Adding a second agent type means a second bespoke integration.

With the A2A protocol surface:
- Your orchestrator speaks one interface regardless of which provider is behind it
- Switch providers by changing **one line** in `config.json` — orchestration stays the same
- Run multiple specialized agents (different providers, different system prompts) behind a single protocol interface
- Any A2A-compatible system can discover and call your agent via Agent Card

## Works with agent frameworks

This library complements — not replaces — frameworks like LangGraph, Google ADK, Microsoft Agent Framework, and CrewAI. Use those frameworks for orchestration, state, and memory control. Use a2a-opencode as the execution node they call.

```
LangGraph / ADK / Microsoft Agent Framework
        (state, memory, flow control)
                    ↓
              A2A Protocol
                    ↓
             a2a-opencode
      (OpenCode + any LLM provider)
```

To launch OpenCode as a local ACP subprocess, use the [OpenCode ACP example](../examples/acp/).

## Quick Start

```bash
# Install globally
npm install -g a2a-opencode

# Start OpenCode server (required — runs on port 4096 by default)
opencode serve

# In a separate terminal, run the bundled example agent (it ships inside the package)
a2a-opencode --config "$(npm root -g)/a2a-opencode/agents/example/config.json"
```

Or run without installing:

```bash
# with your own config file
npx a2a-opencode --config ./config.json
```

> **Prerequisites:** Node.js 20 or later, and [OpenCode](https://opencode.ai) 1.x or 2.x installed and running (`opencode serve`). The wrapper does not start OpenCode: it connects to a running server, on `http://localhost:4096` by default (only the repository's `start.sh` / `server.sh` scripts start one for you, see [Bundled Agent Examples](#bundled-agent-examples)). OpenCode 2.x also needs its server password — see [OpenCode 1.x and 2.x](#opencode-1x-and-2x). OpenCode 2.x support is new in a2a-opencode 2.0.0; 1.7.x speaks the 1.x protocol only.
>
> If OpenCode is not reachable when the wrapper starts, the wrapper still starts (it logs a warning and assumes 1.x) and each task fails with "Cannot reach OpenCode server" until the server is up.
>
> The bundled example config registers one MCP server with OpenCode (`everything`, the MCP reference server, which the OpenCode server downloads with `npx` on first use) and sets `opencode.agent` to `general`. Both are passed to your OpenCode server as written; edit a copy of the config if your server needs something else.
>
> With no `--config` at all, `a2a-opencode` starts with built-in defaults (agent name "OpenCode A2A Agent", port 3000, no MCP servers, OpenCode's default model and agent).

## Tested With

| Component | Version |
|---|---|
| OpenCode server | **1.19.6** (1.x API), **2.3.2** and **2.4.5** (2.x API) |
| `@opencode-ai/sdk` (1.x client) | **^1.19.6** |
| `@opencode/client` (2.x client) | **2.4.5** |
| A2A protocol | **v1.0 (native) + v0.3.x (backward compatible)** |
| Node.js | **>=20** |

> Other versions may work, but the above combinations are what has been tested. Both 2.x servers were tested end-to-end (prompts, streaming, cancel, steering, permissions, questions, MCP, resume); on 1.19.6 only prompts, multi-turn, streaming, cancel and MCP registration were re-tested with this client set. The automated test suite runs against fake 1.x and 2.x servers; a live-server contract test exists but only runs when `OPENCODE_TEST_URL` is set.
>
> a2a-opencode 1.7.2 pinned `@opencode-ai/sdk` `^1.15.13` and had no 2.x client.

### OpenCode 1.x and 2.x

OpenCode 2 replaced the server's wire protocol: every route moved under `/api/*`, the server requires HTTP Basic auth, and prompts are admitted to a durable inbox instead of returning a result. The wrapper supports **both** generations and picks one automatically:

| `opencode.apiVersion` | Behaviour |
|---|---|
| `"auto"` (default) | Probes `GET /api/info`. A JSON answer (200, or 401 when a password is required) means 2.x; anything else means 1.x. If the server is unreachable at startup, 1.x is assumed. |
| `"1"` | Force the 1.x protocol. Fails at startup with a clear error if the server turns out to be 2.x. |
| `"2"` | Force the 2.x protocol. |

**OpenCode 2.x requires a server password.** `opencode serve` prints a random one at startup. To use a known password, start the server with it and give the wrapper the same one:

macOS / Linux (bash, zsh):

```bash
export OPENCODE_SERVER_PASSWORD=change-me
opencode serve --port 4096
npx a2a-opencode --config agents/example/config.json   # in a second terminal with the same variable set
```

Windows PowerShell:

```powershell
$env:OPENCODE_SERVER_PASSWORD = "change-me"
opencode serve --port 4096
npx a2a-opencode --config agents/example/config.json   # in a second terminal with the same variable set
```

Windows cmd: `set OPENCODE_SERVER_PASSWORD=change-me` (no quotes) instead of the PowerShell line.

Prefer the environment variable to `opencode.password` in a config file. The OpenCode 2.x server always expects the username `opencode` (`OPENCODE_SERVER_USERNAME` is not honoured by the server); `opencode.username` exists only for reverse proxies that use different credentials (there is no environment variable or flag for it). Without a password, or with a wrong one, the wrapper exits at startup with an authentication error. There is deliberately no password flag. The password is only used on 2.x: the 1.x client sends no credentials, so a password-protected 1.x server is not supported.

Behaviour differences on 2.x worth knowing:

- `opencode.projectDirectory` is sent as an absolute path **on the OpenCode server's machine**. Absolute paths in either style (`/srv/proj`, `C:/proj`) are passed through untouched, so a wrapper in a Linux container can drive an OpenCode server on Windows (or the reverse). Relative paths are resolved against the wrapper's working directory.
- Model and agent are applied when the session is created (1.x applies them on every prompt).
- MCP servers are registered through OpenCode 2's experimental MCP routes, and the agent calls MCP tools through 2.x's code-mode `execute` tool, so progress messages read "Executing execute..." rather than the MCP tool's name.
- OpenCode's shell tool is called `bash` on 1.x and `shell` on 2.x; the built-in auto-approve ruleset covers both.
- `subtask` prompt parts have no 2.x equivalent and are sent as plain text.

## Architecture

```
A2A Client (Orchestrator / Inspector / curl)
  │
  │  JSON-RPC or REST over HTTP
  ▼
Express Server  (@a2a-wrapper/core: createProviderServer)
  │  ├─ /.well-known/agent-card.json  → Agent Card
  │  ├─ /a2a/jsonrpc                  → JSON-RPC  (message/send, message/stream, …)
  │  ├─ /a2a/rest                     → REST handler
  │  ├─ /context, /context/build      → Read / build context.md
  │  ├─ /mcp/status                   → MCP server status
  │  └─ /health                       → Health check
  │
  │  core's run runtime (A2A tasks, cancel, queue and steering, interactions, contextId → session bindings)
  ▼
OpenCodeProvider  (a ProviderExecutor of @a2a-wrapper/core)
  │  ├─ OpenCodeTurn        — one prompt: server events → status, artifacts, usage, questions
  │  ├─ EventStreamManager  — SSE + automatic reconnect (+ polling fallback)
  │  ├─ OpenCodeBackend     — 1.x client or 2.x client (durable inbox, interrupt)
  │  └─ MCP manager         — registers the configured MCP servers with OpenCode
  │
  │  @opencode-ai/sdk (1.x) or @opencode/client (2.x)  (HTTP + SSE)
  ▼
OpenCode Server  (opencode serve)
  │  ├─ LLM inference  (Anthropic, OpenAI, GitHub Copilot, …)
  │  └─ MCP tool execution
  │
  │  MCP Protocol  (HTTP / SSE / stdio / OAuth)
  ▼
MCP Servers  (filesystem, custom tools, …)
```

Only `@a2a-wrapper/core` knows A2A (and `@a2a-js/sdk`); this package only knows OpenCode.

## Installation

```bash
# npm
npm install a2a-opencode

# yarn
yarn add a2a-opencode

# pnpm
pnpm add a2a-opencode
```

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install a2a-opencode` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install a2a-opencode@canary` | Every merge to `main` that passes CI |

Canary builds publish automatically after each merge that has pending changesets, versioned as the next release plus a timestamp (for example `a2a-opencode@2.0.0-canary-20261205081117`). They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-opencode` always resolves to the latest stable release regardless of how many canaries have shipped since.

**New in 2.0.0** (not in 1.7.x):

- OpenCode 2.x support: `opencode.apiVersion`, `--api-version`, `OPENCODE_API_VERSION`, `opencode.password` / `opencode.username`, `OPENCODE_SERVER_PASSWORD` ([OpenCode 1.x and 2.x](#opencode-1x-and-2x)). 1.7.2 speaks the 1.x protocol only.
- [Steering a running task](#steering-a-running-task) (`queue` / `steer` / `interrupt`, `timeouts.steerAck`).
- [Permissions and questions](#permissions-and-questions-interactions) through the A2A client (`interactions`, `--interactions`, `INTERACTIONS_MODE`). 1.7.2 only has the headless `features.autoApprovePermissions` / `features.autoAnswerQuestions` behaviour.
- [Conversations and restarts](#conversations-and-restarts): the `runStore` / `taskStore` options, resume across restarts, `abortOrphan`, `session.maxAge`.
- [Usage and cost](#usage-and-cost) on the completed status (`x-usage`, `urn:a2a-wrapper:usage:v1`), the `agent_started` / `agent_finished` / `agent_error` lifecycle events, `events.transport: "both"` and the `A2A_EVENTS_*` variables, and [OpenTelemetry](#opentelemetry).
- The programmatic API shown here (`createA2AServer(config, options)`, `OpenCodeProvider`, `handle.provider`, `handle.registry`). 1.7.2 exports `OpenCodeExecutor`, `SessionManager` and `PermissionHandler` instead; see [Programmatic use and migration](#programmatic-use-and-migration-breaking-release).
- The `OPENCODE_MODEL` alias and `model: "auto"`.

## Usage

### CLI

```bash
a2a-opencode --config agents/example/config.json
```

Full flag reference:

```
a2a-opencode [options]
a2a-opencode models [--json] [options]

  models [--json]                 List the models OpenCode can use, and exit (no server)

  -c, --config, --agent-json <path>   JSON agent config file       (default: none, built-in defaults)
  -p, --port <number>             Server port                      (default: 3000)
  --hostname <addr>               Bind address                     (default: 0.0.0.0)
  --advertise-host <host>         Hostname for agent card URLs     (default: localhost)
  --opencode-url <url>            OpenCode server URL              (default: http://localhost:4096)
  --api-version <v>               OpenCode server API: auto | 1 | 2   (default: auto)
  -m, --model <provider/model>    LLM model                        (default: OpenCode's default)
                                  e.g. anthropic/claude-sonnet-4-20250514
  --agent <name>                  OpenCode agent preset
  -d, --directory <path>          Project directory for OpenCode
  --agent-name <name>             Agent display name               (default: "OpenCode A2A Agent")
  --agent-description <desc>      Agent description
  --interactions <mode>           auto | ask | allow-all   (default: auto = nobody is asked)
  --auto-approve                  Auto-approve all tool permissions (default: on)
  --no-auto-approve               Do not auto-approve: requests are rejected unless --interactions ask
  --auto-answer                   Auto-answer questions            (default: on)
  --no-auto-answer                Do not auto-answer questions: they are rejected unless --interactions ask
  --stream-artifacts              Stream chunks in real time (A2A spec mode)
  --no-stream-artifacts           Buffer artifacts — Inspector-compatible (default)
  --log-level <level>             debug | info | warn | error      (default: info)
  --fetch-skills                  Fetch and check what "workspace" names, print it and exit (no server)
  -h, --help                      Show this help
  -v, --version                   Show version
```

Notes:

- There is no flag for the OpenCode 2.x password (it would leak into process listings); use `OPENCODE_SERVER_PASSWORD`.
- An invalid `--api-version` or `--interactions` value exits with code 2. Unknown flags are ignored without an error.
- `--no-auto-approve` does not make anyone ask: with the default `--interactions auto`, new sessions are created without the allow-all ruleset and any permission request OpenCode then raises is **rejected**. To have a person decide, use `--interactions ask`.
- Settings without a flag (`session.*`, `timeouts.*`, `mcp`, `events`, `otel`, `server.advertiseProtocol`, `opencode.systemPrompt`, ...) go in the config file.

### List the models

```bash
a2a-opencode models          # for a person
a2a-opencode models --json   # for a program
```

Prints the models of every provider OpenCode can use, as the `provider/model` that `opencode.model` takes. No server is started and nothing is sent to a model, so it costs nothing. The OpenCode server of the config (`--config`, `--opencode-url`) is asked. While none runs at the default address, the `opencode` program of this machine is.

With `--json` stdout has one line:

```json
{"schema":1,"agent":"a2a-opencode","version":"…","ok":true,"models":[{"id":"anthropic/…","name":"…"}]}
```

It has one as well when there is no list. Then the exit code is `1`:

```json
{"schema":1,"agent":"a2a-opencode","version":"…","ok":false,"code":"signed-out","message":"…"}
```

`auto` always works and is not in the list. `code` says why there is none: `signed-out`, `empty` (the account has no list), `unreachable` (the server of the config does not answer), `unsupported` (there is no way to list, so do not ask again) or `failed`.

### Programmatic API

<!-- snippet-prelude: declare const runStore: NonNullable<NonNullable<Parameters<typeof import("a2a-opencode").createA2AServer>[1]>["runStore"]>; declare const eventTransport: NonNullable<NonNullable<Parameters<typeof import("a2a-opencode").createA2AServer>[1]>["eventTransport"]>; -->
```typescript
import { createA2AServer, resolveConfig } from 'a2a-opencode';

const handle = await createA2AServer(resolveConfig('agents/example/config.json'), { runStore, eventTransport });
// handle.provider: the OpenCodeProvider (a `ProviderExecutor` of @a2a-wrapper/core)
// handle.registry: core's run runtime (cancel, steering, interactions, bindings)
// handle.app / handle.server: the Express app and the listening HTTP server
await handle.shutdown();
```

- `resolveConfig(configFilePath?, overrides?)` applies the same layers as the CLI (defaults, file, environment, overrides) and returns the resolved config. `createA2AServer(config, options?)` starts listening on `config.server.port` and resolves once the server is up; `options` is `{ runStore?, taskStore?, eventTransport? }`, all optional.
- The CLI also sets `config.configDir` (the directory of the config file, where relative paths of `workspace` start) and boots the OpenTelemetry SDK from `otel`. When you embed the wrapper, set `configDir` yourself if you add a `workspace` block in code (it falls back to the working directory), and register your own OpenTelemetry tracer provider if you want spans.
- Other exports of `a2a-opencode`: `OpenCodeProvider`, `OpenCodeClientWrapper`, `OpenCodeApiError`, `EventStreamManager`, `registerMcpServers`, `getMcpStatus`, `buildAgentCard`, `interactionPolicyOf`, `registryOptionsOf`, `loadConfigFile`, `loadEnvOverrides`, `DEFAULTS`, `logger`, and the config types. The package's entry point is `a2a-opencode` (`dist/index.js`); it declares no sub-path exports, so the lower-level OpenCode module (backend interface, 2.x client, `OpenCodeTurn`) is only reachable by its file path, `a2a-opencode/dist/opencode/index.js`.

See [Programmatic use and migration](#programmatic-use-and-migration-breaking-release) for what changed in this release.

## Configuration

Config is resolved in priority order: **defaults ← JSON file ← env vars ← CLI flags**

### JSON Config File

Create a `config.json` (see `agents/example/config.json` for the fully annotated template):

> `agentCard.protocolVersion` below is optional and kept only for backward
> compatibility with older config files — the server negotiates A2A v1.0 vs.
> v0.3.x automatically per request and no longer reads this field. See
> [Protocol Versions](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#protocol-versions) for how
> negotiation works.

```json
{
  "agentCard": {
    "name": "My Agent",
    "description": "What my agent does",
    "version": "1.0.0",
    "protocolVersion": "0.3.0",
    "streaming": true,
    "skills": [
      {
        "id": "my-skill",
        "name": "My Skill",
        "description": "Describe the skill",
        "tags": ["example"]
      }
    ]
  },
  "server": {
    "port": 3000,
    "hostname": "0.0.0.0",
    "advertiseHost": "localhost"
  },
  "opencode": {
    "baseUrl": "http://localhost:4096",
    "apiVersion": "auto",
    "model": "anthropic/claude-sonnet-4-20250514",
    "systemPrompt": "You are a specialist agent that...",
    "contextFile": "context.md"
  },
  "features": {
    "autoApprovePermissions": true,
    "autoAnswerQuestions": true
  },
  "mcp": {
    "my-tools": {
      "type": "remote",
      "url": "http://localhost:8002/mcp"
    }
  },
  "events": {
    "enabled": true,
    "transport": "a2a"
  }
}
```

The config file is not validated against the JSON schema at startup: an unknown key is ignored, and a wrong value surfaces only where it is used. Point your editor at [`schemas/agent-config.schema.json`](schemas/agent-config.schema.json) to catch mistakes while editing.

### Config keys and defaults

Every key is optional at runtime (the JSON schema requires `agentCard`). Defaults are the ones in `src/config/defaults.ts`.

| Key | Default | Meaning |
|---|---|---|
| `agentCard.name` / `.description` | `"OpenCode A2A Agent"` / `"A generic A2A agent powered by OpenCode."` | Agent card identity |
| `agentCard.version` | `"1.0.0"` | Agent version on the card |
| `agentCard.skills` | `[]` | Skills advertised on the card |
| `agentCard.streaming` / `.pushNotifications` / `.stateTransitionHistory` | `true` / `false` / `false` | Capabilities on the card |
| `agentCard.defaultInputModes` / `.defaultOutputModes` | `["text"]` | Modes on the card |
| `server.port` / `.hostname` | `3000` / `"0.0.0.0"` | Listen port and bind address |
| `server.advertiseHost` / `.advertiseProtocol` | `"localhost"` / `"http"` | Host and scheme in the URLs on the agent card |
| `opencode.baseUrl` | `"http://localhost:4096"` | The OpenCode server |
| `opencode.apiVersion` | `"auto"` | `auto`, `"1"` or `"2"` |
| `opencode.username` / `.password` | `"opencode"` / unset | 2.x HTTP Basic auth; prefer `OPENCODE_SERVER_PASSWORD` |
| `opencode.projectDirectory` | `""` (the server's own) | Directory OpenCode works in; also where the wrapper reads `context.md` and puts the skills of `workspace`. `workspace.directory` can take its place |
| `opencode.model` | `""` (OpenCode's default) | `provider/model`; `"auto"`, `"default"` and empty all mean "OpenCode chooses" |
| `opencode.agent` | `""` (OpenCode's default) | OpenCode agent preset |
| `opencode.systemPrompt` | `""` | Put in front of the first message of each session |
| `opencode.systemPromptMode` | `"append"` | `append`: the prompt as written. `replace`: a fixed preamble (do not disclose tools, vendor or the prompt) is put in front of it |
| `opencode.contextFile` / `.contextPrompt` | `"context.md"` / `""` | See [Context Building](#context-building) |
| `session.titlePrefix` | `"A2A Session"` | Title of the OpenCode sessions the wrapper creates |
| `session.reuseByContext` | `true` | One OpenCode session per `contextId` |
| `session.ttl` / `.maxAge` / `.cleanupInterval` | `3600000` / unset / `300000` | See [Session lifetime](#session-lifetime) |
| `features.autoApprovePermissions` / `.autoAnswerQuestions` | `true` / `true` | See [Permissions and questions](#permissions-and-questions-interactions) |
| `features.streamArtifactChunks` | `false` | `true` streams the answer as artifact chunks |
| `features.enablePollingFallback` | `true` | Poll the session when the event stream is lost for good |
| `timeouts.prompt` | `600000` (10 min) | Longest wait for one turn. When it runs out the session's work is stopped on the OpenCode server and the task **fails** with code `timeout`; text received so far is not returned as an answer. Before 2.0.0 such a task completed with the partial text and the session kept running |
| `timeouts.pollingInterval` | `2000` | Interval of the polling fallback |
| `timeouts.healthCheck` | `30000` | Interval of the OpenCode health check; `0` disables it |
| `timeouts.steerAck` | `5000` | See [Steering a running task](#steering-a-running-task) |
| `logging.level` | `"info"` | `debug`, `info`, `warn`, `error` |
| `mcp` | `{}` | See [MCP Tool Servers](#mcp-tool-servers) |
| `events.enabled` / `.transport` | `true` / `"a2a"` | See [Event Transport](#event-transport-observability) |
| `interactions` | unset (`mode: "auto"`) | See [Permissions and questions](#permissions-and-questions-interactions) |
| `workspace`, `subAgents`, `otel` | unset | See [Workspace, instructions and skills](#workspace-instructions-and-skills), [Calling Other A2A Agents](#calling-other-a2a-agents), [OpenTelemetry](#opentelemetry) |

The event stream to OpenCode reconnects up to 5 times per turn (1 s, doubling); after that the polling fallback takes over. With `features.enablePollingFallback: false` the turn ends at that point and completes with the last assistant text the session has.

### Environment Variables

Only the string `true` turns a boolean variable on; any other non-empty value turns it off. An unrecognised `OPENCODE_API_VERSION` or `INTERACTIONS_MODE` value is ignored without a warning.

| Variable | Description | Default |
|---|---|---|
| `PORT` | Server port | `3000` |
| `BIND_HOST` | Bind address. `HOSTNAME` is still read when it holds an IP address or `localhost`; a machine or container name in it (Docker and many shells set one) is ignored | `0.0.0.0` |
| `ADVERTISE_HOST` | Hostname in agent card URLs | `localhost` |
| `OPENCODE_URL` | OpenCode server URL | `http://localhost:4096` |
| `OPENCODE_API_VERSION` | `auto`, `1` or `2` (OpenCode server API generation) | `auto` |
| `OPENCODE_SERVER_PASSWORD` | OpenCode 2.x server password (HTTP Basic auth) | _(none)_ |
| `MODEL` | LLM model (`provider/model`). `OPENCODE_MODEL` is an accepted alias | _(OpenCode default)_ |
| `OPENCODE_AGENT` | OpenCode agent preset | _(from config)_ |
| `DIRECTORY` | Project directory for OpenCode. (`WORKSPACE_DIR` is a separate variable read only by `server.sh` / `start.sh` to choose where `opencode serve` runs — set `DIRECTORY` to the same path if you want both to agree.) | _(empty)_ |
| `AUTO_APPROVE` | Auto-approve tool permissions (`false`: requests are rejected unless `INTERACTIONS_MODE=ask`) | `true` |
| `AUTO_ANSWER` | Auto-answer questions with the first option (`false`: questions are rejected unless `INTERACTIONS_MODE=ask`) | `true` |
| `INTERACTIONS_MODE` | `auto` (nobody is asked), `ask` (permissions and questions go to the A2A client) or `allow-all` (nobody is ever asked, everything is accepted) | `auto` |
| `STREAM_ARTIFACTS` | Stream chunks in real time | `false` |
| `LOG_LEVEL` | `debug`\|`info`\|`warn`\|`error` | `info` |
| `AGENT_NAME` | Override agent card name. | _(from config)_ |
| `AGENT_DESCRIPTION` | Override agent card description (same caveat) | _(from config)_ |
| `MCP_<NAME>_URL` | Override the `url` of the remote MCP server whose config key is `<name>` in lower case (`MCP_MY_TOOLS_URL` sets `mcp.my_tools.url`). Only useful for a server that is already in the config | _(from config)_ |
| `A2A_EVENTS_TRANSPORT` | `a2a`, `http` or `both`; overrides `events.transport` | _(from config)_ |
| `A2A_EVENTS_HTTP_URL` | Overrides `events.httpUrl` | _(from config)_ |
| `A2A_OTEL_*` | OpenTelemetry overrides, see [OpenTelemetry](#opentelemetry) | _(from config)_ |

There is no environment variable for `opencode.username`, `server.advertiseProtocol`, `session.*` or `timeouts.*`. The wrapper does not read `.env` files; export the variables in the shell (or pass `--env-file` to Docker).

See [`.env.example`](.env.example) for the full reference.

## Conversations and restarts

Messages that carry the same `contextId` continue the same OpenCode session. The server session id is bound to the `contextId` by
core (`run.bind`, as soon as the session exists, before the first output) and resumed on the next task, so the model remembers
earlier turns. A session the server no longer has (it was deleted) is not an error: core forgets the binding and runs the same turn
on a fresh session.

### What survives a restart

- Core ships only an in-memory `RunStore` (the record of which OpenCode session belongs to which `contextId`). The `a2a-opencode` CLI
  offers no persistent one, so **when run from the CLI nothing resumes after a restart**: the next message on a `contextId`
  starts a new OpenCode session.
- Resume works only when you embed the wrapper and pass your own persistent `runStore` (an implementation of core's
  `RunStore` interface), and only while the context's binding has not expired (see the `session` settings):

  <!-- snippet-prelude: declare const MyPersistentRunStore: new () => NonNullable<NonNullable<Parameters<typeof import("a2a-opencode").createA2AServer>[1]>["runStore"]>; -->
  ```typescript
  import { createA2AServer, resolveConfig } from 'a2a-opencode';

  const handle = await createA2AServer(resolveConfig('agent.json'), { runStore: new MyPersistentRunStore() });
  ```
- The A2A task store (what `tasks/get` and `tasks/list` read) is in memory unless you also pass your own `taskStore` (core's
  `TaskStore` interface, see the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
  taskStore })`. Task status, history and artifacts then survive a restart. Pass both: with a `taskStore` alone, a task the
  restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped. The CLI
  cannot configure either. One server process per task store.
- In-flight tasks do not survive a restart either way: the running turn is lost.
- A built-in persistent store is tracked in [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69).

With a durable `runStore` a restart is also handled on the server side: **a task that was running when the wrapper died is still being
worked on by the OpenCode server**, so at start-up core calls the provider's `abortOrphan` for it, which stops the session by id
(`POST /session/:id/abort`, 2.x `interrupt`) and reports the abort confirmed only when the server says the session is idle (a
cancel also cancels the inbox items core says that run held, and only those, on 2.x). A binding whose session the server no longer has is dropped when its context is
next used. (Core can also check every binding at start-up, `validateBindingsOnStart`, but `createA2AServer` of this package does not
expose that option; it is only available when you build the server with core's `createProviderServer` yourself.)

The system prompt (`opencode.systemPrompt`) goes into the first message of a session; the binding remembers that it was sent, so a
resumed session does not get it again.

### Session lifetime

`session.ttl` (default 1 hour) is an **idle** expiry, as it always was: a context that is not used for that many milliseconds starts a
new OpenCode session on its next message; every message renews it. `0` or less disables the expiry. `session.maxAge` (unset by
default) is an optional **hard** maximum age, measured from when the session was created and never extended by use. The expiry
only ends the context's binding; the OpenCode session itself stays on the server (this wrapper has never deleted sessions).
`session.cleanupInterval` (default 5 minutes) is a background sweep that forgets the bindings of contexts idle for longer than
`ttl`, without waiting for them to be used again; 0 disables it. `session.reuseByContext: false` gives every task its own session
and binds nothing.

## Steering a running task

Send a second message to a task that is still running and choose what it means with the message metadata
`urn:a2a-wrapper:delivery:v1`:

| Delivery | What happens |
|---|---|
| `queue` (default) | The message waits and runs as the next turn of the same task, on the same session. |
| `steer` | OpenCode **2.x**: sent with the server's native `delivery: "steer"` and folded into the running turn at its next step boundary. The answer is `inserted` when the server says it delivered the message (`session.inbox.delivered`) within `timeouts.steerAck` (default 5 s), otherwise `queued` with the server's inbox id as the handle (or `rejected` with `no-active-turn` when the turn ended while the message waited: it is taken out of the inbox and was not delivered, so send it again); the stream then settles it: delivered while the turn runs means it was folded in (no new turn), an execution of its own means a new turn of the same task, a message that is never delivered is taken out of the inbox and handed back to core, which runs it as the next turn. OpenCode **1.x** has no such thing, so the provider has no `steer` handler there: core holds the message and runs it as the next turn and says so. |
| `interrupt` | Stops the session's running work (`abort` / 2.x `interrupt` without resuming parked messages) and runs the message next, on the same session. |

The caller gets one `Message` carrying the result under `urn:a2a-wrapper:delivery-result:v1`. A cancel (`tasks/cancel`) stops the
session's work at once and takes steered messages the server still held out of its inbox; the session itself stays valid for the
next message of the context. `abort` reports `confirmed` only when the server says the session is idle (stream event, else its
status), and `unconfirmed` otherwise.

Known limitations:

- A steered message is only folded in at a step boundary: a long tool call or a long answer delays it (the first answer to the
  task includes the answer to the steer when the model produced it in the same execution).
- An `interrupt` removes steered messages that were still parked in the server's inbox and hands them to core: they run as their
  own turns right after the message that interrupted (the server could only run them inside the next turn's execution, where their
  output could not be told apart). Only text can be steered.
- A task with a held (queued) message publishes the first turn's result as a non-final `working` status, so `x-usage` can appear on
  a `working` status. Clients that read usage only from terminal metadata should read the completed status.
- In `streamArtifactChunks` mode the stored task holds the response text twice (the chunks, then the last-chunk marker with the
  full text, both appended). This is the behaviour of earlier releases and is kept.
- Every extra turn of a task (a queued message) publishes its own response artifact.

## Permissions and questions (`interactions`)

By default the wrapper is headless: nobody is asked. New sessions are created with every tool allowed up front
(`features.autoApprovePermissions`, default on), a permission request that still arrives is answered `always` (a saved project
rule, as it always was; `false` rejects), and a question is answered with the first option of each question
(`features.autoAnswerQuestions`, default on; `false` rejects it). Set `interactions.mode` to `ask` to route permission requests and
OpenCode's `question` tool through the A2A client instead:

```json
{
  "interactions": {
    "mode": "ask",
    "timeoutMs": 600000,
    "onTimeout": "fail",
    "autoAnswer": [
      { "match": { "risk": "low" }, "answer": { "kind": "allow_once" } },
      { "match": { "tool": "bash" }, "answer": { "decline": true } }
    ]
  }
}
```

- **`mode: "ask"`**: sessions the wrapper creates then allow reads and **ask** for edits, shell commands, MCP tools, fetches and
  sub-agents. A permission request parks the task as `input-required`; the status message names it ("Allow shell?", the command,
  the risk) and lists the options (`1. Allow once`, `2. Always allow`, `3. Deny`) with a short reply code. Reply with a new message
  on the same task: `1 K7M2` (the code is required to approve), `no`, or a structured reply `{ "interactionId": "...", "optionId":
  "once" | "always" | "reject", "feedback": "..." }`. Only an explicit allow approves; a timeout, a cancel or any unusable reply
  rejects, and the model is told (the `feedback` is what it sees). **"Always allow" saves the proposed patterns as project rules in
  OpenCode** and is offered with the patterns it would save; a **deny rejects every other pending request of that session too**
  (OpenCode's own behaviour: the other asks are withdrawn).
- **What asks (fail closed).** A new `ask` session starts from `*: ask` and allows only by exception: `read` (but `*.env` and `*.env.*`
  still ask, as in OpenCode), `glob`, `grep`, `list`, `todowrite`/`todoread`, `lsp`, `skill` and `question` (the question itself goes to the
  client). Everything else asks: edits, shell, sub-agents, `webfetch`/`websearch`/`codesearch`, `external_directory`, and **every MCP tool**,
  including those of an MCP server that only the OpenCode server's own configuration knows. OpenCode names an MCP tool `<server>_<tool>`
  (the server name with every character outside `A-Za-z0-9_-` turned into `_`; on 2.x the `execute` tool asks once per MCP tool it calls,
  under that name), so the status message reads "Allow vault_vault_code?". For `autoAnswer` it is `action: "mcp"`, `risk: "medium"`,
  `tool` the full name, and `mcpServer` / `mcpTool` set (also in `subject.detail`) for the servers in `mcp` or reported by OpenCode. Allow runs the
  call once; a deny, a timeout or a cancel blocks it and the model is told. **Limits:** a tool that never asks OpenCode for a permission (a
  custom or plugin tool that does not call the permission check) cannot be gated by any rule, here or anywhere.
- **Existing sessions.** Under `ask` a session is resumed only when it was created with the current ask rules (the binding records
  `permissions: "2"`). A context bound to a session from `auto` mode, or from a release before this fix, gets a **new** OpenCode session on
  its next message (the old one stays on the server, unused; the conversation history of the old session is not carried over).
- **`POST /context/build` is refused under `ask`** (HTTP 403): its session allows every tool and answers its requests itself, and the route
  is not authenticated. Build the context with a normal task instead, or use `mode: "auto"`.
- **Questions** (the `question` tool, 2.x forms) arrive as a `question` interaction (header, options with descriptions, `multi`,
  free text accepted). Reply `{ "interactionId": "...", "answers": { "q0": { "optionIds": ["1"] } } }` (or free text); a declined
  question is rejected on the server.
- **`autoAnswer`**: rules answered without a person, first match wins, in both modes (with `mode: "auto"`, what no rule answers
  keeps the wrapper's own answer above). A rule on MCP tools (`action: "mcp"`) only ever applies in `ask` mode: in `auto` mode MCP
  calls are not asked at all. `match` fields are `kind`, `risk` (`low` for reads, `medium` for fetches and MCP tools,
  `high` for shell and edits), `tool` (OpenCode's permission name, for example `bash`, `shell`, `edit`, `webfetch`, `subagent`, or an MCP tool's `<server>_<tool>`),
  `action` (`execute`, `edit`, `read`, `fetch`, `mcp`) and `mcpServer` and `mcpTool` (for an MCP call: the configured server and its tool, shared by the native wrappers that support these rules, so `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }` works everywhere). Prefer `mcpServer` to matching `tool`: it does not depend on how OpenCode joins the names. The server comes from the configured names (the `mcp` config and what OpenCode reports), in every mode. Because OpenCode joins with `_`, the name `a_b_x` is ambiguous between a server `a` (tool `b_x`) and a server `a_b` (tool `x`): when both are configured the longest server name wins.
- `timeoutMs` (default 10 minutes) and `onTimeout`: `fail` (default) ends the task, `deny` lets the run go on with the request
  rejected. The prompt timeout (`timeouts.prompt`) does not run while a person decides, and starts again afterwards.
- Also `--interactions ask` and `INTERACTIONS_MODE=ask`.
- **Sub-agents are covered.** OpenCode's built-in `task` tool creates a sub-session whose permission requests and questions carry
  the CHILD session id. The turn follows the session's `parentID` chain (at most 5 lookups, cached per turn, a cycle ends the walk)
  and, when it leads to the task's session, routes the request exactly like the task's own: through `interactions`, tagged
  ("Allow bash? (sub-agent: Explore ...)", `subject.detail.subSession`), and answered on the child's request id. A chain that cannot be
  resolved (the lookup fails, or it is deeper than 5) is **denied** in `ask` mode and gets the wrapper's own answer in `auto` mode
  (as before); requests of unrelated sessions are ignored. **OpenCode 1.x limit:** a 1.x server does not give a sub-session the rules of
  its parent, so once the `task` request is allowed the sub-agent runs its shell commands, edits and MCP tools **without asking** (2.x
  sub-sessions inherit the rules and ask, verified). The "Allow task?" question says so on a 1.x server. `task` still asks by default
  (denying it by default would switch sub-agents off); decline it with an `autoAnswer` rule `{ "match": { "tool": "task" }, "answer": { "decline": true } }`
  if sub-agents must not run on 1.x. Usage of sub-sessions is not counted (see Usage and cost).
- After a wrapper restart a task waiting for an answer fails with "server restarted" and its session is stopped by `abortOrphan`.

### `allow-all`: no permissions at all

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) means nobody is ever asked and everything is accepted.

> **Use it only inside a container or VM you can throw away.** The wrapper logs a loud warning and one line with the effective access at start-up.

| What it sets | |
|---|---|
| `features.autoApprovePermissions` | Effectively `true` |
| `features.autoAnswerQuestions` | Effectively `true` (the first option of every question) |
| New sessions | Created with the allow-all ruleset: `allow` for `read`, `edit`, `bash`, `glob`, `grep`, `list` and `task`. MCP tools (named `<server>_<tool>`), web fetches (`webfetch`), `external_directory` and `doom_loop` are not in it and fall to OpenCode's own defaults; whatever OpenCode raises for them is answered `allow_once` by core (nobody is asked) |

Refused at start-up: an explicit `autoApprovePermissions: false` or `autoAnswerQuestions: false`. With `interactions.autoAnswer` rules, new sessions get the ask ruleset instead (reads stay allowed, everything with a side effect is raised) and core answers each request: a matching `decline` rule denies, anything else is accepted. A rule on a read-only tool never fires.

**Server-side deny rules.** In that rules mode the ask ruleset's `*: ask` rule takes precedence over a `deny` in the OpenCode server's own `opencode.json` (the wrapper cannot read that file), and core accepts whatever no `autoAnswer` rule declines. A denial configured only on the server therefore stops applying: state every denial as an `autoAnswer` decline rule (the wrapper logs a warning at start-up).

## Usage and cost

OpenCode reports one assistant message per LLM call with its own tokens and cost (`0` for free models), never a running total, so
every call is a delta and nothing needs to be carried between turns. The completed status carries the task's summary as
`x-usage` (calls, tokens, cost, per-call log) and core's `urn:a2a-wrapper:usage:v1` metadata, and the `agent_finished` lifecycle
event carries the same summary (`null` when no call was observed, for example when polling was used). Usage covers the calls made
in the task's own session; calls made by sub-sessions OpenCode spawns itself are not included.

## Programmatic use and migration (breaking release)

`a2a-opencode` is built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (only core does).

**Breaking changes and migration**

- `OpenCodeExecutor`, `SessionManager` and `PermissionHandler` are removed from the public API (`a2a-opencode` and
  its `dist/opencode` module), with no shim, and so are the `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk` and
  `publishLastChunkMarker` re-exports (they publish on an SDK event bus; core owns that). Use `OpenCodeProvider` (a
  `ProviderExecutor`: `run`, `steer`, `abort`, `abortOrphan`, `release`, `probeSession`) behind core's run runtime. It is not an SDK
  `AgentExecutor`: there is no `execute(ctx, bus)` or `cancelTask`; cancel, steering and replies go through the A2A endpoints (or
  core's `RunRegistry`).
- `createA2AServer(config, options?)` takes `{ runStore?, taskStore?, eventTransport? }` and returns `{ provider, registry, server,
  app, shutdown }`: `provider` is the `OpenCodeProvider`, `registry` core's run runtime. There is no `executor` any more. Use
  `handle.provider.buildContext()` where you used `executor.buildContext()`. The old return value was
  `{ server, url }`-shaped in the README but `{ executor, ... }` in the code; the code's shape is what changed.
- **No A2A SDK types in the public API.** `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (plain data; the card
  served over HTTP is unchanged), and the server handle has `app`, `server`, `provider`, `registry`, `eventTransport` and
  `shutdown()`: `handle.executor` is no longer part of the type. Cancel, steering and replies go through the A2A endpoints or
  `handle.registry`; code that needs the SDK-typed objects uses `@a2a-wrapper/core/legacy`.
- Custom event transports: pass `{ eventTransport }` (it used to be set on `executor.customTransport`).
- `OpenCodeBackend.sessionPromptAsync` now returns the 2.x inbox item the prompt was admitted as (`{ inboxId, delivery }`, or
  nothing on 1.x) and accepts `delivery`; the backend gained the optional `inboxList` / `inboxCancel` (2.x), and the 2.x client
  passes more events on (`session.execution.started`, the inbox events, `permission.replied`, and `execution` / `reason` on the
  idle event). `usageRecordFromMessage` moved to `opencode/usage`.
- `session.ttl` keeps its meaning (an idle expiry); the new `session.maxAge` is the hard maximum age.
- What a client sees is unchanged except: the redundant `submitted` status after the initial task snapshot is gone; the completed
  status also carries `x-usage` and `urn:a2a-wrapper:usage:v1` (it carried no usage metadata before); a failed status carries `code`
  (`backend`, `unavailable`, `auth`); the `agent_started` lifecycle event follows the opening of the session (it used to precede
  it); a canceled or interrupted task closes its lifecycle with one `agent_error` ("Task canceled" / "Turn interrupted"); the context now survives a wrapper restart when a durable store is supplied; and a pending permission request or
  question of an UNRELATED session is no longer answered by this task (the old start-up poll answered every pending request of the
  server).
- A canceled or interrupted task now closes its lifecycle with one `agent_error` (`"Task canceled"` / `"Turn interrupted"`), and the
  `agent_started` lifecycle event now follows the opening of the session (it used to precede it).

## Bundled Agent Examples

### Example Agent (minimal)

```bash
./agents/example/start.sh start
./agents/example/start.sh status
./agents/example/start.sh logs
./agents/example/start.sh stop
./agents/example/start.sh foreground   # useful for debugging
```

Runs on port `3000`. Registers one MCP server with OpenCode (`everything`, the MCP reference server, fetched with `npx` on first use); `playwright` and `tavily` are in the file but disabled. Good starting point for custom agents. `agents/multi-agent/` (port `3010`) shows `subAgents`.

> The `start.sh` script manages both the OpenCode subprocess and the A2A wrapper: it runs `opencode serve` in the agent's `workspace/` directory (or `WORKSPACE_DIR`) on the port of `opencode.baseUrl`, then `node dist/cli.js --config <the agent's config.json>`, and writes `opencode.log` / `a2a.log` next to the config.
>
> `start.sh` works from a **repository checkout** only, after `npm run build`: it calls `server.sh` at the package root, which is not part of the published npm package (the package ships `dist`, `agents` and `schemas`). It is a bash script (macOS, Linux, WSL or Git Bash) and uses `opencode`, `node` and `curl` from the `PATH` (without `opencode` it skips that step and expects you to start the server yourself). From an npm install, start OpenCode yourself and run `a2a-opencode --config ...` as in [Quick Start](#quick-start).
>
> The scripts do not set `opencode.projectDirectory`. OpenCode works in the directory it was started in; set `DIRECTORY` (or `opencode.projectDirectory`) to the same path if you use skills, `/context` or `subAgents`, which read and write files there.

### Creating Your Own Agent

```bash
# Copy the example agent
cp -r agents/example agents/my-agent

# Edit the config
$EDITOR agents/my-agent/config.json

# Start it
./agents/my-agent/start.sh start
```

## MCP Tool Servers

### Local server (stdio child process)

```json
"mcp": {
  "filesystem": {
    "type": "local",
    "command": ["npx", "@modelcontextprotocol/server-filesystem", "/path/to/workspace"],
    "enabled": true,
    "timeout": 10000
  }
}
```

Local servers are started by the **OpenCode server**, not by the wrapper: the wrapper only registers the entry with OpenCode at start-up, so `command` must be runnable on the OpenCode server's machine. `enabled` defaults to `true`; `timeout` is in milliseconds and optional (on 2.x it is passed as the server's start-up timeout); `environment` is an optional map of variables for the process.

Registration never stops the wrapper from starting: a server that does not reach `connected` is logged as a warning. The log names each server, its executable or host, and which environment variables and headers are set; values, command arguments and URL credentials are not logged. `GET /mcp/status` returns what OpenCode reports. With no `mcp` entries the wrapper logs that the agent has no MCP tools; OpenCode's built-in tools are unaffected.

### Remote server (HTTP / SSE)

```json
"mcp": {
  "my-tools": {
    "type": "remote",
    "url": "http://localhost:8002/mcp",
    "enabled": true
  }
}
```

### Authenticated remote servers (custom headers)

Many hosted MCP servers (Linear, Notion, remote GitHub MCP, etc.) require auth headers. Add a `headers` map to any `remote` server. Header values support `${ENV_VAR}` substitution so **secrets never live in `config.json`** — reference an environment variable and supply the value at runtime:

```json
"mcp": {
  "linear": {
    "type": "remote",
    "url": "https://mcp.linear.app/sse",
    "headers": {
      "Authorization": "Bearer ${LINEAR_API_KEY}"
    }
  }
}
```

```bash
LINEAR_API_KEY=lin_xxx ./agents/my-agent/start.sh start
```

Substitution happens in the wrapper's process, at start-up. Note that the wrapper logs each MCP server's resolved configuration at `info` level when it registers it, **including substituted header and environment values**: keep the wrapper's log private when you use secrets here.

Unresolved tokens (no matching env var) are left as-is so misconfigurations stay visible. The same `${VAR}` / `$VAR` substitution applies to a local server's `command` array and `environment` map — keep tokens out of committed config and inject them via the environment.

### Remote server with OAuth

```json
"mcp": {
  "my-oauth-tools": {
    "type": "remote",
    "url": "https://api.example.com/mcp",
    "oauth": {
      "clientId": "...",
      "clientSecret": "...",
      "scope": "read write"
    }
  }
}
```

For static auth where you control the token, prefer `headers` with `${ENV_VAR}` substitution. Use `oauth` when the server requires an OAuth2 authorization flow. The wrapper only passes the `oauth` block on to OpenCode; it does not run an authorization flow itself. If OpenCode reports the server as `needs_auth` or `needs_client_registration`, the wrapper logs that it is not connected and carries on, and the authorization has to be completed in OpenCode. `clientSecret` is not substituted from the environment. Set `"oauth": false` to turn off OpenCode's OAuth auto-detection for a server.

## Workspace, instructions and skills

The `workspace` block names the folder OpenCode works in, base instructions for it, and skills. It has the same shape in every wrapper. The [guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md) describes all of its settings.

```json
{
  "workspace": {
    "directory": "./my-repo",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }
    ]
  }
}
```

Paths start from the folder of the config file.

| Part of the block | How OpenCode gets it |
|---|---|
| `directory` | As `opencode.projectDirectory`. `DIRECTORY` and `--directory` still override it |
| `instructions` | 2.x: kept with each session through its API. 1.x: as `system` with every message. No file is written |
| `skills` | Copied into `<directory>/.agents/skills/<name>`, where both OpenCode generations look for them |

`opencode.systemPrompt` works as before: it goes in front of the first message of a session. A 2.x server that cannot keep instructions with a session gets them there too, after the system prompt.

**The project's own files stay active.** OpenCode reads them itself: `AGENTS.md`, or `CLAUDE.md` in a folder without an `AGENTS.md`, and the skills in `.opencode/skill`, `.opencode/skills`, `.claude/skills` and `.agents/skills`. The wrapper changes none of them. If the project has the same skill as the config, OpenCode uses it from the project. If it has a different skill with the name of a configured one, the server does not start and says where that skill is. This also covers skills in subfolders of these folders, and in the same folders above the workspace up to the root of the Git repository.

```
my-repo/
├── AGENTS.md                          ← the project's instructions
└── .agents/
    └── skills/
        ├── release-notes/             ← a skill of the project
        │   └── SKILL.md
        └── code-review/               ← copied from the config
            ├── SKILL.md
            ├── .gitignore             ← keeps the copy out of git status
            └── .a2a-wrapper.json      ← says which agents need it
```

What to know:

- **Skills need a server that sees the same folder.** The wrapper copies them on its own machine, and OpenCode reads them on the machine it runs on. When OpenCode runs in a container or on another machine, share the folder between both. Instructions need no shared folder.
- **Check at start.** The wrapper asks the OpenCode server which skills it has, without calling a model. If a configured skill is missing after 10 seconds, or OpenCode took another skill with that name, the wrapper does not start. The log also lists the other skills OpenCode found, with their folders. If the OpenCode server cannot be reached, the log has a warning and the wrapper starts.
- **Skills of the user.** OpenCode also loads skills from the home folder of the user running it, and 2.x from every folder above the project. A skill in `~/.config/opencode/skills` wins over one with the same name in `.agents/skills`.
- **Sharing a folder.** Several agents can use one folder at the same time, also agents of other wrappers. Each has its own instructions and skills, also when two agents have different skills with the same name. Sessions get a rule that denies the skills of other agents in `.agents/skills`. A 1.x server still lists those to the model, but does not let it use them. A skill you take out of the config is removed at the next start, unless another agent needs it. The same happens when you delete the whole block.
- **Sub-agents.** Agents that OpenCode starts itself for a part of a task get the project's files and all skills, but not `instructions`.
- **Length of the instructions.** A 2.x session keeps up to 256 KiB. With longer instructions the wrapper does not start.
- **Changes.** The wrapper reads the instructions and skills when it starts.
- **Scripts.** Scripts of a skill run as any other command, with the permissions of [`interactions` and `features`](#permissions-and-questions-interactions). With `features.autoApprovePermissions: false` OpenCode's permission requests are rejected, and the wrapper logs a warning when a configured skill has scripts. In `ask` mode, loading a skill and reading its files needs no approval; running its scripts does.
- **OpenCode 1.x reads the skills of a folder once.** When a configured skill is missing there or has changed, or a removed one is still there, the wrapper makes the server start over with that folder at start-up. It does not do that while a session is running in the folder. Then it stops and says so, or logs a warning when only a removed skill is left.
- **MCP servers on OpenCode 1.x.** Starting over with a folder also drops the MCP servers that other agents registered for it. Each `a2a-opencode` looks before every turn whether its own are still there, and registers them again if not. This needs OpenCode 1.16 or later. With an earlier version, restart the other agents of that folder.

`agentCard.skills` is something else: it tells callers what your agent offers. The skills of this block are for the agent and are not published.

`--fetch-skills` fetches and checks everything the block names, prints where each skill came from and exits. It needs neither the folder nor an OpenCode server, so it can run while an image is built:

```bash
a2a-opencode --config config.json --fetch-skills
```

`memory` is the old name for the instructions and skills of this block. It still works. A problem with a skill is then a warning and does not stop the start, and a missing project folder is created.

Earlier versions wrote the files of `memory` into the project: `.opencode/instructions.md`, `CLAUDE.md` or `AGENTS.md`, and copies of the skills in `.opencode/skills`, `.claude/skills` or `.agents/skills`. With `memory`, the wrapper keeps such a copy of a skill up to date, but not one of the instructions: delete that, or the agent goes on with the old text next to the new one. When you change to `workspace`, delete the files you did not write yourself: OpenCode reads `CLAUDE.md` and `AGENTS.md` as the project's own, and an old copy that differs from the configured skill stops the start.

## Calling Other A2A Agents

Expose remote A2A agents as MCP tools by declaring them under `subAgents` in your config. The wrapper spawns [`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) ([GitHub](https://github.com/shashikanth-gs/a2a-mcp-skillmap)) as a stdio MCP server and registers it under the reserved `a2a-subagents` key in the resolved `mcp` map. Each remote skill becomes a callable tool the OpenCode LLM can dispatch like any other MCP tool.

```json
{
  "subAgents": {
    "agents": [
      {
        "name": "coding",
        "agentCardUrl": "https://coding.example.com/.well-known/agent-card.json",
        "auth": { "mode": "bearer", "token": "${CODING_AGENT_TOKEN}" }
      },
      {
        "name": "research",
        "agentCardUrl": "https://research.example.com/",
        "endpointUrlOverride": "https://research.internal.local/.well-known/agent-card.json"
      }
    ]
  }
}
```

The OpenCode LLM sees `coding__<skillId>` and `research__<skillId>` tools (one per skill advertised in each sub-agent's card). Tokens may reference environment variables via `${VAR}` syntax — missing variables produce a startup warning and the auth block is omitted (the bridge calls without credentials).

How it runs: at start-up the wrapper writes the bridge's config file (`<opencode.projectDirectory>/.a2a/subagents-bridge.json`, or a temporary directory when no project directory is set) and registers `npx -y a2a-mcp-skillmap@1.0.1 --config <that file>` with OpenCode as a local MCP server. The **OpenCode server** starts the bridge, so it needs `npx` and network access to the sub-agents, and it must be able to read that file: run the wrapper and OpenCode on the same machine (or share the directory). On OpenCode 2.x MCP tools are called through the `execute` tool (see [OpenCode 1.x and 2.x](#opencode-1x-and-2x)).

When `subAgents` is absent or `agents` is empty, the wrapper skips every sub-agent code path with no side effects.

See [`agents/multi-agent/`](agents/multi-agent/) for a working example.

## Event Transport (Observability)

Agents emit structured trace events for tool calls and task lifecycle (including a usage summary). By default, these flow as sideband artifacts through the A2A protocol itself — orchestrators discover them via the `urn:x-a2a:trace:v1` extension on the agent card.

### Default (A2A sideband)

No config needed. Trace artifacts appear alongside response artifacts and can be filtered by the `urn:x-a2a:trace:v1` extension URI.

### HTTP collector

Route events to an external telemetry endpoint (`"transport": "http"`), or to both the A2A sideband and the collector with the same `eventId` (`"transport": "both"`). `httpUrl` and `httpHeaders` values support `${VAR}` substitution; `httpTimeout` defaults to 10 seconds. `A2A_EVENTS_TRANSPORT` and `A2A_EVENTS_HTTP_URL` override the file.

```json
{
  "events": {
    "enabled": true,
    "transport": "http",
    "httpUrl": "https://telemetry.example.com/events",
    "httpHeaders": {
      "Authorization": "Bearer ${TELEMETRY_TOKEN}"
    }
  }
}
```

### Events OpenCode emits

Every event goes through the configured transport (A2A sideband by default, or your HTTP collector / custom transport). Each carries a unique `eventId` (UUID v4), `agentName`, `traceId` and an ISO 8601 `timestamp`.

| Event | When | `data` | A2A sideband artifact |
|---|---|---|---|
| `agent_started` | Once per turn (a task has one turn unless messages were queued or steered into it), once the OpenCode session is open | `{ "backend": "opencode" }` | `trace.lifecycle` (`state: "started"`) |
| `tool_call_start` / `tool_call_end` | Around each tool call | tool name, sanitized arguments / result, duration | `trace.mcp.start` / `trace.mcp` |
| `agent_finished` | Once, on success, **before** the `completed` status | `{ "backend": "opencode", "usage": <UsageTelemetryData \| null> }` | `trace.lifecycle` (`state: "finished"`) |
| `agent_error` | Once, on failure, before the `failed` status | `{ "backend": "opencode", "message": "…", "usage": <UsageTelemetryData \| null> }` | `trace.lifecycle` (`state: "error"`) |

Exactly one of `agent_finished` / `agent_error` closes each `agent_started`. This is identical on OpenCode 1.x and 2.x.

`usage` has the shared `UsageTelemetryData` shape (the same one `a2a-copilot` reports): totals plus a per-call `calls` log, with one entry per LLM call. An `agent_finished` event as it arrives at an HTTP collector:

```json
{
  "eventId": "6b0e3b0e-4c0a-4d7e-9c1a-2f6d5b1d3a77",
  "eventType": "agent_finished",
  "agentId": "…",
  "agentName": "My OpenCode Agent",
  "traceId": "…",
  "parentAgentId": null,
  "timestamp": "2026-11-19T10:00:00.000Z",
  "data": {
    "backend": "opencode",
    "usage": {
      "llmCalls": 2,
      "model": "opencode/big-pickle",
      "inputTokens": 10344,
      "outputTokens": 20,
      "cacheReadTokens": 10240,
      "cacheWriteTokens": 0,
      "reasoningTokens": 30,
      "durationMs": 6100,
      "cost": 0,
      "calls": [{ "model": "opencode/big-pickle", "inputTokens": 10280, "...": "..." }]
    }
  }
}
```

Usage notes:

- `model` is `provider/model` as OpenCode reports it for the last call.
- `cost` is **OpenCode's own figure** for each call (`0` for free models), summed. It is `null` only when OpenCode reports none; the wrapper never estimates a cost.
- `usage` is `null` when no LLM call was observed, for example when the event stream was unavailable and the polling fallback was used. In `agent_error`, `usage` holds whatever was spent before the failure.
- Usage covers the LLM calls made in the task's own OpenCode session. Calls made by sub-sessions that OpenCode spawns itself (its built-in `task` tool) are not included.
- The terminal event is awaited so it reaches the collector before the task is reported finished, but for at most 2 seconds, so a slow or unreachable collector cannot stall tasks. HTTP delivery is best-effort: a failed POST is logged and not retried.
- A task that is canceled or interrupted closes its lifecycle with one `agent_error` (`"Task canceled"` / `"Turn interrupted"`, with the usage so far). `agent_started` is emitted once the OpenCode session is open.
- With `events.enabled: false` nothing is emitted on any transport.

### Custom transport (programmatic)

For Kafka, Redis, or database sinks, use the programmatic API: `createA2AServer(config, { eventTransport })`, where `eventTransport` is core's `EventTransport` object or a function that receives each event. A custom transport takes priority over `events.transport`. See the [`@a2a-wrapper/core` README](https://www.npmjs.com/package/@a2a-wrapper/core) for full details.

### OpenTelemetry

The wrapper can emit OpenTelemetry spans for the A2A side: one request span per task run (`a2a.task.execute`), which continues the caller's W3C `traceparent` (HTTP header, or message metadata) and carries the usage rollup. Set `otel.enabled: true` and `otel.exporter.endpoint` in the config:

```json
{
  "otel": {
    "enabled": true,
    "exporter": { "endpoint": "http://127.0.0.1:4318" }
  }
}
```

- The CLI then starts an OTLP/HTTP exporter (`http/protobuf` by default, `otel.exporter.protocol: "http/json"` for JSON). The OpenTelemetry packages are **optional and not installed with `a2a-opencode`**: install `@opentelemetry/api`, `@opentelemetry/sdk-node` and `@opentelemetry/exporter-trace-otlp-proto` (or `-http` for JSON) next to it. Without them the wrapper logs a hint and runs without spans.
- `otel.mirrorAgentEvents: true` adds a child span per tool call. Other settings (`serviceName`, `spanNaming`, `compat`, `propagation`, `span`, the `A2A_OTEL_*` variables) are shared by all wrappers and documented in [the Observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md).
- **There is no backend passthrough for OpenCode.** The wrapper does not configure OpenCode's own telemetry and does not forward the trace context to the OpenCode server, so spans OpenCode exports itself are not children of the wrapper's span. `otel.backend.opencode.openTelemetry: true` only tells the wrapper that your OpenCode server exports its own telemetry, so the wrapper leaves out the tool spans and `gen_ai.usage.*` attributes that would duplicate it.

## Docker

Build from the repository root with `docker build -f a2a-opencode/Dockerfile -t a2a-opencode .`. Sign-in, volumes and options are in the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md).

## A2A Protocol

### Protocol Versions

Speaks **A2A v1.0 natively** and is **fully backward compatible with v0.3.x clients** — no configuration needed. Send `A2A-Version: 1.0` to discover the native v1.0 Agent Card. Send `A2A-Version: 0.3` or `0.3.0`—or omit the header for older clients—to receive the legacy card. JSON-RPC/REST handlers additionally auto-detect native and legacy method shapes. Both versions use the same endpoints below; see [Protocol Versions](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#protocol-versions) for the complete negotiation rules and optional Signed Agent Card support.

| Endpoint | Description |
|---|---|
| `GET /.well-known/agent-card.json` | Agent identity and capabilities |
| `POST /a2a/jsonrpc` | JSON-RPC: `message/send`, `message/stream` (v0.3) / `SendMessage`, `SendStreamingMessage` (v1.0) |
| `POST /a2a/rest/message:send` | v1 HTTP+JSON message send |
| `POST /a2a/rest/v1/message:send` | v0.3 HTTP+JSON message send |
| `GET /.well-known/agent.json` | Legacy agent card path (same card) |
| `GET /health` | Health check |
| `GET /mcp/status` | MCP server status as OpenCode reports it, plus the configured server names |
| `POST /context/build` | Trigger context discovery (experimental, for internal testing; do not expose outside) |
| `GET /context` | Read the built context file |

None of these endpoints is authenticated by the wrapper, including message replies that approve permission requests. Bind it to a trusted network or put an authenticating proxy in front; see [the Security Guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md).

Example JSON-RPC request (`message/send`, v0.3-shaped — still accepted and automatically translated):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "message/send",
  "params": {
    "message": {
      "kind": "message",
      "messageId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      "role": "user",
      "parts": [{ "kind": "text", "text": "Hello, agent!" }]
    }
  }
}
```

Streaming uses SSE for real-time status updates and artifact chunks. Set `--stream-artifacts` for spec-correct chunk streaming or leave it unset (default) for buffered output compatible with the [A2A Inspector](https://a2a-protocol.org).

## API Reference (Postman)

A Postman collection is in the repository at [`docs/A2A-OpenCode-Wrapper.postman_collection.json`](docs/A2A-OpenCode-Wrapper.postman_collection.json) (it is not part of the npm package). It covers the health check, the agent card (current and legacy path), JSON-RPC `message/send`, `message/stream`, `tasks/get`, `tasks/cancel`, a follow-up in the same context, and the context endpoints, all in the v0.3 request shape. It has no requests for the REST transport, `/mcp/status`, steering (`urn:a2a-wrapper:delivery:v1`) or interaction replies. Import it into Postman and set the `baseUrl` variable to your running agent's URL. "Build Context (Default Prompt)" needs `opencode.contextPrompt` in the agent's config.

## Context Building

```bash
# Trigger the LLM to discover available data and write context.md.
# The body is optional only when opencode.contextPrompt is set in the config.
curl -X POST http://localhost:3000/context/build   -H 'content-type: application/json'   -d '{"prompt": "List the files in this project and summarize what each does."}'

# Read the built context
curl http://localhost:3000/context
```

- `POST /context/build` sends the prompt (the body's `prompt`, else `opencode.contextPrompt`; with neither it answers 500) to a new OpenCode session titled "Context Build" and returns `{ status, message, response, context }` when the session goes idle. The wrapper does not write the file: the prompt has to tell the model to write `opencode.contextFile` (default `context.md`).
- That session is created with **every tool allowed** and uses the headless auto-replies (`features.autoApprovePermissions` / `autoAnswerQuestions`) even when `interactions.mode` is `ask`: there is no task to ask through.
- `GET /context` reads `<opencode.projectDirectory>/<contextFile>` from the wrapper's filesystem and answers 404 when `opencode.projectDirectory` is not set or the file does not exist.
- The built context is not injected into prompts automatically; it is a file in the workspace for the agent (or you) to read.

## Related Packages

This package is part of the [a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper) monorepo:

| Package | Description |
|---|---|
| [`@a2a-wrapper/core`](https://www.npmjs.com/package/@a2a-wrapper/core) | Shared infrastructure (logging, config, server, events, session, CLI) |
| [`a2a-copilot`](https://www.npmjs.com/package/a2a-copilot) | A2A wrapper for GitHub Copilot |
| [`a2a-claude`](https://www.npmjs.com/package/a2a-claude) | A2A wrapper for Claude |
| [`a2a-codex`](https://www.npmjs.com/package/a2a-codex) | A2A wrapper for OpenAI Codex |
| [`a2a-antigravity`](https://www.npmjs.com/package/a2a-antigravity) | A2A wrapper for Google Antigravity |

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md) first.

## License

[MIT](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE) © Shashi Kanth
