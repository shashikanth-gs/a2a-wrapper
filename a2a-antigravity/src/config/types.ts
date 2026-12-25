/**
 * Agent Configuration — Type Definitions
 *
 * Public wrapper config for an A2A Antigravity agent. Common A2A wrapper
 * concepts stay at the top level; Antigravity SDK/runtime settings live under
 * `antigravity`, with provider auth/routing isolated under
 * `antigravity.provider`.
 */

import type {
  AgentCardConfig,
  EventsConfig,
  InteractionsConfig,
  MemoryConfig,
  OtelAntigravityConfig,
  SubAgentsConfig,
  WorkspaceConfig,
} from "@a2a-wrapper/core";

// ─── Agent Card Config ──────────────────────────────────────────────────────

export type { AgentCardConfig, SkillConfig, InteractionsConfig } from "@a2a-wrapper/core";

// ─── Server Config ──────────────────────────────────────────────────────────

export interface ServerConfig {
  port?: number;
  hostname?: string;
  advertiseHost?: string;
  advertiseProtocol?: "http" | "https";
  /** Further Host names accepted on a connection that arrives over loopback (DNS rebinding protection), for a reverse proxy or tunnel on the same machine. ["*"] turns the check off. */
  allowedHosts?: string[];
}

// ─── Antigravity Backend Config ─────────────────────────────────────────────

export interface AntigravityProviderConfig {
  /**
   * Model access mode.
   *
   * - "sdkDefault": omit auth/routing fields and let the SDK/env decide.
   * - "apiKey": Gemini Developer API / AI Studio key via apiKey or GEMINI_API_KEY.
   * - "adc": Vertex / Gemini Enterprise Agent Platform using ADC.
   */
  authMode?: "sdkDefault" | "apiKey" | "adc";
  /** Gemini API key. Prefer `${GEMINI_API_KEY}` or env-only SDK defaults. */
  apiKey?: string;
  /** Vertex / Gemini Enterprise Agent Platform project for authMode "adc". */
  project?: string;
  /** Vertex / Gemini Enterprise Agent Platform location for authMode "adc". */
  location?: string;
}

export interface AntigravityCapabilitiesConfig {
  /** Whether Antigravity subagent support is enabled. SDK default is used when omitted. */
  enableSubagents?: boolean;
  /** Built-in tools to expose. Mutually exclusive with disabledTools. */
  enabledTools?: string[];
  /** Built-in tools to hide. Mutually exclusive with enabledTools. */
  disabledTools?: string[];
  /** SDK compaction threshold. Omitted by default. */
  compactionThreshold?: number;
}

export interface AntigravityPolicyRuleConfig {
  decision: "allow" | "deny";
  tool: string;
}

export interface AntigravityPolicyConfig {
  /**
   * SDK policy posture.
   *
   * - "sdkDefault": omit policies and use LocalAgentConfig defaults.
   * - "allowAll": pass policy.allow_all().
   * - "denyAll": pass policy.deny_all().
   * - "custom": pass explicit allow/deny rules.
   */
  mode?: "sdkDefault" | "allowAll" | "denyAll" | "custom";
  rules?: AntigravityPolicyRuleConfig[];
}

export interface AntigravityConfig {
  /**
   * Convenience primary workspace. When set and `workspaces` is omitted, it is
   * passed to the SDK as the single workspace. Supports `${ENV_VAR}`.
   */
  workingDirectory?: string;
  /** Workspace allowlist passed to LocalAgentConfig.workspaces. Supports `${ENV_VAR}`. */
  workspaces?: string[];
  /** Text model name. Omitted by default so the SDK can choose its default. */
  model?: string;
  /** Appended system instructions. Omitted by default. */
  systemInstructions?: string;
  /**
   * Persistent SDK save directory (where the SDK keeps its conversations). Omitted by default: each session then uses a
   * temporary directory and its conversation does not outlive the Python process, so a context cannot be resumed after a
   * restart. Set it (and give the server a persistent `runStore`) to resume conversations across restarts. Supports `${ENV_VAR}`.
   */
  saveDir?: string;
  /** SDK app data directory. Must be absolute when set. Supports `${ENV_VAR}`. */
  appDataDir?: string;
  /**
   * An SDK conversation id every session resumes: one fixed conversation shared by all contexts. Omitted by default.
   * While it is set no context is bound to a conversation (`session.reuseByContext`, `ttl` and `idleTtl` do not apply) and
   * every message opens its own SDK session on it. Needs `saveDir` (a warning is logged at start-up without it), and the
   * conversation must already exist there: it is resumed, also after a restart, and an id that does not exist makes every
   * message fail with the SDK's "cannot resume" error. To get an id, run once without `conversationId` and take the name
   * of the `<id>.db` file in `saveDir`.
   */
  conversationId?: string;
  /** JSON schema for structured output: an object, or a string handed to the SDK as it is (no file is read). */
  responseSchema?: Record<string, unknown> | string;
  /**
   * Skill directory paths to pass to Antigravity as they are: a folder of skill folders, or one skill folder. The skills of
   * the `workspace` block are added to them. Supports `${ENV_VAR}`.
   */
  skillsPaths?: string[];
  /** Python executable used for the private bridge. Unset or `python3`: the environment made by `a2a-antigravity setup` when it exists, else `python3` from PATH. */
  pythonPath?: string;
  /** Override path to the private bridge.py. Mostly for tests/dev. */
  bridgePath?: string;
  provider?: AntigravityProviderConfig;
  capabilities?: AntigravityCapabilitiesConfig;
  policies?: AntigravityPolicyConfig;
}

