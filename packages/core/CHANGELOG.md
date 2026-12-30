# Changelog

## 3.7.0

### Minor Changes

- 1c6013b: `a2a-<name> models` lists the models the agent can use now, and `a2a-<name> models --json` does so for a program. It asks the provider with the agent's own sign-in and config, starts no server and sends nothing to a model, so whoever offers a choice of models no longer needs a list that is out of date with the provider's next release. When there is no list it says why (signed out, an account without one, a server that does not answer, a provider that has no way to list), also as JSON. a2a-antigravity and a2a-acp have the command and always answer that they cannot list.

  a2a-codex: `auto` now takes its model from the Codex that runs the turns. Before, it asked the `codex` in the `PATH`, which is often another version with other models, and in an image was usually missing.

  a2a-opencode: `--log-level` and `LOG_LEVEL` now count for every line that is logged. Most were logged at `info` whatever the level.

## 3.6.0

### Minor Changes

- 53634d0: `${VAR}` is filled in inside the `url` of an MCP server, as it already was in arguments, environment values and headers (#175). A tool that takes its key in its address (`https://mcp.example.com/mcp?apiKey=${API_KEY}`), or that is at another address in each environment (`${SERVER_URL}/mcp`), now works from a config that holds neither. In the query string the value is URL-encoded, also for a2a-antigravity, which filled it in as it was. When the variable is not set the text stays as it is (a2a-antigravity leaves the address out, as before).

## 3.5.0

### Minor Changes

- 84f257d: New `workspace` config block with the same shape for every wrapper: `directory`, `instructions` (a file or text) and `skills` (local folders, or Git repositories by commit, tag, branch or default branch). It can also be the path of a JSON file, so that several agents share one block. Core exports what a wrapper needs for it: `applyWorkspaceBlock`, `prepareWorkspace`, `placeSkills`, `assembleSkills`, `findProjectSkills`, `besideConfigured`, `readProjectInstructions`, `joinInstructions`, `confirmSkills`, `fetchSkills` and `agentId`. `memory` is deprecated. With `A2A_UNTRUSTED_SKILLS=1`, no skill can approve tools or run hooks, for programs that start agents from configs of other people.

### Patch Changes

- 7767647: Security: a project in which the server is started can no longer bring its own programs.

  - a2a-antigravity: the check for the Python SDK at start, and `a2a-antigravity setup`, no longer load Python modules from the current folder. Before, a `google/antigravity/__init__.py` there was run, on every system.
  - Windows: `python3` (a2a-antigravity) and `codex` (a2a-codex: to list the models when the model is `auto`, and with `codex.codexPathOverride` set to a name without a path) are looked up in the `PATH` alone. Before, a file with that name in the current folder or in the workspace was run instead.
  - Core has `findProgram` for this.

## 3.4.0

### Minor Changes

- 128285e: Per-turn run options. The message metadata key `urn:a2a-wrapper:run-options:v1` (`RUN_OPTIONS_META_KEY`, listed in `WIRE_EXTENSIONS`) carries `{ model?, effort? }`; core parses it with `parseRunOptions` into the new `CoreRequest.runOptions` (`CoreRunOptions`) for the message that starts a turn. A value that is not an object, fields that are not non-empty strings and unknown fields are dropped without an error, and providers that do not opt in ignore it. New `agentCard.extensions` (`AgentCardExtensionConfig`: `uri`, `description`, optional `required`) lets a provider add entries to `capabilities.extensions` on the v1.0 and the legacy v0.3 card.

### Patch Changes

- 564c86a: Sub-agents: the bridge is now `a2a-mcp-skillmap` 1.0.1. A sub-agent that accepts plain text next to other input modes, such as a LangGraph Agent Server, now receives the message as text; with 1.0.0 it got a data part it does not read.

## 3.3.1

### Patch Changes

- 4159f34: When a task is canceled, a tool call that was still running is reported with state `canceled` before the task's final status. Before, clients never heard how it ended.

## 3.3.0

### Minor Changes

- 6faa10f: Security: protect a locally running agent against web pages (DNS rebinding and cross-site requests). A request that arrives over loopback is now refused (HTTP 403) when its `Host` header is a DNS name that does not belong to the server, or when a browser marks it as a state-changing request from another web site (`Sec-Fetch-Site: cross-site`).

  **Upgrade note:** nothing changes for requests to an IP address, `localhost`, the machine's hostname, `host.docker.internal`, `host.containers.internal` or `server.advertiseHost`, or for requests that do not arrive over loopback. If a reverse proxy or tunnel (nginx, Caddy, ngrok, cloudflared, ...) **on the same machine** forwards a public hostname to the agent, add that name before or while upgrading, or those requests get a 403:

  ```json
  { "server": { "allowedHosts": ["agents.example.com"] } }
  ```

## 3.2.0

### Minor Changes

- e28fa74: Sub-agents now run a2a-mcp-skillmap 1.0.0 (was 0.2.1).

  - **Tool names follow your config.** Each agent's `name` is passed to the bridge, so its tools are named `{name}__{skillId}` as documented. Before, the bridge took the prefix from the agent card's own name, so an agent whose card name differed from `name` got differently named tools.
  - **`name` is limited to 32 characters** (letters, digits, hyphens and underscores), the bridge's own limit. A longer name now stops start-up with `invalid_name`.
  - **New `task_reply` tool.** When an agent pauses to ask for input (`input-required`), the result carries the question and a `requestId`, and the model answers with `task_reply` or declines with `task_cancel`. With a2a-codex the bridge's tools are pre-approved, `task_reply` included.
  - **Results changed shape.** The answer comes as text, followed by a small JSON block with the task id and state.
  - **Text-only skills get plain text.** A skill with no `inputSchema` that accepts text now receives the message as a text part instead of a data part `{ skillId, args }`. A sub-agent that read `skillId` to pick a skill should declare an `inputSchema` on its skills.

  See the [sub-agents guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/sub-agents.md).

### Patch Changes

- 051b18e: The v0.3 agent card names the REST interface `HTTP+JSON` (the v0.3 `TransportProtocol` value) in `additionalInterfaces`. It said `REST`, so a v0.3 client that selects a transport from the card, such as the official Python `a2a-sdk`, could not find the REST endpoint and could only use JSON-RPC. The endpoint itself and the v1.0 card are unchanged. Only a hand-written client that looks for the string `REST` in a v0.3 card is affected: look for `HTTP+JSON` (see the Upgrading guide).

## 3.1.0

### Minor Changes

- 3fb8dc4: New interaction mode `interactions.mode: "allow-all"` ("no permissions, accept everything, nobody is ever asked"). In this
  mode the run runtime never presents an interaction: `autoAnswer` rules are evaluated first (an explicit `decline` still
  denies), a permission or confirm interaction no rule answers is answered `allow_once` by core, and anything that cannot be
  accepted (a question, a form, a sign-in) is `unavailable` with the new code `policy-allow-all`. `CoreRequest.interactionMode`
  and `InteractionPolicy.mode` can now be `"allow-all"`. New helpers for wrappers: `INTERACTION_MODES`, `parseInteractionMode`,
  `allowAllAnswer`, `ALLOW_ALL_WARNING`, `logAllowAll` (the start-up warning and effective-access line) and
  `assertNoAllowAllConflict` (refuse a provider setting that contradicts the mode, naming both settings), `isAllowAll`, and
  `isApprovingRule` / `nonApprovingRuleConflicts` (for a backend that cannot ask: refuse an `autoAnswer` rule that is not an
  explicit approval). `CoreRequest.autoAnswerRules` reports how many rules the runtime's policy has, next to `interactionMode`.
  Wrappers parse `INTERACTIONS_MODE` and `--interactions` with `parseInteractionMode`, so a typo (`allow_all`) is an error, not
  ignored. The default stays `auto`.
- 95c07be: The interaction subject has `mcpServer` and `mcpTool` for an MCP call, the same on every provider (`tool` stays
  provider-native), and `autoAnswer` rules can `match` on them: one rule `{ "match": { "action": "mcp", "mcpServer": "vault" },
"answer": { "decline": true } }` works across wrappers. New `ACTION_RISK`, the one `risk` label per `action` (read `low`,
  fetch and MCP `medium`; execute, edit, sub-agent and schedule `high`) that wrappers use so labels agree. A subject's
  `mcpServer` / `mcpTool` must be non-empty strings.

  `mcpServer` / `mcpTool` of a rule and of a subject are compared after turning every character outside `[A-Za-z0-9_-]` into `_`
  on both sides (new `normalizeMcpName`), so `my.vault` matches however a provider spells it. A subject's `mcpServer` / `mcpTool`
  needs `action: "mcp"` and a non-blank name. An `autoAnswer` rule with an unknown `match` key (a typo such as `mcpserver`
  used to be an empty match, which matches everything) or a value that is not a string or a list of strings is now refused at
  start-up with an error naming the rule.

## 3.0.0

### Major Changes

- 18622db: Only core knows A2A and its SDK: the main entry point exports no type of `@a2a-js/sdk` any more (#112, epic #81).

  ## Breaking and migration

  - Everything with an SDK-typed signature moved, with unchanged behaviour, to `@a2a-wrapper/core/legacy` (deprecated): the SDK type re-exports (`AgentCard`, `Message`, `Part`, `TaskState`, `TaskStatusUpdateEvent`, `TaskArtifactUpdateEvent`, `ExecutionEventBus`, `RequestContext`), `createA2AServer` / `ServerOptions` / `ServerHandle` / `A2AExecutor` / `createCli`, the `publish*` helpers, `extractUserText`, `A2ATransport`, `resolveTransport`, `TaskRunRegistry` and friends, `CoreExecutor`, the bus and task store pieces, the executor telemetry helpers, the A2A adapter functions and `createTestServer`. Change the import path.
  - `buildAgentCard` returns core's own `AgentCard`; `AgentCardSigningOptions` is core-typed (`privateKey: CryptoKey | KeyObject | JsonWebKey`; `protectedHeader.alg` is required). The served card is unchanged.
  - `ProviderServerHandle` no longer types `executor`; `ProviderServerOptions.registerRoutes` takes `(app)` only.
  - `createProviderTestServer` returns a server without `handler` and with an opaque `taskStore`.
  - The build now removes `dist` first, so removed files can no longer be published.

  See the table in core's README.

### Minor Changes

- 4787965: Add the core-owned run runtime and cancel entry point (#107). `RunRegistry` owns one run per task with a single terminal claim shared by complete, fail, reject, cancel and expiry; `cancel(taskId, by)` claims synchronously, settles pending interactions and queued messages, publishes exactly one `canceled` status before awaiting anything and runs `provider.abort` in the background, applying the `AbortOutcome` (binding cleared and `release` called on `discard`). Cancel now works at `input-required` after `execute()` returned, `interrupt` stops a turn without ending the task, two `execute()` calls never run the provider concurrently, and the next turn of a context waits for the abort to settle. Orphans (a task the SDK cancels with no event bus, or left active across a restart) reach `abortOrphan` through `OrphanGuardTaskStore` and `RunRegistry.sweep`. Also adds `InMemoryRunStore`, `CoreExecutor`, `RunEventBusManager`, the opt-in `runRegistry` server option and the `unknown` queued-message state. `TaskRunRegistry` is unchanged for wrappers: it is now a shim over the same run handle.
- 340a8ec: Core pieces the Claude provider needs (#111), all additive for wrappers; behaviour change in one place, below.

  - **A rebind to a different session ref resets the binding's `createdAt`** (the owner is kept; binding the same ref again keeps it). `bindingMaxAgeMs` therefore measures the age of the session the binding names, also when a provider replaces a context's session without deleting the binding first. This changes what a rebind did before (it kept `createdAt`), and the existing core test that asserted it is updated.
  - `CoreError.meta`: JSON-safe machine-readable extras rendered as metadata of the failed or rejected status (`code` and `retryable` win over a key of the same name), so a wrapper keeps details such as a rate limit's reset time.
  - `createResponseStream` accepts an optional artifact `id` (default `response-<uuid>`).

- 23d46bf: Add context binding persistence and resume after a restart (#110, part of #81; also what Codex thread resume, #100, needs once that wrapper is migrated). `run.bind(session)` now persists a `ContextBinding` (owner and tenant of the caller, timestamps, `lastUsedAt`, `session` with an `issuer` of `<provider id>@<ProviderInfo.sessionFormat ?? "1">`, so a version bump keeps every conversation) through the `RunStore`: a rebind replaces it, a bind after a cancel or from a stale turn is dropped, writes of one context are applied in call order, and `bind` throws a `TypeError` for an empty `ref` or a `meta` that cannot be stored. When a request arrives for a context core loads the binding AFTER the context's lane slot is held and hands it to the provider as `CoreRequest.session`, with these rules: another caller's (or tenant's) context is refused (task `rejected`, `CoreError.code: "forbidden"`, spec 13.1; never a silent fresh session), a binding written by another provider or session format (new optional `ProviderInfo.sessionFormat`; `RunRegistryOptions.issuer` overrides the derived issuer; `%` and `@` are escaped in it; an unknown provider identity matches nothing) is discarded, never replayed and never released, an expired one (`RunRegistryOptions.bindingTtlMs`, default none) is dropped, `authorize(by, "resume", target)` stays the choke point, and a resume touches `lastUsedAt`. New `CoreError.code` `session-not-found` (`SESSION_NOT_FOUND`, `SessionNotFoundError`): a provider that cannot resume `request.session` reports it and core deletes the binding, waits for the first `provider.run` to settle (bounded by `abortTimeoutMs`; otherwise the turn fails with the code and the abandoned call gets a best-effort `abort`) and retries the SAME turn once with no session (never twice, never after the turn published output). New optional `ProviderExecutor.probeSession(session)` (`"alive" | "gone" | "unknown"`) used by `validateBindingsOnStart` (default `false`; `RunRegistry.sweep()` then reports `SweepReport.bindings`), and `RunRegistry.sweepBindings({olderThanMs?})` removes idle bindings older than the TTL and never those of a context with a live, parked or orphaned run. `RunStore` gains `listBindings`, `touchBinding` and a compare-and-delete `deleteBinding(contextId, ifRef?)` that now resolves a boolean (custom stores must add them; `runStoreContractTests` covers them); `ContextBinding` gains an optional `lastUsedAt`; `ExecuteInit` gains an optional `tenant` that `CoreExecutor` fills from the call context. An abort outcome of `discard` (also after a restart, through `abortOrphan`) clears the binding only when it still names the aborted session and never sends a mismatched issuer's ref to `release`.
- 0d58392: Provider-contract follow-ups from the Copilot and Claude migrations (#124), all additive (design doc 3.16).

  - **Cumulative usage readings.** `run.reportUsage(reading)` and `RunObservability.recordCumulative(call, reading)`: a provider hands core a `cumulative` `CoreUsage` (with `series`, optionally `byModel`) and core returns the per-turn delta (`usageDelta`: per series and per model, a decrease starts a new epoch, never negative) against the previous reading, kept with the context binding (`ContextBinding.usageBaseline`) so it survives a restart. A lost baseline reports the whole reading only when the provider sets `CoreUsage.fresh`, otherwise nothing (never an over-report); a different series is a new total; rebinding another session ref resets the baseline. `RunObservability.usageNow()` returns what `finish()` reports without closing the lifecycle. `addModelUsage` is exported.
  - **`CoreRequest.turn`**: the 1-based per-task turn ordinal, persisted as `RunRecord.turnCount` (keeps counting after a restart), and `turnArtifactId(kind, taskId, turn)`.
  - **`run.settleSteer(handle, "requeue")`**: a provider-held steer that would be lost (an interrupt ends the backend process) becomes a core-queued message. Order after an interrupt: the interrupting message, then requeued steers in arrival order, then the messages that were already queued; persisted positions follow the same order.
  - **Behaviour change: an `interrupt` now runs NEXT**, ahead of messages that were already core-queued (it was appended behind them), as design doc 3.4 says. One existing test asserted the old order and is rewritten.
  - **Compatibility**: `CoreRequest.turn` is a new REQUIRED field and `run.bind` now returns a promise; hand-built `CoreRequest`s and fake `CoreTaskRun` views in wrapper test harnesses must be updated (none in this repository needed it).
  - A degenerate cumulative reading (missing, null or zeroed totals) never replaces the usage baseline; an interrupted, canceled or stale turn reports nothing, so its spend lands on the next turn of the session.
  - **`run.bind` resolves `"stored" | "dropped"`** (a caller that ignores the result keeps working; a live view still throws for an unstorable argument, a stale view never throws).
  - **`run.status({ meta })`**: a non-terminal status with metadata and no text.
  - **`CoreRequest.interactionMode`**: the mode of the runtime's interaction policy, so a provider need not guess it from its own configuration.

- 27defb6: Add the core-owned domain model and an A2A v1 adapter (additive, no existing export changed). New SDK-free types: `CorePart` (open union with an `unknown` member), `CoreTaskState`, `CoreRequest`, `CoreMessage` with `queue`/`steer`/`interrupt` delivery, `CoreInteraction` and `CoreInteractionResult`, `CoreUsage`, `SteerOutcome`, `AbortOutcome`, the `PendingInteraction`/`ContextBinding`/`RunRecord` persistence records, and the `ProviderExecutor` contract (`CoreTaskRun` is the provider-facing run). The adapter (`fromA2APart`, `toA2APart`, `fromA2ATaskState`, `toA2ATaskState`, `coreRequestFromContext`, `toStatusUpdate`, `toArtifactUpdate`, `renderInteraction`, `parseInteractionReply`, and friends) is the only new module that imports `@a2a-js/sdk`; unknown parts and task states round-trip instead of being dropped, and `isApproval` approves only an explicit `allow_*` selection.

  Review fixes to the same model (still unreleased, so folded in): a task is a sequence of turns (`queue` and `interrupt` run as the next turn of the same task, `SteerOutcome` has `queued`, `DeliveryResult` names task, message and holder, `abort` takes a reason, `CoreRequest` has `turnId`); a provider cannot name a task state (`CoreTaskRun.status` is replaced by `progress`, `reject` is added, `classifyState` makes callers handle unknown states, `TASK_STATE_UNSPECIFIED` is never sent); records carry a versioned owner header, are JSON-safe and round-trip through `encodeRecord` / `decodeRecord`; `CoreInteraction` is a union checked by `normalizeInteraction`, with withdrawal, a per-task FIFO, reply codes for text approvals and a fix for free-form "no" answers; `usageDelta` converts running totals to deltas per series and model with reset detection; adapter wire keys are versioned (`urn:a2a-wrapper:<name>:v1`), listed in `WIRE_EXTENSIONS` and declarable with `agentExtensionDeclarations`, with the old keys still read inbound. Second round: `CoreTaskRun.beginHeldTurn` / `dropHeld` for provider-held messages (a task is terminal only when nothing is queued or held), strict record codec (`$bytes:v1` marker, non-plain values throw), four-character `replyCode` salted by id and `seq`, `QueuedMessageRecord`, `OrphanInfo`, and a typed `signal.reason`.

- d5e560b: The A2A task store (task status, history, artifacts) can be replaced (#135): `createProviderServer` and every wrapper's `createA2AServer` take a `taskStore` option typed with core's own `TaskStore` interface, and core exports `InMemoryTaskStore`. Without the option nothing changes. No persistent store ships (#69) and the CLI cannot configure one. Pass a persistent `runStore` together with a persistent `taskStore`; work in flight still does not survive a restart, and one server process per store.

  Behaviour changes in core: an unfinished task that this server is not running is ended `failed` before a message, `tasks/get` or resubscribe for it is served; a reply is not stored if it cannot be checked for secrets; and store errors reach clients only as `task store unavailable` or `run store unavailable` (the cause is logged).

- ac774d3: Add the interactions runtime (#108, with #65 and #57 at the core level). `run.ask` is real for the `RunRegistry` path: core assigns the interaction id, `seq` and reply code, keeps a per-task FIFO with exactly one presented interaction, publishes `input-required` (`auth-required` for auth) through the adapter's `renderInteraction`, persists a redacted `PendingInteraction` through `RunStore` (new `putPending` / `getPending` / `listPending`) and parks the run. A reply is a second `execute()` on the same task: `handleReply` parses it against the presented interaction only (a text approval needs the reply code, stale or unknown replies are ignored with a re-prompt, unknown never approves) and the SAME `provider.run` continues. Interactions expire per kind (10 minutes, auth 30) through `registry.expire`, can be withdrawn with `AskOptions.signal`, and are canceled by cancel and by the end of the run. New `InteractionPolicy` (`interactionPolicy`, `mode: "auto" | "ask"`, `autoAnswer`; default `auto` keeps today's behaviour). The restart sweep now handles `interrupted` records: `provider.reattach(pending, runs)` for interactions with a handle, otherwise the task fails with "server restarted". `CoreExecutor` opens a reply's stream with the Task snapshot and closes the attachment at every park; a task-store publisher writes the A2A store for runs nobody consumes. Also moves `parseInteractionReply` to the SDK-free model (still exported from the adapter) and adds `RunPublisher.interaction`. Secret answers are also removed from the stored A2A task history (`OrphanGuardTaskStore`), concurrent replies cannot break each other's stream (`registry.beginReply`), `autoAnswer` rules apply in `auto` mode too, and the per-task publisher bookkeeping and store write queues are scoped to the registry and the store (no process-global maps).
- bb576d3: Orphan handling follow-ups (additive). Core no longer calls `provider.abortOrphan` for an orphaned run whose context has a LIVE run in the same registry (the startup sweep and the store-cancel path): the live run uses the context's session, so stopping it or discarding its binding would be wrong; the orphan is reported as confirmed and the binding is left alone. `OrphanInfo` gains the optional `heldHandles` (the provider-held steer handles core knows for the run) so a provider can cancel exactly those. The `abort` contract now states the interrupt rule: held steers are requeued into core (`settleSteer(handle, "requeue")`) on `interrupt` and cancelled and dropped on `cancel`.
- 4a5869b: Core pieces a wrapper needs to implement `ProviderExecutor` without touching the A2A SDK or an event bus (#111), all additive; wrappers still on the bus-based executor are unaffected.

  - `RunObservability`: the run-scoped replacement for `createExecutionObservability` + the usage accumulator plumbing. Its sideband emitter publishes the same `trace.*` artifacts through `run.artifact` (new `RunTransport`), `recordCall` / `setContextWindow` feed the usage accumulator (and `trace.usage` / `context_window` with `trackUsage`), and `finish()` / `error()` / `canceled()` close the lifecycle with exactly one terminal event (bounded wait) and return the `x-usage` metadata and the same totals as a `CoreUsage`.
  - `createResponseStream`: the `response-<uuid>` artifact (chunked or buffered) wrappers publish today, on a run.
  - `CoreArtifact.extensions` (rendered as the artifact's extension URIs), `corePartsText`, `InteractionsConfig` (the `interactions` config section: mode, timeouts, auto-answer rules), `resolveTransportWith` and `agentEventToTrace` (the shared A2A trace rendering).
  - `createProviderServer`: `createA2AServer` for a provider (builds the run runtime and the core executor).
  - Test harness for wrappers (`createProviderTestServer`, `createTestServer`, `summarizeEvent`, `summarizeTask`): serves a provider through the real SDK request handler and returns plain-data summaries, so wrapper tests need no SDK import.
  - `RunRegistryOptions.bindingMaxAgeMs`: a hard maximum age of a context binding, measured from `createdAt` and never extended by use (an over-age binding is deleted and released at resume, same path as the idle TTL, and removed by `sweepBindings`). Independent of `bindingTtlMs`.
  - `run.settleSteer(handle, "inserted" | "dropped")`: records the real delivery of a provider-held steer after the fact (record `done` or `dropped`, handle no longer held, no turn started; idempotent, silent after a cancel).
  - The `unavailable` outcome of `run.ask` carries a typed `code` (`policy-auto`, `interactions-disabled`, `invalid-request`, `internal`; open union, `reason` text unchanged) so a provider need not read its own configuration to decide approve or deny.

- 2df2406: Add steering of in-flight tasks (#109). A message sent to a RUNNING task carries a caller-chosen `delivery`: `queue` (the default; core's lane runs it as the next turn of the same task, persisted as a `QueuedMessageRecord` with the atomic `queued -> running` claim and an honest `position`), `steer` (the provider's `steer` handler returns `inserted`, `queued{handle}` or `rejected`; no handler means core queues it and says so) or `interrupt` (`abort(info, "interrupt")`, then the message is the next turn and the task stays non-terminal; no `abort` handler means a queue with the reason; an interrupt with no content parks the task in `input-required` marked `interrupted`). New `RunRegistry.deliver(taskId, message, by, request)` returns the `DeliveryResult` and is idempotent by message id (and `idempotencyKey`); every intent goes through `authorize(by, "queue" | "steer" | "interrupt", task)`. `steer` and `interrupt` are routed before the interaction reply path: they never answer an interaction (a steer waits behind it, an interrupt may preempt it). A non-final turn's result is now published as output. Over A2A, `RunEventBusManager` gives a message to a working task a private bus and `CoreExecutor` answers it with one Message carrying the result (`urn:a2a-wrapper:delivery-result:v1`), so the client never gets an error for a message that will be delivered, a blocking `message/send` returns at once and the running stream is untouched. Also `runStoreContractTests(factory)` (a reusable suite any `RunStore` can be verified against) and the S2 spike pinned as tests. A steer in flight when its turn ends no longer loses the message (it runs as the next turn, `reason: "turn-ended-during-steer"`), and reply claims are tokens kept fresh by their holder. `RunRegistryOptions` gains `steerTimeoutMs` (default 30 s), `interruptedTimeoutMs` and `replyClaimTtlMs`.
- ba063f9: Add `TaskRunRegistry`: provider-neutral task cancellation (#66). It owns the A2A rules every wrapper otherwise re-implements: run claiming, a guarded event bus that drops late events once a task is canceled, publishing `canceled` before the backend abort is awaited (the SDK closes the bus once `execute` returns), idempotent no-op cancels for unknown or finished tasks, and a bounded abort with an `onAbortFailed` hook. Wrappers supply only how to abort their backend. Also exports `TaskRun`, `CancelHooks`, `CANCELED` and `DEFAULT_ABORT_TIMEOUT_MS`.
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

- a2bfdd2: feat(otel): optional OpenTelemetry task spans via `@opentelemetry/api`

  - Optional peer `@opentelemetry/api` (no SDK/exporter in core)
  - `instrumentExecutor` in `createA2AServer` for `a2a.task.execute` / cancel
  - `AgentEventEmitter` respects emission policy (no duplicate tool spans when backend OTel is on)
  - Exports: `setOtelTracer`, `withSpan`, `extractA2ATraceContext`, `getW3cTraceContext`, `resolveOtelEmissionPolicy`, …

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

- a2bfdd2: feat(otel): Phase 2 usage mapping + shared execution observability

  - Hook E: `applyUsageSummaryToActiveSpan` with anti-dupe policy — `a2a.task.usage.*` rollup always; `gen_ai.usage.*` only when backend OTel is off
  - Hook B: `createExecutionObservability` adopted by all wrappers
  - Hook C: `annotateSessionOnTaskSpan`; W3C `injectW3cTraceHeaders` for outbound calls
  - Docs: usage double-count rules in `docs/observability.md`

- a2bfdd2: feat(otel): Phase 3 backend passthrough (Hook F)

  - Core helpers: Copilot telemetry/onGetTraceContext, Claude OTel env + TRACEPARENT, Codex otel overrides
  - `withSpan` activates real OTel context so parent-link works
  - Shared `otel.exporter` endpoint inheritance
  - Wire Copilot / Claude / Codex; OpenCode/Antigravity documented

- a2bfdd2: feat(otel): Phase 4 CLI bootstrap, span links, Jaeger demo stack

  - `bootstrapOtelSdkFromConfig` / `shutdownOtelSdk` via dynamic import in `createCli`
  - Span links on continue/retry invocations
  - Optional peers for sdk-node + OTLP HTTP exporter
  - `examples/otel-stack` docker-compose (Jaeger OTLP)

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

- 90d6a1e: Fix: with `otel.backend.claude.enableTelemetry` on and no `claude.marketplaces`, the Claude subprocess was started with an environment that held only the OTel variables, so it lost `ANTHROPIC_API_KEY`, `PATH` and `HOME`. `buildClaudeOtelEnv` now starts from the process environment when the caller gives no base map.
- b4fc20a: The config schema and `--help` no longer promise what is not done. Settings that are accepted but not applied say so in the schema (`session.titlePrefix` outside OpenCode, Codex `timeouts.prompt`, Claude MCP `startupTimeoutSec` / `toolTimeoutSec` / `enabledTools` / `disabledTools`), `agentCard.protocolVersion` carries no default, Antigravity `timeouts.*` and `responseSchema` are described, `a2a-claude --help` lists the `default` permission mode, `a2a-opencode --help` says what `--no-auto-approve` does, and the `a2a-copilot --help` examples use a current model name. No behaviour changes.
- 1242389: `a2a.method.name` on the request span is now the method the caller used: `message/stream` for a streamed request (JSON-RPC `message/stream` or `SendStreamingMessage`, or REST), `message/send` otherwise. It was always `message/send`.
- 81e7f0a: Packages ship what their manifests list. Every published package now carries the MIT `LICENSE` file: the manifests listed it but the tarballs did not have it, so `prepack` copies the repository's one LICENSE in and `postpack` removes the copy. `a2a-copilot`, `a2a-claude`, `a2a-codex` and `a2a-opencode` ship `server.sh`, which the shipped `agents/*/start.sh` scripts execute. Core takes `SimpleSpanProcessor` from `@opentelemetry/sdk-node` itself and declares `@opentelemetry/sdk-trace-base` as an optional peer for the fallback, so OpenTelemetry start-up no longer depends on an undeclared package being hoisted.
- a2a2847: The trace extension on the agent card names `trace.thinking`, the artifact that carries reasoning. It said `trace.thought`, which no artifact is called.
- a2bfdd2: feat(otel): BYOK cookout + shared mock-ollama; wire CLI OTel bootstrap

  - examples/mock-ollama/ — reusable fake Ollama (OpenAI + Anthropic) for any cookout
  - examples/otel-stack/cookout-byok.mjs layers Phoenix/OTel on that stub
  - Hand-rolled wrapper CLIs now call bootstrapOtelSdkFromConfig / shutdownOtelSdk
  - CLI bootstrap uses SimpleSpanProcessor for reliable short-lived export

- a2bfdd2: fix(otel): per-wrapper OTel schema — common at top, backend knobs only for that package

  OpenCode no longer advertises `otel.backend.codex` (and peers). Shared flags stay
  on `otel.*`; only `otel.backend.<this-wrapper>` appears in each agent schema.

- 8df577b: `setOtelTracer` accepts the `Tracer` of `@opentelemetry/api` as it is, so the documented host setup type-checks. Types only.
- 98d2027: Add `claude.outputFormat` to request structured JSON output from the Claude
  session. Maps 1:1 onto the Claude Agent SDK's `Options.outputFormat`
  (`{ type: "json_schema", schema }`) and is validated at startup. When set, the
  SDK's `structured_output` is published as an `application/json` data part on the
  `response` artifact, alongside the existing text part — text-only clients are
  unaffected, and behaviour is unchanged when `outputFormat` is omitted.

  The core change adds an optional, backward-compatible `structuredData` parameter
  to `publishFinalArtifact` / `publishLastChunkMarker`.

## 2.1.1

### Patch Changes

- 4e2bd82: No code changes. A prior release run published every package's exact
  target version under the `canary` npm dist-tag instead of `latest` (the
  `canary` job's snapshot step no-ops when there are no pending changesets,
  which was the case immediately after that Version Packages PR merged —
  see the canary-job fix in a preceding commit). Since npm never allows
  republishing an already-used version string, the only way to get a
  `latest`-tagged release out is a fresh patch bump.

## 2.1.0

### Major Changes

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

## 1.7.0

### Minor Changes

- feat: add comprehensive LLM usage telemetry and tracking

## 1.6.1 — 2026-06-06

### Added

- **`publishTask`** — new exported helper. Registers a bare `Task` object with the A2A result manager before any status events are published. Previously duplicated in each wrapper; now shared from core so all wrappers can import it without a local copy.

## 1.6.0 — 2026-06-03

### Added

- **`substituteEnvTokensInString`** — new exported helper. Replaces `${VAR}` (explicit form) and `$VAR` (bare form) tokens in a single string. Works mid-string, e.g. `"Bearer ${TOKEN}"`.
- **`substituteEnvTokensInRecord`** — new exported helper. Applies env-var substitution to every value of a `Record<string, string>`, e.g. HTTP headers or process environment maps. Returns `undefined` for `undefined` input.
- Both helpers are exported from the `@a2a-wrapper/core` barrel so wrapper loaders don't duplicate the implementation.

### Changed

- **`substituteEnvTokens` (existing)** — now supports `${VAR}` in addition to bare `$VAR`. Backward-compatible.

## 1.5.0 — 2026-05-13

### Added

- **A2A Sub-Agents** — new `subAgents` config section lets a parent A2A agent expose remote A2A agents as MCP tools by spawning [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap) as a stdio MCP child process. The bridge is registered under the reserved `a2a-subagents` key in the resolved `mcp` map, so wrapper-side MCP wiring discovers it without any wrapper-specific code.
- **Bootstrap pipeline** — single entry point `bootstrapSubAgents()` orchestrates the full sequence: validate → build → write bridge config → probe → synthesize MCP descriptor. Wrapper integration is ~10 lines per wrapper.
- **Pinned skillmap version** — new `SKILLMAP_PACKAGE_VERSION` constant pins the `a2a-mcp-skillmap` version invoked via `npx` (pinned to `0.2.1`). Bumping the pin is a deliberate, reviewable change.
- **Reachability probe** — `probeSubAgents()` runs parallel HTTP probes against each sub-agent's effective URL at startup with structured `ProbeResult`s. Failures log warnings but never abort startup.
- **Sync budget** — new `SubAgentsOptions.syncBudgetMs` field controls how long the bridge waits for an A2A response before returning a task handle for async polling.
- **Reserved-key collision detection** — fail-fast validation rejects configs that manually define an MCP server under `a2a-subagents`.
- **Env-var substitution** — `auth.token` may reference environment variables via `${VAR}` syntax. Missing variables produce a startup warning and the auth block is omitted.
- **`BaseAgentConfig.subAgents`** — optional `subAgents?: SubAgentsConfig` field added to the base config type.
- **JSON schema** — `schemas/agent-config.schema.json` generated from TypeScript types via `npm run schema`. Drift-detection and schema validation tests ship in CI.

### New Exports

- Types: `SubAgentConfig`, `SubAgentAuthConfig`, `SubAgentsOptions`, `SubAgentsConfig`, `SynthesizedMcpDescriptor`, `ProbeResult`, `BootstrapInput`, `BootstrapResult`, `BridgeConfigSource`, `BridgeConfigAgentEntry`, `BridgeConfig`, `ValidationOutcome`, `SubAgentValidationReason`, `SubAgentValidationErrorDetails`
- Functions: `validateSubAgents`, `buildBridgeConfig`, `resolveBridgeConfigPath`, `writeBridgeConfig`, `probeSubAgents`, `buildSynthesizedMcpEntry`, `bootstrapSubAgents`
- Error class: `SubAgentValidationError`
- Constants: `SUBAGENTS_MCP_KEY`, `SKILLMAP_PACKAGE_VERSION`

## 1.4.0

### Added

- **Memory Persistence** — new `memory` config section allows agents to declare instructions and skills that are materialized into the workspace at startup. The core package provides a backend-agnostic materializer (`materializeMemory()`) that reads source files, validates SKILL.md frontmatter, and writes content to backend-specific paths before the executor handles its first request.
- **SKILL.md Parser** — `parseSkillManifest()`, `formatSkillManifest()`, and `validateSkillManifest()` functions for parsing YAML frontmatter from skill files. Uses a lightweight regex-based parser (no js-yaml dependency). Supports kebab-case name validation, arrays, quoted strings, and round-trip fidelity.
- **Well-Known Backend Paths** — `WELL_KNOWN_PATHS` constant with pre-defined path mappings for Copilot (`.github/`), Claude (`CLAUDE.md` + `.claude/`), OpenCode (`.opencode/`), and Codex (`.codex/` + `.agents/`). Wrappers can use these or define their own `BackendPaths`.
- **Path Resolution** — `resolveMemoryPath()` utility for resolving relative/absolute paths against the config directory.
- **BaseAgentConfig extended** — added optional `memory?: MemoryConfig` and `configDir?: string` fields to the base config type.
- **CLI scaffold injects configDir** — `createCli()` now automatically populates `configDir` from the config file path for memory path resolution.

### New Exports

- Types: `MemoryConfig`, `SkillManifest`, `ParsedSkill`, `BackendPaths`, `MaterializeOptions`
- Functions: `materializeMemory`, `parseSkillManifest`, `formatSkillManifest`, `validateSkillManifest`, `resolveMemoryPath`
- Constants: `WELL_KNOWN_PATHS`

## 1.3.0

### Added

- **Event Transport Abstraction** — new pluggable transport layer for sideband observability events. Built-in `A2ATransport` (default, publishes trace artifacts on the A2A EventBus) and `HttpTransport` (POSTs events as JSON to any HTTP collector). Custom transports (Kafka, Redis, DB) supported via the programmatic `createA2AServer()` API.
- **AgentEventEmitter** — per-execution emitter that stamps every event with agent identity, trace context, UUID, and ISO timestamp before routing through the transport.
- **EventsConfig** — new config section on `BaseAgentConfig` for controlling event emission, transport type, HTTP endpoint, timeout, and custom headers.
- **TRACE_EXTENSION_URI** — agent cards now declare `urn:x-a2a:trace:v1` in `capabilities.extensions` so orchestrators can discover sideband trace data.
- **ServerOptions.eventTransport** — `createA2AServer()` now accepts an optional custom event transport for programmatic use.

### Changed

- **Trace artifacts now include extension metadata** — `publishTraceArtifact()` and `publishThoughtArtifact()` now emit `extensions: [TRACE_EXTENSION_URI]` and `metadata: { traceType, timestamp }` on every trace artifact, allowing orchestrators to reliably distinguish trace artifacts from response artifacts.
- **Fix flaky property-based test** — excluded `-0` from the `fc.double()` arbitrary in the config loader round-trip test. `-0` doesn't survive JSON serialization (`JSON.stringify(-0)` → `"0"` → `+0`), causing intermittent failures.

## 1.2.1

### Changed

- Fix post-release bugs: Node 22 ESM resolution (postinstall patch for vscode-jsonrpc), auth error message clarity (GITHUB_TOKEN guidance), README corrections (message/\* method names, messageId in examples), and ResultManager race condition (publish task event before status-update in both executors).

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-04-02

### Added

- Initial extraction of shared infrastructure from `a2a-copilot` and `a2a-opencode`.
- `Logger` class with `createLogger` factory, `LogLevel` enum, and hierarchical child loggers.
- `Deferred<T>` interface with `createDeferred` and `sleep` utilities.
- `deepMerge` function with immutable recursive merge and `substituteEnvTokens` for env var interpolation.
- `BaseAgentConfig<TBackend>` generic config type system with `AgentCardConfig`, `ServerConfig`, `SessionConfig`, `BaseFeatureFlags`, `TimeoutConfig`, `LoggingConfig`, `BaseMcpServerConfig`, and `SkillConfig`.
- `loadConfigFile<T>` and `resolveConfig<T>` for layered config resolution (defaults ← file ← env ← CLI).
- Event publisher functions: `publishStatus`, `publishFinalArtifact`, `publishStreamingChunk`, `publishLastChunkMarker`, `publishTraceArtifact`, `publishThoughtArtifact`.
- `buildAgentCard` for constructing A2A-spec-compliant agent cards from config.
- `createA2AServer<T>` server factory with standard A2A routes, dynamic agent card URL rewriting, and configurable `A2A-Version` header.
- `BaseSessionManager<TSession>` abstract class with TTL-based cleanup and task tracking.
- `A2AExecutor` interface defining the executor contract for wrapper projects.
- `createCli<T>` CLI scaffold with common flag parsing, graceful shutdown, and extensible arg definitions.
- Barrel export (`src/index.ts`) with A2A SDK type re-exports for upgrade isolation.
- 19 property-based tests (fast-check) covering all correctness properties from the design document.
