/**
 * Base Configuration Types
 *
 * Shared TypeScript interfaces for all configurable aspects of an A2A agent
 * wrapper deployment. These types unify the common configuration sections
 * found in both `a2a-copilot` and `a2a-opencode`, providing a single source
 * of truth for agent card identity, server networking, session lifecycle,
 * feature flags, timeouts, logging, and MCP server definitions.
 *
 * Wrapper-specific configuration (e.g. `CopilotConfig`, `OpenCodeConfig`) is
 * injected via the `TBackend` generic parameter on {@link BaseAgentConfig},
 * keeping this module completely decoupled from any particular backend.
 *
 * @module config/types
 */

import type { MemoryConfig } from "../memory/types.js";
import type { WorkspaceConfig } from "../workspace/types.js";
import type { SubAgentsConfig } from "../sub-agents/types.js";

// ─── Skill Config ───────────────────────────────────────────────────────────

/**
 * A single skill exposed on the agent card.
 *
 * Skills describe discrete capabilities the agent advertises to orchestrators
 * and callers via the A2A Agent Card. Each skill has a unique identifier,
 * human-readable metadata, and optional usage examples.
 */
export interface SkillConfig {
  /**
   * Unique identifier for this skill.
   * Used as the stable key when referencing the skill programmatically.
   */
  id: string;

  /**
   * Human-readable display name for the skill.
   * Shown in agent card UIs and orchestrator dashboards.
   */
  name: string;

  /**
   * Detailed description of what this skill does.
   * Helps orchestrators decide whether to route a task to this agent.
   */
  description: string;

  /**
   * Optional tags for categorization and discovery.
   * Orchestrators may use tags to filter or group agents by capability.
   */
  tags?: string[];

  /**
   * Optional example prompts demonstrating how to invoke this skill.
   * Included in the agent card only when non-empty.
   */
  examples?: string[];
}

// ─── Agent Card Config ──────────────────────────────────────────────────────

/**
 * An A2A extension a provider declares on the agent card.
 *
 * Rendered into `capabilities.extensions` after the built-in trace extension,
 * on both the v1.0 and the legacy v0.3 card.
 */
export interface AgentCardExtensionConfig {
  /** Extension URI, e.g. `urn:a2a-wrapper:run-options:v1`. */
  uri: string;

  /** Human-readable description of what the extension does. */
  description: string;

  /**
   * Whether callers must support the extension to use this agent.
   * @default false
   */
  required?: boolean;
}

/**
 * Agent identity and capabilities advertised via the A2A Agent Card.
 *
 * This interface captures all fields that appear in the public-facing agent
 * card served at `/.well-known/agent-card.json`. Orchestrators and callers
 * use this metadata to discover the agent's name, supported modes,
 * streaming capability, and available skills.
 */
export interface AgentCardConfig {
  /**
   * Human-readable agent name.
   * Displayed in orchestrator UIs and agent discovery listings.
   */
  name: string;

  /**
   * Agent description shown to orchestrators and callers.
   * Should concisely explain the agent's purpose and domain expertise.
   */
  description: string;

  /**
   * A2A protocol version this agent supports.
   *
   * @deprecated Superseded by A2A v1.0's per-interface `protocolVersion`
   * (see `AgentCard.supportedInterfaces[]`, built by `buildAgentCard`).
   * Kept for backward compatibility with existing config files only —
   * the agent card builder no longer reads this value, so it has no default.
   */
  protocolVersion?: string;

  /**
   * Agent software version string.
   * @default "1.0.0"
   */
  version?: string;

  /**
   * Skills this agent exposes to callers.
   * Each skill represents a discrete capability advertised in the agent card.
   */
  skills?: SkillConfig[];

  /**
   * Supported input content modes.
   * @default ["text"]
   */
  defaultInputModes?: string[];

  /**
   * Supported output content modes.
   * @default ["text"]
   */
  defaultOutputModes?: string[];

  /**
   * Whether the agent supports streaming responses.
   * @default true
   */
  streaming?: boolean;

  /**
   * Whether the agent supports push notifications.
   * @default false
   */
  pushNotifications?: boolean;

