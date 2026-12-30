/**
 * @a2a-wrapper/core — Public API
 *
 * Barrel export for the shared A2A wrapper infrastructure package. Every
 * symbol re-exported here is part of the public API surface and is covered
 * by semantic versioning guarantees.
 *
 * Wrapper projects should import exclusively from `@a2a-wrapper/core`
 * rather than reaching into internal module paths. This allows the core
 * package to reorganise internals without breaking downstream consumers.
 *
 * Nothing exported here names a type of `@a2a-js/sdk`: only core knows the A2A
 * protocol and its SDK (guarded by `__tests__/architecture/public-dts.test.ts`).
 * The SDK-typed API lives in `@a2a-wrapper/core/legacy` (deprecated).
 *
 * @module @a2a-wrapper/core
 * @packageDocumentation
 */

// ─── Utilities ──────────────────────────────────────────────────────────────

export { LogLevel, Logger, createLogger } from "./utils/logger.js";
export { type Deferred, createDeferred, sleep } from "./utils/deferred.js";
export { findProgram, isProgram, type FindProgramOptions } from "./utils/find-program.js";
export { deepMerge, substituteEnvTokens, substituteEnvTokensInString, substituteEnvTokensInUrl, substituteEnvTokensInRecord } from "./utils/deep-merge.js";

// ─── Configuration ──────────────────────────────────────────────────────────

export type {
  SkillConfig,
  AgentCardConfig,
  AgentCardExtensionConfig,
  ServerConfig,
  SessionConfig,
  BaseFeatureFlags,
  TimeoutConfig,
  LoggingConfig,
  InteractionsConfig,
  EventsConfig,
  BaseMcpServerConfig,
  BaseAgentConfig,
} from "./config/types.js";

export { loadConfigFile, resolveConfig } from "./config/loader.js";
export { agentCardOverride, commonEnvOverrides, type CommonEnvOverrides } from "./config/env.js";

// ─── Events ─────────────────────────────────────────────────────────────────

export { corePartsText } from "./events/part-utils.js";

// ─── Event Transport ────────────────────────────────────────────────────────

export {
  HttpTransport,
  AgentEventEmitter,
  createTransport,
  wrapTransport,
} from "./events/transport.js";

export { resolveEventsConfig, substituteEnv } from "./events/events-config.js";
export {
  sanitizePropagatedMetadata,
  MAX_PROPAGATED_KEYS,
  MAX_PROPAGATED_BYTES,
} from "./events/propagated-metadata.js";

export type {
  EventTransport,
  EventTransportFn,
  AgentEvent,
  EventType,
} from "./events/transport.js";

// ─── Server ─────────────────────────────────────────────────────────────────

export { buildAgentCard, TRACE_EXTENSION_URI, type BuildAgentCardInput } from "./server/agent-card.js";
export type {
  AgentCard,
  AgentCapabilities,
  AgentCardSignature,
  AgentExtension,
  AgentInterface,
  AgentProvider,
  AgentSkill,
} from "./server/agent-card-types.js";

export {
  createProviderServer,
  type ProviderServerOptions,
  type ProviderServerHandle,
  type BaseServerHandle,
  type CommonServerOptions,
  type AgentCardSigningOptions,
  type JwsHeader,
} from "./server/factory.js";

// ─── Session ────────────────────────────────────────────────────────────────

export { BaseSessionManager, type SessionEntry } from "./session/base-session-manager.js";

// ─── Models ─────────────────────────────────────────────────────────────────

export { AUTO_MODEL, isAutoModel, normalizeModel } from "./config/model.js";

// ─── CLI ────────────────────────────────────────────────────────────────────

export {
  parseCommonArgs,
  type CommonArgsResult,
} from "./cli/scaffold.js";

export {
  NoModelsError,
  formatModels,
  isModelsCommand,
  reportModels,
  runModelsCommand,
  type ListModels,
  type ListedModel,
  type ModelCatalog,
  type ModelsCommandOptions,
  type ModelsReport,
  type NoModelsCode,
} from "./cli/models.js";

