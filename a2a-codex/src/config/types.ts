/**
 * Agent Configuration — Type Definitions
 *
 * All configurable aspects of an A2A Codex agent deployment.
 * A single JSON file (or programmatic object) drives the entire wrapper.
 */

import type {
  AgentCardConfig,
  EventsConfig,
  InteractionsConfig,
  MemoryConfig,
  OtelCodexConfig,
  SubAgentsConfig,
  WorkspaceConfig,
} from "@a2a-wrapper/core";

// ─── Agent Card Config ──────────────────────────────────────────────────────

export type { AgentCardConfig, SkillConfig, InteractionsConfig } from "@a2a-wrapper/core";

// ─── Server Config ──────────────────────────────────────────────────────────

export interface ServerConfig {
  port?: number;
  hostname?: string;
  /**
   * Hostname advertised in agent card URLs (default: "localhost").
   * Set to machine IP or "host.containers.internal" for Docker.
   */
  advertiseHost?: string;
  /**
   * Protocol used in advertised URLs (default: "http").
   * Set to "https" when deployed behind TLS or a TLS-terminating reverse proxy.
   */
  advertiseProtocol?: "http" | "https";
  /** Further Host names accepted on a connection that arrives over loopback (DNS rebinding protection), for a reverse proxy or tunnel on the same machine. ["*"] turns the check off. */
  allowedHosts?: string[];
}

// ─── Codex Backend Config ───────────────────────────────────────────────────

/**
 * OpenAI Codex SDK connection and execution settings.
 *
 * All fields map to @openai/codex-sdk ThreadOptions or CodexOptions.
 * The `workingDirectory` field is required at runtime — it must resolve to an
 * existing Git repository directory (unless skipGitRepoCheck is true).
 */
export interface CodexConfig {
  /**
   * Absolute path to the Git repository Codex should operate on.
   * Required at runtime (validated by the provider). Supports ${ENV_VAR} substitution.
   * `workspace.directory` sets it too; use one of the two.
   */
  workingDirectory?: string;
  /**
   * Model to use (e.g. "o4-mini", "gpt-4o"). Falls back to Codex default when omitted.
   * Supports ${CODEX_MODEL} environment variable substitution.
   */
  model?: string;
  /**
   * Codex sandbox mode controlling filesystem access.
   * - "read-only"          — analysis and review tasks; no file writes
   * - "workspace-write"    — recommended default; writes scoped to workingDirectory
   * - "danger-full-access" — unrestricted; requires explicit opt-in and logs a warning
   * @default "workspace-write"
   */
  sandboxMode?: "read-only" | "workspace-write" | "danger-full-access";
  /**
   * Tool approval policy for shell commands and MCP tool calls.
   * - "never"      — auto-approve all (recommended for headless A2A operation)
   * - "on-failure" — runs as "never" (deprecated; Codex has always run it that way under `exec`)
   *
   * Codex's "on-request" is not offered (it needs a person to answer), nor is "untrusted" (the Codex CLI no longer
   * supports it). The server refuses to start with either.
   * @default "never"
   */
  approvalPolicy?: "never" | "on-failure";
  /**
   * Allow Codex to make outbound network requests.
   * Disabled by default for security. Enable only when explicitly required.
   * @default false
   */
  networkAccessEnabled?: boolean;
  /**
   * Web search access for Codex.
   * - "disabled" — no web search (default, secure)
   * - "cached"   — use cached search results only
   * - "live"     — live web search (requires networkAccessEnabled: true)
   * @default "disabled"
   */
  webSearchMode?: "disabled" | "cached" | "live";
  /**
   * Skip Codex's built-in Git repository validation check.
   * Leave false to ensure the workspace is a real git repo.
   * @default false
   */
  skipGitRepoCheck?: boolean;
  /**
   * Additional directories to make accessible to Codex beyond workingDirectory.
   * Each path supports ${ENV_VAR} substitution. Use with care.
   */
  additionalDirectories?: string[];
  /**
   * Developer instructions for Codex, passed as its `developer_instructions` config override.
   * Use to enforce coding standards, tool usage rules, and safety constraints. A blank value is ignored.
   * `codex.configOverrides.developer_instructions`, when set, wins.
   */
  developerInstructions?: string;
  /** Override the OpenAI API base URL (useful for corporate proxies). */
  baseUrl?: string;
  /** Override the path to the Codex CLI binary. */
  codexPathOverride?: string;
  /**
   * Additional Codex configuration overrides passed as CodexOptions.config.
   * Mapped to --config key=value CLI arguments. See Codex config reference.
   */
  configOverrides?: Record<string, unknown>;
  /**
   * Filename for the pre-built domain context file within workingDirectory. `POST /context/build` writes it and
   * `GET /context` reads it. Must name a file inside the workspace.
   * @default "context.md"
   */
  contextFile?: string;
  /**
   * Default prompt used when buildContext() is called without an explicit prompt.
   */
  contextPrompt?: string;
}