  /**
   * Enable state transition history capability advertisement.
   *
   * @deprecated This capability is not implemented in the A2A v1.0 spec and
   * was removed. Kept for backward compatibility only — value is ignored.
   * The agent card builder always sets this to `false`.
   * @default false
   */
  stateTransitionHistory?: boolean;

  /**
   * Agent provider information.
   * Identifies the organization responsible for this agent deployment.
   */
  provider?: {
    /** Organization name. */
    organization: string;
    /** Optional URL for the provider's website or documentation. */
    url?: string;
  };

  /**
   * Extensions the provider declares in `capabilities.extensions`, appended
   * after the built-in trace extension.
   */
  extensions?: AgentCardExtensionConfig[];

  /**
   * Optional Signed Agent Card support (A2A v1.0, JWS per RFC 7515).
   * Off by default. When enabled, the private key is read from the
   * environment variable named by `privateKeyJwkEnvVar`, whose value must
   * be a JSON-serialized JWK — never store key material in the config file
   * itself.
   */
  signing?: {
    /** @default false */
    enabled?: boolean;
    /** Name of the env var holding the signing private key as a JSON JWK. */
    privateKeyJwkEnvVar: string;
    /** Key ID (`kid`) to embed in the JWS protected header. */
    keyId: string;
    /** JWS algorithm (e.g. `"RS256"`, `"ES256"`). */
    algorithm: string;
  };
}

// ─── Server Config ──────────────────────────────────────────────────────────

/**
 * Network and server settings for the A2A HTTP server.
 *
 * Controls the bind address, port, and the externally-advertised hostname
 * and protocol used when constructing agent card endpoint URLs.
 */
export interface ServerConfig {
  /**
   * TCP port the A2A server listens on.
   * @default 3000
   */
  port?: number;

  /**
   * Network interface bind address.
   * @default "0.0.0.0"
   */
  hostname?: string;

  /**
   * Hostname advertised in agent card endpoint URLs.
   * Set to the machine's public IP or `"host.containers.internal"` for Docker.
   * @default "localhost"
   */
  advertiseHost?: string;

  /**
   * Protocol used in advertised endpoint URLs.
   * Set to `"https"` when deployed behind TLS or a TLS-terminating reverse
   * proxy. The A2A spec requires HTTPS for production deployments.
   * @default "http"
   */
  advertiseProtocol?: "http" | "https";

  /**
   * Express `trust proxy` setting. Needed behind a gateway or reverse proxy so
   * the caller address used by `otel.propagation.trustedPeers` is the real
   * client (taken from `X-Forwarded-For`) and not the proxy.
   * Accepts what Express accepts: `true`, a hop count, or a CIDR/keyword list
   * such as `"loopback"` or `["10.0.0.0/8"]`.
   * @default false
   */
  trustProxy?: boolean | number | string | string[];

  /**
   * Further `Host` names accepted on a connection that arrives over loopback. Such a request is otherwise refused
   * unless it names an IP address, `localhost`, this machine or {@link advertiseHost} (DNS rebinding protection).
   * Needed for a reverse proxy or tunnel on the same machine that forwards a public name. `["*"]` turns the check off.
   */
  allowedHosts?: string[];
}

// ─── Session Config ─────────────────────────────────────────────────────────

/**
 * Session lifecycle management settings.
 *
 * Controls how the session manager maps A2A `contextId` values to backend
 * sessions, including TTL-based expiration and periodic cleanup.
 */
export interface SessionConfig {
  /**
   * Prefix applied to session titles when creating new backend sessions. Only a wrapper whose backend has session
   * titles uses it; the others accept and ignore it.
   * @default "A2A Session"
   */
  titlePrefix?: string;

  /**
   * Whether to reuse existing sessions for the same A2A `contextId`.
   * When enabled, subsequent requests with the same contextId are routed
   * to the previously created backend session.
   * @default true
   */
  reuseByContext?: boolean;

  /**
   * Session time-to-live in milliseconds.
   * Sessions exceeding this age are removed during the next cleanup cycle.
   * @default 3_600_000 (1 hour)
   */
  ttl?: number;

  /**
   * Interval in milliseconds between session cleanup sweeps.
   * @default 300_000 (5 minutes)
   */
  cleanupInterval?: number;
}

// ─── Feature Flags ──────────────────────────────────────────────────────────

