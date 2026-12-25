/**
 * Agent Configuration — Type Definitions
 *
 * All configurable aspects of an A2A OpenCode agent deployment.
 * A single JSON file (or programmatic object) drives the entire wrapper.
 */

import type {
  AgentCardConfig,
  EventsConfig,
  InteractionsConfig,
  MemoryConfig,
  OtelOpenCodeConfig,
  SubAgentsConfig,
  WorkspaceConfig,
} from "@a2a-wrapper/core";

// ─── Agent Card Config ──────────────────────────────────────────────────────

export type { AgentCardConfig, SkillConfig, InteractionsConfig } from "@a2a-wrapper/core";

// ─── Server Config ──────────────────────────────────────────────────────────

/** Network and server settings. */
export interface ServerConfig {
  /** A2A server port (default: 3000) */
  port?: number;
  /** Bind address (default: "0.0.0.0") */
  hostname?: string;
  /**
   * Hostname advertised in agent card URLs (default: "localhost").
   * Set to machine IP or "host.containers.internal" for Docker.
   */
  advertiseHost?: string;
  /**
   * Protocol used in advertised URLs (default: "http").
   * Set to "https" when the agent is deployed behind TLS or a TLS-terminating
   * reverse proxy. The A2A spec requires HTTPS for production deployments.
   */
  advertiseProtocol?: "http" | "https";
  /** Further Host names accepted on a connection that arrives over loopback (DNS rebinding protection), for a reverse proxy or tunnel on the same machine. ["*"] turns the check off. */
  allowedHosts?: string[];
}

// ─── OpenCode Connection Config ─────────────────────────────────────────────

/** How the wrapper connects to and interacts with OpenCode. */
export interface OpenCodeConfig {
  /** OpenCode server base URL (default: "http://localhost:4096") */
  baseUrl?: string;
  /**
   * Which OpenCode server API generation to speak.
   *
   * - "auto" (default): probe the server. OpenCode 2.x answers JSON on
   *   `/api/info`; 1.x serves its web UI there. If the server is unreachable
   *   at startup, 1.x is assumed.
   * - "1": OpenCode 1.x wire protocol (`/session`, `/event`, ...).
   * - "2": OpenCode 2.x wire protocol (`/api/*`).
   */
  apiVersion?: "auto" | "1" | "2";
  /**
   * Basic-auth username sent with the password (default: "opencode").
   * OpenCode 2.x servers always expect "opencode"; change this only if a
   * reverse proxy in front of OpenCode uses different credentials.
   */
  username?: string;
  /**
   * Server password for OpenCode 2.x (`opencode serve` prints one at startup
   * and requires HTTP Basic auth). Prefer the `OPENCODE_SERVER_PASSWORD`
   * environment variable over writing it into a config file.
   */
  password?: string;
  /** Target project directory for all OpenCode API calls */
  projectDirectory?: string;
  /** Default model (e.g. "github-copilot/claude-sonnet-4.5") */
  model?: string;
  /** Default agent (e.g. "code-assistant") */
  agent?: string;
  /**
   * System prompt prepended to the first message of every session.
   * Use this to give the LLM its persona, role, and behavioral rules.
   */
  systemPrompt?: string;
  /**
   * How the system prompt is applied when injected into the first user message.
   *
   * - "append" (default): system prompt is injected as-is before the first user message.
   *
   * - "replace": a production-ready preamble is automatically prepended to your prompt
   *   that prevents tool/internals disclosure and enforces clean agent persona.
   *   Use this for production deployments.
   */
  systemPromptMode?: "append" | "replace";
  /**
   * Filename for the pre-built domain context file in the workspace directory.
   * Default: "context.md"
   */
  contextFile?: string;
  /**
   * Default prompt sent to OpenCode to build the domain context file.
   * The LLM will write its findings to the contextFile in the workspace.
   * Agent-specific: e.g. "Explore the workspace, list all files, summarise what each module does."
   */
  contextPrompt?: string;
}

