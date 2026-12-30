# a2a-codex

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

- 2031a08: New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go to Codex as developer instructions and skills into `.agents/skills`, which several agents can share. The project's `AGENTS.md` is no longer overwritten, except by `memory` instructions that are too long for the command line. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. A copy of the instructions that an earlier version wrote to `AGENTS.md` is no longer updated: delete it if you did not write it yourself. Agents that share a workspace each have their own instructions and skills, also different skills with the same name (#180). For each turn, the skills of other agents in the workspace are switched off (`skills.config`).

### Patch Changes

- 7767647: Security: a project in which the server is started can no longer bring its own programs.

  - a2a-antigravity: the check for the Python SDK at start, and `a2a-antigravity setup`, no longer load Python modules from the current folder. Before, a `google/antigravity/__init__.py` there was run, on every system.
  - Windows: `python3` (a2a-antigravity) and `codex` (a2a-codex: to list the models when the model is `auto`, and with `codex.codexPathOverride` set to a name without a path) are looked up in the `PATH` alone. Before, a file with that name in the current folder or in the workspace was run instead.
  - Core has `findProgram` for this.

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

- 3fb8dc4: New `interactions` config section with `mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): runs
  with `sandboxMode: "danger-full-access"`, `approvalPolicy: "never"`, `networkAccessEnabled: true`, and every enabled MCP server that sets no approval mode gets
  `defaultToolsApprovalMode: "approve"` (an explicit mode is kept; one other than `approve` is refused). The Docker image config
  still spells the three codex settings out and adds `interactions.mode: "allow-all"`. An explicit `read-only` or `workspace-write`
  sandbox, `networkAccessEnabled: false`, a non-`approve` MCP approval mode or an `autoAnswer` rule that is not an explicit
  approval is refused at
  start-up with a message naming both settings. Codex never asks anybody, so `mode: "ask"` runs as `auto` with a warning. Logs a
  warning and the effective access at start-up: use it only in a container or VM. The default behaves as before.
- 1a27b75: Upgrade `@openai/codex-sdk` to `^0.174.0` (Codex CLI 0.174.0, from 0.171.0). The CLI changed behaviour that the wrapper compensates for:

  - A resumed thread now restores its saved writable directories. A directory removed from `codex.additionalDirectories` is still dropped: the wrapper resets `sandbox_workspace_write.writable_roots` on that resume (and on the first resume of a thread bound by an older release), so `writable_roots` from `~/.codex/config.toml` does not apply to that turn.
  - Codex no longer waits for an MCP server that takes more than 1 s to start. With MCP servers configured, the wrapper sets `mcp_optional_startup_grace_ms = 0` (override it in `codex.configOverrides`).
  - `approvalPolicy: "on-failure"` is now honored by `codex exec` as `on-request`; the wrapper passes `never`, which is how it ran before.
  - `approvalPolicy: "untrusted"` is no longer supported by Codex (every task already failed with it on 0.171). The server now
    refuses to start with it, and it is gone from the config type and schema.
  - `POST /context/build` passes `approvalPolicy: "never"`, so `~/.codex/config.toml` cannot change it.

  Also fixed: a thread whose rollout Codex has compressed (`.jsonl.zst`) is no longer reported as gone.

  Minor, not patch: the bundled Codex CLI moves three releases and its behaviour changes (see the Codex release notes).

- 95c07be: The `interactions.autoAnswer` config type and schema accept the new `mcpServer` and `mcpTool` match fields (from core). Codex never asks, so
  there is nothing to match on it; the fields matter for configs shared with the other wrappers.

### Patch Changes

- Updated dependencies [3fb8dc4]
- Updated dependencies [95c07be]
  - @a2a-wrapper/core@3.1.0

## 2.0.0

### Major Changes

- f872d28: a2a-codex is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81), and it finally **resumes Codex threads** (#100). Core owns everything A2A (task lifecycle, cancel ordering, queueing, the per-context lane, the persisted context binding); the wrapper only drives the Codex exec SDK (`@openai/codex-sdk`, which it keeps; not the experimental app-server). Observable A2A behaviour is unchanged (agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts and lifecycle events for commands, file changes, reasoning and MCP calls, `x-usage` from `turn.completed.usage`, multi-turn by `contextId`, MCP servers, `auto` model resolution, sandbox, approval and network config, CLI and env), proved by a golden test against the previous executor (14 recorded scenarios, streamed and blocking: 26 comparisons plus the asserted `turn.failed` difference) and by runs against the real Codex CLI.

  ## Breaking

  - `CodexExecutor` and `SessionManager` are removed from the public API (`a2a-codex` and `a2a-codex/codex`), with no shim. `CodexProvider` replaces them: it implements `ProviderExecutor` of `@a2a-wrapper/core` (`run`, `abort`, `abortOrphan`, `release`, `probeSession`, ...), not the SDK's `AgentExecutor`. Code that called `executor.execute(ctx, bus)` or `cancelTask` must go through the server (or core's `RunRegistry` / `CoreExecutor`).
  - `createA2AServer(config)` now takes `(config, { runStore?, eventTransport? })` and returns `{ provider, registry, ... }` (a `ProviderServerHandle`) instead of a handle whose `executor` was a `CodexExecutor`; there is no `handle.executor` (see below). `buildContext` is on `handle.provider`. Custom event transports are passed as `{ eventTransport }` (it used to be `executor.customTransport`).
  - The package no longer declares `@a2a-js/sdk` (core still lists it as a peer dependency).

  Small differences in what a client sees: the redundant `submitted` status after the initial task snapshot is gone; the completed status also carries core's `urn:a2a-wrapper:usage:v1` next to `x-usage`; a failed status carries `code` (`backend`, `auth`, `rate_limit`, `unavailable`); a turn that ends with an error, a cancel or an interrupt closes its lifecycle with one `agent_error` (`trace.lifecycle`); a stream that reports `turn.failed` now FAILS the task with the turn's error (it used to complete with an empty answer); the response artifact id is `response-<taskId>-<turn>` (it was `response-<taskId>`), so the turns of one task no longer replace each other; `cache_write_input_tokens` of the SDK usage is reported as `cacheWriteTokens` (it was always 0); **`x-usage` of a task on a resumed thread is now what that task spent**. Codex reports `turn.completed.usage` as a running total of the whole thread (measured: 13849, 27721 and 41619 input tokens for three one-call turns), which the old executor published as every task's usage, so a long conversation over-reported more with each turn; core now diffs the readings per thread (and keeps the previous one with the binding, also across restarts).

  ## New

  - **Resume across turns and restarts (#100)**: the Codex thread id is bound to the `contextId` (`run.bind`, on `thread.started`, before any output) and resumed on the next task with `resumeThread(id, options)` instead of starting a new thread; a thread Codex no longer has (`no rollout found for thread id ...`), a ref that is not a thread id, or a resume that starts another thread starts a fresh one once (`session-not-found`, reported before anything is published). **A restart keeps conversations only with a durable run store** (`createA2AServer(config, { runStore })`); the default store is in memory, so nothing survives a restart until a durable store exists (#69). `probeSession` checks the thread's rollout file under `$CODEX_HOME/sessions` for core's optional start-up validation.
  - **Queue and interrupt on a running task**: `queue` runs the message as the next turn of the task on the same thread; `interrupt` kills the running CLI process and runs the message next; `steer` is not possible on the exec SDK, so core answers it honestly with `queued` (`steer-unsupported`) and runs it as the next turn. There are still no approvals (the exec SDK has none: approval policy `never`), hence no `interactions` section.
  - `session.idleTtl` (optional idle expiry). **`session.ttl` keeps its meaning** (maximum age of a context's thread, `<= 0` never reuses), and `session.cleanupInterval` still sweeps idle contexts, now by forgetting their binding (the thread stays on disk).

  ## Breaking: no A2A SDK types in the public API (#112)

  - `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (the served card is byte-for-byte unchanged).
  - The server handle is core-typed (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`); `handle.executor` is no longer part of the type. SDK-typed objects are in `@a2a-wrapper/core/legacy`.
  - The build now removes `dist` first, so removed files can no longer be published.
  - The deep import `codex/prompt-builder` (a re-export of `extractUserText`) is removed; import it from `@a2a-wrapper/core/legacy`.

### Minor Changes

- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

- 8a7e7d3: Default `model` is now `auto` everywhere: no wrapper pins a model name in code (#95).

  - Core: new `AUTO_MODEL`, `isAutoModel` and `normalizeModel`. Unset, empty, `auto` and `default` (any case) all mean "let the provider choose".
  - a2a-copilot: the default changes from `claude-sonnet-4.5` to `auto`, passed as the literal `auto`, which the Copilot runtime accepts (the old default is rejected by the runtime bundled with `@github/copilot-sdk` 1.0.34). Example configs no longer pin models. A custom BYOK provider still requires an explicit model.
  - a2a-codex: `auto` (the new default) picks the first model Codex lists for the logged-in account (`codex debug models`, then the `models_cache.json` fallback, then Codex's own default), so a stale model pinned in `~/.codex/config.toml` is no longer inherited. Explicit names still win.
  - a2a-claude, a2a-opencode, a2a-antigravity: `auto`/`default`/empty resolve to unset so the backend applies its own default.

- add6df5: Four things the config or the HTTP surface promised and the code did not do:

  - **`codex.developerInstructions` is now applied.** It is passed to Codex as the `developer_instructions` config override. A blank value is ignored; `codex.configOverrides.developer_instructions` wins when both are set. _Behaviour change for configs that set it: it was silently ignored before._
  - **`POST /context/build` writes the context file.** The Codex thread is read-only, so the wrapper writes its answer to `codex.contextFile` in the workspace; before, the call answered "Context file built successfully" and `GET /context` still returned 404. An empty answer now fails the call, and `codex.contextFile` must name a file inside the workspace.
  - **The JSON schema no longer offers values the server rejects at startup**: `approvalPolicy: "on-request"` and MCP entries of any `type` (such as `sse`). The TypeScript types `CodexConfig["approvalPolicy"]` and `McpServerConfig` are narrowed the same way. The start-up errors for hand-written configs are unchanged.
  - **`agent_finished` carries `taskUsage`**: what the task spent, in the shape of `x-usage`. `usage` stays Codex's own reading, which is a running total of the whole thread.

- 8b1fa0d: Two start-up traps in every wrapper, now handled once in core (`commonEnvOverrides`, `agentCardOverride`):

  - **`HOSTNAME` is no longer taken as the bind address when it holds a machine or container name.** Docker sets `HOSTNAME` to the container id and many shells export the machine name, so a wrapper in a container tried to listen on that name instead of `server.hostname`. `HOSTNAME` is still honoured when its value is an IP address or `localhost` (so `HOSTNAME=127.0.0.1` keeps working). The new `BIND_HOST` variable sets the bind address without that ambiguity and wins over `HOSTNAME`. _Behaviour change: a `HOSTNAME` holding a DNS name you meant as the bind address is now ignored; use `BIND_HOST` or `--hostname`._
  - **`AGENT_NAME` without `AGENT_DESCRIPTION` (or the reverse) no longer replaces the other with an empty string.** The same for `--agent-name` / `--agent-description` in a2a-claude, a2a-codex and a2a-antigravity. Each sets only its own field.
  - A `PORT` that is not a number is ignored instead of becoming `NaN`.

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

- a2bfdd2: feat(otel): Phase 5 attribute ownership + gateway ID mapping

  - docs/otel-attribute-ownership.md aligned with draft GenAI A2A #254
  - Span attrs: gen_ai.operation.name, a2a.method.name, session.id, a2a.gateway.\*
  - extractA2ATraceContext reads conversation/session/passkey/spectrum/ticket metadata
  - Claude + Codex applyUsageSummaryToActiveSpan + x-usage on completed turns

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

- 5ea54ca: Fix `cancelTask`: it looked up the run by contextId and published the terminal state under the contextId, so a cancel could miss the running task. Cancellation now uses core's `TaskRunRegistry` (cancel by taskId, `canceled` published exactly once and before the abort, late backend events dropped, idempotent), and a turn canceled while queued behind another in the same context is never started.
- 1bdaa60: Fix `subAgents` startup failure ("MCP server key "a2a-subagents" is reserved") by validating only user-supplied MCP servers before the internal bridge entry is merged. Add `defaultToolsApprovalMode` / `toolApprovalModes` to MCP server config (mapped to Codex `default_tools_approval_mode` and `tools.<name>.approval_mode`) so MCP tools can be pre-approved in headless mode with `approvalPolicy: "never"`; the sub-agent bridge is pre-approved automatically.
- a2784ed: Upgrade `@openai/codex-sdk` from ^0.137.0 to ^0.171.0 (bundles Codex CLI 0.171.0). The SDK changes are additive (`cache_write_input_tokens` on `Usage`, `configOverrides`, `threadSource`, `cyberAccessProgram`, extra `ModelReasoningEffort` values); no wrapper code changes.
- 134d2e8: Adds `agents/docker/config.json`, the default of the Docker image: Codex's own sandbox is off because the container is the sandbox.
- b862601: `POST /context/build` checks the context file path before it runs Codex, so a refused path costs no turn, and refuses a path that a symlink or junction takes outside the workspace. `GET /context` does not serve such a file either.
- adf2722: `OPENAI_API_KEY` works on its own again. The Codex CLI does not read it when it runs a turn, so with only that variable set every request was sent without a key. The wrapper now passes it to Codex when there is no saved login and no `CODEX_API_KEY`.
- b4fc20a: The config schema and `--help` no longer promise what is not done. Settings that are accepted but not applied say so in the schema (`session.titlePrefix` outside OpenCode, Codex `timeouts.prompt`, Claude MCP `startupTimeoutSec` / `toolTimeoutSec` / `enabledTools` / `disabledTools`), `agentCard.protocolVersion` carries no default, Antigravity `timeouts.*` and `responseSchema` are described, `a2a-claude --help` lists the `default` permission mode, `a2a-opencode --help` says what `--no-auto-approve` does, and the `a2a-copilot --help` examples use a current model name. No behaviour changes.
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

## 1.6.0

### Minor Changes

Initial release of `a2a-codex` — an A2A protocol wrapper for the OpenAI Codex SDK.

**Features:**

- **A2A-compliant server** — JSON-RPC and REST transports via `@a2a-js/sdk`, Agent Card at `/.well-known/agent-card.json`, health endpoint at `/health`
- **OpenAI Codex SDK integration** — backs every A2A task with a Codex thread (`@openai/codex-sdk`); supports `workspace-write`, `read-only`, and `danger-full-access` sandbox modes
- **Multi-turn context continuity** — each A2A `contextId` maps to a persistent Codex thread; turns are serialized per-context via a promise queue
- **AbortController cancellation** — `cancelTask` aborts the in-flight `runStreamed` call and publishes a `canceled` status
- **MCP tool support** — stdio and http transports; config baked at SDK construction time; `${ENV_VAR}` substitution in args/env/headers
- **Multi-agent delegation** — A2A sub-agents auto-bootstrapped via `bootstrapSubAgents` from `@a2a-wrapper/core`; synthesized as an MCP server entry before client construction
- **Sideband events** — reasoning summaries, command events, file-change events, and trace artifacts emitted through `AgentEventEmitter`
- **Streaming artifacts** — opt-in delta streaming via `features.streamArtifactChunks`; buffered artifact mode (Inspector-compatible) by default
- **Memory materialization** — memory files written to workspace before each session
- **JSON config** — `config.json` driven with `${ENV_VAR}` token substitution; precedence: defaults ← file ← env ← CLI
- **CLI** — `a2a-codex --config agents/example/config.json`; individual flags: `--port`, `--workspace`, `--model`, `--sandbox`, `--log-level`, etc.
- **Context API** — `GET /context` to read a context file; `POST /context/build` to generate one via a read-only Codex thread
- **Bundled example agents** — `agents/example/` (workspace engineer), `agents/read-only-reviewer/` (code review), `agents/multi-agent/` (lead engineer with sub-agent delegation)
