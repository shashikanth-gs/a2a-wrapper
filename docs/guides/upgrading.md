# Release status and upgrading

## Where things stand

As of 5 December 2026, `main` holds a major release of every package that is **not yet published as stable**. The release pull request ([#45](https://github.com/shashikanth-gs/a2a-wrapper/pull/45)) is open. Until it is merged and approved, `npm install <package>` gives you the previous major.

| Package | Stable on npm (`latest`) | Next major (on npm as `canary`) |
|---|---|---|
| `@a2a-wrapper/core` | 2.1.1 | 3.0.0 |
| `a2a-copilot` | 1.8.2 | 2.0.0 |
| `a2a-claude` | 0.4.1 | 1.0.0 |
| `a2a-opencode` | 1.7.2 | 2.0.0 |
| `a2a-codex` | 1.7.2 | 2.0.0 |
| `a2a-antigravity` | 0.2.2 | 1.0.0 |

The "next major" numbers are what the pending changesets produce; they become final when the release is published. The npm badges on the [front page](../../README.md#pick-a-provider) always show the live values.

```bash
npm install a2a-claude            # stable
npm install a2a-claude@canary     # a snapshot of main, version 1.0.0-canary-<timestamp>
```

A canary is published after a merge to `main` passes CI while changesets are pending. It is a snapshot for trying things out: it gets no fixes of its own and is not covered by the [security policy](../../SECURITY.md).

**The documentation in this repository describes `main`.** Where a page or section needs the next major, it says so.

## What is only in the next major

- Messages to a running task: `queue`, `steer`, `interrupt` ([guide](running-tasks.md))
- Permission prompts and questions through the A2A client: the `interactions` section (Copilot, Claude, OpenCode)
- Sessions bound to a `contextId` in a store, and the `runStore` / `taskStore` options ([guide](restarts-and-persistence.md))
- OpenTelemetry: the whole `otel` section and every `A2A_OTEL_*` variable ([guide](observability.md))
- `events.transport: "both"`, `${VAR}` in `events.*`, `A2A_EVENTS_*`
- `model: "auto"` as the default everywhere
- a2a-opencode: OpenCode 2.x servers, lifecycle events and usage
- a2a-claude: structured output (`claude.outputFormat`), `x-usage` on the task, an API error failing the task
- a2a-codex: thread resume, `x-usage`, working `subAgents`, MCP tool approval modes
- a2a-copilot: cancel that stops the Copilot turn, lifecycle events on the HTTP transport
- a2a-antigravity: resume by conversation id, SDK 0.1.24, working `subAgents`
- `@a2a-wrapper/core`: the provider contract (`ProviderExecutor`, `createProviderServer`, `RunRegistry`) and the `@a2a-wrapper/core/legacy` entry point

## Who has to change what

| You | Effort |
|---|---|
| Run a wrapper from the CLI with a config file | Usually nothing. Check [Config and CLI](#config-and-cli) |
| Wrote an A2A client that talks to a wrapper | Small. Check [What a client sees](#what-a-client-sees) |
| Embed a wrapper with `createA2AServer` | Some. Check [Embedding a wrapper](#embedding-a-wrapper) |
| Built your own wrapper or tooling on `@a2a-wrapper/core` | The most. Check [Using core as a library](#using-core-as-a-library) |

### Config and CLI

Config files, CLI flags and environment variables of the stable release keep working. What changes:

| Change | Affects | What to do |
|---|---|---|
| The default model is `auto` (unset, empty, `auto` and `default` all mean "let the backend choose") | All; visible in a2a-copilot (was `claude-sonnet-4.5`) and a2a-codex (was Codex's own configured default) | Set the model explicitly if you relied on the old default |
| `@github/copilot-sdk` `^1.0.34` needs Node `^20.19.0` or `>=22.12.0` | a2a-copilot | Use a current Node 20 or 22 |
| `google-antigravity` pinned to 0.1.24 (was 0.1.5). In that SDK `ASK_QUESTION` is no longer a default tool and `START_SUBAGENT` is now `INVOKE_SUBAGENT` | a2a-antigravity | Run `a2a-antigravity setup` again; update tool names in filters and policies |
| The bridge protocol is version 2 | a2a-antigravity with a custom `antigravity.bridgePath` | Update the custom bridge |
| With `antigravity.conversationId` set, every message opens its own SDK session on that conversation | a2a-antigravity | Also set `antigravity.saveDir` (a warning is logged without it) |
| MCP servers go to the Claude CLI in the initialize request, not on the command line | a2a-claude with `executablePathOverride` | Nothing: a custom executable stays on the command line |
| `session.ttl` keeps its meaning; `session.idleTtl` (and `session.maxAge` in a2a-opencode) are new and optional | All | Nothing |

### What a client sees

| Change | What to do |
|---|---|
| The extra `submitted` status after the initial task snapshot is gone | Do not wait for it |
| A failed status carries a machine-readable `code` (`auth`, `backend`, `rate_limit`, `timeout`, `unavailable`, `invalid_request`), and `retryable` for rate limits | Use it instead of parsing text |
| The final status also carries `urn:a2a-wrapper:usage:v1` next to `x-usage` | Nothing, or use the versioned key |
| `trace.lifecycle` artifacts (`started`, `finished`, `error`) now come from every wrapper | Filter `trace.*` artifacts out of what you show to people |
| **a2a-claude:** a backend API error (bad key, overloaded) fails the task. Before, the task completed with the error text as its answer | Handle `failed` |
| **a2a-claude:** cost in `x-usage` is the cost of the turn. The SDK reports a running total per session; the wrapper now reports the difference | Sum `x-usage` per task. Do not use `totalCostUsd` of the `agent_finished` sideband event as a per-task cost: it is still the session total |
| **a2a-codex:** a turn that Codex reports as failed fails the task. Before, the task completed with an empty answer | Handle `failed` |
| **a2a-codex:** the response artifact id is `response-<taskId>-<turn>`; `x-usage` is new and is what the task spent | Do not parse artifact ids |
| **a2a-opencode:** permission requests of sessions that do not belong to the task are no longer auto-answered | Nothing, unless you relied on it |
| **a2a-antigravity:** `canceled` is reported once (it was twice); a turn the backend cancels by itself fails the task | Nothing |
| **a2a-copilot:** `tasks/cancel` now stops the Copilot turn | Nothing |
| A v1.0 JSON-RPC client is selected by `A2A-Version: 1.0`; `0.3`, `0.3.0` and no header get v0.3 | Send the header from v1.0 clients |

A note on the Claude cost change, because it is easy to misread: the stable release (0.4.1) publishes no `x-usage` on the task at all, only the usage in the `agent_finished` sideband event. So for someone upgrading from stable, per-turn cost in `x-usage` is new, not changed. The running-total behaviour existed in earlier canaries.

### Embedding a wrapper

The same change in all five packages.

| Before | After |
|---|---|
| `createA2AServer(config)` | `createA2AServer(config, { runStore?, taskStore?, eventTransport? })`. The one-argument call still works |
| `handle.executor` | Not part of the type any more. The handle is `{ app, server, provider, registry, eventTransport, shutdown }` |
| `handle.executor.buildContext()` | `handle.provider.buildContext()` (not in a2a-antigravity) |
| `executor.customTransport = t` | `createA2AServer(config, { eventTransport: t })` |
| `CopilotExecutor`, `ClaudeExecutor`, `OpenCodeExecutor`, `CodexExecutor`, `AntigravityExecutor`, and every `SessionManager` | Removed, with no shim. The replacements are `CopilotProvider`, `ClaudeProvider`, `OpenCodeProvider`, `CodexProvider`, `AntigravityProvider`, which implement core's `ProviderExecutor` |
| `executor.execute(ctx, bus)`, `executor.cancelTask(...)` | Go through the server's A2A endpoints, or `handle.registry` |
| `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk`, `publishLastChunkMarker` re-exported from a2a-copilot and a2a-opencode | Import from `@a2a-wrapper/core/legacy` |
| `PermissionHandler` (a2a-opencode), `promptStream` (a2a-claude), the `codex/prompt-builder` deep import (a2a-codex) | Removed. `extractUserText` is in `@a2a-wrapper/core/legacy` |
| `buildAgentCard` returns the SDK's `AgentCard` type | Returns core's own `AgentCard` type. The served card is unchanged |
| The wrappers depend on `@a2a-js/sdk` | They do not. Add it to your own dependencies if your code imports it |

Two things that are not obvious when embedding: `resolveConfig` does not set `configDir` (the CLI does, and relative `memory` paths depend on it), and the OpenTelemetry SDK is only started by the CLI. In your own program, start it yourself and call `setOtelTracer`.

### Using core as a library

Only core knows A2A and its SDK. The main entry point of `@a2a-wrapper/core` 3.0 exports no `@a2a-js/sdk` type.

| Before (2.x, from `@a2a-wrapper/core`) | After (3.0) |
|---|---|
| The SDK type re-exports `Message`, `Part`, `TaskState`, `TaskStatusUpdateEvent`, `TaskArtifactUpdateEvent`, `ExecutionEventBus`, `RequestContext` | `@a2a-wrapper/core/legacy`, or core's own `CoreMessage`, `CorePart`, `CoreTaskState` |
| `AgentCard` (the SDK type) | The main entry exports core's own plain `AgentCard`. The SDK-typed one is in `/legacy` |
| `createA2AServer`, `ServerOptions`, `ServerHandle`, `A2AExecutor`, `createCli`, `CliOptions` | `@a2a-wrapper/core/legacy`. New code implements `ProviderExecutor` and calls `createProviderServer` |
| `publishTask`, `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk`, `publishLastChunkMarker`, `publishTraceArtifact`, `publishThoughtArtifact`, `extractUserText`, `A2ATransport`, `resolveTransport` | `@a2a-wrapper/core/legacy`. In a provider, use `RunObservability`, `createResponseStream`, `corePartsText` |
| `buildAgentCard` and `AgentCardSigningOptions` typed with the SDK | Core-typed: `protectedHeader.alg` is required, `privateKey` is `CryptoKey`, `KeyObject` or `JsonWebKey` |
| Peer `@a2a-js/sdk` `^1.0.0` | `^1.3.0` |

Everything in `/legacy` behaves as before and is deprecated. Changing the import path is enough to keep 2.x code compiling. All 23 names that left the main entry point are in `/legacy`; nothing was dropped. The complete table is in the [core README](../../packages/core/README.md#breaking-changes-no-sdk-types-in-the-public-api).

## How these notes were checked

Each row was compared with the source on `main` and with the stable sources at the release commit (`bdcf538`): exports, signatures, defaults and the code paths named. Three client-visible items were taken from the changesets and the wrappers' recorded-scenario tests without tracing the code: the removed `submitted` status, the Antigravity SDK's own tool renames, and the changed `createdAt` on a rebind in core.

## For the maintainer: when the release is published

Update the version table and the first paragraph on this page, the [Release status](../../README.md#release-status) section and the daggers on the front page and in [Choose a provider](../getting-started/choose-a-provider.md), and the "not in stable" notes in each wrapper README.
