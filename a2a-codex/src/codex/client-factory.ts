/**
 * Codex Client Factory
 *
 * Creates a @openai/codex-sdk Codex client configured with the resolved
 * agent config. The narrow CodexClientLike/CodexThreadLike interfaces allow
 * unit tests to inject fakes without invoking the real Codex CLI subprocess.
 *
 * MCP servers must be configured at construction time — there is no runtime
 * MCP registration API in the SDK. See buildMcpConfig() in mcp-adapter.ts.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Codex } from "@openai/codex-sdk";
import { findProgram, mergeCodexOtelOverrides } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { buildMcpConfig } from "./mcp-adapter.js";
import { codexHome } from "./thread-store.js";

// ─── Narrow Interfaces (for testability) ────────────────────────────────────

export interface CodexThreadLike {
  readonly id: string | null;
  runStreamed(
    input: string,
    options?: { signal?: AbortSignal },
  ): Promise<{ events: AsyncIterable<ThreadEventLike> }>;
  run(
    input: string,
    options?: { signal?: AbortSignal },
  ): Promise<RunResultLike>;
}

export interface CodexClientLike {
  startThread(options?: ThreadOptionsLike): CodexThreadLike;
  resumeThread(threadId: string, options?: ThreadOptionsLike): CodexThreadLike;
}

export interface ThreadOptionsLike {
  model?: string;
  sandboxMode?: string;
  approvalPolicy?: string;
  workingDirectory?: string;
  skipGitRepoCheck?: boolean;
  networkAccessEnabled?: boolean;
  webSearchMode?: string;
  additionalDirectories?: string[];
}

export interface RunResultLike {
  finalResponse: string;
  items: ThreadItemLike[];
  usage: UsageLike | null;
}

export interface UsageLike {
  input_tokens?: number;
  output_tokens?: number;
  cached_input_tokens?: number;
  reasoning_output_tokens?: number;
}

export interface ThreadEventLike {
  type: string;
  [key: string]: unknown;
}

export interface ThreadItemLike {
  type: string;
  id: string;
  [key: string]: unknown;
}

// ─── Real Factory ────────────────────────────────────────────────────────────

/**
 * The `CodexOptions.config` object (passed to the Codex CLI as `--config key=value` overrides): the user's
 * `codex.configOverrides`, the OTel overrides, `codex.developerInstructions` as Codex's `developer_instructions`, and the MCP
 * servers. A key the user set in `configOverrides` wins over the dedicated config key of the same meaning.
 */
export function buildCodexSdkConfig(config: Required<AgentConfig>): Record<string, unknown> {
  const codexCfg = config.codex;
  const mcpServers = buildMcpConfig(config.mcp ?? {});

  // Hook F — fold otel.backend.codex into CLI `[otel]` overrides.
  const sdkConfig: Record<string, unknown> = {
    ...(mergeCodexOtelOverrides(config.otel, codexCfg.configOverrides) ?? {}),
  };

  // Codex rejects a blank value ("developer_instructions cannot be blank"), so only a non-blank one is passed.
  const instructions = codexCfg.developerInstructions?.trim();
  if (instructions && sdkConfig.developer_instructions === undefined) {
    sdkConfig.developer_instructions = instructions;
  }

  if (Object.keys(mcpServers).length > 0) {
    sdkConfig.mcp_servers = mcpServers;
    // Since CLI 0.172+ a turn waits only 1 s for an MCP server that is still starting and then runs without its tools. Each
    // turn is its own process, so a slow server (an `npx` one, the sub-agent bridge) would never be there. 0 waits for the
    // server, up to its startup timeout, as before.
    if (sdkConfig.mcp_optional_startup_grace_ms === undefined) sdkConfig.mcp_optional_startup_grace_ms = 0;
  }
  return sdkConfig;
}

/**
 * The key to hand the SDK when Codex has no credentials of its own.
 *
 * The Codex CLI does not read `OPENAI_API_KEY` when it runs a turn, only
 * `CODEX_API_KEY` or a saved login. A saved login wins, so a ChatGPT
 * subscription is never switched to API billing by a key that happens to be set.
 */
export function fallbackApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const key = env.OPENAI_API_KEY?.trim();
  if (!key || env.CODEX_API_KEY?.trim()) return undefined;
  const home = codexHome(env);
  if (existsSync(join(home, "auth.json"))) return undefined;
  try {
    const toml = readFileSync(join(home, "config.toml"), "utf8");
    // The login may be in the OS credential store, which cannot be checked from here.
    if (/^[ 	]*cli_auth_credentials_store[ 	]*=[ 	]*["'](keyring|auto)["']/m.test(toml)) return undefined;
  } catch {
    // No config.toml: Codex keeps its login in auth.json.
  }
  return key;
}

/**
 * `codex.codexPathOverride` as a path. The SDK starts what it is given in the workspace, and for a name without a path Windows
 * would take a program of the project first.
 */
export function codexProgram(named: string | undefined): string | undefined {
  if (!named) return undefined;
  const program = findProgram(named);
  if (program === undefined) {
    throw new Error(`codex.codexPathOverride: there is no "${named}.exe" in the PATH. Give the path of the program, or leave the setting out to use the Codex that comes with a2a-codex.`);
  }
  return program;
}

/**
 * Create a real Codex client from the resolved agent configuration.
 * Constructs exactly one client per executor instance.
 *
 * Keys come from the environment (see `fallbackApiKey`), never from config.json.
 */
export function createCodexClient(config: Required<AgentConfig>): CodexClientLike {
  const codexCfg = config.codex;
  const sdkConfig = buildCodexSdkConfig(config);
  const apiKey = fallbackApiKey();

  return new Codex({
    ...(apiKey ? { apiKey } : {}),
    ...(codexCfg.baseUrl ? { baseUrl: codexCfg.baseUrl } : {}),
    ...(codexCfg.codexPathOverride ? { codexPathOverride: codexCfg.codexPathOverride } : {}),
    config: Object.keys(sdkConfig).length > 0 ? sdkConfig as any : undefined,
  }) as unknown as CodexClientLike;
}
