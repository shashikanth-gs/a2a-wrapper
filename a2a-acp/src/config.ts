import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import {
  loadConfigFile,
  type BuildAgentCardInput, type EventsConfig, type InteractionsConfig, type OtelConfig,
} from "@a2a-wrapper/core";

export interface AcpLaunchConfig {
  command: string;
  args?: readonly string[];
  workingDirectory: string;
  inheritEnv?: readonly string[];
  initializeTimeoutMs?: number;
  /** Call ACP `authenticate` with this advertised method id after the handshake. Unset: the agent's own CLI sign-in is used. */
  authMethod?: string;
}

export interface AcpAgentConfig extends BuildAgentCardInput {
  acp: AcpLaunchConfig;
  session?: { maxContexts?: number; idleTimeoutMs?: number };
  timeouts?: { sessionTimeoutMs?: number; promptTimeoutMs?: number; cancelGraceMs?: number };
  /** As in the native wrappers. The default mode is `ask`. */
  interactions?: InteractionsConfig;
  /** Sideband trace events, as in the native wrappers. */
  events?: EventsConfig;
  otel?: OtelConfig;
  features?: {
    /** Publish the contents of file edits as `diff` events. Off by default: only the paths are published. */
    emitFileContents?: boolean;
  };
}

const defaults: BuildAgentCardInput = {
  agentCard: {
    name: "ACP Agent",
    description: "A locally configured ACP agent.",
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    streaming: true,
  },
  server: { hostname: "127.0.0.1", port: 3050 },
};

export function loadAgentConfig(file: string): AcpAgentConfig {
  const config = loadConfigFile<AcpAgentConfig>(file);
  return {
    acp: config.acp,
    session: config.session,
    timeouts: config.timeouts,
    ...(config.interactions ? { interactions: config.interactions } : {}),
    ...(config.events ? { events: config.events } : {}),
    ...(config.otel ? { otel: config.otel } : {}),
    ...(config.features ? { features: config.features } : {}),
    agentCard: { ...defaults.agentCard, ...config.agentCard },
    server: { ...defaults.server, ...config.server },
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string" && !entry.includes("\0"));
}

export async function validateLaunchConfig(config: AcpLaunchConfig): Promise<void> {
  if (!config || typeof config.command !== "string" || !config.command.trim() || config.command.includes("\0")) {
    throw new TypeError("acp.command must name an executable.");
  }
  if (config.args !== undefined && !isStringArray(config.args)) {
    throw new TypeError("acp.args must be an array of strings.");
  }
  if (typeof config.workingDirectory !== "string" || !isAbsolute(config.workingDirectory) ||
      !(await stat(config.workingDirectory).catch(() => undefined))?.isDirectory()) {
    throw new TypeError("acp.workingDirectory must be an existing absolute directory.");
  }
  if (config.inheritEnv !== undefined && (!isStringArray(config.inheritEnv) ||
      config.inheritEnv.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))) {
    throw new TypeError("acp.inheritEnv must be an array of environment variable names.");
  }
  if (config.authMethod !== undefined && (typeof config.authMethod !== "string" || !config.authMethod)) {
    throw new TypeError("acp.authMethod must be the id of an authentication method the agent advertises.");
  }
  const timeout = config.initializeTimeoutMs;
  if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 1 || timeout > 120_000)) {
    throw new TypeError("acp.initializeTimeoutMs must be an integer between 1 and 120000.");
  }
}

const platformEnv = [
  "PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT",
  "WINDIR", "COMSPEC", "PATHEXT", "TMP", "TEMP", "TMPDIR", "LANG", "LC_ALL",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
];

export function childEnvironment(inheritEnv: readonly string[] = []): NodeJS.ProcessEnv {
  const keyFor = (name: string) => process.platform === "win32" ? name.toUpperCase() : name;
  const allowed = new Set([...platformEnv, ...inheritEnv].map(keyFor));
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(keyFor(name))));
}
