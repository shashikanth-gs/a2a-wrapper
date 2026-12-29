/**
 * Configuration Loader
 *
 * Loads agent configuration from:
 *  1. JSON file (--config path)
 *  2. Environment variable overrides
 *  3. CLI argument overrides
 *
 * Merges in order: defaults ← JSON file ← env vars ← CLI args
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { applyWorkspaceBlock, substituteEnvTokensInString, substituteEnvTokensInRecord, substituteEnvTokensInUrl, commonEnvOverrides, parseInteractionMode } from "@a2a-wrapper/core";
import { assertAllowAllCompatible } from "../codex/allow-all.js";
import { DEFAULTS } from "./defaults.js";
import type { AgentConfig, McpServerConfig } from "./types.js";

// ─── Deep Merge ─────────────────────────────────────────────────────────────

function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    if (srcVal === undefined) continue;
    const tgtVal = result[key];
    if (
      tgtVal !== null &&
      srcVal !== null &&
      typeof tgtVal === "object" &&
      typeof srcVal === "object" &&
      !Array.isArray(tgtVal) &&
      !Array.isArray(srcVal)
    ) {
      result[key] = deepMerge(
        tgtVal as Record<string, unknown>,
        srcVal as Record<string, unknown>,
      );
    } else {
      result[key] = srcVal;
    }
  }
  return result;
}

// ─── JSON File Loader ────────────────────────────────────────────────────────

export function loadConfigFile(filePath: string): AgentConfig {
  const absPath = resolve(filePath);
  try {
    const raw = readFileSync(absPath, "utf-8");
    return JSON.parse(raw) as AgentConfig;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to load config file "${absPath}": ${msg}`);
  }
}

// ─── Environment Variable Overrides ─────────────────────────────────────────

export function loadEnvOverrides(): Partial<AgentConfig> {
  const cfg: Partial<AgentConfig> = {};

  // Server
  // PORT, BIND_HOST (or an address-shaped HOSTNAME), ADVERTISE_HOST, AGENT_NAME, AGENT_DESCRIPTION: core reads them, the
  // same way for every wrapper. Only what is set is returned.
  const common = commonEnvOverrides();
  if (common.server) cfg.server = common.server;

  // Codex
  const workspaceDir = process.env["WORKSPACE_DIR"];
  const codexModel = process.env["CODEX_MODEL"];
  const openaiApiKey = process.env["OPENAI_API_KEY"];
  if (workspaceDir || codexModel) {
    cfg.codex = {};
    if (workspaceDir) cfg.codex.workingDirectory = workspaceDir;
    if (codexModel) cfg.codex.model = codexModel;
  }
  // OPENAI_API_KEY is handled when the client is created (see fallbackApiKey), not forwarded in config.
  // Suppress the unused var lint warning.
  void openaiApiKey;

  // Features
  const streamArtifacts = process.env["STREAM_ARTIFACTS"];
  if (streamArtifacts) {
    cfg.features = { streamArtifactChunks: streamArtifacts === "true" };
  }

  // Interactions: `allow-all` is the only mode that changes anything (Codex never asks anybody)
  // A typo ("allow_all") is an error, not a silent fall back to the default
  const interactionsMode = parseInteractionMode(process.env["INTERACTIONS_MODE"], "INTERACTIONS_MODE");
  if (interactionsMode) cfg.interactions = { mode: interactionsMode };

  // Logging
  const logLevel = process.env["LOG_LEVEL"];
  if (logLevel) {
    cfg.logging = { level: logLevel };
  }

  // Agent card
  if (common.agentCard) cfg.agentCard = common.agentCard as AgentConfig["agentCard"];

  return cfg;
}

// ─── Merge Pipeline ─────────────────────────────────────────────────────────

export function resolveConfig(
  configFilePath?: string,
  cliOverrides?: Partial<AgentConfig>,
): Required<AgentConfig> {
  let merged = deepMerge({}, DEFAULTS as unknown as Record<string, unknown>);
  // What the operator wrote (no defaults): a contradiction with `allow-all` is only certain here, where "workspace-write" is not a default.
  let written: Record<string, unknown> = {};

  if (configFilePath) {
    const fileConfig = applyWorkspaceBlock(loadConfigFile(configFilePath), dirname(resolve(configFilePath)), {
      name: "codex",
      directoryKey: "workingDirectory",
    });
    merged = deepMerge(merged, fileConfig as unknown as Record<string, unknown>);
    written = deepMerge(written, fileConfig as unknown as Record<string, unknown>);
  }

  const envConfig = loadEnvOverrides();
  merged = deepMerge(merged, envConfig as unknown as Record<string, unknown>);
  written = deepMerge(written, envConfig as unknown as Record<string, unknown>);

  if (cliOverrides) {
    merged = deepMerge(merged, cliOverrides as unknown as Record<string, unknown>);
    written = deepMerge(written, cliOverrides as unknown as Record<string, unknown>);
  }
  // The mode may come from any layer, the settings it contradicts from any other.
  assertAllowAllCompatible(
    { ...(written as Pick<AgentConfig, "codex" | "mcp">), interactions: (merged as { interactions?: AgentConfig["interactions"] }).interactions },
    true,
  );

  // Substitute env-var tokens in codex paths, MCP args/env/headers, and sub-agent auth
  substituteEnvTokensInCodex(merged);
  substituteEnvTokensInMcp(merged);

  return merged as unknown as Required<AgentConfig>;
}

// ─── Env Token Substitution ─────────────────────────────────────────────────

function substituteEnvTokensInCodex(config: Record<string, unknown>): void {
  const codex = config.codex as Record<string, unknown> | undefined;
  if (!codex) return;

  if (typeof codex.workingDirectory === "string") {
    codex.workingDirectory = substituteEnvTokensInString(codex.workingDirectory);
  }
  if (typeof codex.model === "string") {
    const resolved = substituteEnvTokensInString(codex.model);
    // Clear the field if the token wasn't resolved (env var not set) or if empty.
    codex.model = resolved.includes("${") ? undefined : resolved || undefined;
  }
  if (Array.isArray(codex.additionalDirectories)) {
    codex.additionalDirectories = (codex.additionalDirectories as string[]).map((d) =>
      typeof d === "string" ? substituteEnvTokensInString(d) : d,
    );
  }
}

function substituteEnvTokensInMcp(config: Record<string, unknown>): void {
  const mcp = config.mcp as Record<string, unknown> | undefined;
  if (!mcp) return;

  for (const serverCfg of Object.values(mcp)) {
    const srv = serverCfg as Record<string, unknown>;

    if (srv.type === "stdio") {
      if (Array.isArray(srv.args)) {
        srv.args = (srv.args as string[]).map((arg) =>
          typeof arg === "string" ? substituteEnvTokensInString(arg) : arg,
        );
      }
      if (srv.env && typeof srv.env === "object") {
        srv.env = substituteEnvTokensInRecord(srv.env as Record<string, string>);
      }
    } else if (srv.type === "http") {
      if (typeof srv.url === "string") srv.url = substituteEnvTokensInUrl(srv.url);
      if (srv.headers && typeof srv.headers === "object") {
        srv.headers = substituteEnvTokensInRecord(srv.headers as Record<string, string>);
      }
    }
  }
}

// Re-export McpServerConfig for use in loader consumers
export type { McpServerConfig };
