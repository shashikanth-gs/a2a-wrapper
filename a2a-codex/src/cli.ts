#!/usr/bin/env node
/**
 * CLI Entry Point — a2a-codex
 *
 * Parses command-line flags, resolves the final configuration (in priority
 * order: defaults ← JSON file ← environment variables ← CLI flags), then
 * boots the A2A HTTP server and blocks until SIGINT / SIGTERM.
 *
 * Usage:
 *   a2a-codex --config agents/example/config.json
 *   a2a-codex --config agents/my-agent/config.json --port 3020
 *   a2a-codex --workspace /path/to/repo --model o4-mini
 *
 * Run `a2a-codex --help` for the full flag reference.
 */

import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { dirname, resolve } from "node:path";
import { resolveConfig } from "./config/loader.js";
import type { AgentConfig, CodexConfig } from "./config/types.js";
import { bootstrapOtelSdkFromConfig, shutdownOtelSdk, agentCardOverride, fetchSkills, parseInteractionMode, isModelsCommand, runModelsCommand } from "@a2a-wrapper/core";
import { createA2AServer } from "./server/index.js";
import { listCodexModels } from "./codex/models.js";
import { logger, LogLevel } from "./utils/logger.js";

const _require = createRequire(import.meta.url);
const { version: PKG_VERSION } = _require("../package.json") as { version: string };

const log = logger.child("cli");

// ─── Help Text ────────────────────────────────────────────────────────────────

function printUsage(): void {
  console.log(`
Usage: a2a-codex [options]
       a2a-codex models [--json] [options]

Commands:
  models [--json]              List the models your account can use, and exit (no server)

Options:
  --agent-json <path>          Path to agent JSON config file  (alias: --config)
  --config <path>              Path to agent JSON config file  (alias: --agent-json)
  --port <number>              A2A server port                 (default: 3020)
  --hostname <addr>            Bind address                    (default: 0.0.0.0)
  --advertise-host <host>      Hostname for agent card URLs    (default: localhost)
  --workspace <path>           Workspace directory (Git repo)  (alias: --working-dir)
  --working-dir <path>         Workspace directory (Git repo)  (alias: --workspace)
  --model <model>              Codex model                     (default: auto = first model your account lists;
                                                                list them with: a2a-codex models)
  --sandbox <mode>             Sandbox mode                    (read-only | workspace-write | danger-full-access)
  --agent-name <name>          Agent display name
  --agent-description <desc>   Agent description
  --stream-artifacts           Stream artifact chunks (spec-correct, streaming clients)
  --no-stream-artifacts        Buffer artifacts — Inspector-compatible (default)
  --interactions <mode>        auto | allow-all  (default: auto = codex.sandboxMode decides; ask = same as auto, Codex never asks;
                               allow-all = danger-full-access, approvalPolicy never, network on: containers/VMs only)
  --log-level <level>          Log level: debug | info | warn | error  (default: info)
  --fetch-skills               Fetch and check what the "workspace" block names, print it and exit (no server)
  --help                       Show this help message
  --version                    Show version

Environment variables:
  OPENAI_API_KEY               OpenAI API key (optional after \`codex login\`).
  WORKSPACE_DIR                Workspace directory (alternative to --workspace).
  CODEX_MODEL                  Model override; recommended with subscription auth.
  CODEX_CA_CERTIFICATE         Path to a corporate CA certificate PEM file.
  LOG_LEVEL                    Log level override.
  STREAM_ARTIFACTS             Set to "true" to enable streaming artifact chunks.
  INTERACTIONS_MODE            "auto" | "allow-all" (same as --interactions).

Examples:
  a2a-codex --config agents/example/config.json
  OPENAI_API_KEY=sk-... WORKSPACE_DIR=/repo a2a-codex --config agents/example/config.json
  a2a-codex --workspace /repo --model o4-mini --port 3020
`);
}

// ─── Argument Parsing ─────────────────────────────────────────────────────────

