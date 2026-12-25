/**
 * Claude Client Factory
 *
 * The single file that imports @anthropic-ai/claude-agent-sdk. The narrow
 * ClaudeClientLike/QueryLike interfaces let unit tests inject fakes and
 * insulate the rest of the wrapper from SDK surface changes.
 */

import { query, getSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { buildClaudeOtelEnv, joinInstructions } from "@a2a-wrapper/core";
import type { AgentConfig, ClaudeConfig, ClaudeEffortLevel, ClaudeThinkingConfig } from "../config/types.js";
import { buildMcpServers } from "./mcp-adapter.js";
import { readRule, type WorkspaceParts } from "./workspace.js";

// ─── Narrow Interfaces (for testability) ────────────────────────────────────

export interface SDKMessageLike {
  type: string;
  [key: string]: unknown;
}

/**
 * The one input-message shape this wrapper sends. Narrower than the SDK's
 * `SDKUserMessage` on purpose: `uuid` and `session_id` are optional there, and
 * everything else on it is for replay/subagent traffic we never originate.
 */
export interface SDKUserMessageLike {
  type: "user";
  parent_tool_use_id: string | null;
  message: { role: "user"; content: string };
  /** Client id of the message: the CLI echoes it in `command_lifecycle` and `user_message_uuids`, which is how a steer learns what became of it. */
  uuid?: string;
  /**
   * When the CLI reads a message pushed while a turn runs: `now` interrupts the running turn and runs the message at once,
   * `next` (the default) folds it into the running turn at the next tool boundary, `later` queues it as its own turn.
   */
  priority?: "now" | "next" | "later";
}

export interface QueryLike extends AsyncIterable<SDKMessageLike> {
  interrupt(): Promise<unknown>;
  /** What is in the context, before a message is sent. `summary` answers without an API call. Optional: a client that cannot tell leaves it out. */
  getContextUsage?(opts: { detail: "summary" }): Promise<{ skills?: { skillFrontmatter: Array<{ name: string; path?: string }> } }>;
  /** The slash commands, which include the skills a person can start. */
  supportedCommands?(): Promise<Array<{ name: string }>>;
}

/** What the SDK passes next to a tool call it wants permission for (the fields this wrapper reads). */
export interface CanUseToolOptionsLike {
  /** Aborts when the SDK no longer needs the answer (the turn was interrupted or aborted). */
  signal: AbortSignal;
  title?: string;
  displayName?: string;
  description?: string;
  decisionReason?: string;
  blockedPath?: string;
  toolUseID?: string;
  agentID?: string;
  [extra: string]: unknown;
}

/** What `canUseTool` answers: allow (optionally with an edited input) or deny with a message the model sees. */
export type PermissionResultLike =
  | { behavior: "allow"; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; message: string; interrupt?: boolean };

export type CanUseToolLike = (
  toolName: string,
  input: Record<string, unknown>,
  options: CanUseToolOptionsLike,
) => Promise<PermissionResultLike>;

export interface QueryOptionsLike {
  cwd?: string;
  model?: string;
  fallbackModel?: string;
  effort?: string;
  thinking?: { type: string; budgetTokens?: number; display?: string };
  outputFormat?: { type: string; schema: Record<string, unknown> };
  permissionMode?: string;
  allowedTools?: string[];
  disallowedTools?: string[];
  systemPrompt?:
    | string
    | { type: "preset"; preset: "claude_code"; append?: string; snapshot?: boolean }
    | { type: "custom"; prompt: string; snapshot?: boolean };
  settingSources?: Array<"user" | "project" | "local">;
  settings?: Record<string, unknown>;
  env?: Record<string, string>;
  maxTurns?: number;
  maxBudgetUsd?: number;
  additionalDirectories?: string[];
  sandbox?: Record<string, unknown>;
  pathToClaudeCodeExecutable?: string;
  allowDangerouslySkipPermissions?: boolean;
  strictMcpConfig?: boolean;
  persistSession?: boolean;
  includePartialMessages?: boolean;
  mcpServers?: Record<string, unknown>;
  mcpServersDelivery?: "argv" | "initialize";
  plugins?: Array<{ type: "local"; path: string }>;
  pluginDelivery?: "argv" | "initialize";
  skills?: string[] | "all";
  resume?: string;
  abortController?: AbortController;
  /** Set only when a person (or a rule) can answer: see `interactions` in the config. */
  canUseTool?: CanUseToolLike;
}

export interface ClaudeClientLike {
  runQuery(
    prompt: string | AsyncIterable<SDKUserMessageLike>,
    options: QueryOptionsLike,
  ): QueryLike;
  /** Does the CLI have a transcript for this session? Optional: a client that cannot tell leaves it out. */
  sessionExists?(sessionId: string, dir?: string): Promise<boolean>;
}

// ─── Option Mapping ──────────────────────────────────────────────────────────

/** The effort levels the SDK accepts: checked for `claude.effort` at startup and for a turn's run options. */
export const VALID_EFFORT_LEVELS: ReadonlySet<string> = new Set<ClaudeEffortLevel>(["low", "medium", "high", "xhigh", "max"]);

/**
 * Marketplace plugins are installed lazily and, by default, *asynchronously* —
 * with this flag unset the SDK installs nothing at all, reports no error, and
 * loads zero plugins on every subsequent run too. Setting it makes the install
 * complete before the session's init message, which is what makes the startup
 * preflight able to see (and fail on) a plugin that did not load.
 */
const SYNC_PLUGIN_INSTALL = { CLAUDE_CODE_SYNC_PLUGIN_INSTALL: "1" };

/** Claude reads `CLAUDE.md`, its imports and `.claude/rules` of the additional directories too. */
const READ_ADDITIONAL_CLAUDE_MD = { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" };

/** The environment of this process with `more` in it. What the SDK gets as `env` replaces the environment, it is not added. */
function inheritedEnv(more: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...more };
}

/** The operator's own prompt setting, then the text of the workspace. */
function buildSystemPrompt(claude: ClaudeConfig, instructions: string | undefined): QueryOptionsLike["systemPrompt"] {
  if (instructions === undefined) {
    if (claude.customSystemPrompt) return claude.customSystemPrompt;
    return claude.systemPromptAppend ? { type: "preset", preset: "claude_code", append: claude.systemPromptAppend } : undefined;
  }
  // Without `snapshot: false` a resumed session keeps the text it was started with.
  return claude.customSystemPrompt
    ? { type: "custom", prompt: joinInstructions(claude.customSystemPrompt, instructions)!, snapshot: false }
    : { type: "preset", preset: "claude_code", append: joinInstructions(claude.systemPromptAppend, instructions), snapshot: false };
}

/**
 * Build SDK query options from the resolved agent config plus per-turn state.
 * Hardening flags (strictMcpConfig, persistSession) are always set here and
 * are not user-configurable.
 */
/**
 * Resolve the `thinking` option actually sent to the SDK.
 *
 * The SDK leaves `display` at "omitted", which makes the model emit thinking
 * blocks whose text is an empty string — so `features.emitThinkingEvents` has
 * nothing to publish and the sideband stays silent. Whenever those events are
 * enabled, ask for summaries: supply a full adaptive config when the caller set
 * no thinking at all, and fill in `display` when they set one without it.
 *
 * An explicit `display` is always honoured, including "omitted", and
 * `type: "disabled"` is left untouched — both are deliberate opt-outs.
 */
function resolveThinking(
  thinking: ClaudeThinkingConfig | undefined,
  emitThinkingEvents: boolean | undefined,
): ClaudeThinkingConfig | undefined {
  if (!emitThinkingEvents) return thinking;
  if (!thinking) return { type: "adaptive", display: "summarized" };
  if (thinking.type === "disabled" || thinking.display !== undefined) return thinking;
  return { ...thinking, display: "summarized" };
}

export function buildQueryOptions(
  config: Required<AgentConfig>,
  turn: {
    resume?: string;
    abortController?: AbortController;
    canUseTool?: CanUseToolLike;
    /** This turn's model and effort (run options), in place of `claude.model` / `claude.effort`. */
    model?: string;
    effort?: ClaudeEffortLevel;
    /** What the `workspace` block adds. */
    workspace?: WorkspaceParts;
  },
): QueryOptionsLike {
  const claude = config.claude;
  const { instructions, pluginDir, projectDir } = turn.workspace ?? {};

  const mcpServers = buildMcpServers(config.mcp ?? {});

  // `settings` is the SDK's flag-tier settings object, so marketplace plugins
  // compose with settingSources rather than competing with it — callers keeping
  // full isolation (settingSources: []) still get their plugins.
  const marketplaces = claude.marketplaces ?? {};
  const usesMarketplaces = Object.keys(marketplaces).length > 0;

  const baseEnv = usesMarketplaces || projectDir
    ? inheritedEnv({ ...(usesMarketplaces ? SYNC_PLUGIN_INSTALL : {}), ...(projectDir ? READ_ADDITIONAL_CLAUDE_MD : {}) })
    : undefined;
  // Hook F — Claude Code subprocess OTel + TRACEPARENT from active task span.
  const env = buildClaudeOtelEnv(config.otel, baseEnv);

  const allowedTools = [...(claude.allowedTools ?? []), ...(pluginDir ? [readRule(pluginDir)] : [])];
  const additionalDirectories = [...new Set([...(claude.additionalDirectories ?? []), ...(projectDir ? [projectDir] : [])])];

  const model = (turn.model ?? claude.model) || undefined;
  const opts: QueryOptionsLike = {
    cwd: claude.workingDirectory || undefined,
    model,
    // The SDK refuses a fallback that is the model itself, which a per-turn model can make it.
    fallbackModel: claude.fallbackModel && claude.fallbackModel !== model ? claude.fallbackModel : undefined,
    effort: turn.effort ?? claude.effort,
    thinking: resolveThinking(claude.thinking, config.features.emitThinkingEvents),
    outputFormat: claude.outputFormat,
    permissionMode: claude.permissionMode ?? "acceptEdits",
    allowedTools: allowedTools.length > 0 ? allowedTools : undefined,
    disallowedTools: claude.disallowedTools && claude.disallowedTools.length > 0 ? claude.disallowedTools : undefined,
    systemPrompt: buildSystemPrompt(claude, instructions),
    settingSources: claude.settingSources ?? [],
    settings: usesMarketplaces
      ? {
          extraKnownMarketplaces: marketplaces as unknown as Record<string, unknown>,
          enabledPlugins: claude.enabledPlugins ?? {},
        }
      : undefined,
    env,
    maxTurns: claude.maxTurns,
    maxBudgetUsd: claude.maxBudgetUsd,
    additionalDirectories: additionalDirectories.length > 0 ? additionalDirectories : undefined,
    sandbox: claude.sandbox,
    pathToClaudeCodeExecutable: claude.executablePathOverride || undefined,
    allowDangerouslySkipPermissions: claude.dangerouslyAllowBypassPermissions === true ? true : undefined,
    strictMcpConfig: true,
    persistSession: true,
    includePartialMessages: config.features.streamArtifactChunks === true,
    mcpServers: Object.keys(mcpServers).length > 0 ? mcpServers : undefined,
    // Bundled CLI: send servers in the initialize request (the SDK's default since 0.3.333; set so it stays explicit).
    // A custom executable may predate 'initialize', so it explicitly stays on argv.
    mcpServersDelivery:
      Object.keys(mcpServers).length > 0
        ? (claude.executablePathOverride ? "argv" : "initialize")
        : undefined,
    // "all": every skill Claude finds stays available, and what a skill's `allowed-tools` allows counts.
    ...(pluginDir
      ? { plugins: [{ type: "local", path: pluginDir }], pluginDelivery: claude.executablePathOverride ? "argv" : "initialize", skills: "all" }
      : {}),
    resume: turn.resume,
    abortController: turn.abortController,
    ...(turn.canUseTool ? { canUseTool: turn.canUseTool } : {}),
  };

  return opts;
}

// ─── Real Factory ────────────────────────────────────────────────────────────

/**
 * Create a real Claude client. ANTHROPIC_API_KEY (or Bedrock/Vertex/OAuth env
 * vars) are read from the environment by the SDK — never passed via config.
 */
export function createClaudeClient(_config: Required<AgentConfig>): ClaudeClientLike {
  return {
    runQuery(
      prompt: string | AsyncIterable<SDKUserMessageLike>,
      options: QueryOptionsLike,
    ): QueryLike {
      // A string prompt makes the SDK close the CLI's stdin on the first result
      // (`isSingleUserTurn`), which ends the process before any background-task
      // wake could fire. Streaming input is what keeps that window open.
      return query({
        prompt: prompt as Parameters<typeof query>[0]["prompt"],
        options: options as unknown as Options,
      }) as unknown as QueryLike;
    },
    async sessionExists(sessionId: string, dir?: string): Promise<boolean> {
      return (await getSessionInfo(sessionId, dir ? { dir } : undefined)) !== undefined;
    },
  };
}
