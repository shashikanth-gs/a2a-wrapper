/**
 * The `workspace` config block for Codex. Core prepares the instructions and skills; this hands them over and checks them.
 *
 * - The instructions become Codex's `developer_instructions`, after the operator's own. The project's `AGENTS.md` is read by
 *   Codex itself, next to them. (Only for the deprecated `memory` block, too long ones are written into it.)
 * - The skills go into `<workspace>/.agents/skills`, next to the project's: `codex exec` has no setting for another folder.
 *   Those that are there for other agents are switched off for this one, with `skills.config`.
 * - What Codex loaded is asked of `codex app-server`, started for this one question with the program and the settings of the
 *   turns. It needs no login and calls no model.
 */

import { spawn } from "node:child_process";
import { readdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import {
  agentId,
  confirmSkills,
  joinInstructions,
  materializeMemory,
  nameInWorkspace,
  placeSkills,
  skillsOfOthers,
  substituteEnvTokensInString,
  type LoadedSkill,
  type PlaceOptions,
  type PreparedWorkspace,
} from "@a2a-wrapper/core";

import type { AgentConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import { CODEX_BACKEND_PATHS } from "./backend-paths.js";
import { buildCodexSdkConfig, type CodexClientLike } from "./client-factory.js";
import { sanitizeMessage } from "./event-mapper.js";

const log = logger.child("workspace");

/** How long Codex may take to say which skills it loaded. It normally needs less than a second. */
const ANSWER_TIMEOUT_MS = 15_000;

// ─── Instructions and settings ──────────────────────────────────────────────

/** The config with what the block adds to Codex's settings. Without a block, the same config. */
export function withWorkspace(config: Required<AgentConfig>, prepared: PreparedWorkspace | undefined): Required<AgentConfig> {
  if (!prepared) return config;
  const codex = { ...config.codex };
  const overrides: Record<string, unknown> = { ...codex.configOverrides };
  if (prepared.instructions !== undefined) {
    // `configOverrides.developer_instructions` wins over `developerInstructions`, so ours has to go where the operator's text is.
    if (overrides.developer_instructions !== undefined) {
      overrides.developer_instructions = joinInstructions(String(overrides.developer_instructions), prepared.instructions);
    } else {
      codex.developerInstructions = joinInstructions(codex.developerInstructions, prepared.instructions);
    }
  }
  // From CLI 0.176 the model sees only the names of skills unless this is off, and a name rarely says when to use a skill.
  if (prepared.skills.length > 0 && !("features.omit_skill_descriptions" in overrides)) {
    overrides.features = { omit_skill_descriptions: false, ...(overrides.features as object | undefined) };
  }
  return { ...config, codex: { ...codex, configOverrides: overrides } };
}

const isTable = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function toml(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toml).join(", ")}]`;
  if (!isTable(value)) return JSON.stringify(value);
  const entries = Object.entries(value).filter(([, child]) => child !== undefined);
  return `{${entries.map(([key, child]) => `${/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)} = ${toml(child)}`).join(", ")}}`;
}

/** The `--config` values the SDK makes of a config object. The same rules as in the SDK, which does not export its function. */
export function configValues(config: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(config).flatMap(([key, value]) => {
    if (value === undefined) return [];
    if (isTable(value) && Object.keys(value).length > 0) return configValues(value, `${prefix}${key}.`);
    return [`${prefix}${key}=${toml(value)}`];
  });
}

/** Windows allows 32,767 characters for a command line. The rest is for the program's path, the workspace and the other options. */
const WINDOWS_ROOM = 30_000;
/** Linux allows 128 KiB for one argument, with the byte that ends it. */
const ARGUMENT_BYTES = 128 * 1024 - 1;

/** What an argument takes on a Windows command line: it is quoted, and every quote in it (and a backslash before one) is escaped. */
export function windowsLength(argument: string): number {
  if (argument !== "" && !/[ \t"]/.test(argument)) return argument.length;
  let length = argument.length + 2;
  for (const [, backslashes, quote] of argument.matchAll(/(\\*)("|$)/g)) length += backslashes!.length + quote!.length;
  return length;
}

/**
 * The instructions travel on the command line of every turn. Too long, and no turn could start (`spawn ENAMETOOLONG`), so the
 * server must not start either.
 */
export function assertInstructionsFit(config: Required<AgentConfig>, platform: NodeJS.Platform = process.platform): void {
  assertFits(config, platform, "the instructions are too long for Codex, which gets them on its command line", "Shorten the instructions, or move a part of them into a skill.");
}

function assertFits(config: Required<AgentConfig>, platform: NodeJS.Platform, problem: string, advice = ""): void {
  const values = configValues(buildCodexSdkConfig(config));
  const refuse = (room: string, needed: number): never => {
    throw new Error(`${problem}: ${room}, and this config needs ${needed}. ${advice}`.trim());
  };
  if (platform === "win32") {
    const directories = config.codex.additionalDirectories ?? [];
    const args = [...values.flatMap((value) => ["--config", value]), ...directories.flatMap((dir) => ["--add-dir", dir])];
    const needed = args.reduce((sum, argument) => sum + windowsLength(argument) + 1, 0);
    if (needed > WINDOWS_ROOM) refuse(`on Windows there is room for ${WINDOWS_ROOM} characters (a quote takes 4, a line break 2)`, needed);
  } else {
    const needed = Math.max(0, ...values.map((value) => Buffer.byteLength(value)));
    if (needed > ARGUMENT_BYTES) refuse(`there is room for ${ARGUMENT_BYTES} bytes`, needed);
  }
}

/**
 * Check that the instructions fit, and return what to go on with. The deprecated `memory` block never stopped a start for this:
 * earlier versions wrote its instructions to `AGENTS.md`, and that is what still happens with those that are too long.
 */
export async function fitInstructions(config: Required<AgentConfig>, prepared: PreparedWorkspace): Promise<PreparedWorkspace> {
  try {
    assertInstructionsFit(withWorkspace(config, prepared));
    return prepared;
  } catch (error) {
    if (prepared.includeProject) throw error;
    log.warn(
      `${(error as Error).message} Until then, because the config has the old "memory" block, they replace the text of AGENTS.md in the workspace. ` +
        "Codex reads only the first 32 KiB of that file (project_doc_max_bytes).",
    );
    await materializeMemory({
      memoryConfig: { instructions: substituteEnvTokensInString(config.memory.instructions!) },
      configDir: config.configDir ?? process.cwd(),
      workspaceDir: prepared.directory!,
      paths: CODEX_BACKEND_PATHS,
    });
    const { instructions: _written, ...rest } = prepared;
    return rest;
  }
}

// ─── Skills ─────────────────────────────────────────────────────────────────

const placeOptions = (config: Required<AgentConfig>): PlaceOptions => ({
  folder: CODEX_BACKEND_PATHS.skillsBaseDir,
  agent: agentId("a2a-codex", config),
  // Codex also loads the project's `.codex/skills`, and would list two different skills under one name.
  reads: [".codex/skills"],
  // Where OpenCode finds the project's skills. It would lose one there to a different one of ours with its name.
  mayRead: [".claude/skills", ".opencode/skill", ".opencode/skills"],
  apart: true,
});

/** The folders of the skills that are in the workspace only for other agents, at this moment. */
export async function othersSkills(config: Required<AgentConfig>, prepared: PreparedWorkspace | undefined): Promise<string[]> {
  const dirs = await skillsOfOthers(prepared?.directory ?? (config.codex.workingDirectory || undefined), placeOptions(config));
  // Codex takes a `SKILL.md` further down in a skill for one more skill.
  const inside = await Promise.all(dirs.map(async (dir) => {
    const files = await readdir(dir, { recursive: true }).catch(() => []);
    return files.filter((file) => /[\\/]SKILL\.md$/.test(file)).map((file) => join(dir, dirname(file))).sort();
  }));
  return dirs.flatMap((dir, i) => [dir, ...inside[i]!]);
}

/** The config with these skills switched off. They are told on the command line, so with very many of them some stay visible. */
export function hideSkills(config: Required<AgentConfig>, dirs: string[], platform: NodeJS.Platform = process.platform): Required<AgentConfig> {
  for (let count = dirs.length; count > 0; count--) {
    const overrides: Record<string, unknown> = { ...config.codex.configOverrides };
    // Codex takes one list, and the last one given counts: the operator's own rules have to be in it.
    const rules = dirs.slice(0, count).map((dir) => ({ path: join(dir, "SKILL.md"), enabled: false }));
    const skills = isTable(overrides.skills) ? overrides.skills : undefined;
    if (Array.isArray(overrides["skills.config"])) overrides["skills.config"] = [...(overrides["skills.config"] as unknown[]), ...rules];
    else overrides.skills = { ...skills, config: [...(Array.isArray(skills?.config) ? skills.config : []), ...rules] };
    const given = { ...config, codex: { ...config.codex, configOverrides: overrides } };
    try {
      assertFits(given, platform, "no room to hide the skills of other agents");
    } catch {
      continue;
    }
    if (count < dirs.length) log.warn("Codex also sees skills of other agents in this workspace: there is no room on its command line to hide them all", { visible: dirs.slice(count) });
    return given;
  }
  if (dirs.length > 0) log.warn("Codex also sees the skills of other agents in this workspace: there is no room on its command line to hide them", { visible: dirs });
  return config;
}

/** Put the skills where Codex looks, and take away what this agent no longer has. Returns the folder of each skill by name. */
export async function placeWorkspaceSkills(config: Required<AgentConfig>, prepared: PreparedWorkspace | undefined): Promise<Map<string, string>> {
  // No block, or not any more: then what an earlier start put there goes. Nothing is written when there is nothing of ours.
  const workspace = prepared ?? { directory: config.codex.workingDirectory || undefined, skills: [] };
  return placeSkills(workspace, placeOptions(config));
}

/**
 * Ask Codex which skills it has in this workspace. Throws when a configured one is not among them, except for the deprecated
 * `memory` block; when Codex cannot be asked, that is only logged.
 *
 * @param config the config the client was made from (with the block applied)
 * @param placed what {@link placeWorkspaceSkills} returned
 */
export async function confirmWorkspaceSkills(
  client: CodexClientLike,
  config: Required<AgentConfig>,
  prepared: PreparedWorkspace,
  placed: Map<string, string>,
  timeoutMs = ANSWER_TIMEOUT_MS,
): Promise<void> {
  if (prepared.skills.length === 0) return;
  const withScripts = prepared.skills.filter((skill) => skill.hasScripts).map((skill) => skill.name);
  // On Windows Codex refuses to run them ("blocked by policy") until its sandbox is set up, except with full access.
  const askSandbox = process.platform === "win32" && withScripts.length > 0 && config.codex.sandboxMode !== "danger-full-access";
  // Compared as real paths: the workspace, or a folder in it, may be a link.
  const expected = await Promise.all(prepared.skills.map(async (skill) => {
    const dir = await real(placed.get(skill.name)!);
    return { skill, dir, name: nameInWorkspace(skill, dir) };
  }));

  let loaded: LoadedSkill[];
  try {
    // The absolute path: `codex.workingDirectory` may be relative to where the wrapper runs.
    const workspace = prepared.directory!;
    const [list, sandbox] = await askCodex(client, config, workspace, [
      { method: "skills/list", params: { cwds: [workspace], forceReload: true } },
      ...(askSandbox ? [{ method: "windowsSandbox/readiness" }] : []),
    ], timeoutMs);
    loaded = await loadedSkills(list!, new Set(expected.map(({ name }) => name)));
    const readiness = (sandbox?.result as { status?: string } | undefined)?.status;
    if (readiness !== undefined && readiness !== "ready") {
      log.warn(
        `Codex will refuse to run the scripts of these skills: codex.sandboxMode is "${config.codex.sandboxMode}", and its Windows sandbox is not set up. ` +
          "Set it up with windows.sandbox in Codex's config.toml or in codex.configOverrides (https://developers.openai.com/codex/windows). " +
          'On a machine that is itself isolated, codex.sandboxMode "danger-full-access" works without it.',
        { skills: withScripts },
      );
    }
  } catch (error) {
    confirmSkills(expected, { unavailable: sanitizeMessage((error as Error).message) });
    return;
  }

  for (const { name, dir } of expected) {
    const others = loaded.filter((other) => other.name === name && other.path !== dir).map((other) => other.path);
    if (others.length > 0) log.warn(`Codex has more than one skill called "${name}" and shows the model all of them`, { configured: dir, others });
  }
  confirmSkills(expected, { loaded }, { strict: prepared.includeProject });
}

const real = (file: string): Promise<string> => realpath(file).catch(() => file);

interface SkillInfo {
  name: string;
  /** Of its `SKILL.md`. */
  path: string;
  enabled?: boolean;
}

/** The skills in an answer to `skills/list` for one folder, without those that are switched off. */
async function loadedSkills(answer: Answer, configured: Set<string>): Promise<LoadedSkill[]> {
  const data = (answer.result as { data?: Array<{ skills?: SkillInfo[]; errors?: Array<{ path: string; message: string }> }> } | undefined)?.data;
  const found = data?.[0];
  if (!Array.isArray(found?.skills)) throw new Error(answer.error?.message ?? "Codex gave no list of skills");
  for (const { path, message } of found.errors ?? []) log.warn(`Codex does not use a skill: ${message}`, { path });
  const on = found.skills.filter((skill) => skill.enabled !== false);
  for (const skill of found.skills) {
    if (!on.includes(skill) && configured.has(skill.name)) log.warn(`the skill "${skill.name}" is switched off in Codex's settings (skills.config)`, { path: skill.path });
  }
  return Promise.all(on.map(async ({ name, path }) => ({ name, path: dirname(await real(path)) })));
}

