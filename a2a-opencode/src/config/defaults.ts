/**
 * Default Configuration Values
 *
 * Sensible defaults for every configurable aspect. If a config file
 * omits a field, the value here is used.
 */

import type { AgentConfig } from "./types.js";

/**
 * Default configuration values with all required sections populated.
 *
 * Fields that are genuinely optional at runtime (`workspace`, `memory`, `configDir`,
 * `subAgents`) are typed as `undefined` here rather than hidden behind an
 * unsafe cast.
 */
export type DefaultAgentConfig = Omit<Required<AgentConfig>, "workspace" | "memory" | "configDir" | "subAgents" | "otel" | "interactions"> & {
  workspace: undefined;
  memory: undefined;
  configDir: undefined;
  subAgents: undefined;
  otel: undefined;
  interactions: undefined;
};

/** Deep-frozen default config. Never mutate — always merge over. */
export const DEFAULTS: Readonly<DefaultAgentConfig> = Object.freeze({
  agentCard: {
    name: "OpenCode A2A Agent",
    description: "A generic A2A agent powered by OpenCode.",
    protocolVersion: "0.3.0",
    version: "1.0.0",
    skills: [],
    defaultInputModes: ["text"],
    defaultOutputModes: ["text"],
    streaming: true,
    pushNotifications: false,
    stateTransitionHistory: false,
  },
  server: {
    port: 3000,
    hostname: "0.0.0.0",
    advertiseHost: "localhost",
    advertiseProtocol: "http",
  },
  opencode: {
    baseUrl: "http://localhost:4096",
    apiVersion: "auto",
    projectDirectory: "",
    model: "",
    agent: "",
    systemPrompt: "",
    systemPromptMode: "append",
    contextFile: "context.md",
    contextPrompt: "",
  },
  session: {
    titlePrefix: "A2A Session",
    reuseByContext: true,
    ttl: 3_600_000,         // 1 hour
    cleanupInterval: 300_000,  // 5 min
  },
  features: {
    autoApprovePermissions: true,
    autoAnswerQuestions: true,
    streamArtifactChunks: false,
    enablePollingFallback: true,
  },
  timeouts: {
    prompt: 600_000,          // 10 min
    pollingInterval: 2_000,
    healthCheck: 30_000,
  },
  logging: {
    level: "info",
  },
  mcp: {},
  events: {
    enabled: true,
    transport: "a2a",
  },
  workspace: undefined,
  memory: undefined,
  configDir: undefined,
  subAgents: undefined,
  otel: undefined,
  interactions: undefined,
});
