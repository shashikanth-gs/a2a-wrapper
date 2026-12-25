/**
 * Putting skills into the workspace, for an agent that only looks there.
 *
 * The folder belongs to the project, and several agents may share it. So every skill put there carries a note
 * ({@link NOTE}) that says which agents need it. What has no note is the project's and is never touched; what other agents
 * need stays when this one no longer does.
 *
 * @module workspace/placement
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import { TEMP_PREFIX, hashEntries, isInside, readFolder, replaceFolder, sha256, withLock, type SkillEntry } from "./files.js";
import type { PreparedSkill, PreparedWorkspace, SkillSource } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/** Marks a skill folder a wrapper made. */
export const NOTE = ".a2a-wrapper.json";
/** Keeps the copies out of the project's commits: it covers its own folder, itself included. */
const IGNORE = ".gitignore";
const LOCK = ".a2a-wrapper.lock";

interface Note {
  comment: string;
  /** The agents that need this skill. */
  agents: string[];
  source: SkillSource;
  /** Hash of the files, without the two the wrapper adds. */
  hash: string;
}

async function readNote(dir: string): Promise<Note | undefined> {
  try {
    const note = JSON.parse(await fs.readFile(path.join(dir, NOTE), "utf8")) as Partial<Note>;
    return Array.isArray(note.agents) && typeof note.hash === "string" && note.source ? (note as Note) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a wrapper put this skill folder into the workspace. */
export async function isPlacedSkill(dir: string): Promise<boolean> {
  return (await readNote(dir)) !== undefined;
}

/** The error for a configured skill whose name the project already uses for another one. */
export function nameClash(name: string, projectDir: string): Error {
  return new Error(`the project already has a different skill called "${name}" (${projectDir}). Rename one of them, or remove "${name}" from the config.`);
}

const added = (relative: string): boolean => relative === NOTE || relative === IGNORE;

/** The same skill, maybe in another version: then the newer one replaces it for all agents. */
function sameOrigin(a: SkillSource, b: SkillSource): boolean {
  return a.kind === b.kind && a.path === b.path && (a.kind !== "git" || a.url === (b as { url?: string }).url);
}

/** Create the folder for the skills, one level at a time, and refuse a link that leads out of the workspace. */
async function openTarget(workspaceDir: string, folder: string): Promise<string> {
  const root = await fs.realpath(workspaceDir);
  let dir = root;
  for (const segment of folder.split(/[\\/]+/).filter((s) => s && s !== ".")) {
    dir = path.join(dir, segment);
    await fs.mkdir(dir, { recursive: true });
    const real = await fs.realpath(dir);
    if (!isInside(root, real)) throw new Error(`"${folder}" in the workspace leads outside of it`);
  }
  return dir;
}

export interface PlaceOptions {
  /** The folder for skills, relative to the workspace. */
  folder: string;
  /** Names this agent, the same at every start and different from other agents: see {@link agentId}. */
  agent: string;
}

/** A name for an agent that stays the same over restarts. */
export function agentId(wrapper: string, config: { agentCard?: { name?: string }; server?: { port?: number }; configDir?: string }): string {
  return `${wrapper} "${config.agentCard?.name ?? ""}" (port ${config.server?.port ?? "?"}, config ${sha256(config.configDir ?? "").slice(0, 8)})`;
}

/**
 * Make the workspace have exactly the skills this agent needs, next to those of the project and of other agents. Returns
 * the folder of each skill by name. Call it at every start, also without skills: it removes what is no longer needed.
 */
export async function placeSkills(prepared: Pick<PreparedWorkspace, "directory" | "skills">, options: PlaceOptions): Promise<Map<string, string>> {
  const placed = new Map<string, string>();
  if (!prepared.directory) {
    if (prepared.skills.length > 0) throw new Error('skills need a workspace folder: set "workspace.directory"');
    return placed;
  }
  // A project that needs nothing from us and has nothing of us is only read, never written to.
  if (prepared.skills.length === 0 && !(await hasSkillsOf(path.join(prepared.directory, options.folder), options.agent))) return placed;

  try {
    const target = await openTarget(prepared.directory, options.folder);
    await withLock(path.join(target, LOCK), async () => {
      await dropUnneeded(target, options.agent, new Set(prepared.skills.map((s) => s.name.toLowerCase())));
      for (const skill of prepared.skills) placed.set(skill.name, await placeOne(target, skill, options.agent));
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EROFS" || code === "EPERM") {
      throw new Error(`the skills could not be written to "${options.folder}" in the workspace ${prepared.directory}, where this agent looks for them: ${(error as Error).message}`);
    }
    throw error;
  }
  return placed;
}

async function hasSkillsOf(target: string, agent: string): Promise<boolean> {
  for (const name of await fs.readdir(target).catch(() => [])) {
    if ((await readNote(path.join(target, name)))?.agents.includes(agent)) return true;
  }
  return false;
}

async function dropUnneeded(target: string, agent: string, needed: Set<string>): Promise<void> {
  for (const name of await fs.readdir(target)) {
    const dir = path.join(target, name);
    // Left by a server that died while it was writing. Nobody else is writing now: we hold the lock.
    if (name.startsWith(TEMP_PREFIX)) await fs.rm(dir, { recursive: true, force: true });
    const note = await readNote(dir);
    if (!note || !note.agents.includes(agent) || needed.has(name.toLowerCase())) continue;
    const others = note.agents.filter((other) => other !== agent);
    if (others.length > 0) {
      await writeNote(dir, { ...note, agents: others });
    } else {
      await fs.rm(dir, { recursive: true, force: true });
      log.info(`removed the skill "${name}" from the workspace: the config no longer has it`);
    }
  }
}

async function placeOne(target: string, skill: PreparedSkill, agent: string): Promise<string> {
  const entries = (await readFolder(skill.dir)).filter((entry) => !added(entry.path));
  const hash = hashEntries(entries);
  // Whatever the case of its name: on Windows and macOS it is the same folder.
  const name = (await fs.readdir(target)).find((other) => other.toLowerCase() === skill.name.toLowerCase()) ?? skill.name;
  const dir = path.join(target, name);
  const note = await readNote(dir);

  if (!note) {
    const manifest = await fs.readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => undefined);
    const present = await fs.lstat(dir).then(() => true, () => false);
    if (!present) {
      await write(dir, entries, { agents: [agent], source: skill.source, hash });
    } else if (manifest !== undefined && sha256(manifest.replace(/\r\n/g, "\n")) === skill.manifestHash) {
      log.info(`the project already has the skill "${skill.name}"; its own copy is used`, { dir });
    } else {
      throw nameClash(skill.name, dir);
    }
    return dir;
  }

  const agents = note.agents.includes(agent) ? note.agents : [...note.agents, agent];
  if (note.hash !== hash && !sameOrigin(note.source, skill.source) && agents.length > 1) {
    const others = note.agents.filter((other) => other !== agent).join(", ");
    throw new Error(`another agent in this shared workspace uses a different skill called "${skill.name}" (${others}). Give both agents the same skill, or rename one.`);
  }
  const intact = note.hash === hash && (await readFolder(dir, { skip: added, unlimited: true }).then(hashEntries, () => "")) === hash;
  if (!intact) {
    if (note.hash === hash) log.warn(`the skill "${skill.name}" in the workspace was changed since the last start; restored it`);
    else log.info(`updated the skill "${skill.name}" in the workspace`, { agents });
    await write(dir, entries, { agents, source: skill.source, hash });
  } else if (agents.length !== note.agents.length) {
    await writeNote(dir, { ...note, agents });
  }
  return dir;
}

const COMMENT = "Put here by a2a-wrapper from an agent's config, and replaced at its next start. Do not edit.";

const noteText = (note: Note): string => `${JSON.stringify(note, null, 2)}\n`;

async function write(dir: string, entries: SkillEntry[], note: Omit<Note, "comment">): Promise<void> {
  await replaceFolder(dir, [
    ...entries,
    { path: NOTE, content: Buffer.from(noteText({ comment: COMMENT, ...note })), executable: false },
    { path: IGNORE, content: Buffer.from("*\n"), executable: false },
  ]);
}

/** Written next to it and renamed, so another agent never reads half a note. */
async function writeNote(dir: string, note: Note): Promise<void> {
  const temp = path.join(dir, `${NOTE}.tmp`);
  await fs.writeFile(temp, noteText(note));
  await fs.rename(temp, path.join(dir, NOTE));
}
