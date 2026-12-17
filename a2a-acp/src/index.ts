import { createRequire } from "node:module";
import {
  createProviderServer,
  type BuildAgentCardInput, type EventTransport, type EventTransportFn, type RunStore, type TaskStore,
} from "@a2a-wrapper/core";
import type { AcpAgentConfig } from "./config.js";
import { AcpProvider } from "./provider.js";

export { loadAgentConfig, type AcpAgentConfig } from "./config.js";

const { name, version } = createRequire(import.meta.url)("../package.json") as { name: string; version: string };

/** Programmatic options (not configuration): things a file cannot express. */
export interface AcpServerOptions {
  /** Where context bindings and run records live. Default: in memory. ACP sessions themselves do not survive a restart. */
  runStore?: RunStore;
  /** Where A2A tasks (status, history, artifacts) are stored. Default: in memory. */
  taskStore?: TaskStore;
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
}

export async function createA2AServer(config: AcpAgentConfig, options: AcpServerOptions = {}) {
  const eventTransport = options.eventTransport ? { eventTransport: options.eventTransport } : {};
  return createProviderServer<BuildAgentCardInput>({
    agentCard: { ...config.agentCard, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], streaming: true },
    server: { ...config.server, hostname: config.server.hostname ?? "127.0.0.1" },
    ...(config.events ? { events: config.events } : {}),
    ...(config.otel ? { otel: config.otel } : {}),
  } as Required<BuildAgentCardInput>, new AcpProvider(config, eventTransport), {
    protocolVersion: "1.0",
    wrapperName: name,
    wrapperVersion: version,
    ...eventTransport,
    ...(options.taskStore ? { taskStore: options.taskStore } : {}),
    registry: {
      interactionPolicy: { mode: "ask", ...config.interactions },
      ...(options.runStore ? { store: options.runStore } : {}),
    },
  });
}
