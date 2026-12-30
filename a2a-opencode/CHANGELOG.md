# Changelog

## 2.5.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

### Patch Changes

- Updated dependencies [1c6013b]
  - @a2a-wrapper/core@3.7.0

## 2.4.0

### Minor Changes

- 53634d0: `${VAR}` is filled in inside the `url` of an MCP server, as it already was in arguments, environment values and headers (#175). A tool that takes its key in its address (`https://mcp.example.com/mcp?apiKey=${API_KEY}`), or that is at another address in each environment (`${SERVER_URL}/mcp`), now works from a config that holds neither. In the query string the value is URL-encoded, also for a2a-antigravity, which filled it in as it was. When the variable is not set the text stays as it is (a2a-antigravity leaves the address out, as before).

### Patch Changes

- Updated dependencies [53634d0]
  - @a2a-wrapper/core@3.6.0

## 2.3.0

### Minor Changes

- b3cb222: New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go to each OpenCode session and skills into `.agents/skills`, which several agents can share. Before, the instructions of `memory` went to `.opencode/instructions.md`, which OpenCode does not read, or, with a model named after Claude or Codex, over the project's `CLAUDE.md` or `AGENTS.md`. Such a copy is no longer updated: delete it if you did not write it yourself. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. Agents that share a workspace each have their own instructions and skills, also different skills with the same name (#180). Its sessions leave out the skills of other agents in the workspace (`skill` rules; a 1.x server still lists them, but does not let the model use them).

### Patch Changes

- Updated dependencies [7767647]
- Updated dependencies [84f257d]
  - @a2a-wrapper/core@3.5.0

## 2.2.3

### Patch Changes

- 128285e: The config schema accepts the new core `agentCard.extensions` list (extra entries for the card's `capabilities.extensions`).
- Updated dependencies [128285e]
- Updated dependencies [564c86a]
  - @a2a-wrapper/core@3.4.0

## 2.2.2

### Patch Changes

- Updated dependencies [4159f34]
  - @a2a-wrapper/core@3.3.1

## 2.2.1

### Patch Changes

- Updated dependencies [6faa10f]
  - @a2a-wrapper/core@3.3.0

## 2.2.0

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

## 2.1.0

### Minor Changes

- 3fb8dc4: `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): `autoApprovePermissions` and
  `autoAnswerQuestions` are effectively on and new sessions get the allow-all ruleset, so nobody is ever asked. With `autoAnswer`
  rules, sessions get the ask ruleset and core answers each request (a decline denies, the rest is accepted). An explicit
  `autoApprovePermissions: false` or `autoAnswerQuestions: false` is refused at start-up. Logs a warning and the effective access
  at start-up: use it only in a container or VM. The default (`auto`) behaves as before.
- 95c07be: An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
  `{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core.

### Patch Changes

- ffa7da2: Security fix: with `interactions.mode: "ask"`, MCP tool calls, web fetches and (on OpenCode 2.x) sub-agent launches ran **without
  asking**. The session rules named permissions OpenCode never uses (`mcp`, `fetch`; `task` is `subagent` on 2.x), so the calls fell
  through to the agent default, which allows everything not listed. This affected OpenCode 1.x and 2.x. Shell commands and edits were not
  affected.

  Behaviour changes in `ask` mode (the default `auto` mode is unchanged):

  - New sessions fail closed: they start from `*: ask` and allow only `read` (`*.env` files still ask), `glob`, `grep`, `list`,
    `todowrite`/`todoread`, `lsp`, `skill` and `question`. Every MCP tool (also of servers only the OpenCode server knows), web fetch,
    search and sub-agent launch now stops the task at `input-required`. If your client or `autoAnswer` rules did not expect these requests,
    tasks that use them will wait for an answer.
  - An MCP request reads "Allow <server>_<tool>?" and has `action: "mcp"` for `autoAnswer` (`match.tool` is the full `<server>_<tool>`name). A rule on`action: "mcp"`only applies in`ask`mode: in`auto` mode MCP calls are not asked at all.
  - A context bound to a session that was created without these rules (in `auto` mode, or by an earlier release) gets a new OpenCode
    session on its next message instead of resuming the old one.
  - `POST /context/build` is refused with HTTP 403 in `ask` mode: its session allowed every tool and answered its own requests, on an
    unauthenticated route.
  - On a 1.x server the sub-agent's own tools are not asked (1.x gives sub-sessions none of the parent's rules); the "Allow task?"
    question now says so. 2.x sub-agents ask. Tools that never ask OpenCode for a permission (custom or plugin tools) cannot be gated.

- d8b8913: Update the OpenCode 2.x client `@opencode/client` from 2.3.2 to 2.4.5. The calls and events the wrapper uses are unchanged, so there
  is no code or configuration change, and OpenCode 1.x and 2.x servers are both still supported. `@opencode-ai/sdk` (1.x client,
  1.19.6) is already the latest release; `effect` stays at 4.1.0 because the 2.x client's packages require exactly that version.

  Remove the unused dependencies `swagger-ui-express` and `@types/swagger-ui-express`. Nothing in the package imported them. If your
  own code relied on getting `swagger-ui-express` through `a2a-opencode`, add it to your project.

- Updated dependencies [3fb8dc4]
- Updated dependencies [95c07be]
  - @a2a-wrapper/core@3.1.0

## 2.0.0

### Major Changes

- bb576d3: a2a-opencode is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81). Core owns everything A2A (task lifecycle, cancel ordering, queueing, input-required, the persisted context binding); the wrapper only drives an OpenCode server, 1.x or 2.x, behind its existing backend abstraction. Observable A2A behaviour is unchanged (agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts and lifecycle events with the same usage, intermediate text flushed as status, multi-turn by `contextId`, MCP servers, permission and question auto-handling, config, CLI and env), proved by a golden test against the previous executor (22 recorded scenarios, streamed and blocking, replayed on a 1.x and on a 2.x fake server: 88 comparisons) and by runs against a real OpenCode 2.3.2 server.

  ## Breaking

  - `OpenCodeExecutor`, `SessionManager` and `PermissionHandler` are removed from the public API (`a2a-opencode` and `a2a-opencode/opencode`), with no shim, and so are the `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk` and `publishLastChunkMarker` re-exports (they publish on an SDK event bus, which only core may touch). `OpenCodeProvider` replaces them: it implements `ProviderExecutor` of `@a2a-wrapper/core` (`run`, `steer`, `abort`, `abortOrphan`, `release`, `probeSession`, ...), not the SDK's `AgentExecutor`. Code that called `executor.execute(ctx, bus)` or `cancelTask` must go through the server (or core's `RunRegistry` / `CoreExecutor`).
  - `createA2AServer(config)` now takes `(config, { runStore?, eventTransport? })` and returns `{ provider, registry, ... }` (a `ProviderServerHandle`) instead of a handle whose `executor` was an `OpenCodeExecutor`; there is no `handle.executor` (see below). `buildContext` is on `handle.provider`. Custom event transports are passed as `{ eventTransport }` (it used to be `executor.customTransport`).
  - The package no longer declares `@a2a-js/sdk` (core still lists it as a peer dependency).
  - `OpenCodeBackend.sessionPromptAsync` returns the 2.x inbox item the prompt was admitted as and accepts a delivery mode; the backend gained the optional `inboxList` / `inboxCancel`; the 2.x client passes more server events on (`session.execution.started`, the inbox events, `permission.replied`, and how an execution ended on the idle event); `usageRecordFromMessage` moved to `opencode/usage`.

  Small, additive differences in what a client sees: the redundant `submitted` status after the initial task snapshot is gone; the completed status now carries `x-usage` (the per-task usage summary the `agent_finished` lifecycle event always had) and `urn:a2a-wrapper:usage:v1`; a failed status carries `code` (`backend`, `unavailable`, `auth`); `agent_started` follows the opening of the session; a canceled or interrupted task closes its lifecycle with one `agent_error`; a task that had a message steered in can carry `x-usage` on a non-final `working` status (read `x-usage` from the completed status). A pending permission request or question of an UNRELATED session is no longer answered by a task (the old start-up poll answered every pending request of the server); those of the sub-sessions OpenCode creates for the task are now routed through `interactions` (asked in `ask` mode, denied when their parent chain cannot be resolved).

  ## New

  - **Resume across turns and restarts**: the OpenCode session id is bound to the `contextId` (`run.bind`, as soon as the session exists, before the first output) and resumed on the next task; a session the server no longer has (`GET` answers not found) starts a fresh one, once. **A restart keeps conversations only with a durable run store** (`createA2AServer(config, { runStore })`); the default store is in memory, so nothing survives a restart until a durable store exists (#69). The system prompt goes into the first message of a session only, also across restarts.
  - **Orphaned runs are stopped on the server**: a task that was running when the wrapper died is still being worked on by the OpenCode server. At start-up core now calls `abortOrphan`, which stops the session by id (1.x `abort`, 2.x `interrupt`) and reports `confirmed` only when the server says it is idle. `probeSession` asks the server (`GET` on the session) for core's optional start-up validation.
  - **Steering on OpenCode 2.x** (native `delivery: "steer"` and the durable inbox): `steer` answers `inserted` when the server says it delivered the message into the running turn (`session.inbox.delivered`) within `timeouts.steerAck`, otherwise `queued` with the inbox id as the handle, settled later (folded into the turn, started as its own turn, or taken out of the inbox and handed back to core). `interrupt` stops the session's work (`interrupt` without resuming parked messages) and runs the message next; a cancel also empties what the wrapper held in the inbox. OpenCode 1.x has no native steering, so the provider offers no `steer` there and core falls back (queues the message as the next turn and says so).
  - **Permissions and questions through the A2A client**: the new `interactions` config section (`mode`, `timeoutMs`, `onTimeout`, `autoAnswer`; `--interactions`, `INTERACTIONS_MODE`). The default (`auto`, no rules) keeps today's behaviour (`features.autoApprovePermissions` / `autoAnswerQuestions`: `always` replies and first-option answers). With `ask`, new sessions ask for edits, shell commands, MCP, fetch and sub-agents (reads stay allowed), permission requests and the `question` tool arrive as `input-required` with the options allow once / always allow / deny, and the task resumes on the reply.
  - `timeouts.steerAck` and `session.maxAge` (optional hard maximum age of a session). **`session.ttl` keeps its meaning**: an idle expiry measured from the last use of a context (the other wrappers' `ttl` is a maximum age); `0` disables it; `session.cleanupInterval` still sweeps idle contexts, now by forgetting their binding (the OpenCode session stays on the server, as it always did).
  - If the event stream gives up reconnecting, the polling fallback (`features.enablePollingFallback`) now takes over; before, the task waited for the prompt timeout.

  ## Breaking: no A2A SDK types in the public API (#112)

  - `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (the served card is byte-for-byte unchanged).
  - The server handle is core-typed (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`); `handle.executor` is no longer part of the type. SDK-typed objects are in `@a2a-wrapper/core/legacy`.
  - The build now removes `dist` first, so removed files can no longer be published.

### Minor Changes

- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

- 8b1fa0d: Two start-up traps in every wrapper, now handled once in core (`commonEnvOverrides`, `agentCardOverride`):

  - **`HOSTNAME` is no longer taken as the bind address when it holds a machine or container name.** Docker sets `HOSTNAME` to the container id and many shells export the machine name, so a wrapper in a container tried to listen on that name instead of `server.hostname`. `HOSTNAME` is still honoured when its value is an IP address or `localhost` (so `HOSTNAME=127.0.0.1` keeps working). The new `BIND_HOST` variable sets the bind address without that ambiguity and wins over `HOSTNAME`. _Behaviour change: a `HOSTNAME` holding a DNS name you meant as the bind address is now ignored; use `BIND_HOST` or `--hostname`._
  - **`AGENT_NAME` without `AGENT_DESCRIPTION` (or the reverse) no longer replaces the other with an empty string.** The same for `--agent-name` / `--agent-description` in a2a-claude, a2a-codex and a2a-antigravity. Each sets only its own field.
  - A `PORT` that is not a number is ignored instead of becoming `NaN`.

- f58692c: A turn that reaches `timeouts.prompt` now **fails** the task in a2a-copilot and a2a-opencode (code `timeout`, message "Prompt timed out after N ms."), and the backend turn is stopped (`session.abort()` in Copilot, the session abort on the OpenCode server). Before, the task ended `completed` with the text received so far and the backend kept working. _Behaviour change._ a2a-claude and a2a-antigravity already failed such a task.

  - core: new `promptTimeoutFailure(timeoutMs)` and `PromptTimeoutError`, so every provider reports the timeout the same way. a2a-claude uses it (same message as before).
  - a2a-opencode: the polling fallback fails the same way when it runs out of time; the dead `300000` fallback and the schema text for `timeouts.prompt` now say the real default, `600000`.
  - Not changed: a timeout error raised by the Copilot SDK itself (a `session.error` whose message contains "timeout") still completes the task with a truncation note.

- b8b0671: Support OpenCode 2.x alongside 1.x (#60). OpenCode 2 moved its whole server API under `/api/*`, requires HTTP Basic auth, and admits prompts to a durable inbox, so the 1.x client could not talk to it.

  - New 2.x client built on `@opencode/client`, behind a common `OpenCodeBackend` interface. The executor, session manager, permission handler and MCP manager are unchanged in behaviour and work with either generation.
  - `opencode.apiVersion` (`auto` | `1` | `2`, default `auto`) selects the protocol. `auto` probes `GET /api/info`; if the server is unreachable at startup, 1.x is assumed as before.
  - New `--api-version <auto|1|2>` CLI flag. There is deliberately no password flag (it would leak into process listings and shell history); use `OPENCODE_SERVER_PASSWORD`.
  - New `opencode.password` / `opencode.username` options and `OPENCODE_SERVER_PASSWORD` / `OPENCODE_API_VERSION` environment variables. A missing or wrong 2.x password now fails at startup with a clear message instead of at the first API call.
  - Forcing `apiVersion: "1"` against a 2.x server also fails at startup with a clear version error.
  - The event stream now waits (up to 5s) for the subscription to be live before a prompt is sent, and `disconnect()` aborts the underlying stream.
  - Fix: a fatal startup error no longer aborts the process on Windows with a libuv `Assertion failed ... UV_HANDLE_CLOSING` message. The CLI now exits via `process.exitCode` (with a forced-exit fallback) and the version probes release their HTTP response bodies.
  - `Promise.withResolvers` is polyfilled for Node 20, which `@opencode/client` needs for its event stream (Node 22+ has it natively).
  - Absolute project directories are passed through in either POSIX or Windows style, so the wrapper and the OpenCode server may run on different operating systems.
  - Fix: `a2a-opencode` now emits `agent_started` and exactly one `agent_finished` / `agent_error` per task through the configured event transport, as the other wrappers do. `agent_finished` carries `data.usage` (the shared `UsageTelemetryData` summary, one entry per LLM call, on both OpenCode 1.x and 2.x; `null` when no call was observed). Previously only `tool_call_*` events were emitted, although the README claimed lifecycle events. With the default A2A transport, clients now also see `trace.lifecycle` sideband artifacts. OpenCode's own `cost` figure is passed through and never estimated.
  - README gains a tested-versions matrix (OpenCode 1.19.6 and 2.3.2) and notes on 2.x behaviour differences. The JSON schema, `.env.example`, example agent configs and `start.sh` headers, CLI `--help`, and `docs/security.md` are updated for the new options; `server.sh` warns when 2.x generated a random password.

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

- 8a7e7d3: Default `model` is now `auto` everywhere: no wrapper pins a model name in code (#95).

  - Core: new `AUTO_MODEL`, `isAutoModel` and `normalizeModel`. Unset, empty, `auto` and `default` (any case) all mean "let the provider choose".
  - a2a-copilot: the default changes from `claude-sonnet-4.5` to `auto`, passed as the literal `auto`, which the Copilot runtime accepts (the old default is rejected by the runtime bundled with `@github/copilot-sdk` 1.0.34). Example configs no longer pin models. A custom BYOK provider still requires an explicit model.
  - a2a-codex: `auto` (the new default) picks the first model Codex lists for the logged-in account (`codex debug models`, then the `models_cache.json` fallback, then Codex's own default), so a stale model pinned in `~/.codex/config.toml` is no longer inherited. Explicit names still win.
  - a2a-claude, a2a-opencode, a2a-antigravity: `auto`/`default`/empty resolve to unset so the backend applies its own default.

- b4fc20a: The config schema and `--help` no longer promise what is not done. Settings that are accepted but not applied say so in the schema (`session.titlePrefix` outside OpenCode, Codex `timeouts.prompt`, Claude MCP `startupTimeoutSec` / `toolTimeoutSec` / `enabledTools` / `disabledTools`), `agentCard.protocolVersion` carries no default, Antigravity `timeouts.*` and `responseSchema` are described, `a2a-claude --help` lists the `default` permission mode, `a2a-opencode --help` says what `--no-auto-approve` does, and the `a2a-copilot --help` examples use a current model name. No behaviour changes.
- fce7234: Security fix: MCP server configs are no longer written to the log. `${VAR}` references in MCP `environment`, `headers`, `command` and `url` are substituted before registration, so the info-level lines "MCP server '<name>' config", "mcpAdd payload" and (OpenCode 1.x) "mcp.add request" contained the real tokens. The log now shows the server's type, its executable or host (URL credentials and query string removed), and the names of the environment variables and headers that are set. If your logs were shipped anywhere, rotate the secrets your MCP servers use.
- 2d0b33c: MCP log redaction no longer treats ordinary config values (a flag such as `true`, a number, a word shorter than 8 characters) as secrets, which blanked those words out of every MCP log line.
- b2527de: A `steer` whose turn ends while it waits for the server's delivery signal is answered `rejected` (`no-active-turn`) and taken out of the inbox, instead of `queued` with a handle nobody settles (the task stayed `working`). What the OpenCode server answers to `mcp.add`, `mcp.connect` and `mcp.status` is no longer logged raw: URL credentials and query strings, `Bearer`/`Basic` tokens and the configured secret values are redacted in every MCP log line.
- 81e7f0a: Packages ship what their manifests list. Every published package now carries the MIT `LICENSE` file: the manifests listed it but the tarballs did not have it, so `prepack` copies the repository's one LICENSE in and `postpack` removes the copy. `a2a-copilot`, `a2a-claude`, `a2a-codex` and `a2a-opencode` ship `server.sh`, which the shipped `agents/*/start.sh` scripts execute. Core takes `SimpleSpanProcessor` from `@opentelemetry/sdk-node` itself and declares `@opentelemetry/sdk-trace-base` as an optional peer for the fallback, so OpenTelemetry start-up no longer depends on an undeclared package being hoisted.
- 090ae9d: Upgrade `@opencode-ai/sdk` (1.x client) from `^1.15.13` to `^1.19.6` (#86). Type changes in the shipped v2 types are additive; no wrapper code changes. `@opencode/client` (2.x) is already at its latest, 2.3.2.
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

## 1.7.2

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

## 1.7.1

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

## 1.6.1

### Patch Changes

- Updated dependencies
  - @a2a-wrapper/core@1.7.0

## 1.6.0 — 2026-06-03

### Added

- **MCP custom headers** — `remote` MCP server configs now accept a `headers: Record<string, string>` map. Use for auth tokens and API keys against hosted MCP servers (Linear, Notion, remote GitHub MCP, etc.). Header values support `${ENV_VAR}` substitution so secrets stay out of `config.json`.
- **Env-var substitution extended** — `${ENV_VAR}` (explicit, recommended) and `$ENV_VAR` (bare, backward-compatible) substitution now applies to local `command` args, local `environment` values, and remote `headers` values.
- **`@opencode-ai/sdk` upgraded `1.14.29 → 1.15.13`** — no breaking changes; v2 API surface is additive.

### Fixed

- **Logger level propagation** — `level: "debug"` in config now correctly reaches all child loggers. Previously, child loggers captured the level at module-import time before config was loaded.

### Changed

- Updated dependencies
  - @a2a-wrapper/core@1.6.0

## 1.5.0 — 2026-05-13

### Added

- **A2A Sub-Agents** — new `subAgents` config section lets the parent agent expose remote A2A agents as MCP tools to the OpenCode LLM. The wrapper spawns [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap) as a stdio MCP server and registers it under the reserved `a2a-subagents` key. Each remote skill becomes a callable tool the LLM can dispatch like any other MCP tool. See `agents/multi-agent/` for an example.
- **Pinned skillmap version** — the synthesized MCP entry invokes `npx -y a2a-mcp-skillmap@<pinned>` rather than the unpinned package name, so a future skillmap release cannot silently change semantics.
- **JSON schema for `config.json`** — `schemas/agent-config.schema.json` generated from the TypeScript types via `npm run schema`. Drift-detection and schema validation tests ship in CI.

### Changed

- Updated dependencies
  - @a2a-wrapper/core@1.5.0

## 1.4.0

### Added

- **Memory Persistence** — agents can now declare `memory.instructions` and `memory.skills` in their config.json. At startup, the executor materializes these files into the workspace at backend-specific paths. The target path is determined by the configured model: Claude models → `CLAUDE.md` + `.claude/skills/`, Codex models → `.codex/` + `.agents/skills/`, all others → `.opencode/instructions.md` + `.opencode/skills/`.
- **configDir injection** — the CLI now automatically derives and injects `configDir` from the config file path, enabling relative path resolution in memory configs.

### Changed

- Updated dependencies
  - @a2a-wrapper/core@1.4.0

## 1.3.0

### Added

- **Event Transport Integration** — executor now routes all trace events (tool calls, reasoning) through the new `@a2a-wrapper/core` event transport abstraction instead of calling `publishTraceArtifact` directly. Supports A2A sideband (default), HTTP collectors, and custom transports.
- **Agent card delegates to core** — `buildAgentCard()` now delegates to `@a2a-wrapper/core`'s shared implementation, eliminating duplicated card construction logic.
- **OpenCode SDK upgrade** — upgraded `@opencode-ai/sdk` from `1.3.13` to `1.4.3`. Renamed `FileDiff` → `SnapshotFileDiff` to match the new SDK export.

### Changed

- **Default events config** — defaults now include `events: { enabled: true, transport: "a2a" }`.
- Updated dependencies
  - @a2a-wrapper/core@1.3.0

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
- OpenCode backend (`@opencode-ai/sdk`) for LLM inference via `opencode serve`
- SSE event streaming with automatic reconnect and polling fallback
- Multi-turn conversation support via `contextId` → OpenCode session mapping
- MCP tool server support — HTTP, SSE, stdio, and OAuth transports
- Auto-approval of tool permissions (`PermissionHandler`)
- JSON config file with `$comment` annotations for easy customisation
- Environment variable and CLI argument overrides (priority: defaults ← JSON ← ENV ← CLI)
- `example` bundled agent configuration
- Docker support with multi-stage build and corporate proxy CA injection
- `server.sh` lifecycle manager (start / stop / restart / status / logs / foreground)
- Health check endpoint at `/health`
- Context building endpoint at `/context/build`
- `--stream-artifacts` / `--no-stream-artifacts` flag for SSE vs. buffered output
- Postman collection for all A2A and system endpoints
- TypeScript public API exports for programmatic use

[Unreleased]: https://github.com/shashikanth-gs/a2a-wrapper/compare/opencode-v1.0.0...HEAD
[1.0.0]: https://github.com/shashikanth-gs/a2a-wrapper/releases/tag/opencode-v1.0.0