// ─── Session Config ─────────────────────────────────────────────────────────

/** Session lifecycle management. */
export interface SessionConfig {
  /** Session title prefix (default: "A2A Session") */
  titlePrefix?: string;
  /** Reuse sessions by A2A contextId (default: true) */
  reuseByContext?: boolean;
  /**
   * How long a context may sit unused before its next message starts a new OpenCode session, in ms: measured from the LAST USE of
   * the context (each message renews it), as it always was. 0 or less disables the expiry (a context keeps resuming its session).
   * @default 3_600_000 (1 hour)
   */
  ttl?: number;
  /**
   * Optional hard maximum age of a context's session in ms, measured from when the session was created and never extended by use.
   * Unset (the default): a context that keeps being used is only limited by `ttl`.
   */
  maxAge?: number;
  /**
   * How often the background sweep reclaims bindings of contexts unused for longer than `ttl`, in ms (the sweep only forgets the
   * binding; the OpenCode session itself stays on the server). 0 or less disables it, leaving expiry to the check made when the
   * context is next used.
   * @default 300_000 (5 min)
   */
  cleanupInterval?: number;
}

// ─── Feature Flags ──────────────────────────────────────────────────────────

/** Feature toggles for runtime behavior. */
export interface FeatureFlags {
  /** Auto-approve all permission requests (default: true) */
  autoApprovePermissions?: boolean;
  /** Auto-answer question requests (default: true) */
  autoAnswerQuestions?: boolean;
  /**
   * Stream artifact chunks individually (A2A spec-correct)
   * vs buffer and send single artifact (inspector-compatible).
   * Default: false (buffered).
   */
  streamArtifactChunks?: boolean;
  /** Enable polling fallback when SSE fails (default: true) */
  enablePollingFallback?: boolean;
}

// ─── Timeout Config ─────────────────────────────────────────────────────────

/** Timeout settings. */
export interface TimeoutConfig {
  /** Time limit of one turn in ms (default: 600_000 = 10 min). When it elapses the session's work is stopped and the task fails with code `timeout`. */
  prompt?: number;
  /** Polling interval in ms for fallback (default: 2_000) */
  pollingInterval?: number;
  /** Health check interval in ms (default: 30_000). 0 to disable. */
  healthCheck?: number;
  /**
   * How long a steered message waits for an OpenCode 2.x server to say it delivered it into the running turn, in ms
   * (default: 5_000). Without the signal the message is answered as queued (and settled when the server delivers it).
   */
  steerAck?: number;
}

// ─── Logging Config ─────────────────────────────────────────────────────────

/** Logging settings. */
export interface LoggingConfig {
  /** Log level: "debug" | "info" | "warn" | "error" (default: "info") */
  level?: string;
}

// ─── MCP Server Config ──────────────────────────────────────────────────────

/** Configuration for a local (stdio) MCP server. */
export interface McpLocalServerConfig {
  type: "local";
  /**
   * Command and arguments to launch the server.
   * Values support `${ENV_VAR}` (or `$ENV_VAR`) substitution.
   */
  command: string[];
  /**
   * Environment variables passed to the spawned process.
   * Values support `${ENV_VAR}` (or `$ENV_VAR`) substitution so secrets stay
   * out of config.json — e.g. `{ "API_KEY": "${MY_API_KEY}" }`.
   */
  environment?: Record<string, string>;
  /** Enable on startup (default: true) */
  enabled?: boolean;
  /** Request timeout in ms (default: 5000) */
  timeout?: number;
}

/** OAuth config for remote MCP servers that require OAuth2 authentication. */
export interface McpOAuthServerConfig {
  /** OAuth client ID. Omit to attempt dynamic client registration (RFC 7591). */
  clientId?: string;
  /** OAuth client secret (if required by the authorization server) */
  clientSecret?: string;
  /** OAuth scopes to request during authorization */
  scope?: string;
}

