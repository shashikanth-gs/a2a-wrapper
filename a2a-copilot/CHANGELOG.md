# Changelog

## 3.4.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

### Patch Changes

- Updated dependencies [1c6013b]
  - @a2a-wrapper/core@3.7.0

## 3.3.0

### Minor Changes

- 53634d0: `${VAR}` is filled in inside the `url` of an MCP server, as it already was in arguments, environment values and headers (#175). A tool that takes its key in its address (`https://mcp.example.com/mcp?apiKey=${API_KEY}`), or that is at another address in each environment (`${SERVER_URL}/mcp`), now works from a config that holds neither. In the query string the value is URL-encoded, also for a2a-antigravity, which filled it in as it was. When the variable is not set the text stays as it is (a2a-antigravity leaves the address out, as before).

### Patch Changes

- Updated dependencies [53634d0]
  - @a2a-wrapper/core@3.6.0

## 3.2.0

### Minor Changes

- 61f6abb: New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system message and skills are given to the session. Before, the skills of `memory` were never loaded, and its instructions were lost with `copilot.systemPromptMode: "replace"`. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. A copy of the instructions that an earlier version wrote to `.github/copilot-instructions.md` is no longer updated: delete it if you did not write it yourself.

### Patch Changes

- Updated dependencies [7767647]
- Updated dependencies [84f257d]
  - @a2a-wrapper/core@3.5.0

## 3.1.4

### Patch Changes

- fd2bc37: Security: commands in the workspace repository's `.github/hooks/*.json` no longer run. The Copilot runtime started them at the beginning of a session without a permission request, so `interactions.mode: "ask"` and `autoAnswer` rules did not apply to them. Repository hooks are now off in new sessions, resumed sessions and `/context/build`.

## 3.1.3

### Patch Changes

- 128285e: The config schema accepts the new core `agentCard.extensions` list (extra entries for the card's `capabilities.extensions`).
- Updated dependencies [128285e]
- Updated dependencies [564c86a]
  - @a2a-wrapper/core@3.4.0

## 3.1.2

### Patch Changes

- Updated dependencies [4159f34]
  - @a2a-wrapper/core@3.3.1

## 3.1.1

### Patch Changes

- Updated dependencies [6faa10f]
  - @a2a-wrapper/core@3.3.0

## 3.1.0

### Minor Changes

- e28fa74: Sub-agents now run a2a-mcp-skillmap 1.0.0 (was 0.2.1).

  - **Tool names follow your config.** Each agent's `name` is passed to the bridge, so its tools are named `{name}__{skillId}` as documented. Before, the bridge took the prefix from the agent card's own name, so an agent whose card name differed from `name` got differently named tools.
  - **`name` is limited to 32 characters** (letters, digits, hyphens and underscores), the bridge's own limit. A longer name now stops start-up with `invalid_name`.
  - **New `task_reply` tool.** When an agent pauses to ask for input (`input-required`), the result carries the question and a `requestId`, and the model answers with `task_reply` or declines with `task_cancel`. With a2a-codex the bridge's tools are pre-approved, `task_reply` included.
  - **Results changed shape.** The answer comes as text, followed by a small JSON block with the task id and state.
  - **Text-only skills get plain text.** A skill with no `inputSchema` that accepts text now receives the message as a text part instead of a data part `{ skillId, args }`. A sub-agent that read `skillId` to pick a skill should declare an `inputSchema` on its skills.

  See the [sub-agents guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/sub-agents.md).

### Patch Changes

- Updated dependencies [051b18e]
- Updated dependencies [e28fa74]
  - @a2a-wrapper/core@3.2.0

## 3.0.0

### Major Changes

- 81b280f: Move to `@microsoft/copilot-sdk` 2.0.8. `@github/copilot-sdk` is deprecated.

  Config files, flags, environment variables and stored Copilot sessions keep working. What changes:

  - An external Copilot CLI server (`copilot.cliUrl`) must speak SDK protocol 4: upgrade it together with the wrapper.
  - `cliUrl` accepts `host:port` or a port, optionally with `http://`; anything else is refused at start-up.
  - With `cliUrl`, `otel.backend.copilot` exporter settings are not passed on (they never reached that server); a warning says so.
  - The platform runtime package is now `@microsoft/copilot-sdk-<platform>`.
  - BYOK is sent as a named provider with Copilot's own models switched off. The config is unchanged.

  Fixed: with `interactions.mode: "ask"`, denying a permission request without feedback left the task `working` until
  `timeouts.prompt`. The model is now told of the denial and answers it.

  Fixed: a session created with a BYOK `copilot.provider` can be resumed after the provider is removed from the config.

### Minor Changes

- 3fb8dc4: `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): every permission request is
  approved, `ask_user` is not offered, nobody is ever asked. Explicit `autoAnswer` decline rules are honoured in this mode
  (the pre-tool hook then leaves the decision to the permission handler, as it now does in `auto` mode with rules too). Logs a warning and the effective access at start-up: use it only in a
  container or VM. The default (`auto`) behaves as before.
- 95c07be: An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
  `{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. The `risk` of an MCP call is always `medium`;
  `subject.detail.readOnly` carries what the backend says about the tool.

  **Behaviour change:** `autoAnswer` decline rules were silently ignored in `interactions.mode: "auto"` (the pre-tool hook approved
  every call before the rules could be consulted). They now deny: with rules the hook leaves the decision to the permission handler,
  core answers them, and what no rule answers is still approved. If core cannot evaluate a request while rules exist, the call is
  denied. Without rules nothing changes.

### Patch Changes

- Updated dependencies [3fb8dc4]
- Updated dependencies [95c07be]
  - @a2a-wrapper/core@3.1.0

## 2.0.0

### Major Changes

- 4a5869b: a2a-copilot is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81). Core owns everything A2A (task lifecycle, cancel ordering, queueing, input-required, the persisted context binding); the wrapper only drives the Copilot SDK. Observable A2A behaviour is unchanged (agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts, `x-usage`, usage telemetry, multi-turn by `contextId`, MCP servers, custom agents, sub-agents, config, CLI and env), proved by a golden test against the previous executor.

  ## Breaking

  - `CopilotExecutor` and `SessionManager` are removed from the public API (`a2a-copilot` and `a2a-copilot/copilot`), with no shim. `CopilotProvider` replaces them: it implements `ProviderExecutor` of `@a2a-wrapper/core` (`run`, `steer`, `abort`, `release`, `probeSession`, ...), not the SDK's `AgentExecutor`. Code that called `executor.execute(ctx, bus)` or `cancelTask` must go through the server (or core's `RunRegistry` / `CoreExecutor`).
  - `createA2AServer(config)` now takes `(config, { runStore?, eventTransport? })` and returns `{ provider, registry, ... }` (a `ProviderServerHandle`) instead of a handle whose `executor` was a `CopilotExecutor`; there is no `handle.executor` (see below).
  - The package no longer declares `@a2a-js/sdk` (core still lists it as a peer dependency).

  Small, additive differences in what a client sees: the redundant `submitted` status after the initial task snapshot is gone; the completed status also carries `urn:a2a-wrapper:usage:v1`; a failed status carries `code`; `agent_started` is published after the Copilot session opens; a task that had a message steered in can carry `x-usage` on a non-final `working` status (read `x-usage` from the completed status).

  ## New

  - **Steering**: a message to a running task with delivery `steer` is sent with Copilot's native `mode: "immediate"` and answered `inserted` or `queued`; `interrupt` aborts the turn (keeping Copilot's queue) and runs the message next; `cancel` flushes the queue.
  - **Resume across turns and restarts**: the Copilot session id is bound to the `contextId` (`run.bind`) and resumed with `resumeSession`; a session Copilot no longer has starts a fresh one. **A restart keeps conversations only with a durable run store** (`createA2AServer(config, { runStore })`); the default store is in memory, so nothing survives a restart until a durable store exists (#69).
  - **Permissions and questions through the A2A client**: the new `interactions` config section (`mode`, `timeoutMs`, `onTimeout`, `autoAnswer`; `--interactions`, `INTERACTIONS_MODE`). The default (`auto`) keeps today's behaviour: nobody is asked and every permission is approved. With `ask`, permission requests (and `ask_user` questions) arrive as `input-required` and the task resumes on the reply.
  - `timeouts.steerAck` and `session.idleTtl` (optional idle expiry, unset by default). `session.ttl` keeps its meaning: the maximum age of a context's session (a context is resumed only while its session is younger than `ttl`, however recently it was used).

  ## Breaking: no A2A SDK types in the public API (#112)

  - `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (the served card is byte-for-byte unchanged).
  - The server handle is core-typed (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`); `handle.executor` is no longer part of the type. SDK-typed objects are in `@a2a-wrapper/core/legacy`.
  - The build now removes `dist` first, so removed files can no longer be published.
  - The `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk` and `publishLastChunkMarker` re-exports are removed; import them from `@a2a-wrapper/core/legacy`.

