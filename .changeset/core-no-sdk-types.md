---
"@a2a-wrapper/core": major
---

Only core knows A2A and its SDK: the main entry point exports no type of `@a2a-js/sdk` any more (#112, epic #81).

## Breaking and migration

- Everything with an SDK-typed signature moved, with unchanged behaviour, to `@a2a-wrapper/core/legacy` (deprecated): the SDK type re-exports (`AgentCard`, `Message`, `Part`, `TaskState`, `TaskStatusUpdateEvent`, `TaskArtifactUpdateEvent`, `ExecutionEventBus`, `RequestContext`), `createA2AServer` / `ServerOptions` / `ServerHandle` / `A2AExecutor` / `createCli`, the `publish*` helpers, `extractUserText`, `A2ATransport`, `resolveTransport`, `TaskRunRegistry` and friends, `CoreExecutor`, the bus and task store pieces, the executor telemetry helpers, the A2A adapter functions and `createTestServer`. Change the import path.
- `buildAgentCard` returns core's own `AgentCard`; `AgentCardSigningOptions` is core-typed (`privateKey: CryptoKey | KeyObject | JsonWebKey`; `protectedHeader.alg` is required). The served card is unchanged.
- `ProviderServerHandle` no longer types `executor`; `ProviderServerOptions.registerRoutes` takes `(app)` only.
- `createProviderTestServer` returns a server without `handler` and with an opaque `taskStore`.
- The build now removes `dist` first, so removed files can no longer be published.

See the table in core's README.