// ─── Memory ─────────────────────────────────────────────────────────────────

export type {
  MemoryConfig,
  SkillManifest,
  ParsedSkill,
  BackendPaths,
  MaterializeOptions,
} from "./memory/index.js";

export {
  materializeMemory,
  parseSkillManifest,
  formatSkillManifest,
  validateSkillManifest,
  WELL_KNOWN_PATHS,
  resolveMemoryPath,
} from "./memory/index.js";

// ─── Workspace ──────────────────────────────────────────────────────────────

export type {
  WorkspaceConfig,
  GitSkillSource,
  InlineInstructions,
  SkillSource,
  PreparedSkill,
  PreparedWorkspace,
  LoadedSkill,
  PrepareOptions,
  PlaceOptions,
  SkillReport,
} from "./workspace/index.js";

export {
  applyWorkspaceBlock,
  prepareWorkspace,
  describeSource,
  assembleSkills,
  defaultStateDir,
  fetchSkills,
  readProjectInstructions,
  joinInstructions,
  findProjectSkills,
  besideConfigured,
  placeSkills,
  skillsOfOthers,
  nameInWorkspace,
  isSameSkill,
  agentId,
  confirmSkills,
} from "./workspace/index.js";

// ─── Sub-Agents ─────────────────────────────────────────────────────────────

export type {
  SubAgentConfig,
  SubAgentAuthConfig,
  SubAgentsOptions,
  SubAgentsConfig,
  SynthesizedMcpDescriptor,
  ProbeResult,
  BootstrapInput,
  BootstrapResult,
  BridgeConfigSource,
  BridgeConfigAgentEntry,
  BridgeConfig,
  ValidationOutcome,
  SubAgentValidationReason,
  SubAgentValidationErrorDetails,
} from "./sub-agents/index.js";

export {
  SUBAGENTS_MCP_KEY,
  SKILLMAP_PACKAGE_VERSION,
  validateSubAgents,
  SubAgentValidationError,
  buildBridgeConfig,
  resolveBridgeConfigPath,
  writeBridgeConfig,
  probeSubAgents,
  buildSynthesizedMcpEntry,
  bootstrapSubAgents,
} from "./sub-agents/index.js";

// ─── Usage Telemetry ────────────────────────────────────────────────────────

export type { UsageCallRecord, UsageTelemetryData, ContextWindowSnapshot } from "./events/usage.js";
export { LlmUsageAccumulator } from "./events/usage.js";

// ─── Run-scoped observability for provider wrappers (design doc 3.14) ───────

export {
  DEFAULT_TERMINAL_EMIT_TIMEOUT_MS,
  RunObservability,
  RunTransport,
  X_USAGE_KEY,
  createResponseStream,
  traceArtifact,
  usageSummaryToCoreUsage,
  type ResponseStream,
  type RunFinish,
  type RunObservabilityOptions,
} from "./events/run-observability.js";

// ─── OpenTelemetry (optional @opentelemetry/api peer) ───────────────────────

export type {
  OtelCommonConfig,
  OtelConfig,
  OtelCopilotBackendConfig,
  OtelClaudeBackendConfig,
  OtelCodexBackendConfig,
  OtelOpenCodeBackendConfig,
  OtelCopilotConfig,
  OtelClaudeConfig,
  OtelCodexConfig,
  OtelOpenCodeConfig,
  OtelAntigravityConfig,
  OtelEmissionPolicy,
  OtelTracerLike,
  OtelSpanLike,
  OtelSpanContextLike,
  OtelSpanLinkLike,
  W3cTraceContext,
  A2ATraceContext,
  TaskOtelStore,
  WithSpanOptions,
  OtelPropagationConfig,
  OtelSpanConfig,
  InboundPolicy,
  UntrustedPolicy,
  InboundCarrierName,
  ServerSpanMode,
  ResolvedPropagation,
  ParsedTraceparent,
  InboundCarrier,
  InboundDecision,
} from "./telemetry/index.js";

