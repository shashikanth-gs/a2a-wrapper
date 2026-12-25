# Architecture

The design rule of this repository is one sentence: **only `@a2a-wrapper/core` knows the A2A protocol; a wrapper only knows its backend.** This page shows what follows from it. The reasoning and the alternatives considered are in the design notes: [Core-owned A2A boundary](../design/core-owned-a2a-boundary.md) and [Core data model](../design/core-data-model.md).

> This layering is new in core 3.0. Before it (core 2.x) each wrapper contained its own A2A executor. See [Upgrading](../guides/upgrading.md).

## Packages

```mermaid
flowchart TB
    subgraph wrappers["Native wrappers"]
        direction LR
        copilot["a2a-copilot"]
        claude["a2a-claude"]
        opencode["a2a-opencode"]
        codex["a2a-codex"]
        antigravity["a2a-antigravity"]
    end

    acp["a2a-acp<br/>(the ACP bridge)"]

    core["@a2a-wrapper/core"]
    sdk["@a2a-js/sdk<br/>(the A2A JavaScript SDK)"]

    copilot --> core
    claude --> core
    opencode --> core
    codex --> core
    antigravity --> core
    acp --> core
    core --> sdk

    copilot -.-> b1["@microsoft/copilot-sdk"]
    claude -.-> b2["@anthropic-ai/claude-agent-sdk"]
    opencode -.-> b3["OpenCode server<br/>1.x and 2.x clients"]
    codex -.-> b4["@openai/codex-sdk"]
    antigravity -.-> b5["Python SDK<br/>google-antigravity"]
    acp -.-> b6["Any ACP agent<br/>over stdio"]
```

The five native wrappers each drive one agent through its SDK. `a2a-acp` is a bridge: it implements the client side of the Agent Client Protocol (ACP), so any coding agent that speaks ACP over stdio can sit behind it without a package of its own. It implements the same provider contract as the wrappers.

No wrapper or bridge depends on `@a2a-js/sdk`. If the protocol or its SDK changes, the change is made once, in core.

## Who owns what

| Concern | Owner |
|---|---|
| Agent card, in v1.0 and v0.3 form, and card signing | core |
| HTTP server, JSON-RPC and REST bindings, SSE | core, on top of the A2A SDK |
| Task states and their ordering (exactly one terminal state per task) | core |
| One running turn per conversation; queueing of further messages | core |
| Cancel: report `canceled` first, then stop the backend | core |
| Delivery modes (`queue`, `steer`, `interrupt`) and their honest result | core |
| Permission prompts as `input-required`, reply parsing, timeouts | core |
| The session bound to a `contextId`, its expiry, the stores | core |
| Usage accounting (totals to per-turn deltas), sideband events, OpenTelemetry spans | core |
| Config loading and merging, logging, CLI scaffolding | core |
| Starting and talking to the backend | wrapper |
| Mapping backend events to text, progress, tool events and usage | wrapper |
| Backend config: model, workspace, permissions or sandbox, MCP entry shape | wrapper |
| Whether steering is possible, how to abort, how to resume a session | wrapper |

## The provider contract

A wrapper implements one interface, `ProviderExecutor`, using only core's own types:

| Method | Required | Purpose |
|---|---|---|
| `info()` | Yes | Id, display name, accepted input and output modes |
| `initialize()`, `shutdown()` | Yes | Start-up checks, MCP and sub-agent setup, teardown |
| `run(request, run)` | Yes | Do one turn. Everything the provider says goes through `run`: bind the session, report progress, publish artifacts, ask a question, complete or fail |
| `abort(run, reason)` | No | Stop a running turn, for a cancel or an interrupt. All wrappers and the bridge implement it |
| `steer(run, message)` | No | Fold a message into the running turn. Implemented by a2a-copilot, a2a-claude and a2a-opencode (on OpenCode 2.x). Without it core queues the message and says so |
| `abortOrphan(info)` | No | Stop a backend run that a previous process left behind |
| `probeSession(session)`, `release(session)` | No | Check whether a stored session still exists; free one |
| `reattach(pending, runs)` | No | Pick up pending questions after a restart. No wrapper or bridge implements it yet |

A provider cannot name a task state. It reports what happened (`complete`, `fail`, `ask`, progress), and core decides the state. That is what keeps the wrappers consistent on the wire.

## One request, end to end

```mermaid
sequenceDiagram
    participant C as A2A client
    participant S as core: A2A server
    participant R as core: run runtime
    participant P as wrapper: provider
    participant B as backend

    C->>S: message/stream (contextId)
    S->>R: execute
    R->>R: wait for this conversation's turn<br/>load the session bound to contextId
    R->>P: run(request, run)
    P->>B: resume or create session, send prompt
    P-->>R: run.bind(session id)
    R-->>C: status: working
    B-->>P: text, tool calls, usage
    P-->>R: run.artifact(...), run.progress(...)
    R-->>C: artifact-update events
    P-->>R: run.complete(usage)
    R-->>C: status: completed (final)
```

The same picture holds for a blocking `message/send`; the client just gets the finished task instead of events.

A cancel takes a different path, on purpose:

```mermaid
sequenceDiagram
    participant C as A2A client
    participant R as core: run runtime
    participant P as wrapper: provider
    participant B as backend

    C->>R: tasks/cancel
    R->>R: claim the terminal state
    R-->>C: canceled
    R->>P: abort(run, "cancel")
    P->>B: stop the turn
    Note over R,P: events that arrive late are dropped,<br/>the next turn waits for the abort
```

## Protocol versions

One server, both versions, chosen per request from the `A2A-Version` header. The agent card, the JSON-RPC methods and the REST paths each exist in a v1.0 and a v0.3 form; all are produced from the same config and the same task state. See [What is A2A](../getting-started/what-is-a2a.md#protocol-versions-v03-and-v10) for the differences on the wire and the [core README](../../packages/core/README.md#protocol-versions) for how negotiation works.

## State

Core keeps two stores, both in memory unless you supply your own: the run store (sessions per `contextId`, queued messages, pending questions) and the task store (A2A tasks). Every wrapper and the bridge accept operator-supplied stores. The ACP bridge owns one subprocess per active context, and its live sessions end with that process. [Restarts and persistence](../guides/restarts-and-persistence.md) describes what that means in practice.

## Two telemetry channels

All wrappers and the bridge support both telemetry channels. Token counts come from the native backends; ACP agents report context size and, optionally, cost.

- **A2A sideband artifacts** (`trace.lifecycle`, `trace.mcp`, `trace.usage`, ...) travel in the task itself, or to an HTTP collector, for orchestrators and A2A clients.
- **OpenTelemetry spans** go to a collector over OTLP, for tracing platforms. Optional, and off unless configured.

See [Observability](../guides/observability.md).

## Adding a backend

Because the protocol side is done, a new wrapper is a provider, a config type and a thin CLI. See [Adding a new wrapper](../../CONTRIBUTING.md#adding-a-new-wrapper) in CONTRIBUTING.
