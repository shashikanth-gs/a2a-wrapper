import { dirname, isAbsolute, resolve } from "node:path";
import { stat } from "node:fs/promises";
import {
  applyWorkspaceBlock, createLogger, loadConfigFile,
  type BuildAgentCardInput, type EventsConfig, type InteractionsConfig, type OtelConfig, type WorkspaceConfig,
} from "@a2a-wrapper/core";

const log = createLogger("acp");

/** Where most ACP agents look for the skills of a project. */
export const DEFAULT_SKILLS_DIRECTORY = ".agents/skills";

export interface AcpLaunchConfig {
  command: string;
  args?: readonly string[];
  /** The folder the agent works in, as an absolute path. Not needed when `workspace.directory` names it. */
  workingDirectory?: string;
  /**
   * The folder in the workspace where this agent looks for skills, for example `.claude/skills` for Claude. A setting,
   * because the agent behind `command` is not known. Default: `.agents/skills`.
   */
  skillsDirectory?: string;
  inheritEnv?: readonly string[];
  initializeTimeoutMs?: number;
  /** Call ACP `authenticate` with this advertised method id after the handshake. Unset: the agent's own CLI sign-in is used. */
  authMethod?: string;
}

export interface AcpAgentConfig extends BuildAgentCardInput {
  acp: AcpLaunchConfig;
  /**
   * What the agent works in and what it is given: the folder, base instructions and skills. The same shape for every
   * wrapper, and added to what the project in the folder has. A string is the path of a JSON file with the block, so that
   * several agents can share one.
   */
  workspace?: string | WorkspaceConfig;
  /** The folder of the config file, where relative paths in `workspace` start. Set by {@link loadAgentConfig}. */
  configDir?: string;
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
  const configDir = dirname(resolve(file));
  // The name other wrappers had for the block. This one never did, but a config may be copied from one of them.
  const { memory, ...fileConfig } = loadConfigFile<AcpAgentConfig & { memory?: unknown }>(file);
  if (memory !== undefined) log.warn('"memory" is not a setting of a2a-acp and has no effect: use "workspace" with the same "instructions" and "skills"');
  const config = applyWorkspaceBlock<AcpAgentConfig>(fileConfig, configDir, { name: "acp", directoryKey: "workingDirectory" });
  return {
    acp: config.acp,
    ...(config.workspace !== undefined ? { workspace: config.workspace } : {}),
    configDir,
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

/** A relative path to a folder below the one it starts from, written with either kind of slash. */
function isPathBelow(value: unknown): value is string {
  if (typeof value !== "string" || value.includes("\0") || /^(?:[\\/]|[A-Za-z]:)/.test(value)) return false;
  const segments = value.split(/[\\/]+/).filter((segment) => segment.trim() && segment !== ".");
  return segments.length > 0 && !segments.includes("..");
}

export async function validateLaunchConfig(config: AcpLaunchConfig): Promise<void> {
  if (!config || typeof config.command !== "string" || !config.command.trim() || config.command.includes("\0")) {
    throw new TypeError("acp.command must name an executable.");
  }
  if (config.args !== undefined && !isStringArray(config.args)) {
    throw new TypeError("acp.args must be an array of strings.");
  }
  // `workspace.directory` arrives here too: the loader has made it absolute and copied it.
  const directory: unknown = config.workingDirectory;
  if (directory === undefined || directory === "") {
    throw new TypeError("No workspace folder: set workspace.directory (or acp.workingDirectory).");
  }
  if (typeof directory !== "string" || !isAbsolute(directory)) {
    throw new TypeError(`acp.workingDirectory must be an absolute path, not ${JSON.stringify(directory)}. workspace.directory can be relative to the config file.`);
  }
  if (!(await stat(directory).catch(() => undefined))?.isDirectory()) {
    throw new TypeError(`The workspace folder "${directory}" does not exist (workspace.directory or acp.workingDirectory).`);
  }
  if (config.skillsDirectory !== undefined && !isPathBelow(config.skillsDirectory)) {
    throw new TypeError("acp.skillsDirectory must be a relative path to a folder in the workspace, such as .claude/skills.");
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
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(keyFor(name)))),
    // The .cmd file npm makes for an agent calls `node`, and `cmd` would take one from the workspace before that in the PATH.
    ...(process.platform === "win32" ? { NoDefaultCurrentDirectoryInExePath: "1" } : {}),
  };
}
