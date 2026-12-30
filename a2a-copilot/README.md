# a2a-copilot

[![npm version](https://img.shields.io/npm/v/a2a-copilot.svg)](https://www.npmjs.com/package/a2a-copilot)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**: the same A2A server for GitHub Copilot, Claude, OpenCode, Codex and Antigravity. [Quickstart](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/quickstart.md) · [Choose a provider](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/choose-a-provider.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Security](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 1.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

GitHub Copilot is a production-grade agent. It already handles multi-step planning, MCP tool execution, context management, and streaming — everything you'd spend months rebuilding from scratch.

**a2a-copilot** exposes it as a standalone, interoperable agent via the [A2A protocol](https://a2a-protocol.org). Drop a JSON config file in, get a fully spec-compliant A2A server out. Any orchestrator that speaks A2A can discover and call it — no Copilot-specific integration code required.

> **The pattern:** MCP is the vertical rail — how agents access tools. A2A is the horizontal rail — how agents talk to each other. This library adds the horizontal rail to GitHub Copilot.

**Features:**
- Native [A2A v1.0](https://a2a-protocol.org) protocol, backward compatible with v0.3.x clients — Agent Card, JSON-RPC, REST, SSE streaming
- Powered by GitHub Copilot through `@microsoft/copilot-sdk`. The model defaults to `auto` (Copilot chooses); pin any model your plan offers
- **Bring Your Own Model (BYOK)** — point at Ollama, OpenAI, Anthropic, Azure, vLLM, or any OpenAI-compatible endpoint. See [Bring Your Own Model (BYOK)](#bring-your-own-model-byok).
- MCP tool server support — HTTP, SSE and stdio transports
- Usage, cost and lifecycle telemetry — token/cost summary on every task, plus `agent_started` / `agent_finished` events delivered over the A2A sideband or an HTTP collector. See [Event Transport](#event-transport-observability) and [LLM Usage and Cost Telemetry](#llm-usage-and-cost-telemetry)
- Multi-turn conversations: messages with the same `contextId` continue the same Copilot session (the mapping is kept in memory unless you embed the wrapper with your own store, see [Conversations and restarts](#conversations-and-restarts))
- Messages to a running task: `queue`, `steer` or `interrupt` (see [Steering a running task](#steering-a-running-task)); `tasks/cancel` aborts the Copilot turn
- Optional permission and question prompts through the A2A client as `input-required` (off by default: every permission is approved; see [Permissions and questions](#permissions-and-questions-interactions))
- Optional OpenTelemetry traces, including the Copilot runtime's own spans (see [OpenTelemetry](#opentelemetry))
- JSON config file with layered overrides (JSON → env vars → CLI flags)
- A Dockerfile with corporate proxy CA support (see [Docker](#docker))
- TypeScript source with full type declarations

<details>
<summary><strong>Table of Contents</strong></summary>

- [Why not just embed the Copilot SDK directly?](#why-not-just-embed-the-copilot-sdk-directly)
- [Works with agent frameworks](#works-with-agent-frameworks)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [Installation](#installation)
- [Release Channels](#release-channels)
- [Usage](#usage)
  - [CLI](#cli)
  - [Programmatic API](#programmatic-api)
    - [Breaking changes (major release) and migration](#breaking-changes-major-release-and-migration)
- [Configuration](#configuration)
  - [JSON Config File](#json-config-file)
  - [Environment Variables](#environment-variables)
  - [Choosing a model](#choosing-a-model)
  - [Other settings and defaults](#other-settings-and-defaults)
- [Conversations and restarts](#conversations-and-restarts)
  - [What survives a restart](#what-survives-a-restart)
- [Steering a running task](#steering-a-running-task)
- [Permissions and questions](#permissions-and-questions-interactions)
- [Bring Your Own Model (BYOK)](#bring-your-own-model-byok)
  - [Configuration](#configuration-1)
  - [Provider fields](#provider-fields)
  - [Provider quick reference](#provider-quick-reference)
  - [⚠️ Model requirements (read this before using local models)](#️-model-requirements-read-this-before-using-local-models)
- [Bundled Agent Examples](#bundled-agent-examples)
  - [Example Agent (minimal)](#example-agent-minimal)
  - [Filesystem Assistant](#filesystem-assistant)
  - [Ollama Agent (local / BYOK)](#ollama-agent-local--byok)
  - [Multi-Agent (sub-agents)](#multi-agent-sub-agents)
  - [Creating Your Own Agent](#creating-your-own-agent)
- [MCP Tool Servers](#mcp-tool-servers)
  - [HTTP / SSE server](#http--sse-server)
  - [Authenticated remote servers (custom headers)](#authenticated-remote-servers-custom-headers)
  - [stdio server (child process)](#stdio-server-child-process)
- [Workspace, Instructions and Skills](#workspace-instructions-and-skills)
  - [What Copilot gets](#what-copilot-gets)
  - [The project's own files](#the-projects-own-files)
  - [Check at start](#check-at-start)
  - [Several agents in one folder](#several-agents-in-one-folder)
  - [Fetch skills ahead of time](#fetch-skills-ahead-of-time)
  - [Limits](#limits)
  - [The old `memory` block](#the-old-memory-block)
  - [`agentCard.skills` and `workspace.skills`](#agentcardskills-and-workspaceskills)
- [Calling Other A2A Agents](#calling-other-a2a-agents)
- [Event Transport (Observability)](#event-transport-observability)
  - [Default (A2A sideband)](#default-a2a-sideband)
  - [HTTP collector](#http-collector)
  - [Events Copilot emits](#events-copilot-emits)
  - [Custom transport (programmatic)](#custom-transport-programmatic)
- [LLM Usage and Cost Telemetry](#llm-usage-and-cost-telemetry)
  - [Enabling](#enabling)
  - [Tier 1 — Session summary (always-on)](#tier-1--session-summary-always-on)
  - [Tier 2 — Per-call trace artifacts (`trackUsage: true`)](#tier-2--per-call-trace-artifacts-trackusage-true)
  - [Tier 3 — Context-window snapshots (`trackUsage: true`)](#tier-3--context-window-snapshots-trackusage-true)
  - [Field reference — `UsageTelemetryData`](#field-reference--usagetelemetrydata)
- [OpenTelemetry](#opentelemetry)
- [Docker](#docker)
- [A2A Protocol](#a2a-protocol)
  - [Protocol Versions](#protocol-versions)
- [External Copilot CLI](#external-copilot-cli)
- [Known Issues](#known-issues)
  - [Node 22 ESM compatibility](#node-22-esm-compatibility)
  - [Limitations](#limitations)
- [Related Packages](#related-packages)
- [Contributing](#contributing)
- [License](#license)

</details>

## Why not just embed the Copilot SDK directly?

Direct SDK embedding works — but it tightly couples your application to Copilot's session model and integration pattern. Swapping the AI backend means rewriting integration code. Adding a second agent means writing a second bespoke integration.

With the A2A protocol surface:
- Your orchestrator speaks one interface regardless of what's behind it
- Copilot becomes **swappable** — replace it without changing orchestration logic
- Copilot becomes **composable** — route tasks to it alongside other A2A agents
- Copilot becomes **discoverable** — any A2A-compatible system can find it via Agent Card

## Works with agent frameworks

This library complements — not replaces — frameworks like LangGraph, Google ADK, Microsoft Agent Framework, and CrewAI. Use those frameworks for orchestration, state, and memory control. Use a2a-copilot as the execution node they call.

```
LangGraph / ADK / Microsoft Agent Framework
        (state, memory, flow control)
                    ↓
              A2A Protocol
                    ↓
              a2a-copilot
           (GitHub Copilot execution)
```

For a locally installed Copilot CLI, see the [Copilot ACP example](../examples/acp/). It starts `copilot --acp --stdio` through `a2a-acp`.

## Quick Start

```bash
# Install globally
npm install -g a2a-copilot

# Run the bundled example agent (it ships inside the package)
a2a-copilot --config "$(npm root -g)/a2a-copilot/agents/example/config.json"
```

Or run without installing:

```bash
# with your own config file
npx a2a-copilot --config ./config.json
```

A config file is optional: `a2a-copilot` with no arguments starts an agent named "Copilot A2A Agent" on port 3000 with the built-in defaults.

The smallest useful config file:

```json
{
  "agentCard": {
    "name": "My Agent",
    "description": "What my agent does"
  }
}
```

Then check it and send a message:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/.well-known/agent-card.json
curl -X POST http://localhost:3000/a2a/jsonrpc \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","messageId":"m-1","role":"user","parts":[{"kind":"text","text":"Hello"}]}}}'
```

> **⚠️ Authentication required:** You must set a `GITHUB_TOKEN` environment variable **or** be logged in (`gh auth login`) before starting the server. The wrapper passes `GITHUB_TOKEN` to the Copilot SDK as its `gitHubToken`; without it the Copilot runtime uses the stored login. Without valid GitHub credentials the server fails at startup or its tasks fail with an auth error. You also need a GitHub account with Copilot access.
>
> **Using your own model?** If you configure a custom provider (BYOK) — e.g. a local Ollama instance — GitHub credentials are not required for that provider. See [Bring Your Own Model (BYOK)](#bring-your-own-model-byok).

## Architecture

```
A2A Client (Orchestrator / Inspector / curl)
  │
  │  JSON-RPC or REST over HTTP
  ▼
Express Server  (a2a-copilot)
  │  ├─ /.well-known/agent-card.json  → Agent Card
  │  ├─ /a2a/jsonrpc                  → JSON-RPC  (message/send, message/stream, …)
  │  ├─ /a2a/rest                     → REST handler
  │  ├─ /context                      → Read context.md
  │  ├─ /context/build                → Trigger context discovery
  │  └─ /health                       → Health check
  │
  │  @a2a-wrapper/core  (owns the A2A protocol and the A2A SDK)
  │  ├─ run runtime      — task lifecycle, cancel, queue / steer / interrupt, input-required
  │  └─ context binding  — contextId → Copilot session id (in memory unless you pass a persistent runStore)
  ▼
CopilotProvider  (core's provider contract; knows only Copilot)
  │  ├─ sessions         — create / resume Copilot sessions, permission + question handlers
  │  ├─ streaming        — Copilot events → status text, artifacts, trace events, usage
  │  └─ steering         — native `mode: "immediate"` sends, abort, queue flush
  │
  │  @microsoft/copilot-sdk
  ▼
GitHub Copilot
  │  ├─ LLM inference  (model `auto`, a pinned model, or your BYOK endpoint)
  │  └─ MCP tool execution
  │
  │  MCP Protocol  (HTTP / SSE / stdio)
  ▼
MCP Servers  (filesystem, custom tools, …)
```

## Installation

```bash
# npm
npm install a2a-copilot

# yarn
yarn add a2a-copilot

# pnpm
pnpm add a2a-copilot
```

Requirements:

- Node.js 20 or later. The package declares `>=20.0.0`, but `@microsoft/copilot-sdk` 2.0.8 itself declares `^20.19.0 || >=22.12.0`, so use Node 20.19+ or 22.12+.
- `@microsoft/copilot-sdk` `2.0.8` (pinned exactly) is installed as a dependency. It brings its own Copilot runtime as a platform-specific optional dependency (`@microsoft/copilot-sdk-<platform>`), so do not install with `--omit=optional`. The wrapper runs that runtime as a child process; the SDK's in-process hosting is not used.
- A GitHub account with Copilot access, unless you use a [custom provider](#bring-your-own-model-byok).

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install a2a-copilot` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install a2a-copilot@canary` | Every merge to `main` that passes CI |

Canary builds publish automatically after each merge, versioned as the next release plus a timestamp. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-copilot` always resolves to the latest stable release regardless of how many canaries have shipped since.

**New in 2.0.0** (not in 1.8.x; see [Breaking changes](#breaking-changes-major-release-and-migration)):

- `CopilotProvider`, the `createA2AServer(config, options)` signature and the `{ provider, registry, ... }` handle (1.8.2 has `CopilotExecutor`, `SessionManager` and `createA2AServer(config)` returning `{ executor, ... }`).
- [Steering a running task](#steering-a-running-task) (`queue` / `steer` / `interrupt`) and `timeouts.steerAck`.
- [Permissions and questions](#permissions-and-questions-interactions): the `interactions` section, `--interactions`, `INTERACTIONS_MODE`.
- Everything under [What survives a restart](#what-survives-a-restart) (`runStore`, `taskStore`, `resumeSession`) and `session.idleTtl`. In 1.8.2 sessions are reused by `contextId` in memory only.
- `tasks/cancel` aborting the Copilot turn. In 1.8.2 a cancel only marks the task `canceled`; the Copilot session keeps running.
- The `auto` model default. 1.8.2 defaults to `claude-sonnet-4.5` and passes `copilot.model` to the SDK unchanged, so set `copilot.model` (or `--model`) there; `"auto"` is passed through as written.
- The `agent_started` / `agent_finished` / `agent_error` events and `trace.lifecycle` artifacts, usage on the HTTP event transport, `events.transport: "both"` and the `A2A_EVENTS_*` variables.
- [OpenTelemetry](#opentelemetry) (the `otel` section).
- 1.8.2 depends on `@github/copilot-sdk` `^1.0.0` and on `@a2a-js/sdk` directly.

## Usage

### CLI

```bash
a2a-copilot --config agents/example/config.json
```

Full flag reference:

```
a2a-copilot [options]
a2a-copilot models [--json] [options]

  models [--json]               List the models your account can use, and exit (no server)

  --config <path>, -c           JSON agent config file (optional; built-in defaults without it)
  --agent-json <path>           Alias of --config (wins when both are given)
  --port <number>               Server port                      (default: 3000)
  --hostname <addr>             Bind address                     (default: 0.0.0.0)
  --advertise-host <host>       Hostname for agent card URLs     (default: localhost)
  --cli-url <url>               External Copilot CLI URL         (default: auto)
  --model <model>               LLM model                        (default: auto = Copilot chooses)
  --workspace <path>            The folder the agent works in     (overrides workspace.directory)
  --agent-name <name>           Agent display name               (default: "Copilot A2A Agent")
  --agent-description <desc>    Agent description
  --stream-artifacts            Stream chunks in real time (A2A spec mode)
  --no-stream-artifacts         Buffer artifacts — Inspector-compatible (default)
  --interactions <mode>         auto | ask | allow-all           (default: auto, see "Permissions and questions")
  --log-level <level>           debug | info | warn | error      (default: info)
  --fetch-skills                Fetch and check the skills of the "workspace" block, print them and exit
  --help                        Show this help
  --version                     Show version
```

Short forms: `-c` (`--config`), `-p` (`--port`), `-m` (`--model`), `-w` (`--workspace`), `-h`, `-v`. Unknown flags are ignored without an error. Settings that have no flag (MCP servers, `session`, `timeouts`, `events`, `otel`, ...) go in the config file.

### List the models

```bash
a2a-copilot models          # for a person
a2a-copilot models --json   # for a program
```

Prints the models Copilot offers your account, without those your organization switched off. No server is started and nothing is sent to a model, so it costs nothing. The Copilot runtime is started with the sign-in and the config (`--config`) of the agent. Some accounts get no list (`empty`): leave the model on `auto` there. With a provider of your own (`copilot.provider`) there is no list either: Copilot only lists its own models.

With `--json` stdout has one line:

```json
{"schema":1,"agent":"a2a-copilot","version":"…","ok":true,"models":[{"id":"…","name":"…"}]}
```

It has one as well when there is no list. Then the exit code is `1`:

```json
{"schema":1,"agent":"a2a-copilot","version":"…","ok":false,"code":"signed-out","message":"…"}
```

`auto` always works and is not in the list. `code` says why there is none: `signed-out`, `empty` (the account has no list), `unreachable` (the server of the config does not answer), `unsupported` (there is no way to list, so do not ask again) or `failed`.

### Programmatic API

```typescript
import { createA2AServer, resolveConfig } from 'a2a-copilot';

const config = resolveConfig('agents/example/config.json');
const handle = await createA2AServer(config, {
  // optional: where context bindings live (see "Conversations and restarts")
  // runStore: myPersistentRunStore,
  // optional: custom sideband event transport (Kafka, Redis, ...)
  // eventTransport: async (event) => { /* ... */ },
});

// handle.provider: the CopilotProvider (a `ProviderExecutor` of @a2a-wrapper/core)
// handle.registry: core's run runtime (cancel, steering, interactions, bindings)
// handle.app / handle.server: the Express app and the listening http.Server
await handle.shutdown();
```

`createA2AServer` starts listening before it resolves. Two things the CLI does that an embedding program must do itself:

- `resolveConfig` does not set `config.configDir`. It makes the paths in `workspace` absolute itself. For a config object you build in code, and for `memory`, set `config.configDir` to the folder relative paths start from (default: `process.cwd()`).
- The OpenTelemetry SDK is only bootstrapped by the CLI. Register your own tracer provider (or call core's `bootstrapOtelSdkFromConfig(config.otel)`) when embedding.

Also exported: `CopilotProvider`, `buildAgentCard`, `interactionPolicyOf`, `registryOptionsOf`, `loadConfigFile`, `loadEnvOverrides`, `DEFAULTS`, `logger` / `Logger` / `LogLevel`, `createDeferred`, `sleep`, and the config types.

`CopilotProvider` implements `@a2a-wrapper/core`'s `ProviderExecutor`; it does not depend on `@a2a-js/sdk`
(only core does).

#### Breaking changes (major release) and migration

- **`CopilotExecutor` and `SessionManager` are removed**, with no shim. Use `CopilotProvider` (a `ProviderExecutor`: `run`,
  `steer`, `abort`, `release`, `probeSession`) behind core's run runtime. It is not an SDK `AgentExecutor`: there is no
  `execute(ctx, bus)` or `cancelTask`; cancel, steering and replies go through the A2A endpoints (or core's `RunRegistry`).
- **`createA2AServer(config, options?)`** takes `{ runStore?, taskStore?, eventTransport? }` and returns `{ provider, registry,
  server, app, shutdown }`: `provider` is the `CopilotProvider`, `registry` core's run runtime. There is no `executor` any more;
  use `handle.provider.buildContext()` where you used `executor.buildContext()`.
- **No A2A SDK types in the public API.** `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (plain data; the card
  served over HTTP is unchanged), and the server handle has `app`, `server`, `provider`, `registry`, `eventTransport` and
  `shutdown()`: `handle.executor` is no longer part of the type. Cancel, steering and replies go through the A2A endpoints or
  `handle.registry`; code that needs the SDK-typed objects uses `@a2a-wrapper/core/legacy`.
- The `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk` and `publishLastChunkMarker` re-exports (from the package
  root and from its `dist/copilot` barrel) are removed: import them from `@a2a-wrapper/core/legacy` if you publish on an SDK event bus yourself.
- Custom event transports: pass `{ eventTransport }` (it used to be set on `executor.customTransport`).
- The package no longer depends on `@a2a-js/sdk` (core does). If your code imported the SDK and relied on this package to
  install it, add it to your own dependencies.
- The default model is `auto` instead of `claude-sonnet-4.5` (see [Choosing a model](#choosing-a-model)).
- `tasks/cancel` now aborts the running Copilot turn, and a canceled run reports `agent_error` ("Task canceled") on the
  event transport.
- Small differences in what a client sees: no redundant `submitted` status after the initial task snapshot; the completed
  status also carries `urn:a2a-wrapper:usage:v1`; a failed status carries a `code`.

#### Upgrading to 3.0 (Copilot SDK 2)

`@github/copilot-sdk` is deprecated; 3.0 uses `@microsoft/copilot-sdk` 2.0.8. Config files, flags, environment variables and
stored Copilot sessions keep working. What changes:

- An external Copilot CLI server (`copilot.cliUrl`) must speak SDK protocol 4: upgrade it together with the wrapper.
- `cliUrl` accepts `host:port` or a port, optionally with `http://`; anything else is refused at start-up. With `cliUrl` the
  `otel.backend.copilot` exporter settings are not passed on (they never reached that server); a warning says so.
- The platform runtime package is `@microsoft/copilot-sdk-<platform>` (mind offline mirrors and allow-lists).
- BYOK is sent as a named provider with Copilot's own models switched off. The config is unchanged, and a session created with
  a BYOK `copilot.provider` can be resumed after the provider is removed from the config.
- With `interactions.mode: "ask"`, denying a permission request without feedback no longer leaves the task `working` until
  `timeouts.prompt`: the model is told of the denial and answers it.
- `interactions.mode: "allow-all"` is new (see [`allow-all`](#allow-all-no-permissions-at-all)), and an MCP request carries
  `mcpServer` / `mcpTool` for `autoAnswer` rules.
- **`autoAnswer` decline rules now deny in `auto` mode too.** Before, the pre-tool hook approved every call first and the rule was
  silently ignored. Without rules nothing changes.

## Configuration

Config is resolved in priority order: **defaults ← JSON file ← env vars ← CLI flags**

### JSON Config File

Create a `config.json` (see `agents/example/config.json` for an annotated template). Only `agentCard.name` and
`agentCard.description` are needed; everything else has a default. The JSON Schema is shipped as
`schemas/agent-config.schema.json`. The loader does not validate the file against it: a key it does not know is ignored
without a warning, so check spelling against the schema.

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
  "copilot": {
    "model": "gpt-4.1",
    "streaming": true,
    "systemPrompt": "You are a specialist agent that...",
    "contextFile": "context.md"
  },
  "mcp": {
    "my-tools": {
      "type": "http",
      "url": "http://localhost:8002/mcp"
    }
  },
  "events": {
    "enabled": true,
    "transport": "a2a"
  }
}
```

### Environment Variables

| Variable | Description | Default |
|---|---|---|
| `GITHUB_TOKEN` | GitHub token passed to the Copilot SDK (`copilot.githubToken`). Not used with `COPILOT_CLI_URL` | the Copilot runtime's stored login (`gh auth login`) |
| `PORT` | Server port | `3000` |
| `BIND_HOST` | Bind address. `HOSTNAME` is still read when it holds an IP address or `localhost`; a machine or container name in it (Docker and many shells set one) is ignored | `0.0.0.0` |
| `ADVERTISE_HOST` | Hostname in agent card URLs | `localhost` |
| `COPILOT_MODEL` | LLM model | `auto` |
| `COPILOT_CLI_URL` | External Copilot CLI URL | auto |
| `COPILOT_PROVIDER_BASE_URL` | BYOK provider endpoint (e.g. `http://localhost:11434/v1`) | _(unset → GitHub Copilot)_ |
| `COPILOT_PROVIDER_TYPE` | BYOK provider type: `openai`\|`azure`\|`anthropic` | `openai` |
| `COPILOT_PROVIDER_API_KEY` | BYOK API key (omit for local Ollama) | _(unset)_ |
| `COPILOT_PROVIDER_WIRE_API` | BYOK wire API: `completions`\|`responses` | `completions` |
| `WORKSPACE_DIR` | The folder the agent works in. Overrides `workspace.directory` | _(empty)_ |
| `A2A_WRAPPER_HOME` | Where the wrapper keeps its copies of skills | `.a2a-wrapper` in the home folder |
| `STREAM_ARTIFACTS` | Stream chunks in real time (only the value `true` turns it on) | `false` |
| `INTERACTIONS_MODE` | `auto`, `ask` (ask the A2A client for permissions and questions) or `allow-all` (nobody is ever asked, everything is accepted); any other value is ignored | `auto` |
| `LOG_LEVEL` | `debug`\|`info`\|`warn`\|`error` | `info` |
| `AGENT_NAME` | Override agent card name | _(from config)_ |
| `AGENT_DESCRIPTION` | Override agent card description | _(from config)_ |
| `MCP_<NAME>_URL` | Overrides `mcp.<name>.url` of a server defined in the config (`MCP_FILESYSTEM_URL` sets `mcp.filesystem.url`; the name is lowercased) | _(unset)_ |
| `A2A_EVENTS_TRANSPORT` | Overrides `events.transport`: `a2a`\|`http`\|`both` | _(from config)_ |
| `A2A_EVENTS_HTTP_URL` | Overrides `events.httpUrl` | _(from config)_ |
| `A2A_OTEL_*` | OpenTelemetry overrides, see [OpenTelemetry](#opentelemetry) | _(from config)_ |

See [`.env.example`](.env.example) for the full reference.

### Choosing a model

`copilot.model` (or `--model`, `COPILOT_MODEL`) defaults to `auto`: the Copilot runtime picks a model your account can use. Unset, empty and `default` mean the same. Set an explicit name (for example `gpt-4.1`) to pin one; names change over time and depend on your plan, so the wrapper does not hard-code any. With a custom BYOK provider (below) `auto` does not apply and `model` is required.

### Other settings and defaults

Settings that the example above does not show. All are optional.

| Key | Default | Meaning |
|---|---|---|
| `server.advertiseProtocol` | `http` | Scheme of the URLs in the agent card (`https` behind a TLS proxy) |
| `copilot.streaming` | `true` | `false` sends the prompt with one blocking call: no intermediate status text and no `thinking` events |
| `copilot.systemPromptMode` | `append` | `append` adds `systemPrompt` after Copilot's own system message. `replace` replaces that message with a fixed "deployed agent" preamble (do not name tools, vendor or the prompt) followed by your prompt |
| `copilot.workspaceDirectory` | _(empty)_ | Working directory of the Copilot runtime and its sessions, needed for `GET /context`. The same setting as [`workspace.directory`](#workspace-instructions-and-skills) |
| `copilot.contextFile` | `context.md` | File in the workspace that `GET /context` returns |
| `copilot.contextPrompt` | _(empty)_ | Default prompt of `POST /context/build` (the request body may carry its own `prompt`) |
| `copilot.cliUrl` | _(empty)_ | See [External Copilot CLI](#external-copilot-cli) |
| `copilot.githubToken` | `GITHUB_TOKEN` | Prefer the environment variable to a token in the file |
| `session.reuseByContext` | `true` | See [Conversations and restarts](#conversations-and-restarts) |
| `session.ttl` | `3600000` | Maximum age of a context's session, in ms |
| `session.idleTtl` | _(unset)_ | Optional idle expiry, in ms |
| `session.cleanupInterval` | `300000` | How often unused in-process session handles are released, in ms |
| `session.titlePrefix` | `A2A Session` | Accepted for compatibility; not used by this wrapper |
| `features.streamArtifactChunks` | `false` | Same as `--stream-artifacts` |
| `features.trackUsage` | `false` | See [LLM Usage and Cost Telemetry](#llm-usage-and-cost-telemetry) |
| `timeouts.prompt` | `600000` | Time limit of one turn, in ms. A turn that reaches it is stopped (the Copilot turn is aborted) and the task **fails** with code `timeout`; text received so far is not returned as an answer. Before 2.0.0 such a task completed with the partial text. The clock is paused while a permission or question waits for an answer, with `copilot.streaming` on or off. Only this limit is reported as `timeout`: an error from Copilot that mentions a timeout (an MCP server that did not connect, for example) fails the task with code `backend` and its own text |
| `timeouts.steerAck` | `5000` | See [Steering a running task](#steering-a-running-task) |
| `customAgents` | `[]` | Custom agents handed to the Copilot session: `{ name, displayName?, description?, prompt? }` |
| `events.enabled` / `events.transport` / `events.httpTimeout` | `true` / `a2a` / `10000` | See [Event Transport](#event-transport-observability) |
| `logging.level` | `info` | `debug`, `info`, `warn` or `error` |
| `agentCard.pushNotifications` | `false` | Push notifications are not implemented; leave it off |

`agentCard.signing`, `interactions`, `workspace`, `subAgents` and `otel` are described in their own sections or in the
[core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md).

## Conversations and restarts

Messages that carry the same `contextId` continue the same Copilot session. The Copilot session id is bound to the
`contextId` by core (`run.bind`, before the first output) and resumed with the SDK's `resumeSession` on the next turn, so
the model remembers earlier turns. A session the Copilot runtime no longer has is not an error: core forgets the binding
and runs the same turn on a fresh session.

### What survives a restart

- Core ships only an in-memory `RunStore` (the record of which Copilot session belongs to which `contextId`). The `a2a-copilot` CLI
  offers no persistent one, so **when run from the CLI nothing resumes after a restart**: the next message on a `contextId`
  starts a new Copilot session.
- Resume works only when you embed the wrapper and pass your own persistent `runStore` (an implementation of core's
  `RunStore` interface), and only while the context's binding has not expired (see the `session` settings):

  <!-- snippet-prelude: declare const MyPersistentRunStore: new () => NonNullable<NonNullable<Parameters<typeof import("a2a-copilot").createA2AServer>[1]>["runStore"]>; -->
  ```typescript
  import { createA2AServer, resolveConfig } from 'a2a-copilot';

  const handle = await createA2AServer(resolveConfig('agent.json'), { runStore: new MyPersistentRunStore() });
  ```
- The A2A task store (what `tasks/get` and `tasks/list` read) is in memory unless you also pass your own `taskStore` (core's
  `TaskStore` interface, see the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
  taskStore })`. Task status, history and artifacts then survive a restart. Pass both: with a `taskStore` alone, a task the
  restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped. The CLI
  cannot configure either. One server process per task store.
- In-flight tasks do not survive a restart either way: the running turn is lost.
- A built-in persistent store is tracked in [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69).

- `session.reuseByContext: false` (or `session.ttl <= 0`) gives every turn its own session and binds nothing.
- `session.ttl` (default 1 hour) is the **maximum age** of a context's session, as it always was: a context is resumed only
  while its session is younger than `ttl`, however recently it was used; after that the next message starts a new session.
- `session.idleTtl` (unset by default) is an optional **idle** expiry, measured from the last use of the context.
- `session.cleanupInterval` is how often the wrapper releases the in-process handle of a session that has not been used
  for longer than `session.ttl`. It deletes nothing: the Copilot runtime keeps the session data on disk.
- The wrapper never deletes Copilot session data. Sessions accumulate in the Copilot runtime's own storage.

## Steering a running task

Send a second message to a task that is still running and choose what it means with the message metadata
`urn:a2a-wrapper:delivery:v1`:

| Delivery | What happens |
|---|---|
| `queue` (default) | The message waits and runs as the next turn of the same task, on the same session. |
| `steer` | Sent with Copilot's native `mode: "immediate"`. The answer is `inserted` when Copilot reports it folded the message into the turn in flight, or `queued` (held by Copilot) when it did not consume it in time (`timeouts.steerAck`, default 5 s) or ran it as its own run; the task then continues with that message's own turn. If the turn ends (or reaches `timeouts.prompt`) while the message still waits for Copilot's report, the answer is `rejected` (`no-active-turn`): the message was not delivered, so send it again. It is taken back from Copilot's queue, and if Copilot has already started it, or starts it later, that run is aborted and its output is kept out of the next message on the context. |
| `interrupt` | `session.abort()`, then the message runs next. Copilot's own queue is kept. |

The caller gets one `Message` carrying the result under `urn:a2a-wrapper:delivery-result:v1`. A cancel (`tasks/cancel`)
calls `session.abort()` and also clears Copilot's queue. `mode: "immediate"` is an experimental Copilot SDK surface.

Known limitations:

- Only the text of a steered message is sent; a `steer` without text is rejected.
- A `steer` answered `queued` splits the task into turns. If Copilot later reports that it folded the message into the turn
  in flight, the wrapper keeps that turn going (no split). Output that Copilot produces for a held message while an
  `interrupt` is running is attributed to the held message's turn.
- A task with a held (queued) message publishes the first turn's result as a non-final `working` status, so `x-usage` can
  appear on a `working` status. Clients that read usage only from terminal metadata should read the completed status.
- In `streamArtifactChunks` mode the stored task holds the response text twice (the chunks, then the last-chunk marker with
  the full text, both appended). This is the behaviour of earlier releases and is kept.

## Permissions and questions (`interactions`)

By default the wrapper is headless: nobody is asked and **every permission request is approved** (this is what it has
always done). Set `interactions.mode` to `ask` to route them through the A2A client instead:

```json
{
  "interactions": {
    "mode": "ask",
    "timeoutMs": 600000,
    "onTimeout": "fail",
    "autoAnswer": [
      { "match": { "risk": "low" }, "answer": { "kind": "allow_once" } },
      { "match": { "tool": "shell" }, "answer": { "decline": true } }
    ]
  }
}
```

- **`mode: "ask"`**: a permission request (run a command, write a file, fetch a URL, call a tool) parks the task as
  `input-required`; the status message names it ("Run a shell command", the command, the risk) and lists the options
  (`1. Allow`, `2. Deny`) with a short reply code. Reply with a new message on the same task: `1 K7M2` (the code is
  required to approve), `no`, or a structured reply `{ "interactionId": "...", "optionId": "allow" | "reject",
  "feedback": "..." }`. Only an explicit allow approves; a timeout, a cancel or any unusable reply denies. Copilot's
  `ask_user` questions are offered to the model only in this mode and arrive as `question` interactions.
- **`autoAnswer`**: rules answered without a person, first match wins, in both modes. `match` fields are `kind`, `risk`
  (`low` for reads, `medium` for URLs and MCP tools, `high` for shell and writes; `subject.detail.readOnly` says when the backend reports an MCP tool as read-only, it does not lower the risk), `tool`
  (`shell`, `write`, `read`, `fetch`, `<server>/<tool>`, provider-native), `action`, and, for an MCP call (`action: "mcp"`),
  `mcpServer` and `mcpTool`, which name the configured server and its tool the same way on the native wrappers that support these rules:
  `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }`. In `auto` mode a rule decides what it
  matches (a decline really denies, also for calls the pre-tool hook would otherwise approve) and the rest is still approved.
- `timeoutMs` (default 10 minutes) and `onTimeout`: `fail` (default) ends the task, `deny` lets the run go on with the
  request denied.
- Also `--interactions ask` and `INTERACTIONS_MODE=ask`.
- `POST /context/build` is an experimental endpoint for internal testing and must not be exposed outside. It runs in its own session, which is not subject to `interactions`.
- Whether the pre-tool hook may approve a tool call itself (nobody could answer) follows the interaction policy of the run
  runtime (core reports it on every request), not only this wrapper's own `interactions` config. They are the same in a
  normal deployment; the difference matters only for a program that builds the runtime with another policy.
- After a restart a task waiting for an answer fails with "server restarted" (the Copilot request id is not re-attached).

### `allow-all`: no permissions at all

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) means nobody is ever asked and everything is accepted.

> **Use it only inside a container or VM you can throw away.** The wrapper logs a loud warning and one line with the effective access at start-up.

| What it sets | |
|---|---|
| Permission requests | Approved (what `auto` already does) |
| `ask_user` | Not offered to the model |
| Context build (`POST /context/build`) | Keeps working: it approves its own MCP requests |
| `autoAnswer` decline rules | Still honoured (see below) |

With `autoAnswer` rules the pre-tool hook leaves the decision to the permission handler, in `auto` and in `allow-all` alike, so a `decline` rule really denies the matching tool (before this release the hook approved every call first in `auto`, so a decline rule there was silently ignored and the call ran). Without rules the hook approves directly and nothing is routed through core. With rules every tool call goes through core, and a catch-all `allow_once` rule stores an interaction record per call. If core cannot evaluate a request (an error, or no interactions runtime) a call is denied, never approved, while rules exist. Whether rules exist is read from the policy core reports for the turn (`CoreRequest.autoAnswerRules`), like the mode; a permission request that arrives while no turn is running is still checked against the rules in the provider's own configuration. Nothing in Copilot contradicts `allow-all`, so it never refuses a configuration.

## Bring Your Own Model (BYOK)

By default the wrapper uses GitHub Copilot's hosted models. You can instead point it at **any OpenAI-compatible endpoint** — Ollama, OpenAI, Anthropic, Azure OpenAI, Azure AI Foundry, vLLM, LiteLLM, or Microsoft Foundry Local — using the `copilot.provider` config block. This is GitHub Copilot's BYOK ("Bring Your Own Key") capability, surfaced through the wrapper.

When `provider` is omitted, nothing changes: the wrapper uses GitHub Copilot exactly as before. When `provider` is set, sessions bypass GitHub Copilot and call your endpoint directly.

### Configuration

```json
{
  "copilot": {
    "model": "qwen3.6",
    "provider": {
      "type": "openai",
      "baseUrl": "http://localhost:11434/v1",
      "wireApi": "completions"
    }
  }
}
```

> **The `model` field is required when `provider` is set.** The runtime cannot auto-detect models from custom providers.

With `provider` set, every request goes to that endpoint: Copilot's own models are switched off for the session.

### Provider fields

| Field | Values | Notes |
|---|---|---|
| `type` | `openai` \| `azure` \| `anthropic` | Defaults to `openai`. Use `openai` for Ollama, vLLM, LiteLLM, Foundry. |
| `baseUrl` | string (required) | API endpoint. For Ollama: `http://localhost:11434/v1`. |
| `apiKey` | string | Optional. Not needed for local Ollama. |
| `bearerToken` | string | Sets the `Authorization` header directly. Takes precedence over `apiKey`. |
| `wireApi` | `completions` \| `responses` | Defaults to `completions`. See note below. |
| `azure.apiVersion` | string | Azure only. Unset uses Azure's versionless v1 route. |

### Provider quick reference

| Provider | `type` | `baseUrl` | `wireApi` |
|---|---|---|---|
| Ollama (local) | `openai` | `http://localhost:11434/v1` | `completions` |
| OpenAI | `openai` | `https://api.openai.com/v1` | `responses` |
| Anthropic | `anthropic` | `https://api.anthropic.com` | _(n/a)_ |
| Azure OpenAI | `azure` | `https://<resource>.openai.azure.com` | `completions` |
| Azure AI Foundry | `openai` | `https://<resource>.openai.azure.com/openai/v1/` | `responses` |
| vLLM / LiteLLM | `openai` | `http://<host>:<port>/v1` | `completions` |

You can also configure everything with environment variables (the same vars the `gh copilot` CLI uses): `COPILOT_PROVIDER_BASE_URL`, `COPILOT_PROVIDER_TYPE`, `COPILOT_PROVIDER_API_KEY`, `COPILOT_PROVIDER_WIRE_API`, and `COPILOT_MODEL`.

### ⚠️ Model requirements (read this before using local models)

The wrapper drives an **agentic loop** through the Copilot runtime. That loop depends on the model supporting **native tool calling (function calling)** and **streaming**. Not every local model does, and a model that chats fine in isolation can still fail here.

Symptoms of an incompatible model:

- **Raw tool-call JSON as the response.** You ask "Who are you?" and get back `{"name":"view","arguments":{...}}` instead of an answer. This happens when the model emits tool calls as plain text instead of using the structured tool-call protocol — the runtime can't execute them, so the text leaks through as the final artifact. The wrapper detects this shape and replaces it with an actionable message, but the underlying cause is the model.
- **`400 ... does not support thinking`.** Seen with `wireApi: "responses"` against models that don't implement the reasoning parameter. Use `wireApi: "completions"` for local models.

Guidance:

- **Use a model with robust native tool-calling support.** Verified working locally: **`qwen3.6`**. Other strong options: `llama3.3`, `mistral-nemo`. Avoid small/older coder models like `qwen2.5-coder:7b` for agentic use — they tend to emit tool calls as text.
- **Prefer `wireApi: "completions"`** for Ollama and most local engines. Reserve `"responses"` for OpenAI GPT-4+ and Azure AI Foundry GPT-5-series.
- The model must support **streaming** (all the recommended models do).

See the [`agents/ollama/`](agents/ollama/) example for a working local setup.

## Bundled Agent Examples

The example configs are in the npm package (`agents/`), so `a2a-copilot --config <path to>/agents/example/config.json` works
anywhere. The `start.sh` scripts below need a checkout of the repository: they call `server.sh` in this directory, which is
not part of the npm package, runs `dist/cli.js` in the background (building it first when `dist/` is missing) and writes
`a2a.log` and `.a2a.pid` next to the config. They are bash scripts. Each `start.sh` sets `WORKSPACE_DIR` to the agent's
`workspace/` directory unless it is already set.

### Example Agent (minimal)

```bash
./agents/example/start.sh start
./agents/example/start.sh status
./agents/example/start.sh logs
./agents/example/start.sh stop
```

Runs on port `3000`. No external tools. Good starting point for custom agents.

### Filesystem Assistant

```bash
./agents/filesystem-assistant/start.sh start
```

Runs on port `3001` and connects to the `@modelcontextprotocol/server-filesystem` MCP server (started with `npx -y`, so it needs access to the npm registry). The agent can read, write, and search files inside its `workspace/` directory. Its base instructions and a skill with a helper script come from the [`workspace` block](#workspace-instructions-and-skills). Without `start.sh`, set `WORKSPACE_DIR` yourself: the config passes `$WORKSPACE_DIR` to the MCP server.

### Ollama Agent (local / BYOK)

```bash
# Pull a tool-capable model and start Ollama first
ollama pull qwen3.6
ollama serve

./agents/ollama/start.sh start
```

Runs on port `3002` entirely against a local Ollama instance — no GitHub Copilot account required. See the [Bring Your Own Model (BYOK)](#bring-your-own-model-byok) section for model requirements (the model must support native tool calling).

### Multi-Agent (sub-agents)

```bash
./agents/multi-agent/start.sh start
```

Runs on port `3010`. Shows the `subAgents` section (see [Calling Other A2A Agents](#calling-other-a2a-agents)). The two sub-agent URLs in it are placeholders (`*.example.com`): replace them with agents you run.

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

Each entry of `mcp` is one server of type `http`, `sse` or `stdio`, handed to the Copilot session with all of its tools
enabled. `"enabled": false` skips a server. In the default `interactions` mode every tool call is approved without asking.

### HTTP / SSE server

```json
"mcp": {
  "my-tools": {
    "type": "http",
    "url": "http://localhost:8002/mcp"
  }
}
```

### Authenticated remote servers (custom headers)

Many hosted MCP servers (Linear, Notion, remote GitHub MCP, etc.) require auth headers. Add a `headers` map to any `http` or `sse` server. Header values support `${ENV_VAR}` substitution so **secrets never live in `config.json`** — reference an environment variable and supply the value at runtime:

```json
"mcp": {
  "linear": {
    "type": "http",
    "url": "https://mcp.linear.app/mcp",
    "headers": {
      "Authorization": "Bearer ${LINEAR_API_KEY}"
    }
  },
  "notion": {
    "type": "sse",
    "url": "https://mcp.notion.com/sse",
    "headers": {
      "X-Api-Key": "${NOTION_TOKEN}"
    }
  }
}
```

Run with the secrets in the environment:

```bash
LINEAR_API_KEY=lin_xxx NOTION_TOKEN=ntn_yyy ./agents/my-agent/start.sh start
```

Unresolved tokens (no matching env var) are left as-is so misconfigurations stay visible rather than silently sending an empty header.

### stdio server (child process)

```json
"mcp": {
  "filesystem": {
    "type": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "$WORKSPACE_DIR"],
    "env": {
      "SOME_API_KEY": "${SOME_API_KEY}"
    }
  }
}
```

Both `args` and `env` values support env-var substitution — use `${VAR}` (recommended, works mid-string) or bare `$VAR`. This keeps tokens out of committed config while letting the spawned server receive them.

Substitution applies to stdio `args` and `env` and to http/sse `headers` only, not to `url` or `command`. To set a URL from the environment use `MCP_<NAME>_URL` (see [Environment Variables](#environment-variables)).

## Workspace, Instructions and Skills

The `workspace` block names the folder the agent works in, gives it base instructions and gives it skills. The block is the same for every wrapper.

```json
{
  "workspace": {
    "directory": "./project",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": ["skills/pdf", "skills/docx"] }
    ]
  }
}
```

| Setting | Meaning |
|---|---|
| `directory` | The folder the agent works in. It has to exist. `WORKSPACE_DIR` and `--workspace` override it |
| `instructions` | The path of a markdown file, or `{ "text": "..." }` |
| `skills` | A list. A string is a local skill folder, or a folder with skill folders in it. An object is skills from a Git repository: `git`, and optionally `ref` (tag, branch or commit) and `path` |

Paths start from the folder of the config file. `"workspace": "./shared/workspace.json"` reads the block from a file of its own.

The guide [Workspace, instructions and skills](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md) describes what is common to all wrappers: Git sources, updates, private repositories and errors. This section describes what is specific to Copilot. [`agents/filesystem-assistant/`](agents/filesystem-assistant/) is an example with instructions, a skill and a helper script.

### What Copilot gets

| From the block | How Copilot gets it |
|---|---|
| `directory` | Working directory of the Copilot runtime and of every session |
| `instructions` | Part of the system message, after `copilot.systemPrompt`. With `systemPromptMode: "replace"` they are inside the persona text |
| `skills` | Skill folders of the session. The wrapper copies each skill completely into its own folder (`A2A_WRAPPER_HOME`) and names that copy to Copilot |

Nothing is written into the workspace.

### The project's own files

The block adds to the project in the folder. The project's files stay active and are never changed.

- **Instruction files.** In `append` mode Copilot loads the project's instruction files by itself. With `systemPromptMode: "replace"` Copilot leaves them out, so the wrapper adds the text of `.github/copilot-instructions.md`, `AGENTS.md` and `CLAUDE.md` in the workspace and, inside a Git repository, in the folders above it up to the root. The order is: `systemPrompt`, the project's files, your `instructions`.
- **Skills.** Skills in `.github/skills`, `.agents/skills` and `.claude/skills` of the same folders are given to the session next to yours.
- **Same name twice.** The same skill in both places is used once. If the project has a different skill with the name of one of yours, the server does not start. If that happens while the server runs, it logs a warning and keeps the skills it had.
- **Changes.** A new conversation, and `POST /context/build`, get the project's files and skills as they are at that moment.
- **Hooks.** Commands in the project's `.github/hooks` are not run.

Without the `workspace` block, sessions get the project's instruction files in `append` mode and none of its skills.

### Check at start

The wrapper asks Copilot which skills it loaded, without a model call. If one of yours is missing, the server does not start, and the message includes Copilot's reason. For example, Copilot refuses a `description` longer than 1024 characters. The log line `skills loaded` lists your skills and all others the session has. If Copilot cannot be asked, the server starts and logs a warning.

### Several agents in one folder

Agents can share a workspace folder at the same time, also agents of different wrappers. Each Copilot agent gets its own instructions and skills, and none of the others'. Skills that another wrapper put into `.agents/skills` for its agent are left out.

### Fetch skills ahead of time

```bash
a2a-copilot --config config.json --fetch-skills
```

This fetches and checks everything the block names, prints it and exits, without starting a server. The exit code is 1 when something is wrong. Use it while you build an image that starts without a network. The workspace folder does not have to exist yet.

### Limits

- Copilot asks for permission to run a script of a skill or to read one of its files, as for any other command or file. [`interactions`](#permissions-and-questions-interactions) decides the answer: the default approves, `ask` puts the request to the A2A client. The wrapper logs a warning when a skill has scripts and an `autoAnswer` rule declines shell commands.
- With `copilot.cliUrl`, the external Copilot server reads the skill folders itself. It has to run on the same machine, or see the folder `A2A_WRAPPER_HOME` under the same path. Instructions are sent as text and need no shared folder.
- With `systemPromptMode: "replace"`, only the three files named above are added, as they are written: `@file` imports in them are not followed, and `.github/instructions` is left out.

### The old `memory` block

`memory` is the old name for `instructions` and `skills`. It still works and adds nothing of the project. A missing file, or a skill that Copilot did not load, is only a warning with it.

Earlier versions copied the instructions and skills into the workspace. To Copilot, these copies are files of the project, and they are no longer updated. Delete them, also when you stay with `memory`, if you did not write them yourself:

- `.github/copilot-instructions.md`, if its text is that of your instructions file. Otherwise Copilot gets the text twice.
- The folder `.github/skills/<name>` of each configured skill, if it has no `.a2a-wrapper.json` in it. With `workspace`, the server does not start while the old copy differs from the configured skill.

### `agentCard.skills` and `workspace.skills`

`agentCard.skills` tells callers what the agent offers. It is part of the public agent card. `workspace.skills` is what the agent itself can use. It is not published.

## Calling Other A2A Agents

Expose remote A2A agents as MCP tools by declaring them under `subAgents` in your config. The wrapper spawns [`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) ([GitHub](https://github.com/shashikanth-gs/a2a-mcp-skillmap)) as a stdio MCP server and registers it under the reserved `a2a-subagents` key in the resolved `mcp` map. Each remote skill becomes a callable tool the Copilot LLM can dispatch like any other MCP tool.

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

The Copilot LLM sees `coding__<skillId>` and `research__<skillId>` tools (one per skill advertised in each sub-agent's card). Tokens may reference environment variables via `${VAR}` syntax — missing variables produce a startup warning and the auth block is omitted (the bridge calls without credentials).

When `subAgents` is absent or `agents` is empty, the wrapper skips every sub-agent code path with no side effects.

- `auth.mode` is `none`, `bearer` or `api_key` (`api_key` takes an optional `headerName`).
- The bridge is started as `npx -y a2a-mcp-skillmap@1.0.1` (the version is pinned in core), so the first start needs access to the npm registry.
- An invalid `subAgents` section stops startup. A sub-agent that cannot be reached at startup only logs a warning.
- Do not define your own MCP server named `a2a-subagents`.

See [`agents/multi-agent/`](agents/multi-agent/) for a working example.

## Event Transport (Observability)

Agents emit structured trace events for MCP tool calls, reasoning, and lifecycle. By default, these flow as sideband artifacts through the A2A protocol itself — orchestrators discover them via the `urn:x-a2a:trace:v1` extension on the agent card.

### Default (A2A sideband)

No config needed. Trace artifacts appear alongside response artifacts and can be filtered by the `urn:x-a2a:trace:v1` extension URI.

### HTTP collector

Route events to an external telemetry endpoint:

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

`"transport": "both"` publishes the A2A sideband artifacts and posts to the collector; both carry the same `eventId`.
`events.httpTimeout` (default 10000 ms) bounds each POST. `httpUrl` and `httpHeaders` values support `${VAR}`. The environment
variables `A2A_EVENTS_TRANSPORT` and `A2A_EVENTS_HTTP_URL` override the file.

### Events Copilot emits

Every event goes through the configured transport (A2A sideband by default, or your HTTP collector / custom transport). Each carries a unique `eventId` (UUID v4), `agentName`, `traceId` and an ISO 8601 `timestamp`.

| Event | When | `data` | A2A sideband artifact |
|---|---|---|---|
| `agent_started` | Once per task, right after the `working` status and the opening of the Copilot session | `{ "backend": "copilot" }` | `trace.lifecycle` (`state: "started"`) |
| `tool_call_start` / `tool_call_end` | Around each tool call the session's pre/post tool hooks report (MCP tools and Copilot's own tools) | `toolCallId`, `toolName`, sanitized `arguments` / `result`, `isError`, `durationMs` | `trace.mcp.start` / `trace.mcp` |
| `thinking` | Once per completed reasoning block (only with `copilot.streaming: true`) | `{ "content": "…" }` | `trace.thinking` |
| `context_window` | After each turn, when `trackUsage: true` | context-window snapshot | _none — transport only_ |
| `agent_finished` | Once, on success, **before** the `completed` status | `{ "backend": "copilot", "usage": <UsageTelemetryData> }` | `trace.lifecycle` (`state: "finished"`) |
| `agent_error` | Once, on failure, before the `failed` status | `{ "backend": "copilot", "message": "…", "usage": <UsageTelemetryData \| null> }` | `trace.lifecycle` (`state: "error"`) |

Exactly one of `agent_finished` / `agent_error` closes each `agent_started`. A canceled task closes with `agent_error` ("Task canceled"), an interrupted turn with `agent_error` ("Turn interrupted"). In tool events, values of keys such as `token`, `authorization`, `api_key`, `password` and `secret` are redacted and large payloads are truncated. `usage` is the same object that is sent as `metadata["x-usage"]` (see [LLM Usage and Cost Telemetry](#llm-usage-and-cost-telemetry)), so an HTTP collector can account for a worker's usage without intercepting the A2A exchange. In `agent_error`, `usage` is `null` when no LLM call had been made before the failure; tokens spent before a failure are otherwise reported.

An `agent_finished` event as it arrives at an HTTP collector:

```json
{
  "eventId": "6b0e3b0e-4c0a-4d7e-9c1a-2f6d5b1d3a77",
  "eventType": "agent_finished",
  "agentId": "…",
  "agentName": "Filesystem Assistant",
  "traceId": "…",
  "parentAgentId": null,
  "timestamp": "2026-11-19T10:00:00.000Z",
  "data": {
    "backend": "copilot",
    "usage": {
      "llmCalls": 2,
      "model": "gpt-4.1",
      "inputTokens": 130,
      "outputTokens": 70,
      "cacheReadTokens": 0,
      "cacheWriteTokens": 0,
      "reasoningTokens": 0,
      "durationMs": 400,
      "cost": null,
      "calls": [{ "model": "gpt-4.1", "inputTokens": 100, "...": "..." }]
    }
  }
}
```

Delivery notes:

- `cost` is the **provider-reported** sum. It is `null` when the provider reports none (it is never estimated), and `0` is a valid value.
- The per-call `trace.usage` artifact (`trackUsage: true`) is an A2A sideband artifact only. On an HTTP or custom transport, the same per-call records are in `agent_finished.data.usage.calls`.
- The terminal event is awaited so it reaches the collector before the task is reported finished, but for at most 2 seconds, so a slow or unreachable collector cannot stall tasks. HTTP delivery is best-effort: a failed POST is logged and not retried.
- With `events.enabled: false` nothing is emitted on any transport.

### Custom transport (programmatic)

For Kafka, Redis, or database sinks, use the programmatic API. See the [`@a2a-wrapper/core` README](https://www.npmjs.com/package/@a2a-wrapper/core) for full details.

## LLM Usage and Cost Telemetry

Every task execution tracks token counts, latency, model, and cost. Telemetry is delivered in three tiers:

| Tier | Always-on? | What you get |
|---|---|---|
| **Tier 1** | ✅ Always | `metadata["x-usage"]` on the final `completed` status event, and the same summary in the `agent_finished` event on every event transport (A2A sideband, HTTP, custom) |
| **Tier 2** | `trackUsage: true` | One `trace.usage` sideband artifact per LLM API call |
| **Tier 3** | `trackUsage: true` | One `context_window` event per context-window reading on the event transport (HTTP or custom; it has no A2A sideband artifact). The latest reading is in `x-usage.contextWindow` with or without `trackUsage` |

### Enabling

Add `trackUsage: true` to your `features` block:

```json
{
  "features": {
    "trackUsage": true
  }
}
```

### Tier 1 — Session summary (always-on)

Every successfully completed task includes a `UsageTelemetryData` object under `metadata["x-usage"]` on the final status event — regardless of `trackUsage`. This gives you per-task totals with zero config.

```jsonc
{
  "kind": "status-update",
  "final": true,
  "status": { "state": "completed", "timestamp": "..." },
  "metadata": {
    "x-usage": {
      "llmCalls": 1,
      "model": "gpt-5.4-mini",
      "inputTokens": 6226,
      "outputTokens": 34,
      "cacheReadTokens": 5632,
      "cacheWriteTokens": 0,
      "reasoningTokens": 27,
      "durationMs": 3140,
      "cost": 0.33,
      "calls": [{ "model": "gpt-5.4-mini", "inputTokens": 6226, ... }],
      "contextWindow": {
        "currentTokens": 6957,
        "tokenLimit": 272000,
        "conversationTokens": 85,
        "systemTokens": 194,
        "toolDefinitionsTokens": 6678,
        "messagesLength": 2
      }
    }
  }
}
```

`cost` is always present — `null` when no cost was reported by the provider, a finite number ≥ 0 otherwise (`0` is a valid Copilot-native quota value). It is never estimated.

When the HTTP (or a custom) [event transport](#event-transport-observability) is configured, the same object is sent as `data.usage` of the `agent_finished` event (and, for failed tasks, of `agent_error`), so a collector receives it without reading the A2A response. See [Events Copilot emits](#events-copilot-emits).

`contextWindow` is present when at least one `session.usage_info` event was received from the SDK, whether or not `trackUsage` is set. Absent (not `null`) otherwise.

The completed status also carries the same totals in core's own format under `metadata["urn:a2a-wrapper:usage:v1"]`. A task that had a message steered in can carry `x-usage` on a non-final `working` status; read it from the completed status.

### Tier 2 — Per-call trace artifacts (`trackUsage: true`)

When `trackUsage` is `true`, one `trace.usage` artifact is emitted per LLM API call, carrying the full `UsageCallRecord`:

```json
{
  "kind": "artifact-update",
  "artifact": {
    "name": "trace.usage",
    "parts": [{
      "kind": "data",
      "data": {
        "model": "gpt-5.4-mini",
        "inputTokens": 6226,
        "outputTokens": 34,
        "cacheReadTokens": 5632,
        "cacheWriteTokens": 0,
        "reasoningTokens": 27,
        "durationMs": 3140,
        "timeToFirstTokenMs": 2887,
        "cost": 0.33,
        "apiEndpoint": "/responses",
        "initiator": "user"
      }
    }]
  }
}
```

For tool-heavy tasks that make multiple LLM calls, you'll see one `trace.usage` artifact per call, giving you a complete per-call breakdown.

### Tier 3 — Context-window snapshots (`trackUsage: true`)

`x-usage.contextWindow` always reflects the most recent context-window snapshot from the SDK: token fill by category (conversation, system prompt, tool definitions) and the model's total context limit. When `trackUsage` is `true`, every reading is additionally emitted as a `context_window` event on the event transport, for live monitoring by an HTTP collector or custom transport.

### Field reference — `UsageTelemetryData`

| Field | Type | Description |
|---|---|---|
| `llmCalls` | `number` | Total number of LLM API calls in this task |
| `model` | `string \| null` | Model name from the last call; `null` if no calls |
| `inputTokens` | `number` | Sum of prompt tokens across all calls |
| `outputTokens` | `number` | Sum of completion tokens across all calls |
| `cacheReadTokens` | `number` | Sum of cache-hit tokens (prompt cache read) |
| `cacheWriteTokens` | `number` | Sum of cache-miss tokens (new cache entry) |
| `reasoningTokens` | `number` | Sum of internal reasoning tokens (o-series) |
| `durationMs` | `number` | Sum of call durations in milliseconds |
| `cost` | `number \| null` | Sum of provider-reported costs; `null` if none reported |
| `calls` | `UsageCallRecord[]` | Full per-call log in recording order |
| `contextWindow?` | `ContextWindowSnapshot` | Most recent context-window snapshot (optional) |

Field names align with [OpenTelemetry Generative AI Semantic Conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/) for downstream observability interoperability.

## OpenTelemetry

Optional and off by default. It is separate from the event transport above: the event transport and `x-usage` keep working
with or without it.

```json
{
  "otel": {
    "enabled": true,
    "serviceName": "my-copilot-agent",
    "exporter": { "endpoint": "http://127.0.0.1:4318" },
    "backend": { "copilot": {} }
  }
}
```

- `otel.enabled` with `otel.exporter.endpoint`: the CLI starts an OpenTelemetry SDK that exports the wrapper's own spans
  (one request span per task, `a2a.task.execute`) over OTLP HTTP (`http/protobuf` by default, `http/json` with
  `exporter.protocol`). The OpenTelemetry packages are **optional peers that are not installed with `a2a-copilot`**: install
  `@opentelemetry/api`, `@opentelemetry/sdk-node` and `@opentelemetry/exporter-trace-otlp-proto` next to it (versions in the
  [observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md)). Without them the server still starts and logs a hint.
- `otel.backend.copilot` (an object, may be empty when `exporter.endpoint` is set): passes the SDK's `telemetry` option to
  the Copilot runtime the wrapper spawns, so the runtime exports its own spans (model calls, tools) to the same endpoint,
  and links them under the wrapper's request span (`propagateTraceContext`, default on). Fields: `otlpEndpoint`,
  `exporterType`, `otlpProtocol`, `sourceName`, `captureContent`, `filePath`, `propagateTraceContext`. With
  `copilot.cliUrl` the runtime is not spawned by the wrapper, so configure its exporter on that process yourself.
- An inbound W3C `traceparent` (HTTP header or message metadata) is continued by default. On an endpoint without
  authentication consider `otel.propagation.inbound: "restart"` or `trustedPeers`.
- Environment overrides: `A2A_OTEL_SPAN_NAMING`, `A2A_OTEL_COMPAT`, `A2A_OTEL_INBOUND`, `A2A_OTEL_TRUSTED_PEERS`,
  `A2A_OTEL_UNTRUSTED`, `A2A_OTEL_CARRIERS`, `A2A_OTEL_SERVER_SPAN`, `A2A_OTEL_ENRICH_SERVER_SPAN`. Exporter headers:
  `otel.exporter.headers` or the standard `OTEL_EXPORTER_OTLP_HEADERS`.

All options, span attributes and the Phoenix / Langfuse notes are in the [observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md).

## Docker

Build from the repository root with `docker build -f a2a-copilot/Dockerfile -t a2a-copilot .`. Sign-in, volumes and options are in the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md).

## A2A Protocol

### Protocol Versions

Speaks **A2A v1.0 natively** and is **fully backward compatible with v0.3.x clients** — no configuration needed. Send `A2A-Version: 1.0` to discover the native v1.0 Agent Card. Send `A2A-Version: 0.3` or `0.3.0`—or omit the header for older clients—to receive the legacy card. JSON-RPC/REST handlers additionally auto-detect native and legacy method shapes. Both versions use the same endpoints below; see [Protocol Versions](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#protocol-versions) for the complete negotiation rules and optional Signed Agent Card support.

| Endpoint | Description |
|---|---|
| `GET /.well-known/agent-card.json` | Agent identity and capabilities (also served at the legacy paths `/.well-known/agent.json` and `/.well-known/agent-json`) |
| `POST /a2a/jsonrpc` | JSON-RPC: `message/send`, `message/stream`, `tasks/get`, `tasks/cancel`, ... (v0.3) / `SendMessage`, `SendStreamingMessage`, ... (v1.0) |
| `POST /a2a/rest/message:send` | v1 HTTP+JSON message send |
| `POST /a2a/rest/v1/message:send` | v0.3 HTTP+JSON message send |
| `GET /health` | Health check: `{ "status": "healthy", "agent": "<name>" }` |
| `POST /context/build` | **Experimental, for internal testing; do not expose outside.** Runs `copilot.contextPrompt` (or the `prompt` of the JSON body) in a separate Copilot session and returns the answer and the context file |
| `GET /context` | Read `copilot.contextFile` from the workspace as markdown (404 when it does not exist or no workspace is set) |

**No endpoint is authenticated.** `POST /context/build` is experimental and must not be exposed outside. Bind to `127.0.0.1` or put the server behind a gateway that authenticates callers; see the [security notes](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md).

Input and output are text: only the text parts of a message are sent to Copilot as the prompt (file and data parts are ignored), and the answer is one text artifact named `response`. There is no structured-output option.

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

Streaming uses SSE for real-time status updates and artifact chunks. Set `--stream-artifacts` for spec-correct chunk streaming or leave it unset (default) for buffered output compatible with the [A2A Inspector](https://github.com/a2aproject/a2a-inspector).

## External Copilot CLI

For debugging or sharing a single CLI instance across multiple agents:

```bash
# Start CLI in headless mode. It must speak the SDK protocol of this release
# (version 4, @microsoft/copilot-sdk 2.x), or the wrapper stops with a protocol version mismatch.
copilot --headless --port 4321

# Point the wrapper at it
a2a-copilot --config agents/example/config.json --cli-url localhost:4321
```

With `--cli-url` (`copilot.cliUrl`, `COPILOT_CLI_URL`) the wrapper does not start a runtime, so `GITHUB_TOKEN`, the runtime's working directory and `otel.backend.copilot` exporter settings are not applied to it: authenticate and configure that process yourself. Session options (model, MCP servers, system prompt, `workingDirectory`) are still sent per session.

`cliUrl` is `host:port`, a bare port, or either with `http://`. The connection is plain TCP, so `https://` is refused.

## Known Issues

### Node 22 ESM compatibility

Older versions of `vscode-jsonrpc` (a dependency of the Copilot SDK) lack an `exports` map in their `package.json`. Node 22's stricter ESM resolver rejects the `vscode-jsonrpc/node` subpath import, causing a startup crash.

A `postinstall` script is included that patches `vscode-jsonrpc/package.json` to add the missing `exports` field. It is idempotent and does nothing when the field already exists. `@microsoft/copilot-sdk` 2.0.8 depends on `vscode-jsonrpc` 10.0.0, which has an `exports` map, so with the current dependencies the script has nothing to patch. It only looks in this package's own `node_modules`.

If you see `ERR_MODULE_NOT_FOUND` referencing `vscode-jsonrpc/node`, run `npm install` again to re-apply the patch.

### Limitations

- No authentication on any endpoint, and no push notifications.
- Text in, text out: file and data parts of a message are not passed to Copilot, and there is no structured-output option.
- No built-in persistent store: from the CLI, conversations and tasks are forgotten on restart (see [What survives a restart](#what-survives-a-restart)).
- By default every permission request is approved (see [Permissions and questions](#permissions-and-questions-interactions)). Give the agent a workspace it may change.
- `cost` is whatever Copilot reports per call; it is never computed from token prices.

## Related Packages

This package is part of the [a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper) monorepo:

| Package | Description |
|---|---|
| [`@a2a-wrapper/core`](https://www.npmjs.com/package/@a2a-wrapper/core) | Shared infrastructure (logging, config, server, events, session, CLI) |
| [`a2a-opencode`](https://www.npmjs.com/package/a2a-opencode) | A2A wrapper for OpenCode |
| [`a2a-claude`](https://www.npmjs.com/package/a2a-claude) | A2A wrapper for Claude |
| [`a2a-codex`](https://www.npmjs.com/package/a2a-codex) | A2A wrapper for OpenAI Codex |
| [`a2a-antigravity`](https://www.npmjs.com/package/a2a-antigravity) | A2A wrapper for Google Antigravity |

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md) first.

## License

[MIT](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE) © Shashi Kanth