/**
 * Base feature flags shared across all wrapper projects.
 *
 * Contains only the flags that are common to every A2A wrapper. Individual
 * wrapper projects extend this interface with backend-specific flags
 * (e.g. `autoApprovePermissions` in a2a-opencode).
 */
export interface BaseFeatureFlags {
  /**
   * Whether to stream artifact chunks individually (A2A spec-correct behavior)
   * or buffer and send a single artifact (inspector-compatible).
   * @default false (buffered)
   */
  streamArtifactChunks?: boolean;

  /**
   * Enable detailed per-call LLM usage telemetry.
   *
   * When true:
   * - A `trace.usage` sideband artifact is published after each LLM API call
   *   (Tier 2 — per-call trace artifacts).
   * - Context-window fill snapshots are forwarded via AgentEventEmitter as
   *   `context_window` events (Tier 3 — real-time monitoring).
   *
   * Tier 1 (session-level summary in `metadata["x-usage"]` on the final
   * completed event) is always active regardless of this flag.
   *
   * @default false
   */
  trackUsage?: boolean;
}

// ─── Timeout Config ─────────────────────────────────────────────────────────

/**
 * Timeout settings for various agent operations.
 *
 * Unifies timeout fields from both wrapper projects into a single interface.
 * All values are in milliseconds.
 */
export interface TimeoutConfig {
  /**
   * Maximum time to wait for a single prompt/request to complete. Core applies no default: each wrapper documents
   * its own (600_000, 10 minutes, where the wrapper enforces a limit).
   */
  prompt?: number;

  /**
   * Polling interval for fallback transport when SSE is unavailable.
   * @default 2_000 (2 seconds)
   */
  pollingInterval?: number;

  /**
   * Interval between health check pings. Set to `0` to disable.
   * @default 30_000 (30 seconds)
   */
  healthCheck?: number;
}

// ─── Interactions Config ────────────────────────────────────────────────────

/**
 * Whether a person is asked when the backend wants to do something that needs a decision (a permission, a
 * question) and what happens when nobody answers. Read by a wrapper that implements the provider contract and
 * handed to the run runtime (`RunRegistryOptions.interactionPolicy`).
 *
 * The default (`mode: "auto"`, no rules) keeps each wrapper's native behaviour and asks nobody.
 *
 * @see docs/design/core-data-model.md section 3.9
 */
export interface InteractionsConfig {
  /**
   * `"auto"`: nobody is asked; a rule in {@link autoAnswer} answers what it matches and the wrapper's native
   * handling applies to the rest. `"ask"`: what no rule answers goes to the A2A client as `input-required` and the task
   * waits for its reply. `"allow-all"`: one attribute, "accept everything" and nobody is ever asked (containers and VMs only):
   * the wrapper translates it into the backend's no-permission configuration, a rule in {@link autoAnswer} may refine it
   * (an explicit decline denies one thing), a permission or confirm no rule answers is accepted, and a question, form or sign-in
   * is unavailable. Provider settings that contradict it (a read-only sandbox, `acceptEdits`, ...) are refused at start-up.
   * @default "auto"
   */
  mode?: "auto" | "ask" | "allow-all";
  /** Ask mode: how long an unanswered interaction waits before it expires, in ms (30 minutes for sign-in). @default 600_000 */
  timeoutMs?: number;
  /** Ask mode: expiry of a sign-in (`auth`) interaction, in ms. @default 1_800_000 */
  authTimeoutMs?: number;
  /**
   * What an expiry does: `"fail"` fails the task; `"deny"` lets the run go on with the request denied (never approved).
   * @default "fail"
   */
  onTimeout?: "fail" | "deny";
  /**
   * Rules that answer without a person, first match wins, in every mode (in `allow-all` they refine "accept everything"; a wrapper whose backend cannot ask refuses a rule that is not an approval). A rule is
   * `{ match: { kind?, risk?, tool?, action?, mcpServer?, mcpTool? }, answer: { kind } | { optionId } | { decline: true } }`; an empty `match`
   * matches everything. Only option-based interactions (permission, confirm) can be answered by a rule.
   */
  autoAnswer?: Array<{
    match: {
      kind?: string | string[];
      risk?: string | string[];
      /** Provider-native tool name. */
      tool?: string | string[];
      action?: string | string[];
      /** The MCP server, the same on every provider: `{ action: "mcp", mcpServer: "vault" }` works everywhere. */
      mcpServer?: string | string[];
      /** The tool name on its MCP server, the same on every provider. */
      mcpTool?: string | string[];
    };
    answer: { kind: string } | { optionId: string } | { decline: true };
  }>;
}

