/**
 * Default Configuration
 *
 * Secure defaults applied when no config file or env override is present.
 */

import type { AgentConfig } from "./types.js";

export const DEFAULTS: Required<AgentConfig> = {
  agentCard: {
    name: "Claude A2A Agent",
    description: "A repository-scoped software engineering agent backed by Claude.",
    protocolVersion: "0.3.0",
    version: "1.0.0",
    streaming: true,
    defaultInputModes: ["text"],
    defaultOutputModes: ["text"],
    skills: [],
    pushNotifications: false,
  },
  server: {
    port: 3030,
    hostname: "0.0.0.0",
    advertiseHost: "localhost",
    advertiseProtocol: "http",
  },
  claude: {
    workingDirectory: "",              // required; validated on startup
    permissionMode: "acceptEdits",     // headless default: edits allowed, no prompts
    allowedTools: [],
    disallowedTools: [],
    settingSources: [],                // isolation: no host ~/.claude leakage
    marketplaces: {},
    enabledPlugins: {},
    additionalDirectories: [],
    dangerouslyAllowBypassPermissions: false,
    contextFile: "context.md",
  },
  session: {
    reuseByContext: true,
    ttl: 0,
    cleanupInterval: 0,
  },
  features: {
    streamArtifactChunks: false,
    emitThinkingEvents: true,
    emitToolEvents: true,
    emitFileChangeEvents: true,
    emitTodoEvents: true,
    emitRateLimitEvents: true,
    holdTaskForBackgroundWork: true,
    emitBackgroundTaskEvents: true,
    runOptions: false,
    runOptionsAllowedModels: [],
  },
  timeouts: {
    prompt: 600_000,
  },
  logging: {
    level: "info",
  },
  mcp: {},
  events: {
    enabled: true,
    transport: "a2a",
  },
  interactions: undefined as unknown as Required<AgentConfig>["interactions"],
  workspace: undefined as unknown as Required<AgentConfig>["workspace"],
  memory: undefined as unknown as Required<AgentConfig>["memory"],
  subAgents: undefined as unknown as Required<AgentConfig>["subAgents"],
  otel: undefined as unknown as Required<AgentConfig>["otel"],
  configDir: process.cwd(),
};