// ─── Session Config ─────────────────────────────────────────────────────────

export interface SessionConfig {
  /** Accepted so that a config file shared with another wrapper loads. Not used by this wrapper. */
  titlePrefix?: string;
  /** Resume the Antigravity conversation of a context on its next message (default: true). With false every task starts a new conversation. */
  reuseByContext?: boolean;
  /**
   * Maximum age of a context's conversation in ms, measured from when the conversation was created, not from last use. A
   * context resumes its conversation only while it is younger than this; after that its next message starts a new one. 0 or
   * less means a context never reuses a conversation.
   * @default 3600000
   */
  ttl?: number;
  /**
   * Optional idle expiry in ms, measured from the last use of a context (unset by default: a context that keeps being used
   * is only limited by `ttl`). A context unused for this long starts a new conversation on its next message.
   */
  idleTtl?: number;
  /**
   * How often the background sweep forgets the contexts unused for longer than `ttl` and closes their open Antigravity
   * sessions, in ms. 0 or less disables it, leaving expiry to the check made when the context is next used.
   * @default 300000
   */
  cleanupInterval?: number;
}

// ─── Feature Flags ──────────────────────────────────────────────────────────

export interface FeatureFlags {
  streamArtifactChunks?: boolean;
  emitReasoning?: boolean;
  emitToolEvents?: boolean;
  trackUsage?: boolean;
}

// ─── Timeout Config ─────────────────────────────────────────────────────────

export interface TimeoutConfig {
  /** Time limit of one turn in ms (default: 600_000 = 10 min). When it elapses the turn is halted and the task fails. */
  prompt?: number;
  /** How long the Python bridge may take to start and answer its first request, in ms (default: 30_000). */
  bridgeStartup?: number;
}

// ─── Logging Config ─────────────────────────────────────────────────────────

export interface LoggingConfig {
  level?: string;
}

// ─── MCP Server Config ──────────────────────────────────────────────────────

export interface McpStdioServerConfig {
  type: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  enabled?: boolean;
  timeoutSeconds?: number;
  enabledTools?: string[];
  disabledTools?: string[];
}

export interface McpHttpServerConfig {
  type: "http";
  url: string;
  headers?: Record<string, string>;
  enabled?: boolean;
  timeoutSeconds?: number;
  sseReadTimeoutSeconds?: number;
  terminateOnClose?: boolean;
  enabledTools?: string[];
  disabledTools?: string[];
}

export type McpServerConfig =
  | McpStdioServerConfig
  | McpHttpServerConfig
  | { type: string; [k: string]: unknown };

// ─── Root Config ────────────────────────────────────────────────────────────

export interface AgentConfig {
  agentCard: AgentCardConfig;
  server?: ServerConfig;
  antigravity?: AntigravityConfig;
  session?: SessionConfig;
  features?: FeatureFlags;
  timeouts?: TimeoutConfig;
  logging?: LoggingConfig;
  mcp?: Record<string, McpServerConfig>;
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
   * Whether permission requests and the model's questions go to the A2A client. The default (`mode: "auto"`, no rules):
   * nobody is asked and `antigravity.policies` decides. With `mode: "ask"` every tool call that could act is asked about,
   * whatever the policies allow; what they explicitly deny stays denied. `autoAnswer` rules also work in `auto` mode.
   *
   * `mode: "allow-all"`: nobody is ever asked and every tool is allowed. It sets `antigravity.policies.mode` to `"allowAll"`
   * and does not enable the model's `ask_question`. `policies.mode: "custom"` with only `deny` rules is kept on top (those tools
   * stay denied); `autoAnswer` decline rules work too. An explicit `policies.mode: "denyAll"` or a custom list with an `allow`
   * rule is refused at start-up. For containers and VMs only.
   */
  interactions?: InteractionsConfig;
  subAgents?: SubAgentsConfig;
  /** Optional OpenTelemetry settings (see docs/observability.md). */
  /** Wrapper-level OTel only (no Hook F backend passthrough yet). */
  otel?: OtelAntigravityConfig;
  /** Directory containing the loaded config file; set by CLI/loader. */
  configDir?: string;
}
