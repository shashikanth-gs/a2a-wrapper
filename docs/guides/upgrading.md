# Upgrading

Every package had a major release together, and minor releases followed. This page is for people coming from the versions before them.

| Package | From | First release of the new major | Current |
|---|---|---|---|
| `@a2a-wrapper/core` | 2.1.x | 3.0.0 | 3.1.0 |
| `a2a-copilot` | 1.8.x | 2.0.0 | 3.0.0 (a second major, see [a2a-copilot 3.0](#a2a-copilot-30-copilot-sdk-2)) |
| `a2a-opencode` | 1.7.x | 2.0.0 | 2.1.0 |
| `a2a-codex` | 1.7.x | 2.0.0 | 2.1.0 |
| `a2a-claude` | 0.4.x | 1.0.0 | 1.1.0 |
| `a2a-antigravity` | 0.2.x | 1.0.0 | 1.1.0 |

Only `@a2a-wrapper/core` goes from 2.x to 3.x. `a2a-copilot`, `a2a-opencode` and `a2a-codex` go from 1.x to 2.0, `a2a-claude` from 0.4 to 1.0 and `a2a-antigravity` from 0.2 to 1.0; a2a-copilot then went on to 3.0. Those five native wrapper releases depend on core 3.1.0. The npm badges on the [front page](../../README.md#pick-a-provider) show the current patch versions. What the releases after the majors changed is in [Since the majors](#since-the-majors-core-31-and-the-wrapper-minors).

```bash
npm install a2a-claude@latest
```

Each package's `CHANGELOG.md` has the complete list of changes. This page is the summary by what you have to do.

> **Upgrading to core 3.3 or later** (every wrapper release from 17 December 2026): a request that arrives over loopback with a `Host` header the server does not know is refused, as protection against DNS rebinding. Only a reverse proxy or tunnel **on the same machine** that forwards a public hostname needs a change: add the name to `server.allowedHosts`. Details in the [advisory](https://github.com/shashikanth-gs/a2a-wrapper/security/advisories/GHSA-769j-pv6g-7q52).
>
> `a2a-acp` is a new package and has nothing to upgrade from. Start with its [README](../../a2a-acp/README.md).

## What is new

- One `workspace` block for the agent's folder, base instructions and skills, for every wrapper and the ACP bridge. It replaces `memory` ([guide](workspace-and-skills.md#from-memory-to-workspace)). An unchanged `memory` block goes on working and now reaches the agent in every wrapper. Delete the copies of your instructions that earlier versions left in the workspace: `CLAUDE.md`, `AGENTS.md` or `.github/copilot-instructions.md`, if you did not write them yourself. If the project has its own text there, get that back from its repository instead
- Messages to a running task: `queue`, `steer`, `interrupt` ([guide](running-tasks.md))
- Permission prompts and questions through the A2A client: the `interactions` section (Copilot, Claude, OpenCode; Antigravity from 1.1.0). `interactions.mode: "allow-all"` (all five, from core 3.1 and the wrapper minors) is the opposite: nobody is ever asked
- Sessions bound to a `contextId` in a store, and the `runStore` / `taskStore` options ([guide](restarts-and-persistence.md))
- OpenTelemetry: the whole `otel` section and every `A2A_OTEL_*` variable ([guide](observability.md))
- `events.transport: "both"`, `${VAR}` in `events.*`, `A2A_EVENTS_*`
- `model: "auto"` as the default everywhere
- a2a-opencode 2.0: OpenCode 2.x servers, lifecycle events and usage
- a2a-claude 1.0: structured output (`claude.outputFormat`), `x-usage` on the task, an API error failing the task
- a2a-codex 2.0: thread resume, `x-usage`, working `subAgents`, MCP tool approval modes
- a2a-copilot 2.0: cancel that stops the Copilot turn, lifecycle events on the HTTP transport
- a2a-antigravity 1.0: resume by conversation id, SDK 0.1.24, working `subAgents`
- `@a2a-wrapper/core` 3.0: the provider contract (`ProviderExecutor`, `createProviderServer`, `RunRegistry`) and the `@a2a-wrapper/core/legacy` entry point

## Who has to change what

| You | Effort |
|---|---|
| Run a wrapper from the CLI with a config file | Usually nothing. Check [Config and CLI](#config-and-cli) |
| Wrote an A2A client that talks to a wrapper | Small. Check [What a client sees](#what-a-client-sees) |
| Embed a wrapper with `createA2AServer` | Some. Check [Embedding a wrapper](#embedding-a-wrapper) |
| Built your own wrapper or tooling on `@a2a-wrapper/core` | The most. Check [Using core as a library](#using-core-as-a-library) |

### Config and CLI

Config files, CLI flags and environment variables of the previous versions keep working. What changes:

| Change | Affects | What to do |
|---|---|---|
| The default model is `auto` (unset, empty, `auto` and `default` all mean "let the backend choose") | All; visible in a2a-copilot (was `claude-sonnet-4.5`) and a2a-codex (was Codex's own configured default) | Set the model explicitly if you relied on the old default |
| The Copilot SDK needs Node `^20.19.0` or `>=22.12.0` | a2a-copilot | Use a current Node 20 or 22 |
| `google-antigravity` pinned to 0.1.24 (was 0.1.5). In that SDK `ASK_QUESTION` is no longer a default tool and `START_SUBAGENT` is now `INVOKE_SUBAGENT` | a2a-antigravity | Run `a2a-antigravity setup` again; update tool names in filters and policies |
| The bridge protocol is version 2 in 1.0.0 and version 3 since 1.1.0 | a2a-antigravity with a custom `antigravity.bridgePath` (a custom `BridgeLike` also needs `answer()`) | Update the custom bridge to version 3 |
| With `antigravity.conversationId` set, every message opens its own SDK session on that conversation | a2a-antigravity | Also set `antigravity.saveDir` (a warning is logged without it) |
| MCP servers go to the Claude CLI in the initialize request, not on the command line | a2a-claude with `executablePathOverride` | Nothing: a custom executable stays on the command line |
| The `HOSTNAME` environment variable sets the bind address only when it holds an IP address or `localhost`. Before, any value was used, including the machine or container name that Docker and shells put there | All | Use the new `BIND_HOST` variable (or `server.hostname` / `--hostname`) if you set `HOSTNAME` to a DNS name to choose the bind address |
| `AGENT_NAME` and `AGENT_DESCRIPTION` (and `--agent-name` / `--agent-description`) each change only their own field. Before, setting one could blank the other | All | Nothing |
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
| **a2a-copilot, a2a-opencode:** a turn that reaches `timeouts.prompt` fails the task with code `timeout` and stops the backend turn. Before, the task completed with the text received so far | Handle `failed`; raise `timeouts.prompt` if your turns are long |
| A v1.0 JSON-RPC client is selected by `A2A-Version: 1.0`; `0.3`, `0.3.0` and no header get v0.3 | Send the header from v1.0 clients |

A note on the Claude cost change, because it is easy to misread: a2a-claude 0.4.1 published no `x-usage` on the task at all, only the usage in the `agent_finished` sideband event. So for someone upgrading from 0.4.x, per-turn cost in `x-usage` is new, not changed. The running-total behaviour existed only in canary builds of 1.0.0.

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

Two things that are not obvious when embedding: `resolveConfig` does not set `configDir` (the CLI does; relative paths in `memory`, and in a `workspace` block you build in code, start from it), and the OpenTelemetry SDK is only started by the CLI. In your own program, start it yourself and call `setOtelTracer`.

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

## a2a-copilot 3.0: Copilot SDK 2

`@github/copilot-sdk` is deprecated; a2a-copilot 3.0 uses `@microsoft/copilot-sdk` 2.x. Config files, flags, environment
variables and stored Copilot sessions keep working.

| Change | Affects | What to do |
|---|---|---|
| The runtime speaks SDK protocol 4 | `copilot.cliUrl` / `COPILOT_CLI_URL` | Upgrade the external Copilot CLI server together with the wrapper |
| `cliUrl` must be `host:port` or a port, optionally with `http://` | the same | Remove any path from the URL |
| The platform runtime package is `@microsoft/copilot-sdk-<platform>` | Offline mirrors and allow-lists | Add the new package names |
| With `cliUrl`, the `otel.backend.copilot` exporter settings are not passed on (they never reached that server); a warning says so | `copilot.cliUrl` with `otel` | Configure the exporter on the external server |
| BYOK (`copilot.provider`) is sent as a named provider, with Copilot's own models switched off for the session. The config is unchanged | BYOK users | Nothing |
| A denied permission request lets the model answer the denial. Before, a denial without feedback left the task `working` until `timeouts.prompt` | `interactions` with `mode: "ask"` | Nothing |
| A session created with a BYOK `copilot.provider` can be resumed after the provider is removed from the config | BYOK users | Nothing |
| `autoAnswer` **decline** rules now deny in `auto` mode too. Before, the pre-tool hook approved every call first and the rule was silently ignored | Configs that have `autoAnswer` rules with `mode: "auto"` | Check that no decline rule is there by accident. Without rules nothing changes |

## Since the majors: core 3.1 and the wrapper minors

Core 3.1.0 and a2a-claude 1.1.0, a2a-opencode 2.1.0, a2a-codex 2.1.0 and a2a-antigravity 1.1.0 (a2a-copilot 3.0.0 carries the same changes) are additive except where the table says otherwise. Defaults did not change: `interactions.mode` stays `auto`.

| Change | Affects | What to do |
|---|---|---|
| New `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): nobody is ever asked, everything is accepted. Logs a warning at start-up. Settings that contradict it are refused at start-up. See [`allow-all`](running-tasks.md#allow-all-no-permissions-at-all) and the [Security Guide](security.md#allow-all-no-permissions-at-all) | All five (a2a-codex gets an `interactions` section for it; `ask` there runs as `auto` with a warning) | Nothing, unless you want it. Use it only in a container or VM |
| `INTERACTIONS_MODE` and `--interactions` are parsed strictly: a typo such as `allow_all` is an error | All five | Fix a mistyped value that was ignored before |
| The permission subject of an MCP call carries `mcpServer` and `mcpTool` on every wrapper, and `autoAnswer` rules can `match` on them: `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }`. Both sides are compared after turning every character outside `A-Za-z0-9_-` into `_` | All that ask (the Codex schema accepts the fields for shared configs) | Prefer `mcpServer` to a provider-native `tool` name in rules |
| **An `autoAnswer` rule with an unknown `match` key, or a value that is not a string or a list of strings, is refused at start-up** with an error naming the rule. A typo such as `mcpserver` used to be an empty match, which matches everything | All five | Start the server once and fix what it names |
| One `risk` label per `action` on every wrapper (core's `ACTION_RISK`): read `low`; fetch and MCP `medium`; execute, edit, sub-agent, schedule `high` | a2a-antigravity: read tools (`view_file`, `list_directory`, `search_directory`, `find_file`) were `medium`, now `low`. The others already matched | Rules and client code that match `risk: "medium"` to catch Antigravity reads need `low` |
| Permission prompts and the model's questions can go to the A2A client (`interactions.mode: "ask"`, `--interactions ask`) | a2a-antigravity 1.1.0 | Nothing unless you want it. `auto` **with** `autoAnswer` rules does change behaviour: every call that could act is held for the rules, and what no rule answers is denied, even under `policies.mode: "allowAll"` |
| **`ask` mode is fail-closed.** In a2a-opencode 2.0.x (OpenCode 1.x and 2.x) MCP tool calls, web fetches and, on 2.x, sub-agent launches ran **without asking** in `ask` mode. They now stop the task at `input-required`. `POST /context/build` is refused with HTTP 403 in `ask` mode. A context bound to a session created without the new rules gets a new OpenCode session on its next message | a2a-opencode with `interactions.mode: "ask"` | Make sure your client or `autoAnswer` rules expect these requests. See [what asks](../../a2a-opencode/README.md#permissions-and-questions-interactions) |
| `@opencode/client` 2.3.2 to 2.4.5; the unused `swagger-ui-express` dependency is gone | a2a-opencode | Add `swagger-ui-express` yourself if your code got it through a2a-opencode |
| `@openai/codex-sdk` `^0.174.0` (Codex CLI 0.174.0). `approvalPolicy: "untrusted"` is no longer supported by Codex: **the server refuses to start with it**, and it is gone from the config type and schema. `on-failure` is honored by Codex as `on-request`; the wrapper keeps passing `never`. A directory removed from `codex.additionalDirectories` still stops being writable on resume. The wrapper sets `mcp_optional_startup_grace_ms = 0` when MCP servers are configured. `POST /context/build` passes `approvalPolicy: "never"` | a2a-codex | Change `approvalPolicy: "untrusted"` to another value. Details: [Upgrading to Codex 0.174](../../a2a-codex/README.md#upgrading-to-codex-0174) |
| `@anthropic-ai/claude-agent-sdk` 0.3.330 to 0.3.337 (Claude Code 2.1.337): on most current 1M-context models auto-compact now defaults near 400K tokens (rolling out), and the built-in sub-agent tool's `tool_call_end` no longer opens with the list of tools it called | a2a-claude | Nothing |
| The Python dependency tree is pinned in `requirements.txt` (`google-antigravity` stays 0.1.24), so `a2a-antigravity setup` and the Docker image install the same versions every time. On Intel macOS only, `cryptography` is held at 48.0.1 (the last release with a wheel there), which has known advisories | a2a-antigravity | Run `a2a-antigravity setup` again (or `pip install -r requirements.txt`) to get the pinned set |
| The v0.3 agent card names the REST interface `"HTTP+JSON"` in `additionalInterfaces` (it said `"REST"`). This is the name the v0.3 specification gives the binding, and the official SDK clients select the endpoint by it. The endpoint and the v1.0 card are unchanged | `@a2a-wrapper/core`, in the next patch release | Only a hand-written client that looks for the string `"REST"` in a v0.3 card: look for `"HTTP+JSON"` |
| Docker images: each wrapper has a `Dockerfile` (one build command), see [Docker](docker.md) | All five | Nothing |

## How these notes were checked

Each row was compared with the source of this release and with the sources of the previous release (commit `bdcf538`): exports, signatures, defaults and the code paths named. Three client-visible items were taken from the changesets and the wrappers' recorded-scenario tests without tracing the code: the removed `submitted` status, the Antigravity SDK's own tool renames, and the changed `createdAt` on a rebind in core. The sections [a2a-copilot 3.0](#a2a-copilot-30-copilot-sdk-2) and [Since the majors](#since-the-majors-core-31-and-the-wrapper-minors) were written from the packages' `CHANGELOG.md` entries and checked against the READMEs, config schemas and `--help` output of the released versions.