// ─── Logging Config ─────────────────────────────────────────────────────────

/**
 * Logging settings for the agent runtime.
 *
 * Controls the minimum log level emitted by the {@link Logger} instance.
 */
export interface LoggingConfig {
  /**
   * Minimum log level: `"debug"`, `"info"`, `"warn"`, or `"error"`.
   * @default "info"
   */
  level?: string;
}

// ─── MCP Server Config ──────────────────────────────────────────────────────

/**
 * Base MCP server configuration with a type discriminator.
 *
 * Provides the minimal shared shape for MCP server entries. Each wrapper
 * project defines its own concrete MCP server config types (e.g. stdio,
 * HTTP, SSE, remote) that extend or satisfy this base interface.
 */
export interface BaseMcpServerConfig {
  /**
   * Transport type discriminator.
   * Wrapper projects use this to distinguish between server kinds
   * (e.g. `"stdio"`, `"http"`, `"sse"`, `"local"`, `"remote"`).
   */
  type: string;

  /**
   * Whether this MCP server is enabled on startup.
   * @default true
   */
  enabled?: boolean;
}

// ─── Events Config ──────────────────────────────────────────────────────

/**
 * Event transport configuration for sideband observability events.
 *
 * Controls how trace events (MCP tool calls, agent reasoning, lifecycle)
 * are delivered. Only the two built-in transports are configurable via
 * JSON config — for custom transports (Kafka, Redis, DB, etc.), use the
 * programmatic API and pass a transport function to `createA2AServer()`.
 *
 * @see {@link @a2a-wrapper/core!EventTransport} for the transport interface.
 * @see {@link @a2a-wrapper/core!AgentEventEmitter} for per-execution emission.
 */
export interface EventsConfig {
  /**
   * Enable event emission.
   * @default true
   */
  enabled?: boolean;

  /**
   * Built-in transport type.
   *
   * - `"a2a"` — publish as sideband trace artifacts on the A2A
   *   ExecutionEventBus (default, zero dependencies).
   * - `"http"` — POST events as JSON to {@link httpUrl}.
   * - `"both"` — do both. The A2A artifact and the HTTP POST carry the same
   *   `eventId`, so consumers can de-duplicate.
   *
   * Environment override: `A2A_EVENTS_TRANSPORT`.
   *
   * For custom transports, leave this unset and provide a transport
   * function via the programmatic `createA2AServer()` API.
   *
   * @default "a2a"
   */
  transport?: "a2a" | "http" | "both";

  /**
   * HTTP endpoint URL for the `"http"` and `"both"` transports.
   * Required for those transports. Supports `${VAR}` environment
   * substitution. Environment override: `A2A_EVENTS_HTTP_URL`.
   */
  httpUrl?: string;

  /**
   * HTTP request timeout in milliseconds for the `"http"` transport.
   * @default 10_000
   */
  httpTimeout?: number;

  /**
   * Custom HTTP headers sent with every event POST. Values support `${VAR}`
   * environment substitution (an unset variable is left as written and a
   * warning naming the variable is printed once).
   * Useful for authentication tokens:
   * ```json
   * { "Authorization": "Bearer ${CORTEX_TOKEN}" }
   * ```
   */
  httpHeaders?: Record<string, string>;
}

// ─── Root Config ────────────────────────────────────────────────────────────

/**
 * Base agent configuration parameterized by backend-specific config.
 *
 * This generic interface represents the complete, resolved configuration for
 * an A2A agent wrapper. It includes all shared sections (agent card, server,
 * session, features, timeouts, logging, MCP) plus a generic `backend` field
 * that each wrapper project fills with its own backend-specific type
 * (e.g. `CopilotConfig`, `OpenCodeConfig`).
 *
 * Wrapper projects compose their full config type as:
 * ```typescript
 * type AgentConfig = BaseAgentConfig<CopilotConfig>;
 * ```
 *
 * @typeParam TBackend - Wrapper-specific backend configuration type.
 *   Defaults to `Record<string, unknown>` for contexts where the backend
 *   type is not yet known or not relevant.
 */