// ─── Session Config ─────────────────────────────────────────────────────────

export interface SessionConfig {
  /** Accepted so that a config file shared with another wrapper loads. Not used by this wrapper. */
  titlePrefix?: string;
  /** Resume the Codex thread of a context on its next message (default: true). With false every task starts a new thread. */
  reuseByContext?: boolean;
  /**
   * Maximum age of a context's Codex thread in ms, measured from when the thread was created, not from last use. A
   * context resumes its thread only while the thread is younger than this; after that its next message starts a new thread.
   * 0 or less means a context never reuses a thread.
   * @default 3600000
   */
  ttl?: number;
  /**
   * Optional idle expiry in ms, measured from the last use of a context (unset by default: a context that keeps being used
   * is only limited by `ttl`). A context unused for this long starts a new thread on its next message.
   */
  idleTtl?: number;
  /**
   * How often the background sweep forgets the bindings of contexts unused for longer than `ttl`, in ms (the threads
   * stay on disk). 0 or less disables it, leaving expiry to the check made when the context is next used.
   * @default 300000
   */
  cleanupInterval?: number;
}

// ─── Feature Flags ──────────────────────────────────────────────────────────

export interface FeatureFlags {
  /**
   * Stream artifact chunks individually (A2A spec-correct) vs buffer and send
   * single artifact (inspector-compatible). Default: false (buffered).
   */
  streamArtifactChunks?: boolean;
  /** Publish reasoning summaries as thinking sideband events. Default: true. */
  emitReasoningSummaries?: boolean;
  /** Publish shell command start/end as tool_call sideband events. Default: true. */
  emitCommandEvents?: boolean;
  /** Publish file change metadata as sideband events. Default: true. */
  emitFileChangeEvents?: boolean;
}

// ─── Timeout Config ─────────────────────────────────────────────────────────

export interface TimeoutConfig {
  /**
   * Not applied: a Codex turn runs until Codex ends it or the task is canceled. Accepted so a config shared with
   * another wrapper loads.
   */
  prompt?: number;
}

// ─── Logging Config ─────────────────────────────────────────────────────────

export interface LoggingConfig {
  level?: string;
}

// ─── MCP Server Config ──────────────────────────────────────────────────────

/** Codex MCP tool approval mode. */
export type McpToolApprovalMode = "auto" | "prompt" | "writes" | "approve";

