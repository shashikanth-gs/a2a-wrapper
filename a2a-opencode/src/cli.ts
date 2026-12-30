#!/usr/bin/env node
/**
 * CLI Entry Point — a2a-opencode
 *
 * Parses command-line flags, resolves the final configuration (in priority
 * order: defaults ← JSON file ← environment variables ← CLI flags), then
 * boots the A2A HTTP server and blocks until SIGINT / SIGTERM.
 *
 * Usage:
 *   a2a-opencode --agent-json agents/example/config.json
 *   a2a-opencode --agent-json agents/my-agent/config.json --port 3001
 *   a2a-opencode --agent-name "My Agent" --port 8080 --opencode-url http://localhost:4096
 *
 * Run `a2a-opencode --help` for the full flag reference.
 */

import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { dirname, resolve } from "node:path";
import { resolveConfig } from "./config/loader.js";
import type { AgentConfig } from "./config/types.js";
import { fetchSkills, bootstrapOtelSdkFromConfig, shutdownOtelSdk, agentCardOverride, parseInteractionMode, isModelsCommand, runModelsCommand } from "@a2a-wrapper/core";
import { createA2AServer } from "./server/index.js";
import { listOpenCodeModels } from "./opencode/models.js";
import { logger, LogLevel } from "./utils/logger.js";

const _require = createRequire(import.meta.url);
const { version: PKG_VERSION } = _require("../package.json") as { version: string };

const log = logger.child("cli");

// ─── CLI Argument Parsing ─────────────────────────────────────────────────

function printUsage(): void {
  console.log(`
Usage: a2a-opencode [options]
       a2a-opencode models [--json] [options]

Commands:
  models [--json]             List the models OpenCode can use (provider/model), and exit (no server)

Options:
  --agent-json <path>         Path to agent JSON config file  (alias: --config)
  --config <path>             Path to agent JSON config file  (alias: --agent-json)
  --port <number>             A2A server port                 (default: 3000)
  --hostname <addr>           Bind address                   (default: 0.0.0.0)
  --advertise-host <host>     Hostname for agent card URLs    (default: localhost)
  --opencode-url <url>        OpenCode server URL             (default: http://localhost:4096)
  --api-version <v>           OpenCode server API: auto | 1 | 2  (default: auto = detect 1.x vs 2.x)
  --directory <path>          Project directory for OpenCode
  --model <provider/model>    LLM model                      (default: provider's default)
                              Examples: anthropic/claude-sonnet-4-20250514, github-copilot/gpt-4o
  --agent <name>              OpenCode agent preset to use
  --agent-name <name>         Agent display name             (default: "OpenCode A2A Agent")
  --agent-description <desc>  Agent description
  --auto-approve              Auto-approve all permissions   (default: on)
  --no-auto-approve           Reject permission requests (with --interactions ask: the A2A client is asked)
  --auto-answer               Auto-answer questions          (default: on)
  --no-auto-answer            Do not auto-answer questions
  --interactions <mode>       auto | ask | allow-all  (default: auto = nobody is asked, --auto-approve / --auto-answer decide;
                              ask = permission requests and questions reach the A2A client as input-required;
                              allow-all = accept everything, nobody is ever asked: containers/VMs only)
  --stream-artifacts          Stream artifact chunks (spec-correct, streaming clients)
  --no-stream-artifacts       Buffer artifacts — Inspector-compatible (default)
  --log-level <level>         Log level: debug | info | warn | error  (default: info)
  --fetch-skills              Fetch and check what the config's "workspace" names, print it and exit (no server)
  --help                      Show this help message
  --version                   Show version

Environment:
  OPENCODE_SERVER_PASSWORD    Password for an OpenCode 2.x server (HTTP Basic auth). Set it in the
                              environment rather than a flag or config file.
  INTERACTIONS_MODE           "auto" | "ask" | "allow-all" (same as --interactions).
  OPENCODE_URL, OPENCODE_API_VERSION, MODEL, DIRECTORY, PORT, LOG_LEVEL, ... see the README.

Examples:
  npx a2a-opencode                                       # start with built-in defaults on port 3000
                                                         # (OpenCode must be running on port 4096)
  npx a2a-opencode --port 3001 --opencode-url http://localhost:4096
  npx a2a-opencode --agent-json ./my-agent.json
  npx a2a-opencode --agent-json ./my-agent.json --port 3001
`);
}

