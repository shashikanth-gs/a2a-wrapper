# a2a-claude

## 1.6.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

### Patch Changes

- Updated dependencies [1c6013b]
  - @a2a-wrapper/core@3.7.0

## 1.5.0

### Minor Changes

- 53634d0: `${VAR}` is filled in inside the `url` of an MCP server, as it already was in arguments, environment values and headers (#175). A tool that takes its key in its address (`https://mcp.example.com/mcp?apiKey=${API_KEY}`), or that is at another address in each environment (`${SERVER_URL}/mcp`), now works from a config that holds neither. In the query string the value is URL-encoded, also for a2a-antigravity, which filled it in as it was. When the variable is not set the text stays as it is (a2a-antigravity leaves the address out, as before).

### Patch Changes

- Updated dependencies [53634d0]
  - @a2a-wrapper/core@3.6.0

## 1.4.0

### Minor Changes

- 757e64f: New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system prompt and skills into a local plugin (`workspace:<name>`). Before, `memory` had no effect unless `claude.settingSources` included `"project"`, and it overwrote the project's `CLAUDE.md`. The project's own instruction files and skills stay active and are never overwritten. A configured skill that is missing or that the agent did not load stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name. A copy of the instructions that an earlier version wrote to `CLAUDE.md` is no longer updated: delete it if you did not write it yourself.

### Patch Changes

- Updated dependencies [7767647]
- Updated dependencies [84f257d]
  - @a2a-wrapper/core@3.5.0

## 1.3.0

### Minor Changes

- 128285e: New `features.runOptions` (default `false`): a caller can choose the model and the reasoning effort of a turn with the `urn:a2a-wrapper:run-options:v1` message metadata key (`{ model?, effort? }`), for example to switch model mid-conversation after a model-specific rate limit. The key is advertised on the agent card only when the flag is on. `features.runOptionsAllowedModels` (default `[]`, any model) restricts the models; a model outside it, or an effort other than `low`, `medium`, `high`, `xhigh` or `max`, fails the turn with `invalid_request`. Only the message that starts a turn counts, nothing carries over to the next turn, `claude.thinking` is unchanged, and usage is reported under the model the turn ran on.

### Patch Changes

- Updated dependencies [128285e]
- Updated dependencies [564c86a]
  - @a2a-wrapper/core@3.4.0

## 1.2.2

### Patch Changes

- Updated dependencies [4159f34]
  - @a2a-wrapper/core@3.3.1

## 1.2.1

### Patch Changes

- Updated dependencies [6faa10f]
  - @a2a-wrapper/core@3.3.0

## 1.2.0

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

## 1.1.0

### Minor Changes

- 3fb8dc4: `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): runs with
  `permissionMode: "bypassPermissions"` (`dangerouslyAllowBypassPermissions` is implied) and without the `AskUserQuestion` tool,
  so nobody is ever asked; `allowedTools` / `disallowedTools` still apply. An explicit `claude.permissionMode` other than
  `bypassPermissions`, an explicit `dangerouslyAllowBypassPermissions: false`, or an `autoAnswer` rule that is not an explicit approval (bypass never asks, so a decline could not be honoured; use
  `disallowedTools`) is refused at
  start-up with a message naming both settings. Logs a warning and the effective access at start-up: use it only in a container
  or VM. The default (`auto`) behaves as before.
- 95c07be: An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
  `{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core.

### Patch Changes

- 2f93a78: Upgrade `@anthropic-ai/claude-agent-sdk` from `0.3.330` to `0.3.337` (bundled Claude Code `2.1.337`). No config or API
  change in the wrapper; a patch release because only the backend moved.

  Behaviour that comes with the new bundled Claude Code (from the SDK changelog):

  - Auto-compact's default on most current 1M-context models is now near 400K tokens. It is rolling out, and is already on
    with third-party providers.
  - The `tool_call_end` output of the built-in sub-agent (`Agent`) tool no longer opens with the list of tools the sub-agent
    called.

  If you set `claude.executablePathOverride`, nothing changes: MCP servers are still passed to your executable on its command
  line, although the SDK's own default is now to send them in the initialize request.

- Updated dependencies [3fb8dc4]
- Updated dependencies [95c07be]
  - @a2a-wrapper/core@3.1.0

## 1.0.0

### Major Changes

- 340a8ec: a2a-claude is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81). Core owns everything A2A (task lifecycle, cancel ordering, queueing, input-required, the persisted context binding); the wrapper only drives the Claude Agent SDK. Observable A2A behaviour is unchanged (agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts, `x-usage`, rate-limit and background-task behaviour, multi-turn by `contextId`, MCP servers, sub-agents, config, CLI and env), proved by a golden test against the previous executor (46 recorded streams and tasks over 24 scripted Claude sessions).

  ## Breaking

  - `ClaudeExecutor`, `SessionManager` and `promptStream` are removed from the public API (`a2a-claude` and `a2a-claude/claude`), with no shim. `ClaudeProvider` replaces them: it implements `ProviderExecutor` of `@a2a-wrapper/core` (`run`, `steer`, `abort`, `probeSession`, ...), not the SDK's `AgentExecutor`. Code that called `executor.execute(ctx, bus)` or `cancelTask` must go through the server (or core's `RunRegistry` / `CoreExecutor`).
  - `createA2AServer(config)` now takes `(config, { runStore?, eventTransport? })` and returns `{ provider, registry, ... }` (a `ProviderServerHandle`) instead of a handle whose `executor` was a `ClaudeExecutor`; there is no `handle.executor` (see below). `buildContext` is on `handle.provider`.
  - The package no longer declares `@a2a-js/sdk` (core still lists it as a peer dependency).
  - `x-usage` cost is now the cost of the turn. The SDK's `total_cost_usd` is a running total of the Claude session, and earlier releases reported it as the cost of every task (and once per round of a held-open task). The first task of a session is unchanged; later ones now report the difference.

  Small, additive differences in what a client sees: the redundant `submitted` status after the initial task snapshot is gone; the completed status also carries `urn:a2a-wrapper:usage:v1` (with a per-model breakdown); a failed status carries `code` (`backend`, `timeout`, `rate_limit`) and a rate limit `retryable`; a task that had a message steered in can carry `x-usage` on a non-final `working` status (read `x-usage` from the completed status).

  ## New

  - **Steering**: a message to a running task with delivery `steer` is pushed into the running query with the SDK's streaming-input `priority: "next"` and answered `inserted` or `queued` (honestly, from the CLI's own `command_lifecycle` frames and `user_message_uuids`); `interrupt` asks the CLI to end the turn and runs the message next on the same session; `queue` runs it as the next turn of the same task.
  - **Resume across turns and restarts**: the Claude session id is bound to the `contextId` (`run.bind`, as soon as the CLI reports it, before the first output) and resumed with the SDK's `resume` option; a session the CLI no longer has starts a fresh one. **A restart keeps conversations only with a durable run store** (`createA2AServer(config, { runStore })`); the default store is in memory, so nothing survives a restart until a durable store exists (#69).
  - **Permissions and questions through the A2A client**: the new `interactions` config section (`mode`, `timeoutMs`, `onTimeout`, `autoAnswer`; `--interactions`, `INTERACTIONS_MODE`). The default (`auto`, no rules) installs nothing and keeps today's behaviour (`claude.permissionMode` decides). With `ask`, permission requests and `AskUserQuestion` arrive as `input-required`, the task resumes on the reply, and `claude.permissionMode: "default"` is accepted.
  - `timeouts.steerAck` and `session.idleTtl` (optional idle expiry, unset by default). `session.ttl` keeps its meaning: the maximum age of a context's session, measured from its creation and never extended by use (`0` disables it); `session.cleanupInterval` still sweeps contexts idle for longer than `ttl`.

  ## Breaking: no A2A SDK types in the public API (#112)

  - `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (the served card is byte-for-byte unchanged).
  - The server handle is core-typed (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`); `handle.executor` is no longer part of the type. SDK-typed objects are in `@a2a-wrapper/core/legacy`.
  - The build now removes `dist` first, so removed files can no longer be published.