### Minor Changes

- 0d58392: The pre-tool hook of a Copilot session (which approves a tool call itself when nobody could answer) now follows the interaction policy of the run runtime (`CoreRequest.interactionMode`) instead of the provider's own `interactions` config (#124). The two are the same in a normal deployment; the difference matters only for a program that builds the runtime with another policy. No other change.
- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

- 8a7e7d3: Default `model` is now `auto` everywhere: no wrapper pins a model name in code (#95).

  - Core: new `AUTO_MODEL`, `isAutoModel` and `normalizeModel`. Unset, empty, `auto` and `default` (any case) all mean "let the provider choose".
  - a2a-copilot: the default changes from `claude-sonnet-4.5` to `auto`, passed as the literal `auto`, which the Copilot runtime accepts (the old default is rejected by the runtime bundled with `@github/copilot-sdk` 1.0.34). Example configs no longer pin models. A custom BYOK provider still requires an explicit model.
  - a2a-codex: `auto` (the new default) picks the first model Codex lists for the logged-in account (`codex debug models`, then the `models_cache.json` fallback, then Codex's own default), so a stale model pinned in `~/.codex/config.toml` is no longer inherited. Explicit names still win.
  - a2a-claude, a2a-opencode, a2a-antigravity: `auto`/`default`/empty resolve to unset so the backend applies its own default.

- 8b1fa0d: Two start-up traps in every wrapper, now handled once in core (`commonEnvOverrides`, `agentCardOverride`):

  - **`HOSTNAME` is no longer taken as the bind address when it holds a machine or container name.** Docker sets `HOSTNAME` to the container id and many shells export the machine name, so a wrapper in a container tried to listen on that name instead of `server.hostname`. `HOSTNAME` is still honoured when its value is an IP address or `localhost` (so `HOSTNAME=127.0.0.1` keeps working). The new `BIND_HOST` variable sets the bind address without that ambiguity and wins over `HOSTNAME`. _Behaviour change: a `HOSTNAME` holding a DNS name you meant as the bind address is now ignored; use `BIND_HOST` or `--hostname`._
  - **`AGENT_NAME` without `AGENT_DESCRIPTION` (or the reverse) no longer replaces the other with an empty string.** The same for `--agent-name` / `--agent-description` in a2a-claude, a2a-codex and a2a-antigravity. Each sets only its own field.
  - A `PORT` that is not a number is ignored instead of becoming `NaN`.

- f58692c: A turn that reaches `timeouts.prompt` now **fails** the task in a2a-copilot and a2a-opencode (code `timeout`, message "Prompt timed out after N ms."), and the backend turn is stopped (`session.abort()` in Copilot, the session abort on the OpenCode server). Before, the task ended `completed` with the text received so far and the backend kept working. _Behaviour change._ a2a-claude and a2a-antigravity already failed such a task.

  - core: new `promptTimeoutFailure(timeoutMs)` and `PromptTimeoutError`, so every provider reports the timeout the same way. a2a-claude uses it (same message as before).
  - a2a-opencode: the polling fallback fails the same way when it runs out of time; the dead `300000` fallback and the schema text for `timeouts.prompt` now say the real default, `600000`.
  - Not changed: a timeout error raised by the Copilot SDK itself (a `session.error` whose message contains "timeout") still completes the task with a truncation note.

- f6efa31: feat(otel): opt-in Langfuse and Phoenix attribute sets (`otel.compat`)

  - New `otel.compat: ["langfuse", "openinference"]` (env `A2A_OTEL_COMPAT`, default none). Adds `langfuse.observation.type` and the OpenInference `openinference.span.kind`, `agent.name`, `graph.node.*` (parent edge only when a parent agent is known) to the request span, and the tool equivalents to mirrored tool spans, so Langfuse and Phoenix draw their agent views.
  - Standard attributes are never changed; with no compat selected the attribute set is identical to before.
  - Content (`input.value`/`output.value`) and `llm.token_count.*` are intentionally not added.
  - The JSON Schema of every wrapper gains `otel.compat`.

- dda8404: feat(events): event attribution, `events.transport: "both"`, and `${VAR}` in event settings

  - New `events.transport: "both"` sends each event to the A2A sideband and the HTTP collector with the same `eventId`; a failing collector never blocks the A2A copy.
  - `events.httpUrl` and `events.httpHeaders` values support `${VAR}` substitution (unset variable: left as written, warned once, value never logged). New env overrides `A2A_EVENTS_TRANSPORT` and `A2A_EVENTS_HTTP_URL`.
  - Every event now carries the orchestrator's `propagatedMetadata` (bounded to 64 keys / 8 KB, key charset `[A-Za-z0-9_.-]`, secret-looking keys redacted).
  - A2A trace artifacts gain `eventId`, `parentAgentId`, `otelTraceId`, `otelSpanId` in metadata and `event_id`, `parent_agent_id`, `propagated_metadata` in data.
  - The JSON Schema of every wrapper accepts `events.transport: "both"`.

- 079ce38: feat(otel): join the caller's distributed trace (design: `docs/design/distributed-tracing.md`)

  - `a2a.task.execute` now continues the W3C `traceparent` / `tracestate` sent by the caller (HTTP header for JSON-RPC and REST, message metadata as fallback), with strict validation.
  - Behaviour change: the request span is now `SpanKind.SERVER`. When `@opentelemetry/instrumentation-http` is active the span nests under the HTTP SERVER span as `INTERNAL` instead (`otel.span.server: "auto"`), so there are no duplicate SERVER spans.
  - New config: `otel.propagation.{inbound,trustedPeers,untrusted,carriers}`, `otel.span.{server,enrichServerSpan}`, `otel.exporter.headers`, `server.trustProxy`; env overrides `A2A_OTEL_INBOUND`, `A2A_OTEL_TRUSTED_PEERS`, `A2A_OTEL_UNTRUSTED`, `A2A_OTEL_CARRIERS`, `A2A_OTEL_SERVER_SPAN`, `A2A_OTEL_ENRICH_SERVER_SPAN`.
  - Trust: `trustedPeers` limits who may supply trace context; the caller address is set by the server from the socket (a client `x-a2a-peer` header is overwritten). Untrusted callers get `restart` (new trace plus span link) or `ignore`.
  - Request spans record `a2a.propagation.policy` and `a2a.propagation.source`.
  - Event-transport events and A2A artifact data carry `otelTraceId` / `otelSpanId`.
  - The JSON Schema of every wrapper gains the new `otel` and `server` fields.

- a2bfdd2: feat(otel): Phase 3 backend passthrough (Hook F)

  - Core helpers: Copilot telemetry/onGetTraceContext, Claude OTel env + TRACEPARENT, Codex otel overrides
  - `withSpan` activates real OTel context so parent-link works
  - Shared `otel.exporter` endpoint inheritance
  - Wire Copilot / Claude / Codex; OpenCode/Antigravity documented

- a2bfdd2: feat(otel): Phoenix demo, package identity attrs, usage flags

  - Replace Jaeger compose requirement with Arize Phoenix (`phoenix serve`, optional Docker)
  - CLI bootstrap defaults to `http/protobuf` via `@opentelemetry/exporter-trace-otlp-proto` (Phoenix rejects JSON)
  - Stamp `a2a.wrapper.core.version`, `a2a.wrapper.sdk`, `a2a.wrapper.sdk.version` on task spans
  - Wire all wrapper servers with package name/version
  - `otel.taskUsageRollup` (default true) + `otel.annotateUsageCalls` (default false; Claude/Codex per-call events)
  - Smoke scripts: `examples/otel-stack/smoke-export.mjs`

- 55b2f9d: feat(otel): opt-in OpenTelemetry GenAI span names (`otel.spanNaming`)

  - New `otel.spanNaming: "legacy" | "semconv"` (env `A2A_OTEL_SPAN_NAMING`, default `legacy`). `semconv` names the request span `invoke_agent {agent}` and mirrored tool spans `execute_tool {tool}`; the default is unchanged.
  - Only names change, attributes are identical in both modes, and `a2a.task.cancel` is never renamed.
  - The JSON Schema of every wrapper gains `otel.spanNaming`.

### Patch Changes

- dc4be8a: chore(deps): upgrade `@a2a-js/sdk` to ^1.3.0

  - Bumps the SDK range (dependency and peer range in core) from ^1.0.0 to ^1.3.0
  - core: the SDK now routes v0.3 JSON-RPC requests by an exact `A2A-Version: 0.3` header; `createA2AServer` normalizes `0.3.x` values (e.g. `0.3.0`) to `0.3` so legacy clients keep working

- ba063f9: Fix: `cancelTask` now aborts the running Copilot backend turn (#66). Previously it only published `canceled` and the session kept running until its TTL, wasting tokens and letting the old turn interleave with the next message in the same context.

  - Calls `session.abort()` (bounded to 5s); if the abort fails or times out the session is discarded so the next message starts clean.
  - Cancelling an unknown, finished or already-completing task is a silent no-op; a cancel racing completion yields exactly one terminal state.
  - Events from the aborted turn are dropped, never published after `canceled`, and a canceled run reports `agent_error` ("Task canceled") through the event transport.
  - The non-streaming prompt timeout timer is now cleared when the prompt settles.

- 838c207: Fix: usage and lifecycle events now reach the configured event transport (#56). Previously, with `events.transport: "http"` (or a custom transport), a collector received `tool_call_*` events but no lifecycle events and no usage, because Copilot published usage only on the A2A event bus (`trace.usage`, `metadata["x-usage"]`).

  - New `agent_started` event once per task, and exactly one terminal `agent_finished` or `agent_error` event.
  - `agent_finished` carries `data.usage`, the same `UsageTelemetryData` summary that is sent as `x-usage` (totals plus the per-call `calls` log). `cost` is the provider-reported sum and stays `null` when none is reported; it is never estimated.
  - `agent_error` carries the failure message and `data.usage` (`null` when no LLM call had been made), so tokens spent before a failure are still accounted for.
  - The terminal event is awaited so it reaches the collector before the task is reported finished, capped at 2 seconds so a slow or unreachable collector cannot stall tasks.
  - With the default A2A transport, clients now also see `trace.lifecycle` sideband artifacts (`state: started` / `finished` / `error`) from Copilot, as they already do from Claude, Codex and Antigravity. `trace.usage` and `x-usage` are unchanged.
  - README documents the events Copilot emits and the HTTP payload shape.

- 8586c01: Chore: upgrade `@github/copilot-sdk` from `^1.0.0` (1.0.5) to `^1.0.34`. No wrapper code changes were needed: the default stdio connection to the bundled runtime, `RuntimeConnection.forUri`, `approveAll` and the `createSession` / `sendAndWait` / `abort` surface are source- and behaviour-compatible. The SDK now ships its bundled runtime via platform optional dependencies (`@github/copilot-sdk-<platform>`).
- b4fc20a: The config schema and `--help` no longer promise what is not done. Settings that are accepted but not applied say so in the schema (`session.titlePrefix` outside OpenCode, Codex `timeouts.prompt`, Claude MCP `startupTimeoutSec` / `toolTimeoutSec` / `enabledTools` / `disabledTools`), `agentCard.protocolVersion` carries no default, Antigravity `timeouts.*` and `responseSchema` are described, `a2a-claude --help` lists the `default` permission mode, `a2a-opencode --help` says what `--no-auto-approve` does, and the `a2a-copilot --help` examples use a current model name. No behaviour changes.
- f4f0931: A steered message that is refused because its turn ended can no longer run unseen. If Copilot has already started it, or starts it after the turn is gone, that run is aborted (the watch is on the session, not the turn), and what it still produces is kept out of the next message on the context. A steer whose delivery report arrives in the same moment as the idle that ends the turn is refused like any other steer that outlived its turn; it was answered `queued` and its answer was lost.
- 47341f5: An error that merely contains the word "permission" (a file the agent may not read, a denied tool) is no longer reported as "GITHUB_TOKEN not set". Only the Copilot SDK's missing-permission-handler start-up error gets that hint; other errors keep their own text with code `backend`.
- d5c25e4: Races around the end of a Copilot turn. The idle of a timed-out, aborted run no longer completes the next message on the context with an empty answer. When the prompt times out while Copilot holds a steered message, the queue is emptied before the abort and the held message does not start, so no partial answer is published for a failed task. A `steer` whose turn ends (or times out) while it waits for Copilot's delivery report is answered `rejected` (`no-active-turn`) instead of `queued` with a handle nobody settles, which left the task `working` for ever. With `copilot.streaming: false`, only the wrapper's own timer is a prompt timeout (an error that merely mentions "timeout" keeps its text and code `backend`), and that timer is now paused while a permission or question waits, as it already was in streaming mode.
- 81e7f0a: Packages ship what their manifests list. Every published package now carries the MIT `LICENSE` file: the manifests listed it but the tarballs did not have it, so `prepack` copies the repository's one LICENSE in and `postpack` removes the copy. `a2a-copilot`, `a2a-claude`, `a2a-codex` and `a2a-opencode` ship `server.sh`, which the shipped `agents/*/start.sh` scripts execute. Core takes `SimpleSpanProcessor` from `@opentelemetry/sdk-node` itself and declares `@opentelemetry/sdk-trace-base` as an optional peer for the fallback, so OpenTelemetry start-up no longer depends on an undeclared package being hoisted.
- a2bfdd2: feat(otel): BYOK cookout + shared mock-ollama; wire CLI OTel bootstrap

  - examples/mock-ollama/ — reusable fake Ollama (OpenAI + Anthropic) for any cookout
  - examples/otel-stack/cookout-byok.mjs layers Phoenix/OTel on that stub
  - Hand-rolled wrapper CLIs now call bootstrapOtelSdkFromConfig / shutdownOtelSdk
  - CLI bootstrap uses SimpleSpanProcessor for reliable short-lived export

- a2bfdd2: fix(otel): per-wrapper OTel schema — common at top, backend knobs only for that package

  OpenCode no longer advertises `otel.backend.codex` (and peers). Shared flags stay
  on `otel.*`; only `otel.backend.<this-wrapper>` appears in each agent schema.

- a2bfdd2: feat(otel): Phase 2 usage mapping + shared execution observability

  - Hook E: `applyUsageSummaryToActiveSpan` with anti-dupe policy — `a2a.task.usage.*` rollup always; `gen_ai.usage.*` only when backend OTel is off
  - Hook B: `createExecutionObservability` adopted by all wrappers
  - Hook C: `annotateSessionOnTaskSpan`; W3C `injectW3cTraceHeaders` for outbound calls
  - Docs: usage double-count rules in `docs/observability.md`

- Updated dependencies [dc4be8a]
- Updated dependencies [4787965]
- Updated dependencies [340a8ec]
- Updated dependencies [23d46bf]
- Updated dependencies [0d58392]
- Updated dependencies [27defb6]
- Updated dependencies [d5e560b]
- Updated dependencies [ac774d3]
- Updated dependencies [18622db]
- Updated dependencies [bb576d3]
- Updated dependencies [4a5869b]
- Updated dependencies [2df2406]
- Updated dependencies [ba063f9]
- Updated dependencies [8a7e7d3]
- Updated dependencies [90d6a1e]
- Updated dependencies [b4fc20a]
- Updated dependencies [8b1fa0d]
- Updated dependencies [1242389]
- Updated dependencies [81e7f0a]
- Updated dependencies [f58692c]
- Updated dependencies [a2a2847]
- Updated dependencies [a2bfdd2]
- Updated dependencies [f6efa31]
- Updated dependencies [a2bfdd2]
- Updated dependencies [dda8404]
- Updated dependencies [079ce38]
- Updated dependencies [a2bfdd2]
- Updated dependencies [a2bfdd2]
- Updated dependencies [a2bfdd2]
- Updated dependencies [a2bfdd2]
- Updated dependencies [a2bfdd2]
- Updated dependencies [a2bfdd2]
- Updated dependencies [55b2f9d]
- Updated dependencies [8df577b]
- Updated dependencies [98d2027]
  - @a2a-wrapper/core@3.0.0

## 1.8.2

### Patch Changes

- 4e2bd82: No code changes. A prior release run published every package's exact
  target version under the `canary` npm dist-tag instead of `latest` (the
  `canary` job's snapshot step no-ops when there are no pending changesets,
  which was the case immediately after that Version Packages PR merged —
  see the canary-job fix in a preceding commit). Since npm never allows
  republishing an already-used version string, the only way to get a
  `latest`-tagged release out is a fresh patch bump.
- Updated dependencies [4e2bd82]
  - @a2a-wrapper/core@2.1.1

## 1.8.1

### Minor Changes

- d6c2701: Add native A2A protocol v1.0 support, built on `@a2a-js/sdk@1.0.0`, while preserving full backward compatibility with A2A v0.3.x clients.

  **`@a2a-wrapper/core` (breaking):**

  - `buildAgentCard()` now produces the native v1.0 `AgentCard` shape (`supportedInterfaces[]` instead of `url`/`additionalInterfaces`/`protocolVersion`; `capabilities.extendedAgentCard` instead of `supportsAuthenticatedExtendedCard`; `stateTransitionHistory` removed). Callers reading the old v0.3 fields directly off the return value must update — the server itself still serves a fully v0.3-shaped card to legacy clients (see below).
  - `createA2AServer()`'s JSON-RPC/REST transports and the `/.well-known/agent-card.json` route now negotiate protocol version per-request via the `A2A-Version` header: `1.0`/absent-with-recent-header gets the native v1.0 card and wire shapes, while `0.3`/no-header-at-all (matching the SDK's own default) gets a fully v0.3-shaped card and JSON-RPC/REST translation via `@a2a-js/sdk`'s `compat/v0_3` layer.
  - `ServerOptions.protocolVersion` default changed from `"0.3"` to `"1.0"`.
  - New `ServerOptions.onListening` hook and `ServerOptions.agentCardSigning` option (Signed Agent Cards, RFC 7515 JWS, opt-in via `AgentCardConfig.signing` or the programmatic option).
  - New `extractUserText(message)` export centralizing inbound `Part` parsing for the v1.0 proto-oneof `Part` shape.
  - `TaskState` is now re-exported as a value (real numeric enum in v1.0, was a string-literal type in v0.3).
  - `@a2a-js/sdk` peer/dev dependency bumped to `^1.0.0`.

  **Wrapper packages (`a2a-claude`, `a2a-codex`, `a2a-copilot`, `a2a-opencode`, `a2a-antigravity`):**

  - Each wrapper's `createA2AServer()` public API is unchanged, but is now a thin delegate to `@a2a-wrapper/core`'s `createA2AServer` instead of duplicating Express/SDK server wiring — restoring the "A2A protocol code lives only in core" design.
  - `a2a-copilot` and `a2a-opencode` no longer ship their own local `event-publisher.ts`; both now use `@a2a-wrapper/core`'s (v1.0-aware) event publisher.
  - `@a2a-js/sdk` dependency bumped to `^1.0.0` (previously an inconsistent mix of `^0.3.9`/`^0.3.13`).

### Patch Changes

- Updated dependencies [f3c7062]
- Updated dependencies [41e2d82]
- Updated dependencies [d6c2701]
  - @a2a-wrapper/core@2.1.0

## 1.7.0

### Minor Changes

- feat: add comprehensive LLM usage telemetry and tracking

### Patch Changes

- Updated dependencies
  - @a2a-wrapper/core@1.7.0

## 1.6.0 — 2026-06-03

### Added

- **Bring Your Own Model (BYOK)** — new `copilot.provider` config block lets you point the wrapper at any OpenAI-compatible endpoint instead of GitHub Copilot. Supports Ollama (local), OpenAI, Anthropic, Azure OpenAI, Azure AI Foundry, vLLM, LiteLLM, and any OpenAI-compatible API. The same `COPILOT_PROVIDER_*` env vars the `gh copilot` CLI uses are supported. No GitHub Copilot account required when using a custom provider.
- **New bundled example: `agents/ollama/`** — ready-to-run local agent backed by Ollama (verified with `qwen3.6`).
- **MCP custom headers** — `http` and `sse` MCP server configs now accept a `headers: Record<string, string>` map. Use for auth tokens and API keys against hosted MCP servers (Linear, Notion, remote GitHub MCP, etc.).
- **Env-var substitution extended** — `${ENV_VAR}` (explicit, recommended) and `$ENV_VAR` (bare, backward-compatible) substitution now applies to stdio `args`, stdio `env` values, and http/sse `headers` values. Keeps secrets out of `config.json`.

### Fixed

- **BYOK models emitting tool calls as plain text** — when a BYOK provider is configured and the model outputs a raw `{"name":...,"arguments":...}` JSON blob instead of a proper response (common with small local models lacking native tool-calling support), the wrapper detects it and returns an actionable error message instead of leaking raw JSON to the caller.
- **Logger level propagation** — `level: "debug"` in config now correctly reaches all child loggers. Previously, child loggers captured the level at module-import time before config was loaded.

### Changed

- **`@github/copilot-sdk` upgraded `0.2.2 → 1.0.0`** — migrated to the `RuntimeConnection` factory API; `session.destroy()` renamed to `session.disconnect()`. SDK 1.0.0 bumped CLI dependency to `@github/copilot@1.0.59`.
- **`@github/copilot` CLI upgraded `1.0.39 → 1.0.59`** — includes the v1.0.56 BYOK provider fix (custom providers now work correctly in headless SDK sessions), plus 20 versions of improvements.
- Updated dependencies
  - @a2a-wrapper/core@1.6.0

## 1.5.0 — 2026-05-13

### Added

- **A2A Sub-Agents** — new `subAgents` config section lets the parent agent expose remote A2A agents as MCP tools to the Copilot LLM. The wrapper spawns [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap) as a stdio MCP server and registers it under the reserved `a2a-subagents` key. Each remote skill becomes a callable tool the LLM can dispatch like any other MCP tool. See `agents/multi-agent/` for an example.
- **Pinned skillmap version** — the synthesized MCP entry invokes `npx -y a2a-mcp-skillmap@<pinned>` rather than the unpinned package name, so a future skillmap release cannot silently change semantics.
- **JSON schema for `config.json`** — `schemas/agent-config.schema.json` generated from the TypeScript types via `npm run schema`. Drift-detection and schema validation tests ship in CI.

### Changed

- Updated dependencies
  - @a2a-wrapper/core@1.5.0

## 1.4.0

### Added

- **Memory Persistence** — agents can now declare `memory.instructions` and `memory.skills` in their config.json. At startup, the executor materializes these files into the workspace at `.github/copilot-instructions.md` and `.github/skills/<name>/`, making them available to the Copilot LLM across sessions. Skills include SKILL.md manifests and optional resource directories (scripts/, references/, assets/).
- **configDir injection** — the CLI now automatically derives and injects `configDir` from the config file path, enabling relative path resolution in memory configs.

### Changed

- Updated dependencies
  - @a2a-wrapper/core@1.4.0

## 1.3.0

### Added

- **Event Transport Integration** — executor and MCP hooks now route all trace events (tool calls, reasoning) through the new `@a2a-wrapper/core` event transport abstraction instead of calling `publishTraceArtifact` directly. Supports A2A sideband (default), HTTP collectors, and custom transports.
- **Agent card delegates to core** — `buildAgentCard()` now delegates to `@a2a-wrapper/core`'s shared implementation, eliminating duplicated card construction logic.
- **MCP hooks refactored** — `McpEvidenceHooks` now uses `AgentEventEmitter` instead of raw `ExecutionEventBus`. Emits separate `tool_call_start` and `tool_call_end` events for better observability granularity.

### Changed

- **Fix MCP tool permissions hang in headless environments** — added `approveAll` from `@github/copilot-sdk` to `SessionManager.getOrCreate()` and `CopilotExecutor.buildContext()`. Without this, the SDK prompts for human approval on every MCP tool call and hangs indefinitely in Docker, Kubernetes, and CI environments.
- **Default events config** — defaults now include `events: { enabled: true, transport: "a2a" }`.
- Updated dependencies
  - @a2a-wrapper/core@1.3.0

## 1.2.2

### Changed

- Upgrade @github/copilot-sdk from ^0.1.25 to ^0.2.0 (stable release). vscode-jsonrpc is no longer a transitive dependency, resolving the Node 22 ESM crash upstream.

## 1.2.1

### Changed

- Fix post-release bugs: Node 22 ESM resolution (postinstall patch for vscode-jsonrpc), auth error message clarity (GITHUB_TOKEN guidance), README corrections (message/\* method names, messageId in examples), and ResultManager race condition (publish task event before status-update in both executors).
- Updated dependencies
  - @a2a-wrapper/core@1.2.1

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.0] - 2026-04-02

### Changed

- Migrated to monorepo structure with npm workspaces, Turborepo, and Changesets
- Extracted shared infrastructure to `@a2a-wrapper/core` package (logging, config, events, server factory, session management, CLI scaffold)
- Now depends on `@a2a-wrapper/core` for all shared functionality
- Consolidated community docs (CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, LICENSE) to repository root
- Unified CI/CD with Turborepo-powered GitHub Actions workflows
- Switched test script to `vitest --run` for non-interactive CI execution

## [1.0.0] - 2025-02-23

### Added

- A2A v0.3.0 protocol implementation over Express HTTP server
- Agent Card served at `/.well-known/agent-card.json`
- JSON-RPC endpoint at `/a2a/jsonrpc` — `message/send`, `message/stream`, `tasks/get`, `tasks/cancel`
- REST endpoint at `/a2a/rest`
- GitHub Copilot SDK backend (`@github/copilot-sdk`) for LLM inference
- Real-time SSE streaming of status updates and artifact chunks
- Multi-turn conversation support via `contextId` → Copilot session mapping
- MCP tool server support — HTTP and stdio transports
- JSON config file with `$comment` annotations for easy customisation
- Environment variable and CLI argument overrides (priority: defaults ← JSON ← ENV ← CLI)
- `example` and `filesystem-assistant` bundled agent configurations
- Docker support with multi-stage build and corporate proxy CA injection
- `server.sh` lifecycle manager (start / stop / restart / status / logs / foreground)
- Health check endpoint at `/health`
- Context building endpoint at `/context/build`
- `--stream-artifacts` / `--no-stream-artifacts` flag for SSE vs. buffered output
- TypeScript public API exports for programmatic use

[Unreleased]: https://github.com/shashikanth-gs/a2a-wrapper/compare/copilot-v1.0.0...HEAD
[1.0.0]: https://github.com/shashikanth-gs/a2a-wrapper/releases/tag/copilot-v1.0.0