function parseCliArgs(): { configPath?: string; overrides: Partial<AgentConfig>; fetchOnly: boolean } {
  const { values } = parseArgs({
    options: {
      "agent-json":          { type: "string" },
      config:                { type: "string", short: "c" },
      port:                  { type: "string", short: "p" },
      hostname:              { type: "string" },
      "advertise-host":      { type: "string" },
      workspace:             { type: "string", short: "w" },
      "working-dir":         { type: "string" },
      model:                 { type: "string", short: "m" },
      sandbox:               { type: "string" },
      "agent-name":          { type: "string" },
      "agent-description":   { type: "string" },
      "stream-artifacts":    { type: "boolean" },
      "no-stream-artifacts": { type: "boolean" },
      interactions:          { type: "string" },
      "log-level":           { type: "string" },
      "fetch-skills":        { type: "boolean" },
      help:                  { type: "boolean", short: "h" },
      version:               { type: "boolean", short: "v" },
    },
    strict: false,
  });

  if (values.help) {
    printUsage();
    process.exit(0);
  }

  if (values.version) {
    console.log(PKG_VERSION);
    process.exit(0);
  }

  const configPath = (values["agent-json"] ?? values.config) as string | undefined;
  const overrides: Partial<AgentConfig> = {};

  // Server
  if (values.port || values.hostname || values["advertise-host"]) {
    overrides.server = {};
    if (values.port)              overrides.server.port = parseInt(values.port as string, 10);
    if (values.hostname)          overrides.server.hostname = values.hostname as string;
    if (values["advertise-host"]) overrides.server.advertiseHost = values["advertise-host"] as string;
  }

  // Codex
  const workspaceDir = (values.workspace ?? values["working-dir"]) as string | undefined;
  const model = values.model as string | undefined;
  const sandbox = values.sandbox as string | undefined;
  if (workspaceDir || model || sandbox) {
    overrides.codex = {};
    if (workspaceDir) overrides.codex.workingDirectory = workspaceDir;
    if (model)        overrides.codex.model = model;
    if (sandbox)      overrides.codex.sandboxMode = sandbox as CodexConfig["sandboxMode"];
  }

  // Agent card
  // Only the flags that were given: one alone must not blank the other field (core's rule, the same in every wrapper).
  const cardOverride = agentCardOverride(values["agent-name"] as string | undefined, values["agent-description"] as string | undefined);
  if (cardOverride) overrides.agentCard = cardOverride as AgentConfig["agentCard"];

  // Features
  const featureOverrides: Partial<AgentConfig["features"]> = {};
  if (values["stream-artifacts"])     featureOverrides.streamArtifactChunks = true;
  if (values["no-stream-artifacts"])  featureOverrides.streamArtifactChunks = false;
  if (Object.keys(featureOverrides).length > 0) {
    overrides.features = featureOverrides as AgentConfig["features"];
  }

  // Interactions
  if (values.interactions !== undefined) {
    try {
      const mode = parseInteractionMode(values.interactions as string, "--interactions");
      if (mode) overrides.interactions = { mode };
    } catch (e) {
      console.error((e as Error).message);
      process.exit(1);
    }
  }

  // Logging
  if (values["log-level"]) {
    overrides.logging = { level: values["log-level"] as string };
  }

  return { configPath, overrides, fetchOnly: values["fetch-skills"] === true };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { configPath, overrides, fetchOnly } = parseCliArgs();
  if (isModelsCommand()) {
    logger.setLevel(LogLevel.WARN);
    const code = await runModelsCommand({
      agent: "a2a-codex",
      version: PKG_VERSION,
      list: async (signal) => listCodexModels(resolveConfig(configPath, overrides), signal),
    });
    process.exit(code);
  }

  const config = resolveConfig(configPath, overrides);

  config.configDir = configPath
    ? dirname(resolve(configPath))
    : process.cwd();

  // Apply log level
  const levelStr = config.logging?.level ?? "info";
  logger.setLevel(Logger.parseLevel(levelStr));

  if (fetchOnly) {
    try {
      console.log(await fetchSkills({ workspace: config.workspace, memory: config.memory, configDir: config.configDir }));
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
    return;
  }

  if (!configPath) {
    log.info("No --config provided — running with built-in defaults. Pass --config <path> to load a custom agent.");
  }

  log.info("Starting a2a-codex", {
    config: configPath ?? "(built-in defaults)",
    agent: config.agentCard?.name,
    port: config.server?.port,
    workingDirectory: config.codex?.workingDirectory || "(not set)",
    sandboxMode: config.codex?.sandboxMode,
    interactions: config.interactions?.mode ?? "auto",
  });

  if (await bootstrapOtelSdkFromConfig(config.otel)) {
    log.info("OpenTelemetry SDK bootstrapped from otel.exporter.endpoint");
  }

  const handle = await createA2AServer(config);
  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down...`);
    await handle.shutdown();
    await shutdownOtelSdk();
    await new Promise((r) => setTimeout(r, 300));
    process.exit(0);
  };

  process.on("SIGINT",  () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

import { Logger } from "./utils/logger.js";

main().catch((err) => {
  log.error("Fatal error", { error: (err as Error).message, stack: (err as Error).stack });
  process.exit(1);
});
