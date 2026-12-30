# a2a-antigravity

## 1.4.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

### Patch Changes

- Updated dependencies [1c6013b]
  - @a2a-wrapper/core@3.7.0

## 1.3.1

### Patch Changes

- 53634d0: `${VAR}` is filled in inside the `url` of an MCP server, as it already was in arguments, environment values and headers (#175). A tool that takes its key in its address (`https://mcp.example.com/mcp?apiKey=${API_KEY}`), or that is at another address in each environment (`${SERVER_URL}/mcp`), now works from a config that holds neither. In the query string the value is URL-encoded, also for a2a-antigravity, which filled it in as it was. When the variable is not set the text stays as it is (a2a-antigravity leaves the address out, as before).
- Updated dependencies [53634d0]
  - @a2a-wrapper/core@3.6.0

## 1.3.0

### Minor Changes

- f9fad66: New `workspace` block: folder, base instructions and skills from local folders or Git repositories. Instructions go into the system instructions, together with the project's `AGENTS.md` and `GEMINI.md`, and skills into the SDK's `skills_paths`. Before, `memory` wrote files the SDK does not look for. The project's files are never overwritten. A configured skill that is missing stops the start. `--fetch-skills` fetches the skills and exits. `memory` keeps working as the old name.

### Patch Changes

- 7767647: Security: a project in which the server is started can no longer bring its own programs.

  - a2a-antigravity: the check for the Python SDK at start, and `a2a-antigravity setup`, no longer load Python modules from the current folder. Before, a `google/antigravity/__init__.py` there was run, on every system.
  - Windows: `python3` (a2a-antigravity) and `codex` (a2a-codex: to list the models when the model is `auto`, and with `codex.codexPathOverride` set to a name without a path) are looked up in the `PATH` alone. Before, a file with that name in the current folder or in the workspace was run instead.
  - Core has `findProgram` for this.

- Updated dependencies [7767647]
- Updated dependencies [84f257d]
  - @a2a-wrapper/core@3.5.0

## 1.2.3

### Patch Changes

- 128285e: The config schema accepts the new core `agentCard.extensions` list (extra entries for the card's `capabilities.extensions`).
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

- 3fb8dc4: `interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`): `antigravity.policies.mode` is
  effectively `allowAll` and the model's `ask_question` is not enabled, so nobody is ever asked. `policies.mode: "custom"` with
  only `deny` rules, and `autoAnswer` decline rules, still deny (the bridge then holds each call that could act and core accepts
  it). An explicit `policies.mode: "denyAll"` or a custom list with an `allow` rule is refused at start-up with a message naming
  both settings. Logs a warning and the effective access at start-up: use it only in a container or VM. The default (`auto`)
  behaves as before.
- 5b65519: Permission prompts and model questions can go to the A2A client (`interactions`, `--interactions ask`,
  `INTERACTIONS_MODE`), as in a2a-claude, a2a-copilot and a2a-opencode. The default (`auto` with no `autoAnswer` rules)
  behaves as before. `auto` WITH `autoAnswer` rules does change behaviour: every call that could act is held for the rules,
  and what no rule answers is denied, even under `policies.mode: "allowAll"`. In `ask`
  mode every tool call that could act is held until it is explicitly allowed, explicit policy denies stay denied, and the
  SDK's `ask_question` is enabled (with interactive agent behavior).

  The private bridge protocol is now version 3: a custom `antigravity.bridgePath` must be updated, and a custom
  `BridgeLike` implementation needs `answer()`.

  An MCP permission request carries `mcpServer` and `mcpTool` in its subject, so `autoAnswer` rules can match
  `{ "action": "mcp", "mcpServer": "<server>" }` the same way on every wrapper. Risk labels follow the common table of core
  (reads `low`, fetches and MCP tools `medium`, shell, edits, sub-agents and schedules `high`).

### Patch Changes

- d25a97e: Pin the whole Python dependency tree in `requirements.txt`, so `a2a-antigravity setup` and the Docker image install the same
  versions every time. `google-antigravity` stays at 0.1.24. On Intel macOS only, `cryptography` is held at 48.0.1, the last release with a wheel for it; that release has known
  advisories (fixed in 49.0.0 and 50.0.0). Other platforms get a current release.
- Updated dependencies [3fb8dc4]
- Updated dependencies [95c07be]
  - @a2a-wrapper/core@3.1.0

## 1.0.0

### Major Changes

- 51936fa: a2a-antigravity is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81). Core owns everything A2A (task lifecycle, cancel ordering, queueing, the per-context lane, the persisted context binding); the wrapper drives the Google Antigravity SDK through its Python bridge. Agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts, `x-usage`, multi-turn by `contextId`, MCP servers, model handling, config, CLI, environment variables and the Python setup are unchanged, checked by a golden test against the previous executor (20 recorded scripted-bridge scenarios).

  ## Breaking

  - `AntigravityExecutor` and `SessionManager` are removed from the public API, with no shim. `AntigravityProvider` replaces them: it implements `ProviderExecutor` of `@a2a-wrapper/core`.
  - `createA2AServer(config)` now takes `(config, { runStore?, eventTransport? })` and returns `{ provider, registry, ... }` (a `ProviderServerHandle`); there is no `handle.executor` (see below).
  - The private bridge protocol is version 2. A custom `antigravity.bridgePath` must speak it. `BridgeClient.openSession` takes `(sessionId, { conversationId? })`.

  Client-visible differences: the redundant `submitted` status is gone; a completed status also carries `urn:a2a-wrapper:usage:v1`; a failed status carries `code` (`auth`, `backend`, `invalid_request`, `rate_limit`, `timeout`, `unavailable`); the response artifact id is `response-<taskId>-<turn>`; `agent_finished` follows the artifacts of the events before it; a bridge that dies or a prompt timeout closes the lifecycle with `agent_error`; a turn the backend cancels on its own fails the task instead of reporting `canceled`.

  With `antigravity.conversationId` configured (one conversation shared by all contexts) no context is bound to a conversation and every message opens its own SDK session on it; before, a context kept its SDK session between messages.

  ## Fixed

  - Cancel published `canceled` twice, and a turn canceled while queued still ran.
  - A cancel that arrived before the SDK answered sent no halt request.
  - `subAgents` failed start-up with the reserved `a2a-subagents` MCP key.
  - Concurrent first requests could start two bridge processes.
  - A library printing to stdout could corrupt the bridge protocol.

  ## New

  - Resume by conversation id: the SDK conversation is bound to the `contextId` and resumed after the Python process or the server restarts. Needs `antigravity.saveDir` and, across server restarts, a persistent `runStore`; otherwise the context starts a new conversation.
  - Messages to a running task are queued by core (Antigravity has no steering) and `interrupt` works.
  - `session.idleTtl` (optional). `session.ttl` keeps its meaning: the maximum age of a context's conversation.

  Verified live with `gemini-3.1-flash-lite`: send, streaming, multi-turn, resume after restart, cancel, queue and interrupt, an MCP tool call, and per-turn usage. Not verified: structured output, thought events, built-in tools such as `run_command`, Vertex/ADC.

  ## Breaking: no A2A SDK types in the public API (#112)

  - `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (the served card is byte-for-byte unchanged).
  - The server handle is core-typed (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`); `handle.executor` is no longer part of the type. SDK-typed objects are in `@a2a-wrapper/core/legacy`.
  - The build now removes `dist` first, so removed files can no longer be published.
  - A warning is logged at start-up when `antigravity.conversationId` is set without `saveDir` (every message then fails with the SDK's "cannot resume" error).

### Minor Changes

- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

- e4557b3: Python environment discovery:

  - **`a2a-antigravity setup --venv-dir <path>` is now found by later server starts.** `setup` records the directory in a `venv-location` file next to the default environment; a plain `setup` goes back to the default. Before, the server only looked at the default place and silently ran `python3` from `PATH` instead.
  - **`A2A_ANTIGRAVITY_VENV` (the exact directory) now wins over `A2A_ANTIGRAVITY_HOME`** when both are set. Before, `A2A_ANTIGRAVITY_HOME` won. _Behaviour change for setups that export both._
  - `--help`: `--python` no longer claims `python3` is the default (the environment made by `setup` is preferred when it exists).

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

- 5420063: Upgrade the pinned `google-antigravity` Python SDK from 0.1.5 to 0.1.24 (#87). The bridge now passes `capabilities.compactionThreshold` through `CompactionConfig` on the agent config, because `CapabilitiesConfig.compaction_threshold` is deprecated in the SDK. Python >=3.10 is still supported. Note the SDK's own changes: `ASK_QUESTION` is no longer in the default tool set, and the built-in `START_SUBAGENT` tool was renamed `INVOKE_SUBAGENT`.
- 8a7e7d3: Default `model` is now `auto` everywhere: no wrapper pins a model name in code (#95).

  - Core: new `AUTO_MODEL`, `isAutoModel` and `normalizeModel`. Unset, empty, `auto` and `default` (any case) all mean "let the provider choose".
  - a2a-copilot: the default changes from `claude-sonnet-4.5` to `auto`, passed as the literal `auto`, which the Copilot runtime accepts (the old default is rejected by the runtime bundled with `@github/copilot-sdk` 1.0.34). Example configs no longer pin models. A custom BYOK provider still requires an explicit model.
  - a2a-codex: `auto` (the new default) picks the first model Codex lists for the logged-in account (`codex debug models`, then the `models_cache.json` fallback, then Codex's own default), so a stale model pinned in `~/.codex/config.toml` is no longer inherited. Explicit names still win.
  - a2a-claude, a2a-opencode, a2a-antigravity: `auto`/`default`/empty resolve to unset so the backend applies its own default.

- 519ea51: A prompt timeout uses the failure every wrapper shares (core's `promptTimeoutFailure`): code `timeout` as before, with the text `Prompt timed out after <n>ms.` (it was `Prompt timeout after <n>ms`).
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

## 0.2.2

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

## 0.2.1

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

## 0.1.1

### Patch Changes

Initial release of `a2a-antigravity`, an A2A protocol wrapper for Google Antigravity.

This package exposes Antigravity as a standalone HTTP A2A agent while keeping the public wrapper in Node/TypeScript. The Google Antigravity SDK remains isolated behind a private Python subprocess and JSONL bridge.

**Features:**

- **A2A-compliant server** - Agent Card, JSON-RPC, REST, and health endpoints via `@a2a-js/sdk`.
- **Google Antigravity SDK integration** - backed by `google-antigravity==0.1.5` through a private Python bridge.
- **Managed Python setup** - `a2a-antigravity setup` creates a virtual environment, installs bundled requirements, and verifies `google.antigravity` imports.
- **Gemini and Vertex auth** - supports Gemini API key auth and Vertex/ADC project/location configuration.
- **Tested Flash-Lite model** - example configs use `gemini-3.1-flash-lite`.
- **Command policy examples** - default config keeps SDK command policy defaults; `config.run-command.json` demonstrates trusted-workspace `run_command` enablement.
- **Sideband trace artifacts** - lifecycle, tool-start, usage, error, and response artifacts are mapped into A2A trace artifacts.
- **MCP passthrough** - stdio and Streamable HTTP MCP server configs are translated into Antigravity SDK config.
- **Memory materialization** - memory files are written to `AGENTS.md` and `.antigravity/skills/` before session startup.
- **A2A sub-agent delegation** - sub-agents are exposed through the shared `a2a-mcp-skillmap` bridge.
- **Subprocess lifecycle hardening** - bridge spawn errors, unexpected exits, write failures, shutdown, and signal handling are surfaced cleanly instead of hanging requests.
- **CI coverage** - GitHub Actions verifies TypeScript build/test plus managed Python setup and package contents before publish.

**Operational notes:**

- The default A2A port is `3040`, intentionally offset from `a2a-claude` on `3030`.
- The npm package does not run `pip` during install. Run `a2a-antigravity setup` once before starting the server, or provide your own Python with `ANTIGRAVITY_PYTHON`.
- `run_command` is denied by the Antigravity SDK default policy unless explicitly allowed.
