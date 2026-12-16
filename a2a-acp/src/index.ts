import { createProviderServer, type ProviderExecutor } from "@a2a-wrapper/core";
import { validateLaunchConfig, type AcpAgentConfig } from "./config.js";

export { loadAgentConfig, type AcpAgentConfig } from "./config.js";

export async function createA2AServer(config: AcpAgentConfig) {
  const provider: ProviderExecutor = {
    info: () => ({ id: "acp", displayName: config.agentCard.name, inputModes: ["text/plain"], outputModes: ["text/plain"] }),
    initialize: () => validateLaunchConfig(config.acp),
    async run(_request, run) {
      // Session creation and prompt routing are tracked in #159.
      run.fail({ code: "unavailable", message: "ACP prompt execution is not available in this build." });
    },
    async shutdown() {},
  };

  return createProviderServer({
    ...config,
    agentCard: { ...config.agentCard, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], streaming: false },
    server: { ...config.server, hostname: config.server.hostname ?? "127.0.0.1" },
  }, provider, {
    protocolVersion: "1.0",
    registry: { interactionPolicy: { mode: "ask" } },
  });
}