### Minor Changes

- 0d58392: a2a-claude adopts core's follow-ups (#124). Non-breaking; two documented behaviours change, both in the direction the README described as a limitation.

  - **Usage.** Core now diffs the cumulative `total_cost_usd` / `modelUsage` readings (the wrapper's own `usageDelta` and the `usageTotals` kept in the binding's meta are gone; core keeps the previous reading with the binding). A resumed session whose previous reading is lost (the process died between the session being bound and its first result) reports no cost for that one task instead of the whole session total. A session created in the turn is counted in full.
  - **A task that ends in an error still reports its cost.** `error_max_turns`, `error_max_budget_usd` and `error_during_execution` results carry `total_cost_usd`: it is now recorded, and the failed status carries `x-usage` and `urn:a2a-wrapper:usage:v1` (previously that cost landed on the next successful task). _Behaviour change (additive metadata on a failed status)._
  - **A steered message the CLI still held when the task is interrupted now runs** as its own turn of the task, right after the interrupting message (which runs next), instead of being dropped. A cancel still drops it. _Behaviour change: this was a documented limitation._
  - Response artifact ids use core's persisted per-task turn ordinal instead of a process-local counter (ids are unchanged; a task that continues after a restart no longer risks reusing the first turn's ids).
  - README: which token measure is authoritative (`x-usage` tokens are the main loop; the per-model breakdown from `modelUsage` includes sub-agents and compaction and is what was billed).

- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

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

- 98d2027: Add `claude.outputFormat` to request structured JSON output from the Claude
  session. Maps 1:1 onto the Claude Agent SDK's `Options.outputFormat`
  (`{ type: "json_schema", schema }`) and is validated at startup. When set, the
  SDK's `structured_output` is published as an `application/json` data part on the
  `response` artifact, alongside the existing text part — text-only clients are
  unaffected, and behaviour is unchanged when `outputFormat` is omitted.

  The core change adds an optional, backward-compatible `structuredData` parameter
  to `publishFinalArtifact` / `publishLastChunkMarker`.

### Patch Changes

- dc4be8a: chore(deps): upgrade `@a2a-js/sdk` to ^1.3.0

  - Bumps the SDK range (dependency and peer range in core) from ^1.0.0 to ^1.3.0
  - core: the SDK now routes v0.3 JSON-RPC requests by an exact `A2A-Version: 0.3` header; `createA2AServer` normalizes `0.3.x` values (e.g. `0.3.0`) to `0.3` so legacy clients keep working

- c721a74: Follow Anthropic's Agent SDK branding guidelines: describe the package as built on the Claude Agent SDK rather than "Claude Code", update package metadata, and drop the documented subscription-credential Docker mount in favour of API key (or Bedrock / Vertex) authentication.
- 252b5bc: A backend API error (a rejected or forbidden key, an overloaded service) now fails the task. The SDK reports these as a successful result flagged `is_error`, so the task used to complete with the error text as its answer. HTTP 401 and 403 carry code `auth`, other errors `backend`.
- 7de1808: Send configured MCP servers to the Claude CLI through the initialize request (`mcpServersDelivery: "initialize"`) instead of the deprecated command-line argument. A custom `executablePathOverride` explicitly stays on `argv`, since an older binary may not support `initialize`.
- d6bd23c: Upgrade `@anthropic-ai/claude-agent-sdk` from 0.3.286 to 0.3.330 (exact pin retained; peer dependencies `zod ^4` and `@modelcontextprotocol/sdk ^1.29` unchanged). No wrapper code changes were required.
- 8a7e7d3: Default `model` is now `auto` everywhere: no wrapper pins a model name in code (#95).

  - Core: new `AUTO_MODEL`, `isAutoModel` and `normalizeModel`. Unset, empty, `auto` and `default` (any case) all mean "let the provider choose".
  - a2a-copilot: the default changes from `claude-sonnet-4.5` to `auto`, passed as the literal `auto`, which the Copilot runtime accepts (the old default is rejected by the runtime bundled with `@github/copilot-sdk` 1.0.34). Example configs no longer pin models. A custom BYOK provider still requires an explicit model.
  - a2a-codex: `auto` (the new default) picks the first model Codex lists for the logged-in account (`codex debug models`, then the `models_cache.json` fallback, then Codex's own default), so a stale model pinned in `~/.codex/config.toml` is no longer inherited. Explicit names still win.
  - a2a-claude, a2a-opencode, a2a-antigravity: `auto`/`default`/empty resolve to unset so the backend applies its own default.

- 90d6a1e: Fix: with `otel.backend.claude.enableTelemetry` on and no `claude.marketplaces`, the Claude subprocess was started with an environment that held only the OTel variables, so it lost `ANTHROPIC_API_KEY`, `PATH` and `HOME`. `buildClaudeOtelEnv` now starts from the process environment when the caller gives no base map.
- b4fc20a: The config schema and `--help` no longer promise what is not done. Settings that are accepted but not applied say so in the schema (`session.titlePrefix` outside OpenCode, Codex `timeouts.prompt`, Claude MCP `startupTimeoutSec` / `toolTimeoutSec` / `enabledTools` / `disabledTools`), `agentCard.protocolVersion` carries no default, Antigravity `timeouts.*` and `responseSchema` are described, `a2a-claude --help` lists the `default` permission mode, `a2a-opencode --help` says what `--no-auto-approve` does, and the `a2a-copilot --help` examples use a current model name. No behaviour changes.
- 81e7f0a: Packages ship what their manifests list. Every published package now carries the MIT `LICENSE` file: the manifests listed it but the tarballs did not have it, so `prepack` copies the repository's one LICENSE in and `postpack` removes the copy. `a2a-copilot`, `a2a-claude`, `a2a-codex` and `a2a-opencode` ship `server.sh`, which the shipped `agents/*/start.sh` scripts execute. Core takes `SimpleSpanProcessor` from `@opentelemetry/sdk-node` itself and declares `@opentelemetry/sdk-trace-base` as an optional peer for the fallback, so OpenTelemetry start-up no longer depends on an undeclared package being hoisted.
- f58692c: A turn that reaches `timeouts.prompt` now **fails** the task in a2a-copilot and a2a-opencode (code `timeout`, message "Prompt timed out after N ms."), and the backend turn is stopped (`session.abort()` in Copilot, the session abort on the OpenCode server). Before, the task ended `completed` with the text received so far and the backend kept working. _Behaviour change._ a2a-claude and a2a-antigravity already failed such a task.

  - core: new `promptTimeoutFailure(timeoutMs)` and `PromptTimeoutError`, so every provider reports the timeout the same way. a2a-claude uses it (same message as before).
  - a2a-opencode: the polling fallback fails the same way when it runs out of time; the dead `300000` fallback and the schema text for `timeouts.prompt` now say the real default, `600000`.
  - Not changed: a timeout error raised by the Copilot SDK itself (a `session.error` whose message contains "timeout") still completes the task with a truncation note.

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

## 0.4.1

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

## 0.4.0

### Minor Changes

- f3c7062: Handle Claude rate limit events instead of failing the turn generically.

  Rate-limit signals were previously unrecognised: `rate_limit_event`,
  `system/api_retry`, and assistant `rate_limit` errors all fell through to a
  debug log, and the turn surfaced as `failed` with `"Error during execution."`

  A rejection now ends the turn immediately with an `input-required` status naming
  the limit type and reset time, plus structured metadata (`reason`,
  `rateLimitType`, `resetsAt`, `resetsAtIso`, `utilization`, and `errorCode` /
  `canPurchaseCredits` when the SDK reports them). The task stays non-terminal, so
  the client continues the same conversation on the same task once the limit
  resets. Configurable via `rateLimit.taskState` for clients that require a
  terminal state.

  This does not shorten the SDK's own retry behaviour: a `system/api_retry` is
  deliberately treated as a warning that does not end the turn, so the SDK's
  internal retries still run to exhaustion inside the same `timeouts.prompt`
  window. The turn ends only once the SDK gives up and emits an assistant
  `rate_limit` error. Those retries are at least visible now, as `rate_limit`
  sideband events with `action: "retrying"` carrying the SDK's `attempt`,
  `maxRetries`, and `delayMs`.

  A rejection whose overage window is still open is treated as a warning rather
  than a rejection, since the request may proceed on overage credits; if it does
  not, the assistant `rate_limit` error still ends the turn. Limit details are
  never fabricated — a limit type or reset time is inherited by a later signal
  only from a snapshot that reported pressure, utilization is never inherited, and
  a reset time that is not in the future is dropped.

  Adds a `rate_limit` sideband event type to `@a2a-wrapper/core`, gated by
  `features.emitRateLimitEvents`.

- 41e2d82: Hold the A2A Task open while Claude has background work in flight.

  A Task used to reach a terminal state as soon as Claude's first turn ended —
  even when that turn had just started a background process and said it was
  waiting on the result. A2A gives an agent no way to open a new turn against a
  terminal Task, so the follow-up report had nowhere to land.

  The Task now stays in `working` for as long as Claude reports background work
  running, and completes only once a turn ends with nothing left. Each turn
  publishes its own `response` artifact and a non-final `working` status update
  whose `metadata.backgroundTasks` lists what is still in flight. Chains of any
  length work this way, as rounds of one Task rather than several Tasks.

  Controlled by `features.holdTaskForBackgroundWork` (default `true`; set
  `false` for the old complete-at-first-result behavior) and
  `features.emitBackgroundTaskEvents` (default `true`), which publishes a new
  `background_tasks` sideband event — added to `@a2a-wrapper/core` — each time
  the live set changes.

  Bumps `@anthropic-ai/claude-agent-sdk` from `0.3.202` to `0.3.245`. The
  feature needs at least `0.3.235`, the first version to emit
  `background_tasks_changed`.

  Three changes apply even with `holdTaskForBackgroundWork` off:

  - Queries now use streaming input rather than a string prompt. A string prompt
    makes the SDK close the CLI subprocess's stdin on the first result, which
    ends the process before a second round is possible. This is not switchable.
  - `agent_started` / `agent_finished` are emitted once per A2A Task rather than
    once per SDK turn.
  - A success result with empty text no longer publishes an empty `response`
    artifact.

  See the a2a-claude README for caveats, including how `claude.maxTurns` and
  `timeouts.prompt` now span a held-open Task's rounds.

- ddc0861: Allow `timeouts.prompt` to be disabled by setting it to `0` (or any value `<= 0`). Previously every turn was bounded at ten minutes by default with no way to opt out, which cut off legitimately long-running turns.

  Negative values were also a footgun: `setTimeout` coerces a negative delay to the next tick, so `prompt: -1` — the intuitive spelling for "no timeout" — aborted the turn immediately instead of disabling the bound. The timer is now armed only for positive values, matching the "set to `0` to disable" convention already used for `healthCheck`.

- a9101a1: **Breaking:** a rate limit now always fails the task. The `rateLimit.taskState`
  config option is removed.

  It previously defaulted to `input-required`, on the reasoning that leaving the
  task open let the client continue the same conversation. That reasoning does not
  hold:

  - **The interrupted turn cannot resume.** `ctx.task` only suppresses the initial
    `Task` record; the prompt sent is always the new user message, and there is no
    replay or continue-previous-turn logic. A follow-up on the open task is just a
    new prompt appended to the conversation — exactly what a new task would send.
  - **Continuity never depended on the task state.** It comes from the
    `contextId` → Claude session mapping in `SessionManager`, which is indifferent
    to how a task ended. A new task on the same `contextId` resumes the identical
    Claude session.
  - **`input-required` means the agent lacks information.** A rate limit lacks
    quota; nothing the client sends unblocks it, only elapsed time. Clients with
    generic `input-required` handling would prompt a human for input nobody wants.
  - Publishing a non-terminal state alongside `final: true` was also internally
    inconsistent.

  The status message now always points at the `contextId` rather than the closed
  task, and still carries the structured metadata (`reason`, `rateLimitType`,
  `resetsAt`, `resetsAtIso`, `utilization`) that an orchestrator needs to schedule
  its own retry. `features.emitRateLimitEvents` is unchanged.

  Migration: remove any `rateLimit` block from your config. If your orchestrator
  alerts on failed tasks, key the suppression on `metadata.reason === "rate_limit"`.

- 3ec9e49: **Breaking:** session expiry is now disabled by default (`session.ttl` defaults
  to `0`), and the background cleanup sweep with it (`session.cleanupInterval`
  also defaults to `0`). Set `"session.ttl": 3600000` and
  `"session.cleanupInterval": 300000` to restore the previous behaviour.

  Previously sessions expired one hour after their **first** message regardless of
  activity, which silently dropped the `contextId` → Claude session mapping and
  made a conversation lose all of its context with no error and only an
  `info`-level log line. Evicting the record reclaimed no disk either — the wrapper
  never deletes SDK session files, so eviction orphaned the transcript rather than
  removing it.

  `session.ttl <= 0` now disables expiry in both eviction paths. A positive `ttl`
  behaves as before.

  `cleanupInterval` is only ever consulted when `ttl > 0` — with expiry off there
  is nothing to sweep — so leaving it at `300000` alongside `ttl: 0` was dead
  configuration that read as if it did something. It now defaults to `0` to match,
  and both example configs drop it entirely. If you set `ttl` on its own you get
  expiry via the lazy check in `getOrCreate`, but a context that is never used
  again holds its record until the process exits; set `cleanupInterval` too if you
  want that reclaimed. Both disabled states are now logged at startup, so neither
  can be lost silently.

  Known consequence: if a Claude session's on-disk transcript is removed while the
  server is running, the stored `contextId` → `sessionId` mapping is now pinned for
  the life of the process instead of being evicted within the hour, so turns on
  that context keep failing to resume until the server restarts. Previously the
  one-hour expiry masked this by self-healing.

- b3673aa: Add marketplace plugin support: `claude.marketplaces` and `claude.enabledPlugins` map to the SDK's flag-tier `settings` (`extraKnownMarketplaces` / `enabledPlugins`), so the SDK fetches and installs plugins itself — no pre-baked plugin directories, and no dependence on `settingSources` (marketplace plugins load even under full isolation).

  Because the SDK installs marketplace plugins asynchronously by default — installing nothing, reporting no error, and loading zero plugins on every subsequent run — the wrapper sets `CLAUDE_CODE_SYNC_PLUGIN_INSTALL=1` for those sessions and runs a startup preflight that verifies every enabled plugin actually loaded, failing `initialize()` with the missing plugin names if not. The preflight diffs the session init message's plugin list rather than the `plugin_install` events, which report per-marketplace status and so read as successful even when the named plugin does not exist. The probe costs no tokens (init precedes any model call) and warms the plugin cache.

- 9e47b08: Add `claude.effort` and `claude.thinking`, mapping onto the Claude Agent SDK's `Options.effort` and `Options.thinking`. `effort` accepts `low`/`medium`/`high`/`xhigh`/`max` and is also settable via the `CLAUDE_EFFORT` environment variable; `thinking` accepts `{ type: "adaptive" }`, `{ type: "enabled", budgetTokens?, display? }`, or `{ type: "disabled" }`.

  Both are additive and optional — `claude.model` remains a plain string and `claude.fallbackModel` is unchanged. Values are validated at `initialize()`, so an unsupported effort level or a malformed `thinking` object fails at startup with a message naming the allowed values rather than surfacing as an SDK error mid-task.

  Also fixes `features.emitThinkingEvents` producing no events at all. The SDK leaves `thinking.display` at `"omitted"`, so thinking blocks arrive with an empty string and the mapper's non-empty guard drops every one of them. When thinking events are enabled the wrapper now requests `display: "summarized"` — supplying a full `{ type: "adaptive", display: "summarized" }` when no thinking config is set, and filling in `display` on an explicit `adaptive`/`enabled` config that omits it. An explicit `display` (including `"omitted"`) and `{ type: "disabled" }` are both left untouched. Note that with thinking events on and no `claude.thinking` of your own, this turns adaptive thinking on and it costs thinking tokens.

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

## 0.2.0

### Minor Changes

- 219f014: New wrapper: a2a-claude exposes Claude Code (via @anthropic-ai/claude-agent-sdk) as a spec-compliant A2A server — codex-parity feature set: streaming, per-context session resume, cancellation, permission-mode guardrails, MCP servers, A2A sub-agent delegation, memory materialization, and sideband observability events.