export interface BaseAgentConfig<TBackend = Record<string, unknown>> {
  /**
   * Agent card identity and capabilities advertised via the A2A protocol.
   * Drives the contents of `/.well-known/agent-card.json`.
   */
  agentCard: AgentCardConfig;

  /**
   * Network and server settings controlling bind address, port, and
   * externally-advertised endpoint URLs.
   */
  server: ServerConfig;

  /**
   * Backend-specific configuration section.
   * Replaces the project-specific `copilot` / `opencode` fields from the
   * original wrapper projects, enabling full type safety via generics.
   */
  backend: TBackend;

  /**
   * Session lifecycle management settings including TTL, cleanup interval,
   * and contextId-based session reuse.
   */
  session: SessionConfig;

  /**
   * Base feature flags shared across all wrappers.
   * Wrapper projects may extend {@link BaseFeatureFlags} with additional
   * backend-specific flags.
   */
  features: BaseFeatureFlags;

  /**
   * Timeout settings for prompt execution, polling, and health checks.
   */
  timeouts: TimeoutConfig;

  /**
   * Logging configuration controlling the minimum log level.
   */
  logging: LoggingConfig;

  /**
   * MCP servers to register with the backend at startup.
   * Keys are server names, values are server configurations satisfying
   * the {@link BaseMcpServerConfig} base interface.
   */
  mcp: Record<string, BaseMcpServerConfig>;

  /**
   * Event transport configuration for sideband observability events.
   *
   * Controls how trace data (MCP tool calls, agent reasoning, lifecycle)
   * is delivered. Defaults to A2A sideband artifacts when omitted.
   *
   * For custom transports (Kafka, Redis, DB), leave this unset and pass
   * a transport function via the programmatic `createA2AServer()` API.
   */
  events?: EventsConfig;

  /**
   * What the agent works in and what it is given: the folder, base instructions and skills. The same shape for every
   * wrapper, and added to what the project in the folder has. A string is the path of a JSON file with the block, so that
   * several agents can share one.
   */
  workspace?: string | WorkspaceConfig;

  /**
   * The old name for the instructions and skills of {@link workspace}.
   * @deprecated Use `workspace`.
   */
  memory?: MemoryConfig;

  /**
   * Optional sub-agents to expose as MCP tools via the `a2a-mcp-skillmap`
   * bridge. When present, the parent agent spawns skillmap as a stdio MCP
   * server and registers it under the reserved `a2a-subagents` key in the
   * resolved {@link mcp} map. Sub-agents declared here become callable as
   * ordinary MCP tools by the parent's underlying LLM runtime.
   *
   * When this field is absent or `agents` is empty, the parent skips every
   * sub-agent code path with no side effects.
   *
   * @see {@link ../../../../.kiro/specs/a2a-subagents/design.md}
   */
  subAgents?: SubAgentsConfig;

  /**
   * Directory containing the agent's config.json file.
   * Populated automatically by the config loader when a config file path is provided.
   * Used by the materializer for resolving relative paths in memory config.
   * Defaults to process.cwd() when no config file is specified.
   */
  configDir?: string;

  /**
   * Optional OpenTelemetry settings for wrapper-owned spans.
   *
   * Common fields (`enabled`, `exporter`, feature flags, …) live here at the
   * wrapper level. Provider-specific Hook F knobs belong under
   * `otel.backend.<this-wrapper-only>` — each package's AgentConfig uses a
   * narrowed type (`OtelCopilotConfig`, `OtelOpenCodeConfig`, …) so schemas
   * do not leak other backends (e.g. Codex under OpenCode).
   *
   * Typed loosely here to avoid a hard import cycle with the telemetry
   * module; see {@link OtelConfig} / per-wrapper aliases in exports.
   */
  otel?: {
    enabled?: boolean;
    serviceName?: string;
    tracerName?: string;
    mirrorAgentEvents?: boolean;
    emitOverlappingBackendSpans?: boolean;
    taskUsageRollup?: boolean;
    annotateUsageCalls?: boolean;
    exporter?: { endpoint?: string; protocol?: string };
    /** Only the key for the running wrapper is meaningful. */
    backend?: Record<string, unknown>;
  };
}
