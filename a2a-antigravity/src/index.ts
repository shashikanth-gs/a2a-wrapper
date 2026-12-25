/**
 * a2a-antigravity — Public API
 *
 * Re-exports the provider, the bridge client, config types, and backend constants for programmatic use without importing
 * subdirectory modules directly.
 */

export { AntigravityProvider, SESSION_FORMAT } from "./antigravity/provider.js";
export type { AntigravityProviderOptions } from "./antigravity/provider.js";
export { BridgeClient, BridgeRequestFailed } from "./antigravity/bridge-client.js";
export type { BridgeLike } from "./antigravity/bridge-client.js";
export type { BridgeAnswer, BridgeQuestion } from "./antigravity/bridge-protocol.js";
export { EventMapper } from "./antigravity/event-mapper.js";
export { ANTIGRAVITY_BACKEND_PATHS } from "./antigravity/backend-paths.js";
export type {
  BridgeConfig,
  BridgeMessage,
  BridgeRequest,
  BridgeRunEvent,
  BridgeUsage,
  SessionSettings,
} from "./antigravity/bridge-protocol.js";
export type {
  AgentConfig,
  AntigravityConfig,
  AntigravityProviderConfig,
  AntigravityCapabilitiesConfig,
  AntigravityPolicyConfig,
  FeatureFlags,
  InteractionsConfig,
  McpStdioServerConfig,
  McpHttpServerConfig,
  McpServerConfig,
} from "./config/types.js";
export { DEFAULTS } from "./config/defaults.js";
export { loadConfigFile, loadEnvOverrides, resolveConfig } from "./config/loader.js";
export { createA2AServer, registryOptionsOf, buildAgentCard } from "./server/index.js";
export type { ServerHandle, AntigravityServerOptions } from "./server/index.js";