interface Answer {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

/** Start `codex app-server`, send it these requests (JSON lines on stdio) and return the answers once it has ended. */
function askCodex(
  client: CodexClientLike,
  config: Required<AgentConfig>,
  cwd: string,
  requests: Array<{ method: string; params?: object }>,
  timeoutMs: number,
): Promise<Answer[]> {
  // The program the SDK found for its turns (private in its types). The `codex` on the PATH can be another version.
  const program = (client as { exec?: { executablePath?: unknown } }).exec?.executablePath;
  if (typeof program !== "string") return Promise.reject(new Error("the Codex client does not say which program it runs"));
  // Without the MCP servers: they have no part in this and would only be started.
  const values = configValues(buildCodexSdkConfig(config)).filter((value) => !value.startsWith("mcp_servers"));

  return new Promise((resolve, reject) => {
    const child = spawn(program, ["app-server", ...values.flatMap((value) => ["--config", value])], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const answers = new Map<number, Answer>();
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    const send = (message: object): void => void child.stdin.write(`${JSON.stringify(message)}\n`);

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (answers.size === requests.length) resolve(requests.map((_, i) => answers.get(i + 1)!));
      else reject(new Error(timedOut ? `Codex did not answer within ${timeoutMs / 1000} s` : `codex app-server ended with code ${code}: ${stderr.trim().slice(-300)}`));
    });
    // Closed already when it ended early; `exit` reports that.
    child.stdin.on("error", () => {});
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-2_000)));
    createInterface({ input: child.stdout }).on("line", (line) => {
      let answer: Answer;
      try {
        answer = JSON.parse(line) as Answer;
      } catch {
        return;
      }
      if (answer.id === 0) {
        send({ method: "initialized" });
        requests.forEach((request, i) => send({ id: i + 1, ...request }));
      } else if (answer.id !== undefined && (answer.result !== undefined || answer.error !== undefined)) {
        answers.set(answer.id, answer);
        // It ends by itself when its input does.
        if (answers.size === requests.length) child.stdin.end();
      }
    });
    send({ id: 0, method: "initialize", params: { clientInfo: { name: "a2a-codex", version: "1" } } });
  });
}