export interface McpStdioServerConfig {
  type: "stdio";
  /** Command to launch the MCP server. */
  command: string;
  /** Arguments. Values support ${ENV_VAR} substitution. */
  args?: string[];
  /** Environment variables for the spawned process. Values support ${ENV_VAR} substitution. */
  env?: Record<string, string>;
  enabled?: boolean;
  /** MCP server startup timeout in seconds. */
  startupTimeoutSec?: number;
  /** Per-tool call timeout in seconds. */
  toolTimeoutSec?: number;
  /** Allowlist of tool names to expose. If set, only these tools are accessible. */
  enabledTools?: string[];
  /** Denylist of tool names to block. */
  disabledTools?: string[];
  /**
   * Approval mode applied to every tool of this server. With
   * `codex.approvalPolicy: "never"` Codex cannot prompt, so MCP tools that are
   * not pre-approved fail with "MCP tool call requires approval". Set
   * "approve" to authorize this server's tools in headless operation.
   * Maps to `mcp_servers.<id>.default_tools_approval_mode`.
   */
  defaultToolsApprovalMode?: McpToolApprovalMode;
  /**
   * Per-tool approval overrides, keyed by tool name.
   * Maps to `mcp_servers.<id>.tools.<tool>.approval_mode`.
   */
  toolApprovalModes?: Record<string, McpToolApprovalMode>;
}

export interface McpHttpServerConfig {
  type: "http";
  /** URL of the Streamable HTTP MCP server. */
  url: string;
  /**
   * HTTP headers sent with every request.
   * Values support ${ENV_VAR} substitution.
   * Use for bearer tokens: { "Authorization": "Bearer ${TOKEN}" }
   */
  headers?: Record<string, string>;
  enabled?: boolean;
  toolTimeoutSec?: number;
  /**
   * Approval mode applied to every tool of this server. With
   * `codex.approvalPolicy: "never"` Codex cannot prompt, so MCP tools that are
   * not pre-approved fail with "MCP tool call requires approval". Set
   * "approve" to authorize this server's tools in headless operation.
   * Maps to `mcp_servers.<id>.default_tools_approval_mode`.
   */
  defaultToolsApprovalMode?: McpToolApprovalMode;
  /**
   * Per-tool approval overrides, keyed by tool name.
   * Maps to `mcp_servers.<id>.tools.<tool>.approval_mode`.
   */
  toolApprovalModes?: Record<string, McpToolApprovalMode>;
}

/** An MCP server entry. Codex takes `stdio` and (streamable) `http` servers; any other `type`, such as `sse`, is refused at startup. */
export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;

// ─── Root Config ────────────────────────────────────────────────────────────

/**
 * Complete agent configuration.
 *
 * This is what a JSON config file (e.g. `agents/example/config.json`) maps to.
 * All fields except `agentCard` are optional — sensible secure defaults are applied.
 */
export interface AgentConfig {
  agentCard: AgentCardConfig;
  server?: ServerConfig;
  /** Codex SDK connection and execution settings. */
  codex?: CodexConfig;
  session?: SessionConfig;
  features?: FeatureFlags;
  timeouts?: TimeoutConfig;
  logging?: LoggingConfig;
  /**
   * MCP servers to register with Codex at startup.
   * Keys are server names; values are stdio or http server configs.
   * The key "a2a-subagents" is reserved for the sub-agent bridge.
   */
  mcp?: Record<string, McpServerConfig>;
  events?: EventsConfig;
  /**
   * `mode: "allow-all"`: nobody is ever asked and everything is accepted. Codex never asks anybody, so this is only the access it
   * runs with: it sets `codex.sandboxMode: "danger-full-access"`, `codex.approvalPolicy: "never"` and
   * `codex.networkAccessEnabled: true` (what the Docker image config sets by hand). An explicit `read-only` / `workspace-write`
   * sandbox or `networkAccessEnabled: false` is refused at start-up. For containers and VMs only. `mode: "ask"` has no effect
   * (Codex has no ask flow: it runs as `"auto"`, with a warning); the default (`"auto"`) is the behaviour of every earlier version.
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
  subAgents?: SubAgentsConfig;
  /** Optional OpenTelemetry settings (see docs/observability.md). */
  /** Wrapper-level OTel + Codex Hook F only (`otel.backend.codex`). */
  otel?: OtelCodexConfig;
  /**
   * Directory containing the agent's config.json file.
   * Populated automatically by the CLI loader. Do not set manually.
   */
  configDir?: string;
}