/** Configuration for a remote (HTTP/SSE) MCP server. */
export interface McpRemoteServerConfig {
  type: "remote";
  /** URL of the remote MCP server (e.g. http://127.0.0.1:8080/sse) */
  url: string;
  /** Enable on startup (default: true) */
  enabled?: boolean;
  /**
   * Extra headers sent with every request (e.g. { "Authorization": "Bearer <token>" }).
   * Values support `${ENV_VAR}` (or `$ENV_VAR`) substitution so secrets stay out
   * of config.json — e.g. `{ "Authorization": "Bearer ${LINEAR_API_KEY}" }`.
   */
  headers?: Record<string, string>;
  /** OAuth authentication config. Set to false to disable OAuth auto-detection. */
  oauth?: McpOAuthServerConfig | false;
  /** Request timeout in ms (default: 5000) */
  timeout?: number;
}

/** Union of local and remote MCP server configs. */
export type McpServerConfig = McpLocalServerConfig | McpRemoteServerConfig;

// ─── Root Config ────────────────────────────────────────────────────────────

/**
 * Complete agent configuration.
 *
 * This is what a JSON config file (e.g. `agents/example/config.json`) maps to.
 * All fields are optional — sensible defaults are applied for everything.
 */
export interface AgentConfig {
  /** Agent card identity & capabilities */
  agentCard: AgentCardConfig;
  /** Network / server settings */
  server?: ServerConfig;
  /** OpenCode connection settings */
  opencode?: OpenCodeConfig;
  /** Session management */
  session?: SessionConfig;
  /** Feature flags */
  features?: FeatureFlags;
  /** Timeout settings */
  timeouts?: TimeoutConfig;
  /** Logging settings */
  logging?: LoggingConfig;
  /**
   * MCP servers to register with OpenCode at startup.
   * Keys are server names, values are local or remote configs.
   */
  mcp?: Record<string, McpServerConfig>;
  /** Event transport configuration for sideband observability events. */
  events?: EventsConfig;
  /**
   * Whether a person is asked when OpenCode raises a permission request or a question, and for how long. The default
   * (`mode: "auto"`, no rules) is the headless behaviour this wrapper has always had: nobody is asked and
   * `features.autoApprovePermissions` / `features.autoAnswerQuestions` decide. With `mode: "ask"`, what no `autoAnswer` rule
   * answers reaches the A2A client as `input-required` and the task resumes on the reply (new sessions then ask for edits, shell
   * commands, MCP, fetch and sub-agents instead of allowing them up front). `autoAnswer` rules also work in `auto` mode.
   *
   * `mode: "allow-all"`: nobody is ever asked and everything is accepted. It makes `features.autoApprovePermissions` and
   * `features.autoAnswerQuestions` effectively `true` and creates sessions with the allow-all ruleset (with `autoAnswer` rules:
   * the ask ruleset, so a decline can deny). An explicit `autoApprovePermissions: false` or `autoAnswerQuestions: false` is
   * refused at start-up. For containers and VMs only.
   */
  interactions?: InteractionsConfig;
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
   * ordinary MCP tools by the OpenCode runtime.
   *
   * When this field is absent or `agents` is empty, the parent skips every
   * sub-agent code path with no side effects.
   *
   * @see {@link ../../../.kiro/specs/a2a-subagents/design.md}
   */
  subAgents?: SubAgentsConfig;
  /** Optional OpenTelemetry settings (see docs/observability.md). */
  /** Wrapper-level OTel + OpenCode Hook F only (`otel.backend.opencode`). */
  otel?: OtelOpenCodeConfig;
  /**
   * Directory containing the agent's config.json file.
   * Populated automatically by the CLI scaffold when a config file path is provided.
   * Relative paths in `workspace` and `memory` start from it.
   */
  configDir?: string;
}
