# @a2a-wrapper/core

[![npm version](https://img.shields.io/npm/v/@a2a-wrapper/core.svg)](https://www.npmjs.com/package/@a2a-wrapper/core)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**, which exposes GitHub Copilot, Claude, OpenCode, Codex and Antigravity as A2A servers. [Architecture](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/concepts/architecture.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 2.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

Shared infrastructure core for [A2A protocol](https://a2a-protocol.org) wrapper projects. Provides logging, configuration loading, event publishing, agent card building, the A2A server, the run runtime and the provider contract, so each wrapper only needs to implement `ProviderExecutor` for its backend. All A2A protocol/spec-version-specific logic lives here and nowhere else in this monorepo — see [Protocol Versions](#protocol-versions).

<details>
<summary><strong>Table of Contents</strong></summary>

- [Installation](#installation)
- [Release Channels](#release-channels)
- [Quick Start](#quick-start)
- [Breaking changes: no SDK types in the public API](#breaking-changes-no-sdk-types-in-the-public-api)
- [Protocol Versions](#protocol-versions)
- [API Reference](#api-reference)
  - [Utils](#utils)
  - [Config](#config)
  - [Events](#events)
  - [Event Transport](#event-transport)
  - [Provider contract and run runtime](#provider-contract-and-run-runtime)
  - [Server](#server)
  - [Task store](#task-store)
  - [Session](#session)
  - [Executor](#executor-legacy)
  - [CLI](#cli)
  - [Workspace](#workspace)
  - [Sub-Agents](#sub-agents)
  - [OpenTelemetry](#opentelemetry)
  - [SDK types](#sdk-types)
- [Contributing](#contributing)
  - [Prerequisites](#prerequisites)
  - [Development](#development)
  - [Code Standards](#code-standards)
- [License](#license)

</details>

> Looking for a ready-made server? The servers built on this package are [a2a-copilot](../../a2a-copilot/), [a2a-claude](../../a2a-claude/), [a2a-opencode](../../a2a-opencode/), [a2a-codex](../../a2a-codex/), [a2a-antigravity](../../a2a-antigravity/) and the [a2a-acp](../../a2a-acp/) bridge for any local Agent Client Protocol agent.

## Installation

```bash
npm install @a2a-wrapper/core
```

Requires Node.js >= 20. The package is ESM only.

Peer dependencies (your wrapper project must install these): `@a2a-js/sdk` `^1.3.0`, `express` `^4.18.2`, `uuid` `^9.0.0`.

```bash
npm install @a2a-js/sdk express uuid
```

Optional peers, only for [OpenTelemetry](#opentelemetry): `@opentelemetry/api` (`>=1.0.0 <1.10.0`), and for the CLI bootstrap `@opentelemetry/sdk-node` plus `@opentelemetry/exporter-trace-otlp-proto` or `@opentelemetry/exporter-trace-otlp-http` (`>=0.50.0`).

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install @a2a-wrapper/core` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install @a2a-wrapper/core@canary` | Every merge to `main` that passes CI, while unreleased changesets are pending |

Canary builds publish automatically after each merge, versioned as the next release the pending changesets produce, plus a timestamp. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install @a2a-wrapper/core` always resolves to the latest stable release regardless of how many canaries have shipped since.

## Quick Start

A wrapper implements `ProviderExecutor` and lets core serve it. Core owns the A2A protocol and its SDK; the wrapper sees only core's types.

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
```typescript
import {
  createProviderServer,
  resolveConfig,
  type BaseAgentConfig,
  type CoreRequest,
  type CoreTaskRun,
  type ProviderExecutor,
} from "@a2a-wrapper/core";

type MyConfig = BaseAgentConfig<{ apiUrl: string }>;

class MyProvider implements ProviderExecutor {
  info() { return { id: "mine", displayName: "Mine", inputModes: ["text/plain"], outputModes: ["text/plain"] }; }
  async initialize() { /* connect to the backend */ }
  async run(request: CoreRequest, run: CoreTaskRun) { /* do the work, report it on `run` */ }
  async shutdown() { /* clean up */ }
}

const config = resolveConfig<MyConfig>(myDefaults, "agent.json");
const handle = await createProviderServer<MyConfig>(config, new MyProvider());
// handle: { app, server, provider, registry, eventTransport?, shutdown() }
```

## Breaking changes: no SDK types in the public API

Since 3.0.0 the main entry point (`@a2a-wrapper/core`) names no type of `@a2a-js/sdk`. Everything that did moved, with unchanged behaviour, to **`@a2a-wrapper/core/legacy`**, which is **deprecated**. 2.x has no `/legacy` entry point, no provider contract (`ProviderExecutor`, `createProviderServer`, `RunRegistry`, `RunStore`, `TaskStore`) and no OpenTelemetry support: all of that is new in 3.0.0. The `@a2a-js/sdk` peer range also moved from `^1.0.0` to `^1.3.0`.

| Before (from `@a2a-wrapper/core`) | After |
|---|---|
| SDK types `AgentCard`, `Message`, `Part`, `TaskState`, `TaskStatusUpdateEvent`, `TaskArtifactUpdateEvent`, `ExecutionEventBus`, `RequestContext` | `/legacy`. The main entry point has its own `AgentCard` type (plain data); use `CoreMessage`, `CorePart` and `CoreTaskState` for the rest |
| `createA2AServer`, `ServerOptions`, `ServerHandle`, `A2AExecutor`, `createCli`, `CliOptions` | `/legacy`, or implement `ProviderExecutor` and use `createProviderServer` |
| `ProviderServerHandle.executor` | no longer typed; the handle has `app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()` |
| `ProviderServerOptions.registerRoutes(app, executor)` | `registerRoutes(app)`; reach the provider through your own reference |
| `publish*` helpers, `extractUserText`, `A2ATransport`, `resolveTransport` | `/legacy` (`corePartsText` and `RunObservability` replace them for providers) |
| `TaskRunRegistry`, `DEFAULT_ABORT_TIMEOUT_MS`, `TaskRun`, `CancelHooks` | `/legacy` (`RunRegistry` replaces them). `CANCELED` is exported from both entry points |
| `CoreExecutor`, `RunEventBusManager`, `OrphanGuardTaskStore`, `contextForOwner`, `endTaskInStore`, `createBusPublisher`, `createStorePublisher`, `createStorePublisherFactory` | `/legacy` |
| `instrumentExecutor`, `createExecutionObservability`, `extractA2ATraceContext`, `collectInboundCarrier`, `peerOf`, `decideInbound` and their types | `/legacy` |
| the A2A <-> core adapter functions (`toA2A*`, `fromA2A*`, `toStatusUpdate`, `fromStatusUpdate`, `toArtifactUpdate`, `toInteractionStatusUpdate`, `toDeliveryAckMessage`, `callerFromContext`, `coreRequestFromContext`, `agentExtensionDeclarations`) | `/legacy` |
| `createTestServer` | `/legacy` |
| `createProviderTestServer` | unchanged, but the server has no `handler`, and `taskStore` is opaque. `/legacy` has the SDK-typed one |

Only the first, second and fifth rows (SDK types, `createA2AServer` and friends, the `publish*` helpers and transports) name symbols that 2.x exported. The other rows concern symbols that were only ever published in `canary` builds of 3.0.0.

`AgentCardSigningOptions` is now core's own type (`privateKey: CryptoKey | KeyObject | JsonWebKey`; `protectedHeader.alg` is required). `buildAgentCard` returns core's `AgentCard` (`/legacy` exports the same function typed with the SDK's `AgentCard`); the card served over HTTP is unchanged.

## Protocol Versions

The server (`createProviderServer`) speaks **A2A v1.0 natively** and is **fully backward compatible with v0.3.x clients out of the box** — there is nothing to configure. This is built on `@a2a-js/sdk@^1.3.0`'s own `compat/v0_3` translation layer, not a hand-rolled shim.

**How negotiation works**, per request:
- `buildAgentCard()` produces the native v1.0 `AgentCard` shape — `supportedInterfaces[]` (not the old `url`/`additionalInterfaces`/`protocolVersion` fields), with both `0.3` and `0.3.0` legacy aliases per transport binding. This preserves compatibility with the SDK's canonical `0.3` value and this project's historically advertised `0.3.0` value.
- `GET /.well-known/agent-card.json` reads the caller's `A2A-Version` request header: a value that starts with `0.3` (`0.3`, `0.3.0`), or no header at all, returns a fully v0.3-shaped legacy card (`url`, `additionalInterfaces`, `protocolVersion: "0.3.0"`), so old clients keep working unmodified; any other value (`1.0`) returns the native v1.0 card. The endpoint URLs in an unsigned card follow the request's `Host` and `X-Forwarded-Proto` headers, falling back to `server.advertiseHost` / `advertiseProtocol`.
- `POST /a2a/jsonrpc` and the HTTP+JSON routes below `/a2a/rest` accept their native v1.0 shapes and transparently translate v0.3 requests and responses. JSON-RPC uses legacy methods such as `message/send` and `message/stream` (selected by `A2A-Version: 0.3`; core folds `0.3.x` values into `0.3`); HTTP+JSON uses legacy routes such as `/a2a/rest/v1/message:send`. No separately configured v0.3 server is required.

**Endpoints** served by `createProviderServer` (and the legacy `createA2AServer`):

| Method and path | Purpose |
|---|---|
| `GET /.well-known/agent-card.json` | Agent card, negotiated as above. `GET /.well-known/agent.json` and `GET /.well-known/agent-json` serve the same card for older clients |
| `POST /a2a/jsonrpc` | JSON-RPC transport (v1.0 methods such as `SendMessage`, `GetTask`, `CancelTask`; v0.3 methods such as `message/send`, `tasks/get`, `tasks/cancel`) |
| `/a2a/rest/...` | HTTP+JSON transport: v1.0 routes such as `POST /a2a/rest/message:send`, `POST /a2a/rest/message:stream`, `GET /a2a/rest/tasks/{id}`, `POST /a2a/rest/tasks/{id}:cancel`; v0.3 routes under `/a2a/rest/v1/` |
| `GET /health` | `{ "status": "healthy", "agent": "<agentCard.name>" }` |

Every response carries an `A2A-Version` header. There is no authentication on any of these routes ([#68](https://github.com/shashikanth-gs/a2a-wrapper/issues/68)); see the [Security Guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md). Wrappers add their own routes (for example `/context`) through `registerRoutes`.

`AgentCardConfig.protocolVersion` and `stateTransitionHistory` are accepted in config files for backward compatibility but the card builder does not read them.

**Signed Agent Cards** (A2A v1.0, JWS per RFC 7515) are supported as an opt-in extra — pass `agentCardSigning` in the server options (or set `AgentCardConfig.signing` in your resolved config, reading the private key from an env-var-held JWK) and `AgentCard.signatures` gets populated automatically. `AgentCardConfig.signing` is `{ enabled, privateKeyJwkEnvVar, keyId, algorithm }`; the server refuses to start when signing is enabled and that environment variable is unset. A signed card always advertises `server.advertiseHost` / `advertiseProtocol` (never the request's `Host` header), and the v0.3-shaped legacy card is never signed. Unsigned cards (the default) have an empty `signatures` list.

**Card extensions.** `AgentCardConfig.extensions` is a list of `AgentCardExtensionConfig` (`{ uri, description, required? }`, `required` defaults to `false`). Each entry is appended to `capabilities.extensions` after the built-in trace extension, on both the v1.0 card and the legacy v0.3 card. A provider uses it to advertise a metadata key it honours, as a2a-claude does for `urn:a2a-wrapper:run-options:v1` when `features.runOptions` is on.

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
<!-- snippet-prelude: declare const config: Required<import("@a2a-wrapper/core").BaseAgentConfig<unknown>>; declare const provider: import("@a2a-wrapper/core").ProviderExecutor; -->
```typescript
import { createProviderServer } from "@a2a-wrapper/core";

// protocolVersion here is only the informational A2A-Version response
// header value — it does not gate which wire format is actually served;
// that's negotiated per-request as described above.
const handle = await createProviderServer(config, provider, {
  protocolVersion: "1.0", // default
});
```

## API Reference

Public symbols are exported from the package root (`@a2a-wrapper/core`). The deprecated SDK-typed ones are in `@a2a-wrapper/core/legacy` (needs the `@a2a-js/sdk` peer); tables below mark them **legacy**. Imports from internal module paths are not supported.

### Utils

| Export | Description |
|---|---|
| `createLogger(rootName)` | Factory that returns a new `Logger` instance with the given root name. |
| `Logger` | Structured logger with `debug`, `info`, `warn`, `error` methods and `child(name)` for hierarchical naming. |
| `LogLevel` | Enum — `DEBUG`, `INFO`, `WARN`, `ERROR`. |
| `createDeferred<T>()` | Returns a `Deferred<T>` with externally-resolvable `promise`, `resolve`, and `reject`. |
| `findProgram(command, { env, scripts })` | The path of a program that is named without one. On Windows it is looked up in the `PATH` only, and not in the current folder. |
| `sleep(ms)` | Returns a Promise that resolves after `ms` milliseconds. |
| `deepMerge(target, source)` | Recursively merges objects. Arrays are replaced, inputs are not mutated. |
| `substituteEnvTokens(args)` | Replaces `$VAR_NAME` and `${VAR_NAME}` tokens in a string array with matching env var values; an unset variable is left as written. |
| `substituteEnvTokensInString(value)`, `substituteEnvTokensInRecord(record)` | The same for one string, and for the values of a string record. |

### Config

| Export | Description |
|---|---|
| `BaseAgentConfig<TBackend>` | Generic config interface — required `agentCard`, `server`, `backend: TBackend`, `session`, `features`, `timeouts`, `logging`, `mcp`; optional `events`, `workspace`, `memory`, `subAgents`, `otel`, `configDir`. The shipped wrappers define their own config type with a named backend section (`copilot`, `claude`, ...) instead of `backend`. |
| `AgentCardConfig` | Agent card fields (`name`, `description`, `version`, `skills`, `defaultInputModes`, `defaultOutputModes`, `streaming`, `pushNotifications`, `provider`, `signing`). |
| `ServerConfig` | Server fields (`port`, `hostname`, `advertiseHost`, `advertiseProtocol`, `trustProxy`). `createProviderServer` falls back to port `3000`, bind address `0.0.0.0`, advertise host `localhost` and protocol `http`. |
| `SessionConfig` | Session fields (`titlePrefix`, `reuseByContext`, `ttl`, `cleanupInterval`). Core only defines the shape; each wrapper maps it onto the run runtime's `bindingTtlMs` / `bindingMaxAgeMs`. |
| `BaseFeatureFlags` | Shared feature flags (`streamArtifactChunks`, `trackUsage`). |
| `TimeoutConfig` | Timeout settings (`prompt`, `pollingInterval`, `healthCheck`). |
| `LoggingConfig` | Logging settings (`level`: `debug`, `info`, `warn` or `error`). |
| `InteractionsConfig` | The `interactions` config section: `mode` (`auto`, the default, `ask`, or `allow-all` since 3.1), `timeoutMs`, `authTimeoutMs`, `onTimeout` (`fail` or `deny`), `autoAnswer` rules (`match`: `kind`, `risk`, `tool`, `action`, and for MCP calls the provider-independent `mcpServer` and `mcpTool`; an unknown `match` key is refused at start-up). A wrapper passes it to the run runtime as `registry.interactionPolicy`. |
| `INTERACTION_MODES`, `parseInteractionMode`, `isAllowAll` | The three mode names, and the parser a wrapper uses for `--interactions` and `INTERACTIONS_MODE` (a typo such as `allow_all` is an error, not ignored). |
| `allowAllAnswer`, `ALLOW_ALL_WARNING`, `logAllowAll`, `assertNoAllowAllConflict`, `isApprovingRule`, `nonApprovingRuleConflicts` | Helpers for a wrapper's `allow-all` support: the answer core gives, the start-up warning and effective-access line, refusing a provider setting that contradicts the mode (naming both settings), and refusing an `autoAnswer` rule that is not an explicit approval where the backend cannot ask. |
| `ACTION_RISK`, `normalizeMcpName` | The one `risk` label per `action` (`read` low; `fetch` and `mcp` medium; `execute`, `edit`, `subagent`, `schedule` high), and the name normalisation (every character outside `A-Za-z0-9_-` becomes `_`) used on both sides when `mcpServer` / `mcpTool` of a rule and of a subject are compared. |
| `BaseMcpServerConfig` | Common MCP server config pattern (`type`, `enabled`). |
| `EventsConfig` | Event transport config — `enabled`, `transport`, `httpUrl`, `httpTimeout`, `httpHeaders`. |
| `SkillConfig` | Skill definition (id, name, description, tags, examples). |
| `loadConfigFile<T>(filePath)` | Reads and parses a JSON config file. Throws descriptive errors on failure. |
| `resolveConfig<T>(defaults, configFilePath?, envOverrides?, cliOverrides?)` | Merges config layers: defaults ← file ← env ← CLI (later layers win; objects merge deeply, arrays are replaced). It does not read the environment itself (the caller passes `envOverrides`) and does no `${VAR}` substitution. |
| `AUTO_MODEL`, `isAutoModel(value)`, `normalizeModel(value)` | The `auto` model setting: unset, empty, `auto` and `default` (any case) all mean "let the provider choose". `normalizeModel` returns `undefined` for those and the trimmed name otherwise. |

### Events

The `publish*` helpers and `extractUserText` are **legacy**. Providers on the run runtime use `corePartsText(parts)` (the text of a `CorePart` list), `RunObservability` and `createResponseStream` instead (see [Provider contract and run runtime](#provider-contract-and-run-runtime)).

| Export | Description |
|---|---|
| `publishTask(bus, taskId, contextId)` | Registers a bare `Task` with the A2A result manager before any status events. Call once at the start of `execute()` when no prior task record exists. |
| `publishStatus(bus, taskId, contextId, state, messageText?, final?)` | Publishes a `TaskStatusUpdateEvent`. |
| `publishFinalArtifact(bus, taskId, contextId, text, structuredData?)` | Publishes a complete artifact (`lastChunk: true`). |
| `publishStreamingChunk(bus, taskId, contextId, artifactId, chunkText)` | Publishes an appending artifact chunk. |
| `publishLastChunkMarker(bus, taskId, contextId, artifactId, fullText, structuredData?)` | Publishes the final streaming chunk. |
| `publishTraceArtifact(bus, taskId, contextId, traceKey, data)` | Publishes a structured `DataPart` trace artifact. |
| `publishThoughtArtifact(bus, taskId, contextId, traceKey, text)` | Publishes a `TextPart` trace artifact. |

### Event Transport

Pluggable transport layer for sideband observability events (MCP tool calls, agent reasoning, lifecycle). Decouples event emission from A2A protocol internals so you can route trace data to any backend.

| Export | Description |
|---|---|
| `A2ATransport` (**legacy**) | Default transport — publishes trace artifacts on the A2A `ExecutionEventBus`. Zero dependencies. |
| `HttpTransport` | POST events as JSON to a configurable HTTP endpoint. Supports custom headers for auth. |
| `AgentEventEmitter` | Per-execution emitter that stamps events with agent identity, trace context, UUID, and timestamp. |
| `resolveTransport(cfg, bus, taskId, contextId, custom?)` (**legacy**) | Resolve the correct transport for a single task execution. |
| `createTransport(cfg)` | Create a built-in transport from JSON config. |
| `wrapTransport(transport)` | Normalize a function or object into an `EventTransport`. |
| `EventTransport` | Interface — implement `send(event)` for custom transports. |
| `EventTransportFn` | Convenience type — a plain `async (event) => void` function. |
| `AgentEvent` | Structured event with `eventId`, `eventType`, `agentId`, `traceId`, `data`. |
| `EventType` | Union: `tool_call_start`, `tool_call_end`, `thinking`, `decision`, `agent_started`, `agent_finished`, `agent_error`, `context_window`, `rate_limit`, `background_tasks`. Only the types with a trace artifact also appear on the A2A sideband: `tool_call_start` → `trace.mcp.start`, `tool_call_end` → `trace.mcp`, `thinking` → `trace.thinking`, `decision` → `trace.decision`, the three `agent_*` types → `trace.lifecycle`, `background_tasks` → `trace.background_tasks`. `context_window` and `rate_limit` are observable on non-A2A transports only. |
| `TRACE_EXTENSION_URI` | Constant `"urn:x-a2a:trace:v1"` — declared in agent card capabilities and on trace artifacts. |
| `EventsConfig` | Config interface — `enabled`, `transport` (`"a2a"`, `"http"` or `"both"`), `httpUrl`, `httpTimeout` (default 10000 ms), `httpHeaders`. |
| `resolveEventsConfig(cfg, env?)`, `substituteEnv(value, where, env?)` | Apply the `A2A_EVENTS_*` overrides and the `${VAR}` substitution described below. |
| `sanitizePropagatedMetadata`, `MAX_PROPAGATED_KEYS`, `MAX_PROPAGATED_BYTES` | The bounds and redaction applied to `propagatedMetadata`. |

#### Built-in transports

| Transport | Config value | Description |
|---|---|---|
| A2A sideband | `"a2a"` (default) | Publishes trace artifacts on the `ExecutionEventBus`. Orchestrators discover them via the `urn:x-a2a:trace:v1` extension. |
| HTTP collector | `"http"` | POSTs each event as JSON to `httpUrl`. Supports `httpHeaders` for Bearer tokens / API keys. |
| Both | `"both"` | Sends every event to the A2A sideband **and** the HTTP collector. Both copies carry the same `eventId`, so consumers can de-duplicate. A failing collector never blocks the A2A copy. |

`httpUrl` and every `httpHeaders` value support `${VAR}` environment substitution (an unset variable is left as written and warned about once). `A2A_EVENTS_TRANSPORT` and `A2A_EVENTS_HTTP_URL` override the JSON values.

Every event carries `eventId`, `agentId`, `parentAgentId`, `otelTraceId` / `otelSpanId` (when tracing is on) and `propagatedMetadata` (the orchestrator's `propagated_metadata`, limited to 64 keys / 8 KB, keys `[A-Za-z0-9_.-]`, values of secret-looking keys such as `token` or `password` replaced by `[redacted]`). On the A2A sideband the same fields appear in the artifact data (`event_id`, `parent_agent_id`, `otel_trace_id`, `otel_span_id`, `propagated_metadata`) and the artifact metadata (`eventId`, `parentAgentId`, `otelTraceId`, `otelSpanId`).

#### JSON config

```json
{
  "events": {
    "enabled": true,
    "transport": "http",
    "httpUrl": "https://telemetry.example.com/events",
    "httpTimeout": 5000,
    "httpHeaders": {
      "Authorization": "Bearer ${TELEMETRY_TOKEN}"
    }
  }
}
```

#### Custom transport (programmatic API)

For Kafka, Redis, databases, or any custom sink — pass a transport function to `createProviderServer()` (and to your provider):

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
<!-- snippet-prelude: declare const config: Required<import("@a2a-wrapper/core").BaseAgentConfig<unknown>>; declare const provider: import("@a2a-wrapper/core").ProviderExecutor; declare const kafkaProducer: { send(record: object): Promise<void> }; -->
```typescript
import { createProviderServer } from "@a2a-wrapper/core";

const handle = await createProviderServer(config, provider, {
  eventTransport: async (event) => {
    await kafkaProducer.send({
      topic: "agent-traces",
      messages: [{ value: JSON.stringify(event) }],
    });
  },
});
```

Or implement the `EventTransport` interface for full control:

<!-- snippet-prelude: declare const db: { insert(table: string, row: object): Promise<void> }; -->
```typescript
import type { EventTransport, AgentEvent } from "@a2a-wrapper/core";

class MyTransport implements EventTransport {
  async send(event: AgentEvent): Promise<void> {
    await db.insert("events", {
      id: event.eventId,
      type: event.eventType,
      agent: event.agentId,
      trace: event.traceId,
      data: event.data,
      ts: event.timestamp,
    });
  }
}
```

#### Using the emitter with a bus (legacy)

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
<!-- snippet-prelude: declare const config: Required<import("@a2a-wrapper/core").BaseAgentConfig<unknown>>; declare const bus: import("@a2a-js/sdk/server").ExecutionEventBus; declare const taskId: string, contextId: string; declare const ctx: { contextId: string }; -->
```typescript
import { AgentEventEmitter } from "@a2a-wrapper/core";
import { resolveTransport } from "@a2a-wrapper/core/legacy";

// Inside your executor's execute() method:
const transport = resolveTransport(config.events, bus, taskId, contextId);
const emitter = new AgentEventEmitter({
  agentId: "my-agent",
  agentName: "My Agent",
  traceId: ctx.contextId,
  transport,
});

// Emit events — they flow through the resolved transport
await emitter.emit("tool_call_start", { toolName: "read_file", arguments: { path: "/data.json" } });
await emitter.emit("tool_call_end", { toolName: "read_file", result: "...", durationMs: 42 });
await emitter.emit("thinking", { content: "The data shows a spike in CPU usage..." });
```

### Provider contract and run runtime

| Export | Description |
|---|---|
| `ProviderExecutor` | What a wrapper implements: `info`, `initialize`, `run`, `shutdown`, and optionally `steer`, `abort`, `abortOrphan`, `reattach`, `release`, `probeSession`. Core behaves by what is implemented. |
| `CoreRequest`, `CoreTaskRun` | The turn a provider is given, and the handle it reports on (progress, artifacts, `ask`, `bind`, completion). |
| `RunRegistry` | The run runtime: cancel, queue / steer / interrupt, interactions, context bindings. `createProviderServer` builds it. |
| `RunStore`, `InMemoryRunStore` | Where run records and context bindings live. Only the in-memory store ships; a persistent one is [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69). |
| `TaskStore`, `InMemoryTaskStore` | Where A2A tasks live: see [Task store](#task-store). |
| `RunRegistryOptions.authorize` | One choke point for cancel, answer, steer and resume. Default allows all; the endpoints have no authentication ([#68](https://github.com/shashikanth-gs/a2a-wrapper/issues/68)). |
| `RunObservability`, `createResponseStream` | Per-turn sideband events, usage accounting (`x-usage` metadata, `X_USAGE_KEY`) and the `response` artifact, on a `CoreTaskRun`. |
| `createProviderTestServer` | Serve a provider through the real request handler, without HTTP, for tests. |

A message sent to a task that is already running carries a `delivery` intent in its metadata (`urn:a2a-wrapper:delivery:v1`): `queue` (the default: the next turn of the same task), `steer` (the provider's `steer` handler folds it into the running turn; without a handler core queues it) or `interrupt` (the running turn is aborted and the message is the next turn; without an `abort` handler core queues it). Core answers with what it did (`inserted`, `queued`, `interrupted` or `rejected`) under `urn:a2a-wrapper:delivery-result:v1`.

**Run options.** The message metadata key `urn:a2a-wrapper:run-options:v1` (`RUN_OPTIONS_META_KEY`) carries `{ model?, effort? }`, the model and reasoning effort a caller wants for the turn that message starts. Core parses it with `parseRunOptions` into `CoreRequest.runOptions` (`CoreRunOptions`) and validates nothing else: a value that is not an object is dropped, so are fields that are not non-empty strings (`model` and `effort` are trimmed) and fields core does not know, and when nothing valid is left `runOptions` is absent (an empty object reads the same as no key). Only the message that starts a turn counts: a queued message carries its own options for the turn it starts, and the options of a message steered into a running turn are ignored (one that core requeues runs as its own turn with its own options). Nothing carries over to the next turn. A `RunRegistryOptions.replay` implementer can recover the run options of a stored message with `parseRunOptions(record.message.meta)`. A provider that does not opt in ignores `runOptions`; one that does should also declare the key on the agent card with `agentCard.extensions` (below).

`run.ask(...)` is how a provider asks the caller something (a permission, a question, a form, an auth step). With the interaction policy `mode: "auto"` (the default) nobody is asked: the call answers `unavailable` unless an `autoAnswer` rule matches. With `mode: "ask"` the task goes to `input-required` (`auth-required` for auth) and the same `provider.run` continues when the reply arrives; an unanswered interaction expires after 10 minutes (auth: 30), and the task then fails (`onTimeout: "fail"`, the default) or goes on with a denial (`"deny"`). With `mode: "allow-all"` (3.1) nothing is ever presented: `autoAnswer` rules are evaluated first (an explicit `decline` still denies), a permission or confirm interaction no rule answers is answered `allow_once` by core, and anything that cannot be accepted (a question, a form, a sign-in) is `unavailable` with the code `policy-allow-all`.

The model is described in [the design doc](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/design/core-data-model.md).

### Server

| Export | Description |
|---|---|
| `buildAgentCard(config)` | Constructs the agent card (core's `AgentCard`) from `AgentCardConfig` + `ServerConfig`. |
| `createProviderServer<T>(config, provider, options?)` | Serves a `ProviderExecutor` (or a function that builds one from the config) on an Express app with the standard A2A routes, calls `provider.initialize()` and starts listening. Returns a `ProviderServerHandle`. |
| `ProviderServerOptions` | `protocolVersion`, `agentCardSigning`, `registerRoutes(app)`, `onListening`, `eventTransport`, `taskStore` (see [Task store](#task-store)), `wrapperName` / `wrapperVersion` (OpenTelemetry attributes), `sweepOnStart` (default `true`), run runtime options (`registry`: everything in `RunRegistryOptions` but `provider`). |
| `ProviderServerHandle` | `app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`. |
| `createA2AServer`, `ServerOptions`, `ServerHandle` (**legacy**) | The same server for an SDK-typed `A2AExecutor`. |

### Task store

A2A tasks (status, history, artifacts: what `tasks/get` and `tasks/list` read) are kept in memory by default and lost on
restart. Pass the `taskStore` option of `createProviderServer` (the native wrappers’ `createA2AServer` takes it too) to keep them
elsewhere. Core ships the interface and `InMemoryTaskStore`; there is no built-in persistent store and the CLI cannot
configure one ([#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69)).

<!-- snippet-prelude: import type { BaseAgentConfig, ProviderExecutor, RunStore } from "@a2a-wrapper/core"; type Store = import("@a2a-wrapper/core").TaskStore; declare const config: Required<BaseAgentConfig>; declare const provider: ProviderExecutor; declare const runStore: RunStore; declare const db: { upsertTask: Store["save"]; findTask: Store["load"]; queryTasks: Store["list"] }; -->
```ts
import { createProviderServer, type TaskStore } from "@a2a-wrapper/core";

const taskStore: TaskStore = {
  save: (record) => db.upsertTask(record), // insert or replace by (tenant, owner, id)
  load: (key) => db.findTask(key), // undefined when there is none
  list: (query) => db.queryTasks(query),
};

await createProviderServer(config, provider, { taskStore, registry: { store: runStore } });
```

What a store has to do:

- A `TaskRecord` is plain JSON: `tenant`, `owner`, `id` (together the key), `contextId`, `state`, `updatedAt` and `data`,
  an opaque object holding the whole task (binary file parts as base64). Return it as it was saved.
- `list` filters by equality on `tenant`, `owner`, `contextId`, `state`, and by `updatedAt > updatedAfter`; orders by
  `updatedAt` then `id`, both descending, comparing the strings byte by byte; applies the cursor, in SQL terms
  `(updatedAt, id) < (before.updatedAt, before.id)`, then `limit`. `total` counts the matches ignoring cursor and limit.
- Never return a record of another `tenant` or `owner`.
- Reject when it cannot do its job: the request fails and the server keeps running. Clients are told only
  `task store unavailable`; the cause goes to the server log with connection-string credentials masked (the masking is
  best effort, so keep secrets out of error messages). `RunStore` errors are treated the same way
  (`run store unavailable`). A call that has not answered after 30 seconds counts as failed for its
  request; it is not canceled. Later saves of that task still wait for it, so they cannot be overtaken: a save the store
  never settles holds back (and keeps in memory) the saves of that one task until restart. Set your own, shorter,
  timeouts in the driver.
- Compare `updatedAt` and `id` in binary order (`COLLATE "C"` in PostgreSQL, `BINARY` in SQLite and MySQL), not by a
  locale collation.
- Keep `data` as text, or as a JSON column that preserves it: PostgreSQL `jsonb` rejects the `\u0000` character in a
  string and reorders object keys (`json` or `text` do neither, though `json` still refuses `\u0000` on extraction).

Two things are not kept, by the A2A serialization itself (the SDK's in-memory default keeps both): a data part whose value
is `null` comes back without content, and properties that are not part of the protocol's `Task`, `Message`, `Part` or
`Artifact` are dropped (`metadata` is kept).

Core handles the rest: serialization, page tokens, history length, artifact omission, secret redaction before saving, and
handing the saves of one task to the store in order. That order holds within one process; the interface does not make a
store safe to share between several server instances. Check an implementation with the suites in
`src/__tests__/runtime/task-store-contract.ts` and `src/__tests__/a2a/task-store-adapter-contract.ts` (in the repository,
not in the published package).

**Unfinished tasks of an earlier process.** Work in flight does not survive a restart. A task the store holds as
unfinished and that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is
served, so a late reply (possibly to a secret question) is rejected and neither stored nor given to the provider. Pending
interactions that the provider can `reattach` are restored instead. `tasks/list` shows such a task as it was stored until
one of those requests, or the start-up sweep, ends it. Saving is refused if core cannot check a reply for secrets.

Once a secret question has gone unanswered (expired, canceled or withdrawn), a text message sent to that task while no
question is open is stored with its text removed, because it may be the late answer. A task that goes on after the expiry
(`onTimeout: "deny"`) still delivers such a message to the provider. Once this server has saved a task as finished it
drops later saves that would make it unfinished again (with your `taskStore`; remembered for the last 10000 tasks).

Pass a persistent run store (`registry.store`) together with a persistent task store: with it the start-up sweep ends
interrupted tasks at once, stops their backend runs (`abortOrphan`) and can reattach. Without it core logs a warning.

**One server process per store.** A task another instance is running looks unfinished and not run here, so it would be
ended. Sharing a task store or a run store between instances is not supported yet.

### Session

Providers on the run runtime do not need this class: context bindings in the `RunStore` do the job. No wrapper uses it any more.

| Export | Description |
|---|---|
| `BaseSessionManager<TSession>` | Abstract class managing contextId → session mapping with TTL cleanup and task tracking. Subclass and implement `getOrCreate(contextId)`. |
| `SessionEntry<TSession>` | Interface for session entries with `session` and `lastUsed` fields. |

### Executor (legacy)

| Export | Description |
|---|---|
| `A2AExecutor` | Interface contract for backend executors — `initialize()`, `shutdown()`, `execute()`, and optional `cancelTask()`, `getContextContent()`, `buildContext()`. |

### CLI

| Export | Description |
|---|---|
| `createCli<T>(options)` (**legacy**) | Main entry point for wrapper CLIs. Handles arg parsing, config resolution, server creation, and graceful shutdown. |
| `CliOptions<T>` (**legacy**) | Configuration for `createCli` — package name, version, defaults, usage, executor factory, arg definitions. |
| `parseCommonArgs<T>(argv, extraArgDefs?)` | Parses the common CLI flags (`--agent-json` / `--config` / `-c`, `--port` / `-p`, `--hostname`, `--advertise-host`, `--agent-name`, `--agent-description`, `--stream-artifacts` / `--no-stream-artifacts`, `--log-level`, `--help`, `--version`) into typed config overrides. |
| `CommonArgsResult<T>` | Result of `parseCommonArgs` — config path and partial overrides. |
| `isModelsCommand(argv?)`, `runModelsCommand(options)` | The `models [--json]` command every wrapper has. The wrapper gives a `ListModels` that asks its provider; the output, the time limit and the exit code are here. |
| `reportModels(options)`, `formatModels(catalog)` | The same without printing: the report as an object (it never throws), and the text for a person. |
| `NoModelsError(code, message)` | What a `ListModels` throws when it has no list. `code`: `unsupported`, `signed-out`, `empty`, `unreachable` or `failed`. |
| `ListModels`, `ModelCatalog`, `ListedModel`, `ModelsReport`, `ModelsCommandOptions`, `NoModelsCode` (types) | What goes in, and what `--json` prints. |

### Workspace

The `workspace` config block: the folder an agent works in, its base instructions and its skills, with one shape for every wrapper and the ACP bridge. What it means for an operator is in the [guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md). Core resolves the block and knows nothing about any agent. A wrapper hands the result to its agent and reports what the agent loaded.

| Export | Description |
|---|---|
| `applyWorkspaceBlock(fileConfig, configDir, { name, directoryKey })` | For a config loader: makes the paths of the block absolute and copies `directory` into the wrapper's own setting, so that its variable and flag still override it. |
| `prepareWorkspace(options)` | Reads the instructions, fetches Git skills, checks every skill and makes complete copies outside the workspace. `undefined` when the config has no block. Throws when something configured is missing. |
| `PreparedWorkspace`, `PreparedSkill` | The result: `directory`, `instructions`, `skills` (name, description, folder, source, `hasScripts`), `includeProject`, `stateDir`. |
| `assembleSkills(stateDir, name, skills, files)` | One folder with several skills, for an agent that takes a folder and not a list. |
| `placeSkills(prepared, { folder, agent })` | Puts the skills into the workspace, for an agent that only looks there. Safe for several agents in one folder. Call it at every start, also without skills. |
| `agentId(wrapper, config)` | The name of an agent for `placeSkills`. |
| `readProjectInstructions(dir, files)`, `joinInstructions(...texts)` | The project's own instruction files, for an agent that does not read them itself. |
| `findProjectSkills(prepared, folders)`, `besideConfigured(configured, project)` | The project's own skills, and those that go next to the configured ones. Throws when a different skill has the same name. |
| `confirmSkills(expected, report)` | Compares what the agent loaded with the config. Throws when a skill is missing. |
| `fetchSkills(options)` | What `--fetch-skills` prints. |

```json
{
  "workspace": {
    "directory": "./project",
    "instructions": "./instructions/base.md",
    "skills": ["./skills/code-review", { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }]
  }
}
```

In a provider's `initialize()`:

<!-- snippet-prelude: declare const config: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ directory?: string }>>; declare function startAgent(instructions?: string): Promise<import("@a2a-wrapper/core").LoadedSkill[]>; -->
```typescript
import { agentId, confirmSkills, placeSkills, prepareWorkspace } from "@a2a-wrapper/core";

const prepared = await prepareWorkspace({
  workspace: config.workspace,
  memory: config.memory,
  configDir: config.configDir,
  directory: config.backend.directory,
});
if (prepared) {
  await placeSkills(prepared, { folder: ".agents/skills", agent: agentId("my-wrapper", config) });
  const loaded = await startAgent(prepared.instructions);
  confirmSkills(prepared.skills.map((skill) => ({ skill })), { loaded });
}
```

`agentCard.skills` is something else: what the agent offers to its callers. Installed skills are not published there.

The functions of the older `memory` block (`materializeMemory`, `parseSkillManifest`, `formatSkillManifest`, `validateSkillManifest`, `resolveMemoryPath`, `WELL_KNOWN_PATHS`) are still exported for other wrappers. The wrappers in this repository no longer use them.

### Sub-Agents

Expose remote A2A agents as MCP tools to the parent agent's underlying LLM runtime by spawning [`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) ([GitHub](https://github.com/shashikanth-gs/a2a-mcp-skillmap)) as a stdio child process. The parent reads a `subAgents` array from its config, generates a bridge configuration for skillmap, and registers the bridge as an MCP server before the provider handles its first request.

See the [`a2a-mcp-skillmap` GitHub repo](https://github.com/shashikanth-gs/a2a-mcp-skillmap) for the bridge's own documentation — config schema, response modes, session continuity, sync budget, OpenTelemetry, and HTTP transport.

| Export | Description |
|---|---|
| `bootstrapSubAgents(input)` | Single entry point — runs validate → build → write → probe → synthesize and returns the canonical MCP descriptor. |
| `validateSubAgents(agents, reservedKeys)` | Fail-fast checks (name uniqueness, URL shape, reserved-key collision) plus env-var substitution on `auth.token`. |
| `buildBridgeConfig(source)` | Produce the JSON document `a2a-mcp-skillmap` consumes. |
| `resolveBridgeConfigPath(workspaceDir)` | Compute `<workspace>/.a2a/subagents-bridge.json` (or a tmpdir fallback). |
| `writeBridgeConfig(config, path)` | Write the bridge config with mode `0600`, creating intermediate directories. |
| `probeSubAgents(agents, timeoutMs)` | Parallel reachability probes, never throws — one `ProbeResult` per agent. |
| `buildSynthesizedMcpEntry(path)` | Produce the canonical, wrapper-agnostic `{ key, command, args, env? }` MCP descriptor. |
| `SubAgentsConfig` | Top-level config type — `{ agents: SubAgentConfig[]; options?: SubAgentsOptions }`. |
| `SubAgentsOptions` | Bridge-wide options — `responseMode` (`structured`, `compact`, `artifact` or `raw`), `probeTimeoutMs`, `syncBudgetMs` (sync budget passed to skillmap). |
| `SubAgentConfig` | One sub-agent — `{ name, agentCardUrl, endpointUrlOverride?, auth? }`. |
| `SubAgentAuthConfig` | Outbound auth — `none`, `bearer`, or `api_key` (with optional `headerName`). |
| `SynthesizedMcpDescriptor` | The wrapper-agnostic descriptor each wrapper translates to its own MCP entry shape. |
| `SUBAGENTS_MCP_KEY` | Reserved MCP map key — `"a2a-subagents"`. |
| `SKILLMAP_PACKAGE_VERSION` | Pinned `a2a-mcp-skillmap` version invoked via `npx`. Bumping it is a deliberate, reviewable change. |
| `SubAgentValidationError` | Thrown by `validateSubAgents` for every fail-fast case, with structured `details`. |

#### Config example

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
    ],
    "options": { "responseMode": "artifact", "probeTimeoutMs": 5000, "syncBudgetMs": 30000 }
  }
}
```

#### Pinned skillmap version

The MCP entry invokes `npx -y a2a-mcp-skillmap@<SKILLMAP_PACKAGE_VERSION>` — never the unpinned package name — so a future skillmap release cannot silently change semantics. Bumping the pin is reviewed in PR.

#### Wrapper integration

Each native wrapper provides an adapter that maps the canonical `SynthesizedMcpDescriptor` into its own MCP entry shape (`McpStdioServerConfig` for a2a-copilot, `McpLocalServerConfig` for a2a-opencode), then merges the result into the resolved `mcp` map under `descriptor.key`:

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
<!-- snippet-prelude: declare const config: Required<import("@a2a-wrapper/core").BaseAgentConfig<unknown>>; declare const workspaceDir: string; declare function toWrapperMcpEntry(descriptor: import("@a2a-wrapper/core").SynthesizedMcpDescriptor): NonNullable<import("@a2a-wrapper/core").BaseAgentConfig<unknown>["mcp"]>[string]; -->
```typescript
import { bootstrapSubAgents } from "@a2a-wrapper/core";

// In your provider's initialize():
if (config.subAgents?.agents?.length) {
  const result = await bootstrapSubAgents({
    subAgents: config.subAgents,
    workspaceDir,
    parentLogLevel: config.logging.level ?? "info",
    existingMcpKeys: new Set(Object.keys(config.mcp ?? {})),
  });
  config.mcp = {
    ...(config.mcp ?? {}),
    [result.descriptor.key]: toWrapperMcpEntry(result.descriptor),
  };
}
```

### OpenTelemetry

Optional distributed tracing (new in 3.0.0): one `a2a.task.execute` span per request and `a2a.task.cancel` per cancel. Core needs only the optional `@opentelemetry/api` peer to create spans; register a real SDK exporter in your host, or let the CLI bootstrap below do it. See the monorepo [Observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md).

Usage tokens: call `applyUsageSummaryToActiveSpan(summary)` after `LlmUsageAccumulator.summary()`. When a backend OTel exporter is configured, core sets only `a2a.task.usage.*` on the task span (not `gen_ai.usage.*`) so Tempo SUMs do not double-count with vendor LLM spans.

CLI bootstrap: with `otel.enabled` + `otel.exporter.endpoint`, `bootstrapOtelSdkFromConfig` (called by each native wrapper CLI and by the legacy `createCli`) dynamically loads `@opentelemetry/sdk-node` + `@opentelemetry/exporter-trace-otlp-proto` (default `http/protobuf`; `@opentelemetry/exporter-trace-otlp-http` when `otel.exporter.protocol` is `http/json`; optional peers). When they are not installed it warns once and continues without spans. Local Phoenix demo (no Docker): `examples/otel-stack`.

<!-- snippet-prelude: declare const myDefaults: Required<import("@a2a-wrapper/core").BaseAgentConfig<{ apiUrl: string }>>; -->
```ts
import { setOtelTracer, withSpan, getW3cTraceContext } from "@a2a-wrapper/core";
import { extractA2ATraceContext } from "@a2a-wrapper/core/legacy"; // takes the SDK's RequestContext
```

`createProviderServer` instruments the run automatically when `config.otel.enabled` is true **and** a tracer is registered (`setOtelTracer` or a global provider); the legacy `createA2AServer` does the same for an `A2AExecutor`.

### SDK types

The main entry point re-exports no `@a2a-js/sdk` type. They are in `@a2a-wrapper/core/legacy`: see [the migration table](#breaking-changes-no-sdk-types-in-the-public-api).

## Contributing

### Prerequisites

- Node.js ≥ 20 (CI runs Node.js 20 and 22 on Linux)
- npm

### Development

```bash
# Install dependencies (from the repository root: this is an npm workspace)
npm install

# The rest runs in packages/core
# Build
npm run build

# Run tests
npm test

# Type-check without emitting
npm run typecheck

# Clean build output
npm run clean
```

### Code Standards

- TypeScript with `strict: true`
- JSDoc on every exported symbol
- Property-based tests (fast-check) alongside unit tests (vitest)
- `CHANGELOG.md` is generated by [Changesets](https://github.com/changesets/changesets): add a changeset (`npx changeset` at the repository root) instead of editing it by hand. See [CONTRIBUTING.md](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md)

## License

MIT
