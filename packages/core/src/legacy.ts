/**
 * @a2a-wrapper/core/legacy: the SDK-typed API
 *
 * Everything of core whose signature names a type of `@a2a-js/sdk`. The main
 * entry point (`@a2a-wrapper/core`) exposes only core's own types; these are
 * here, with unchanged behaviour, for code that works with the SDK directly.
 *
 * Needs the `@a2a-js/sdk` peer dependency. Its types follow the SDK, so a new
 * SDK major can change them.
 *
 * @deprecated Implement `ProviderExecutor` and serve it with
 * `createProviderServer` from `@a2a-wrapper/core`. This subpath may be removed
 * in a future major release.
 *
 * @module @a2a-wrapper/core/legacy
 * @packageDocumentation
 */

// ─── SDK types ──────────────────────────────────────────────────────────────

export type { AgentCard, Message, Part, TaskStatusUpdateEvent, TaskArtifactUpdateEvent } from "@a2a-js/sdk";
export { TaskState } from "@a2a-js/sdk";
export type { ExecutionEventBus, RequestContext } from "@a2a-js/sdk/server";

// ─── Agent card and server ──────────────────────────────────────────────────

/** `buildAgentCard`, typed with the SDK's `AgentCard`. */
export { buildSdkAgentCard as buildAgentCard } from "./server/agent-card.js";
export { createA2AServer, type ServerOptions, type ServerHandle } from "./server/factory.js";
export type { A2AExecutor } from "./executor/types.js";
export { createCli, type CliOptions } from "./cli/scaffold.js";

// ─── Executor side ──────────────────────────────────────────────────────────

export {
  TaskRunRegistry,
  CANCELED,
  DEFAULT_ABORT_TIMEOUT_MS,
  type TaskRun,
  type CancelHooks,
} from "./executor/task-runs.js";
export { CoreExecutor } from "./a2a/core-executor.js";
export { RunEventBusManager } from "./a2a/bus-manager.js";
export { OrphanGuardTaskStore, contextForOwner, endTaskInStore } from "./a2a/orphan-task-store.js";
export { createBusPublisher } from "./a2a/bus-publisher.js";
export {
  createStorePublisher,
  createStorePublisherFactory,
  type StorePublisherFactory,
  type StorePublisherIds,
} from "./a2a/store-publisher.js";

// ─── Events ─────────────────────────────────────────────────────────────────

export {
  publishTask,
  publishStatus,
  publishFinalArtifact,
  publishStreamingChunk,
  publishLastChunkMarker,
  publishTraceArtifact,
  publishThoughtArtifact,
} from "./events/event-publisher.js";
export { extractUserText } from "./events/part-utils.js";
export { A2ATransport, resolveTransport } from "./events/transport.js";

// ─── Telemetry ──────────────────────────────────────────────────────────────

export {
  instrumentExecutor,
  createExecutionObservability,
  extractA2ATraceContext,
  collectInboundCarrier,
  peerOf,
  decideInbound,
} from "./telemetry/index.js";
export type {
  InstrumentExecutorOptions,
  CreateExecutionObservabilityOptions,
  ExecutionObservability,
} from "./telemetry/index.js";

// ─── A2A <-> core translation ───────────────────────────────────────────────

export {
  agentExtensionDeclarations,
  fromA2APart,
  toA2APart,
  fromA2ATaskState,
  toA2ATaskState,
  fromA2AMessage,
  fromA2AHistoryMessage,
  toA2AMessage,
  toDeliveryAckMessage,
  callerFromContext,
  coreRequestFromContext,
  toStatusUpdate,
  fromStatusUpdate,
  toArtifactUpdate,
  fromA2AArtifact,
  toInteractionStatusUpdate,
} from "./a2a/adapter.js";

// ─── Test harness, with the SDK objects ─────────────────────────────────────

export {
  createTestServer,
  createSdkProviderTestServer as createProviderTestServer,
  type SdkProviderTestServer as ProviderTestServer,
  type TestServer,
  type TestServerOptions,
} from "./a2a/test-server.js";
