#!/usr/bin/env node
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { NoModelsError, bootstrapOtelSdkFromConfig, fetchSkills, isModelsCommand, parseCommonArgs, runModelsCommand, shutdownOtelSdk } from "@a2a-wrapper/core";
import { createA2AServer, loadAgentConfig } from "./index.js";
import { AcpProcess } from "./connection.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

async function main(): Promise<void> {
  if (isModelsCommand()) {
    process.exitCode = await runModelsCommand({
      agent: "a2a-acp",
      version,
      list: async () => {
        throw new NoModelsError("unsupported", "a2a-acp does not choose the model: the ACP agent it starts does, in its own settings.");
      },
    });
    return;
  }

  const { values } = parseArgs({
    options: {
      "agent-json": { type: "string" },
      config: { type: "string", short: "c" },
      port: { type: "string", short: "p" },
      hostname: { type: "string" },
      check: { type: "boolean" },
      "fetch-skills": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    console.log("Usage: a2a-acp --agent-json <file> [--port <number>] [--hostname <address>] [--check] [--fetch-skills]");
    console.log("Use --check to verify the ACP handshake and exit without opening an A2A server.");
    console.log("a2a-acp models [--json] says why there is no list of models: the ACP agent chooses its own.");
    console.log("Use --fetch-skills to fetch and check the skills of the workspace block, print them and exit.");
    return;
  }
  if (values.version) {
    console.log(version);
    return;
  }

  const { configPath, overrides } = parseCommonArgs(values);
  if (!configPath) throw new Error("Provide an operator configuration with --agent-json.");
  const config = loadAgentConfig(configPath);
  if (values["fetch-skills"]) {
    const { workspace, configDir } = config;
    console.log(await fetchSkills({ workspace, configDir }));
    return;
  }
  if (values.check) {
    const { process: child } = await AcpProcess.connect(config.acp);
    await child.close();
    console.log("ACP v1 handshake succeeded.");
    return;
  }
  if (values.port !== undefined && (!/^\d+$/.test(values.port) || Number(values.port) > 65535)) {
    throw new Error("--port must be an integer between 0 and 65535.");
  }
  config.server = { ...config.server, ...overrides.server };
  await bootstrapOtelSdkFromConfig(config.otel);
  const handle = await createA2AServer(config);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void handle.shutdown().catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : "A2A server shutdown failed.");
      process.exitCode = 1;
    }).finally(() => shutdownOtelSdk());
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "A2A server startup failed.");
  process.exitCode = 1;
});