export {
  resolveOtelEmissionPolicy,
  setOtelTracer,
  getOtelTracer,
  tryGetGlobalTracer,
  withSpan,
  bootstrapOtelSdkFromConfig,
  shutdownOtelSdk,
  getW3cTraceContext,
  injectW3cTraceHeaders,
  getTaskOtelStore,
  runWithTaskOtelStore,
  buildTaskSpanAttributes,
  slugAgentId,
  agentIdentityFromCard,
  getCorePackageVersion,
  readPackageIdentity,
  observeAgentEvent,
  applyUsageSummaryToActiveSpan,
  applyUsageCallToActiveSpan,
  annotateSessionOnTaskSpan,
  resolveOtlpEndpoint,
  buildCopilotTelemetryOptions,
  shouldPropagateCopilotTraceContext,
  createCopilotTraceContextProvider,
  buildClaudeOtelEnv,
  mergeCodexOtelOverrides,
  isOpenCodeBackendOtelEnabled,
  resolveExporterHeaders,
  PEER_HEADER,
  DEFAULT_PROPAGATION,
  resolvePropagationSettings,
  parseTraceparent,
  sanitizeTracestate,
  isTrustedPeer,
  effectiveInboundPolicy,
  detectAmbientServerSpan,
  buildRemoteContext,
  OtelCompat,
  OtelSpanNaming,
  SPAN_NAMING_MODES,
  resolveSpanNaming,
  requestSpanName,
  toolSpanName,
  SpanNamingSource,
  CompatRequestInfo,
  CompatSource,
  COMPAT_MODES,
  resolveCompat,
  compatRequestAttributes,
  compatToolAttributes,
} from "./telemetry/index.js";
// ─── Core domain model (provider-facing, SDK-free) ──────────────────────────
//
// Additive foundation of the core-owned data model. The provider-facing run is
// exported as `CoreTaskRun`.
// See docs/design/core-data-model.md.

export * from "./model/index.js";

// ─── Run runtime (core-owned cancel entry point, SDK-free) ──────────────────
//
// `RunRegistry` is the evolution of `TaskRunRegistry` (now in the legacy subpath).
// See docs/design/core-data-model.md sections 3.5, 3.6.

export * from "./runtime/index.js";

// ─── Run runtime, A2A side ──────────────────────────────────────────────────

// Test harness for wrappers (serves a provider through the real request handler; keeps the SDK out of wrapper tests).
export {
  createProviderTestServer,
  type ProviderTestServer,
  type TestServer,
  type TestServerOptions,
  type TestTaskStore,
} from "./a2a/provider-test-server.js";
export {
  stateName,
  summarizeEvent,
  summarizeTask,
  testMessage,
  type EventSummary,
  type LiveStream,
  type StreamResult,
  type TestMessageInit,
} from "./a2a/test-server.js";

// ─── A2A v1 adapter (wire keys and helpers; the SDK-typed half is in legacy) ───

export {
  INTERACTION_EXTENSION_URI,
  UNKNOWN_PART_META_KEY,
  FILE_URI_META_KEY,
  CORE_STATE_META_KEY,
  DELIVERY_META_KEY,
  DELIVERY_RESULT_META_KEY,
  RUN_OPTIONS_META_KEY,
  parseRunOptions,
  deliveryResultToMetadata,
  deliveryResultFromMetadata,
  deliveryResultText,
  USAGE_META_KEY,
  LEGACY_WIRE_KEYS,
  STEERING_EXTENSION_ALIAS,
  WIRE_EXTENSIONS,
  isRepresentableState,
  usageToMetadata,
  usageFromMetadata,
  interactionTaskState,
  interactionPayload,
  renderInteractionText,
  renderInteraction,
  parseInteractionReply,
  type FromMessageOptions,
  type CoreRequestOptions,
  type StatusUpdateInput,
  type CoreStatusUpdate,
  type RenderedInteraction,
  type WireExtension,
} from "./a2a/adapter.js";
