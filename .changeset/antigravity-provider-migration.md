---
"a2a-antigravity": major
---

a2a-antigravity is now built on `@a2a-wrapper/core`'s provider contract and no longer depends on `@a2a-js/sdk` (#111, epic #81). Core owns everything A2A (task lifecycle, cancel ordering, queueing, the per-context lane, the persisted context binding); the wrapper drives the Google Antigravity SDK through its Python bridge. Agent card, `message/send` and `message/stream` results, artifact names and chunks, `trace.*` artifacts, `x-usage`, multi-turn by `contextId`, MCP servers, model handling, config, CLI, environment variables and the Python setup are unchanged, checked by a golden test against the previous executor (20 recorded scripted-bridge scenarios).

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
