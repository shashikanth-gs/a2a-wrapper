import { createProviderServer, type BuildAgentCardInput } from "@a2a-wrapper/core";
import type { AcpAgentConfig } from "./config.js";
import { AcpProvider } from "./provider.js";

export { loadAgentConfig, type AcpAgentConfig } from "./config.js";

export async function createA2AServer(config: AcpAgentConfig) {
  return createProviderServer<BuildAgentCardInput>({
    agentCard: { ...config.agentCard, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], streaming: true },
    server: { ...config.server, hostname: config.server.hostname ?? "127.0.0.1" },
  }, new AcpProvider(config), {
    protocolVersion: "1.0",
    registry: { interactionPolicy: { mode: "ask" } },
  });
}
