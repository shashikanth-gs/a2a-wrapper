import { isAbsolute } from "node:path";
import { stat } from "node:fs/promises";
import { loadConfigFile, type BuildAgentCardInput } from "@a2a-wrapper/core";

export interface AcpLaunchConfig {
  command: string;
  args?: readonly string[];
  workingDirectory: string;
  inheritEnv?: readonly string[];
  initializeTimeoutMs?: number;
}

export interface AcpAgentConfig extends BuildAgentCardInput {
  acp: AcpLaunchConfig;
  session?: { maxContexts?: number; idleTimeoutMs?: number };
  timeouts?: { sessionTimeoutMs?: number; promptTimeoutMs?: number; cancelGraceMs?: number };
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