function parseCliArgs(): { configPath?: string; overrides: Partial<AgentConfig>; fetchOnly: boolean } {
  const { values } = parseArgs({
    options: {
      "agent-json":       { type: "string" },
      config:             { type: "string",  short: "c" },
      port:               { type: "string",  short: "p" },
      hostname:           { type: "string" },
      "advertise-host":   { type: "string" },
      "opencode-url":     { type: "string" },
      "api-version":      { type: "string" },
      directory:          { type: "string",  short: "d" },
      model:              { type: "string",  short: "m" },
      agent:              { type: "string" },
      "agent-name":       { type: "string" },
      "agent-description":{ type: "string" },
      "auto-approve":     { type: "boolean" },
      "no-auto-approve":  { type: "boolean" },
      "auto-answer":      { type: "boolean" },
      "no-auto-answer":   { type: "boolean" },
      interactions:       { type: "string" },
      "stream-artifacts": { type: "boolean" },
      "no-stream-artifacts": { type: "boolean" },
      "log-level":        { type: "string" },
      "fetch-skills":     { type: "boolean" },
      help:               { type: "boolean", short: "h" },
      version:            { type: "boolean", short: "v" },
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

  const overrides: Partial<AgentConfig> = {};

  // --agent-json is an alias for --config
  const configPath = (values["agent-json"] ?? values.config) as string | undefined;

  // Server
  if (values.port || values.hostname || values["advertise-host"]) {
    overrides.server = {} as AgentConfig["server"];
    if (values.port)               overrides.server!.port = parseInt(values.port as string, 10);
    if (values.hostname)           overrides.server!.hostname = values.hostname as string;
    if (values["advertise-host"])  overrides.server!.advertiseHost = values["advertise-host"] as string;
  }

  // OpenCode
  const apiVersion = values["api-version"] as string | undefined;
  if (apiVersion !== undefined && !["auto", "1", "2"].includes(apiVersion)) {
    console.error(`Invalid --api-version "${apiVersion}". Expected auto, 1 or 2.`);
    process.exit(2);
  }
  if (values["opencode-url"] || apiVersion || values.directory || values.model || values.agent) {
    overrides.opencode = {} as AgentConfig["opencode"];
    if (values["opencode-url"])   overrides.opencode!.baseUrl = values["opencode-url"] as string;
    if (apiVersion)               overrides.opencode!.apiVersion = apiVersion as "auto" | "1" | "2";
    if (values.directory)         overrides.opencode!.projectDirectory = values.directory as string;
    if (values.model)             overrides.opencode!.model = values.model as string;
    if (values.agent)             overrides.opencode!.agent = values.agent as string;
  }

  // Interactions
  if (values.interactions !== undefined) {
    try {
      const mode = parseInteractionMode(values.interactions as string, "--interactions");
      if (mode) overrides.interactions = { mode };
    } catch (e) {
      console.error((e as Error).message);
      process.exit(2);
    }
  }

  // Agent card name/description
  // Only the flags that were given: one alone must not blank the other field (core's rule, the same in every wrapper).
  const cardOverride = agentCardOverride(values["agent-name"] as string | undefined, values["agent-description"] as string | undefined);
  if (cardOverride) overrides.agentCard = cardOverride as AgentConfig["agentCard"];

  // Features
  const featureOverrides: Partial<AgentConfig["features"]> = {};
  if (values["auto-approve"])         featureOverrides.autoApprovePermissions = true;
  if (values["no-auto-approve"])      featureOverrides.autoApprovePermissions = false;
  if (values["auto-answer"])          featureOverrides.autoAnswerQuestions = true;
  if (values["no-auto-answer"])       featureOverrides.autoAnswerQuestions = false;
  if (values["stream-artifacts"])     featureOverrides.streamArtifactChunks = true;
  if (values["no-stream-artifacts"])  featureOverrides.streamArtifactChunks = false;

  if (Object.keys(featureOverrides).length > 0) {
    overrides.features = featureOverrides as AgentConfig["features"];
  }

  // Logging
  if (values["log-level"]) {
    overrides.logging = { level: values["log-level"] as string } as AgentConfig["logging"];
  }

  return { configPath, overrides, fetchOnly: values["fetch-skills"] === true };
}

// ─── Main ─────────────────────────────────────────────────────────────────

/**
 * Exit with `code` without calling `process.exit()` while handles are still closing.
 *
 * Calling `process.exit()` while HTTP sockets (undici/fetch) are mid-close can abort the
 * process on Windows with a libuv "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)"
 * message and a bogus exit code. Setting `process.exitCode` lets the event loop drain and
 * exit naturally on every platform; the unref'd timer force-exits only if something else
 * (e.g. an exporter or lingering connection) keeps the loop alive.
 */
function exitGracefully(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 2_000).unref();
}

async function main() {
  const { configPath, overrides, fetchOnly } = parseCliArgs();
  if (isModelsCommand()) {
    logger.setLevel(LogLevel.WARN);
    const code = await runModelsCommand({
      agent: "a2a-opencode",
      version: PKG_VERSION,
      list: async (signal) => listOpenCodeModels(resolveConfig(configPath, overrides), signal),
    });
    exitGracefully(code);
    return;
  }
  // Where relative paths of `workspace` and `memory` start
  const configDir = configPath
    ? dirname(resolve(configPath))
    : process.cwd();

  if (fetchOnly) {
    try {
      const { workspace, memory } = resolveConfig(configPath, overrides);
      console.log(await fetchSkills({ workspace, memory, configDir }));
      exitGracefully(0);
    } catch (e) {
      console.error((e as Error).message);
      exitGracefully(1);
    }
    return;
  }

  // Resolve config: defaults ← file ← env ← CLI overrides
  const config = resolveConfig(configPath, overrides);
  config.configDir = configDir;

  // Apply log level
  const levelStr = config.logging?.level ?? "info";
  const levelMap: Record<string, LogLevel> = {
    debug: LogLevel.DEBUG, info: LogLevel.INFO, warn: LogLevel.WARN, error: LogLevel.ERROR,
  };
  logger.setLevel(levelMap[levelStr] ?? LogLevel.INFO);

  if (!configPath) {
    log.info("No --agent-json provided — running with built-in defaults. Pass --agent-json <path> to load a custom agent.");
  }

  log.info("Starting a2a-opencode", {
    config: configPath ?? "(built-in defaults)",
    agent: config.agentCard?.name,
    port: config.server?.port,
    opencodeUrl: config.opencode?.baseUrl,
    model: config.opencode?.model || "(provider default)",
  });

  if (await bootstrapOtelSdkFromConfig(config.otel)) {
    log.info("OpenTelemetry SDK bootstrapped from otel.exporter.endpoint");
  }

  // Start server
  const handle = await createA2AServer(config as Required<AgentConfig>);
  let shuttingDown = false;

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`${signal} received, shutting down...`);
    await handle.shutdown();
    await shutdownOtelSdk();
    await new Promise((r) => setTimeout(r, 300));
    exitGracefully(0);
  };

  process.on("SIGINT",  () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  log.error("Fatal error", { error: (err as Error).message, stack: (err as Error).stack });
  exitGracefully(1);
});
