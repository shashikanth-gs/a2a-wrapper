# Restarts and persistence

Short version: **started from the CLI, a wrapper keeps everything in memory.** After a restart, tasks are gone and the next message on a `contextId` starts a new backend session. Keeping state across restarts is possible when you embed a native wrapper in your own program and give it your own stores. No persistent store ships yet ([#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69)).

> The two stores described here (`runStore`, `taskStore`) arrived with `@a2a-wrapper/core` 3.0 and the wrapper majors built on it. Earlier versions have neither option.

## What is stored where

| What | Store | Default | Lost on restart |
|---|---|---|---|
| Which backend session belongs to which `contextId`, queued messages, pending permission requests, usage baselines | `RunStore` | In memory | Yes |
| A2A tasks: status, history, artifacts (what `tasks/get` and `tasks/list` read) | `TaskStore` | In memory | Yes |
| The backend's own conversation data | The backend (Claude transcripts, Codex thread files, Copilot sessions, the OpenCode server, Antigravity `saveDir`) | On disk or on the server, depending on the backend | No |
| Work that is running at the moment of the restart | Nowhere | | Always |

The backend usually still has the conversation after a restart. What the wrapper loses is the link from the `contextId` to it.

## From the CLI

Nothing resumes after a restart. There is no flag or config key for a persistent store.

One exception: `a2a-antigravity` with `antigravity.saveDir` and a fixed `antigravity.conversationId` that names a conversation which **already exists** there. That conversation is resumed, also from the CLI. An id that does not exist makes every message fail, see the [a2a-antigravity README](../../a2a-antigravity/README.md#what-survives-a-restart).

## Embedded, with your own stores

The native wrappers export `createA2AServer(config, options)`. Pass implementations of core's `RunStore` and `TaskStore` interfaces:

<!-- snippet-prelude: type Opts = NonNullable<Parameters<typeof import("a2a-claude").createA2AServer>[1]>; declare const myRunStore: NonNullable<Opts["runStore"]>; declare const myTaskStore: NonNullable<Opts["taskStore"]>; -->
```typescript
import { createA2AServer, resolveConfig } from "a2a-claude";

const handle = await createA2AServer(resolveConfig("agent.json"), {
  runStore: myRunStore,     // implements RunStore from @a2a-wrapper/core
  taskStore: myTaskStore,   // implements TaskStore from @a2a-wrapper/core
});
```

Then, after a restart:

- **Conversations resume.** The next message on a known `contextId` continues the same backend session, as long as the binding has not expired (`session.ttl`, `session.idleTtl`; `session.maxAge` for OpenCode) and the backend still has the session. If the backend no longer has it, a fresh session is started once, without an error.
- **Finished tasks are still there** for `tasks/get` and `tasks/list`.
- **Tasks that were running are marked `failed`.** In-flight work never survives. Messages that were queued behind a running task are dropped with it.
- **A task waiting for a permission answer cannot continue**, because the pending request lived in the backend process. It is failed too.

Rules that are easy to get wrong:

- **Pass both stores.** With a persistent `taskStore` alone, a task that the restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped.
- **One server process per store.** The stores are not designed to be shared between running servers.
- `a2a-antigravity` additionally needs `antigravity.saveDir`, otherwise the SDK has nothing to resume from.
- A client sees store failures only as `task store unavailable` or `run store unavailable`. The cause is in the server log.

The interfaces and what each method must guarantee are in the [core README](../../packages/core/README.md#task-store). The per-backend details are in each wrapper's README under "Conversations and restarts" (a2a-antigravity: "Sessions and resume").

## ACP sessions

`a2a-acp` binds each live context to a child process and uses in-memory stores. After idle expiry, a child failure, an unconfirmed cancellation, or a wrapper restart, the next turn may need a new ACP session. `createA2AServer(config, { runStore, taskStore })` accepts the same stores as the native wrappers: a task store keeps tasks across a restart, while the ACP session itself ends with the process. A context that continues on a new session says so with `sessionReset: true` in the task's metadata. Tune the context cap and idle expiry with [`session.maxContexts` and `session.idleTimeoutMs`](../reference/configuration.md#acp-provider).

## Native session lifetime settings

| Key | a2a-copilot, a2a-claude, a2a-codex, a2a-antigravity | a2a-opencode |
|---|---|---|
| `session.ttl` | Maximum age of a context's session, counted from its creation. Use does not extend it | Idle expiry, counted from the last use |
| `session.idleTtl` | Optional idle expiry | Not used |
| `session.maxAge` | Not used | Optional maximum age |
| `session.cleanupInterval` | How often expired contexts are swept | Same |
| `session.reuseByContext` | `false` gives every message a fresh session | Same |

Defaults are one hour for `session.ttl` and five minutes for `cleanupInterval`, except in a2a-claude, where both are `0` (sessions never expire). Note that `session.ttl` means something different in a2a-opencode than in the other four.

Expiry only forgets the link. A wrapper never deletes the backend's own session data.
