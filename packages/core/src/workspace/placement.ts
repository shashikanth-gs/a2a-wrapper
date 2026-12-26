/**
 * Putting skills into the workspace, for an agent that only looks there.
 *
 * The folder belongs to the project, and several agents may share it. So every skill put there carries a note
 * ({@link NOTE}) that says which agents need it. What has no note is the project's and is never touched; what other agents
 * need stays when this one no longer does. A note says nothing about files that the project's repository has: those are the
 * project's, also when it got them after us, or brought a note along ({@link noteReader}).
 *
 * An agent that can be told to leave out some skills ({@link PlaceOptions.apart}) is not shown those of the others
 * ({@link skillsOfOthers}). Then two agents can have different skills with the same name.
 *
 * @module workspace/placement
 */

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import {
  TEMP_PREFIX, discard, hashContent, hashEach, hasOnly, isBusy, isIgnored, isInside, isManifest, isReadOnly, plainName, readFolder, readPlainFile, removeFolder, rename, replaceFolder, sha256, withLock,
  type SkillEntry,
} from "./files.js";
import { nameKey, trackedBelow } from "./git-index.js";
import { projectFolders } from "./project.js";
import { parseSkillFile } from "./skill-file.js";
import { defaultStateDir } from "./store.js";
import type { PreparedSkill, PreparedWorkspace, SkillSource } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/** Marks a skill folder a wrapper made. */
export const NOTE = ".a2a-wrapper.json";
/** Keeps the copies out of the project's commits: it covers its own folder, itself included. */
const IGNORE = ".gitignore";
const IGNORE_ALL = "*\n";
const LOCK = ".a2a-wrapper.lock";
/** It names every file of the skill. */
const MAX_NOTE_BYTES = 4 * 1024 * 1024;
/** How deep agents look for skills. */
const MAX_DEPTH = 6;
/** How many folders to look at behind links. A project can link folders to each other so that there is no end. */
const MAX_FOLDERS = 5_000;

/**
 * Where an agent has a skill from. A path alone does not tell: two containers can have different folders there. So a folder is
 * also noted with the machine, and with its number in the file system, which stays when a container is made again. The name of
 * the machine is not enough: containers can share it, but then each has a root folder of its own.
 */
type NotedSource = SkillSource & { host?: string; folder?: string };
async function noted(source: SkillSource): Promise<NotedSource> {
  if (source.kind === "git") return source;
  const stat = await fs.stat(source.path, { bigint: true }).catch(() => undefined);
  // On Windows it would be that of the drive the server was started on.
  const root = process.platform === "win32" ? undefined : await fs.stat("/", { bigint: true }).catch(() => undefined);
  return { ...source, host: `${os.hostname()}${root ? ` ${root.dev}:${root.ino}` : ""}`, ...(stat ? { folder: `${stat.dev}:${stat.ino}` } : {}) };
}

interface Note {
  comment: string;
  /** The agents that need this skill, and where each has it from. */
  agents: Record<string, NotedSource>;
  /** Which skill it is: {@link identity}. */
  skill: string;
  /** Its own name was taken, so it is here under {@link apartName}. */
  apart?: true;
  /** Its files, each with its hash: what to take away when the project gets a skill of its own there. */
  files?: Record<string, string>;
}

/** The skill's own `SKILL.md`, not one further down. */
const isOwnManifest = (entry: SkillEntry): boolean => !entry.path.includes("/") && isManifest(entry.path);

/** The files with the `SKILL.md` written in one way, so that how it was written makes no difference. */
const inOneForm = (entries: SkillEntry[], as?: string): SkillEntry[] => entries.map((entry) => {
  if (!isOwnManifest(entry)) return entry;
  const file = parseSkillFile(entry.content.toString("utf8").replace(/\r\n/g, "\n"), "skill");
  return { ...entry, content: Buffer.from(file.content({ trusted: true, as: as ?? file.name })) };
});

/**
 * Which skill it is, by what an agent gets: the same from a folder and from Git, but not when fields or files were left out of
 * the copy from Git, because then only one of the two may approve tools.
 */
const identity = (entries: SkillEntry[]): string => hashContent(inOneForm(entries));

async function readNote(dir: string, attempts = 5): Promise<Note | undefined> {
  try {
    const note = JSON.parse((await readPlainFile(path.join(dir, NOTE), MAX_NOTE_BYTES)).toString("utf8")) as Partial<Note>;
    const ok = note.agents !== null && typeof note.agents === "object" && !Array.isArray(note.agents) && typeof note.skill === "string";
    return ok ? (note as Note) : undefined;
  } catch (error) {
    // Windows refuses for a moment while another agent replaces it.
    if (!isBusy(error) || attempts <= 1) return undefined;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return readNote(dir, attempts - 1);
  }
}

type NoteReader = (dir: string) => Promise<Note | undefined>;

/**
 * Reads the notes of skill folders that a wrapper made. What the repository has in the folder counts first: somebody may have
 * committed a skill where we had put one, and a repository can bring a note along. Its list of files is read once for each
 * folder of skills, and only when there is a note. For one look around: the next one needs a new reader.
 */
export function noteReader(): NoteReader {
  const tracked = new Map<string, Promise<Set<string>>>();
  return async (dir) => {
    const note = await readNote(dir);
    if (!note) return undefined;
    // Where it is, not where a link to it is: the project can have a link to a copy of ours.
    const real = await fs.realpath(dir).catch(() => dir);
    const folder = path.dirname(real);
    let names = tracked.get(folder);
    if (!names) tracked.set(folder, (names = trackedNames(folder)));
    return (await names).has(nameKey(path.basename(real))) ? undefined : note;
  };
}

/** What the repository has directly in this folder, as {@link nameKey}. */
const trackedNames = async (folder: string): Promise<Set<string>> => new Set((await trackedBelow(folder)).map((file) => nameKey(file.split("/")[0]!)));

/** Whether a wrapper put this skill folder into the workspace. */
export async function isPlacedSkill(dir: string, notes: NoteReader = noteReader()): Promise<boolean> {
  return (await notes(dir)) !== undefined;
}

/**
 * Whether this folder has the very same skill: all of its files. Files next to them are fine when a script made them there, but
 * not when the repository has them: then the project's skill is another one.
 *
 * Also when it is the copy that a wrapper makes of the skill, which can lack fields: somebody may have committed that one.
 */
export async function isSameSkill(skill: Pick<PreparedSkill, "files" | "dir">, dir: string): Promise<boolean> {
  return (await hasFiles(dir, skill.files)) || (await hasFiles(dir, hashEach((await readFolder(skill.dir).catch(() => [])).filter((entry) => !isAdded(entry.path)))));
}

async function hasFiles(dir: string, files: Record<string, string>): Promise<boolean> {
  try {
    const entries = await Promise.all(Object.keys(files).map(async (file) => ({ path: file, content: await readPlainFile(path.join(dir, ...file.split("/"))), executable: false })));
    if (entries.length === 0 || Object.entries(hashEach(entries)).some(([file, hash]) => hash !== files[file]) || !(await hasOnly(dir, entries))) return false;
    const known = new Set(Object.keys(files));
    const inTheWay = async (folder: string): Promise<boolean> => {
      for (const name of await trackedBelow(path.join(dir, folder))) {
        const file = folder + name;
        if (known.has(file) || isAdded(file) || isIgnored(path.posix.basename(file))) continue;
        // A link to a folder is one file for Git, and so is a submodule. What the repository has in there counts too.
        if (!Object.keys(files).some((other) => other.startsWith(`${file}/`)) || (await inTheWay(`${file}/`))) return true;
      }
      return false;
    };
    return !(await inTheWay(""));
  } catch {
    return false;
  }
}

/** The repository has these skills now. Take away what is left of ours next to them: it hides new files from Git. */
async function giveBack(folder: string): Promise<void> {
  const notes = noteReader();
  for (const name of await fs.readdir(folder).catch(() => [])) {
    const dir = path.join(folder, name);
    if (name.startsWith(".") || (await isLink(dir)) || !(await readNote(dir)) || (await notes(dir))) continue;
    const tracked = new Set(await trackedBelow(dir));
    if (!tracked.has(NOTE)) {
      await takeBack(dir, tracked, (await readNote(dir))?.files ?? {});
      await discard(path.join(dir, NOTE));
    }
    if (!tracked.has(IGNORE) && (await readPlainFile(path.join(dir, IGNORE), 64).then((data) => data.toString("utf8"), () => "")) === IGNORE_ALL) await discard(path.join(dir, IGNORE));
    log.info(`the project's repository has the skill "${name}" now, so it is the project's`, { dir });
  }
}

/**
 * Another skill than ours is there now. What is left of ours next to it would be new files of the project for Git. Only files
 * that are still as we put them there, and never through a link or in a submodule: what is there is the project's.
 */
async function takeBack(dir: string, tracked: Set<string>, ours: Record<string, string>): Promise<void> {
  const theirs = new Set([...tracked].map(nameKey));
  const onTheWay = new Set(Object.keys(ours).flatMap((file) => file.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
  const left: string[] = [];
  // It goes by what is on the disk, because the paths in a note must not lead anywhere.
  const walk = async (folder: string): Promise<void> => {
    const entries = await fs.readdir(path.join(dir, folder), { withFileTypes: true }).catch(() => []);
    if (folder !== "" && entries.some(({ name }) => name === ".git")) return;
    for (const entry of entries) {
      const file = folder + entry.name;
      if (!onTheWay.has(file)) continue;
      if (entry.isDirectory()) await walk(`${file}/`);
      const content = entry.isFile() ? await readPlainFile(path.join(dir, file)).catch(() => undefined) : undefined;
      if (content && hashEach([{ path: file, content, executable: false }])[file] === ours[file]) left.push(file);
    }
  };
  await walk("");
  const still = new Set(left.map(nameKey));
  // The project has our copy, or a part of it.
  if ([...theirs].every((file) => isAdded(file) || still.has(file))) return;
  for (const file of left.filter((name) => !theirs.has(nameKey(name)))) {
    await discard(path.join(dir, ...file.split("/")));
    for (let up = path.posix.dirname(file); up !== "."; up = path.posix.dirname(up)) await fs.rmdir(path.join(dir, ...up.split("/"))).catch(() => {});
  }
}

const isLink = (dir: string): Promise<boolean> => fs.lstat(dir).then((stat) => stat.isSymbolicLink(), () => false);

/** The error for a configured skill whose name the project already uses for another one. */
export function nameClash(name: string, projectDir: string): Error {
  return new Error(
    `the project already has a different skill called "${name}" (${projectDir}). Rename one of them, or remove "${name}" from the config. ` +
      'If an earlier version of the wrapper put that folder there (for the old "memory" block), delete it, and commit that if the repository has it.',
  );
}

function agentClash(name: string, dir: string, agents: string[]): Error {
  return new Error(
    `another agent in this shared workspace uses a different skill called "${name}" (${agents.join(", ")}). Give both agents the same skill, or rename one. ` +
      `If both already have the same version in their configs, start the other one first. If that agent no longer works here, delete ${dir}.`,
  );
}

/** The files the wrapper adds, in any spelling the file system takes for them. */
export const isAdded = (relative: string): boolean => [NOTE, `${NOTE}.tmp`, IGNORE].includes(plainName(relative));

/** The same skill, maybe in another version: then the newer one replaces it for all agents. A pinned one is not the same. */
function sameOrigin(theirs: NotedSource, ours: NotedSource): boolean {
  if (theirs.kind === "git" && ours.kind === "git") return theirs.url === ours.url && theirs.path === ours.path && theirs.ref === ours.ref;
  if (theirs.kind !== ours.kind || nameKey(theirs.path) !== nameKey(ours.path) || theirs.kind === "git") return false;
  return theirs.host === ours.host || (ours.folder !== undefined && theirs.folder === ours.folder);
}

/** One spelling for a folder, whoever wrote it: `./.agents\skills/` is `.agents/skills`. */
const plainFolder = (folder: string): string => folder.split(/[\\/]+/).filter((s) => s && s !== ".").join("/");

/** Create the folder for the skills, one level at a time, and refuse a link that leads out of the workspace. */
async function openTarget(workspaceDir: string, folder: string): Promise<string> {
  const root = await fs.realpath(workspaceDir);
  let dir = root;
  for (const segment of folder.split("/")) {
    dir = path.join(dir, segment);
    await fs.mkdir(dir).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    if (!isInside(root, await fs.realpath(dir))) throw new Error(`"${folder}" in the workspace leads outside of it. Make it a folder of the workspace, or give this agent a workspace that contains the place it leads to`);
  }
  return dir;
}

export interface PlaceOptions {
  /** The folder for skills, relative to the workspace. */
  folder: string;
  /** Names this agent, the same at every start and different from other agents: see {@link agentId}. */
  agent: string;
  /** Other folders of a project where this agent finds skills. A skill the project has there is not put into `folder` again. */
  reads?: string[];
  /**
   * Folders of a project where other agents find skills, or this one, when it is not known. A skill the project has there does
   * not count as this agent's, but its name is not free.
   */
  mayRead?: string[];
  /** Where earlier versions of the wrapper put the skills of the `memory` block, if not into `folder`. */
  formerly?: string;
  /**
   * The wrapper keeps {@link skillsOfOthers} from its agent. When another agent has a different skill of the same name, this
   * agent's own is then put next to it under another name. Without this, the start stops: the agent would see both.
   */
  apart?: boolean;
}

/** The name of a skill whose own is taken. It comes from its content, so agents with the very same skill share it. */
const apartName = (name: string, id: string): string => `${name.slice(0, 55).replace(/[._-]+$/, "")}-${id.slice(0, 8)}`;

/** The name an agent finds a configured skill under, in the folder {@link placeSkills} returned for it. */
export function nameInWorkspace(skill: Pick<PreparedSkill, "name">, dir: string): string {
  const name = path.basename(dir);
  return name === apartName(skill.name, name.slice(-8)) && /-[0-9a-f]{8}$/.test(name) ? name : skill.name;
}

export interface OthersOptions extends Pick<PlaceOptions, "folder" | "reads" | "agent"> {
  /**
   * The agent can only leave out a name, not a folder. A name that one of its own skills has too, or one of the project, is
   * then not in the result: where one copy is hidden, all are.
   */
  byName?: boolean;
  /** Up to the root of the file system, not only to that of the repository. */
  above?: boolean;
}

/** The skills that a wrapper put into the workspace, or above it, for other agents only, and what is inside them. They come and go. */
export async function skillsOfOthers(
  directory: string | undefined,
  { folder, reads = [], agent, byName = false, above = false }: OthersOptions,
): Promise<Array<{ dir: string; names: string[] }>> {
  if (!directory) return [];
  const folders = [folder, ...reads].map(plainFolder);
  const theirs = ({ note }: { note?: Note }): boolean => note !== undefined && !(agent in note.agents);
  // This runs before every turn, so it looks for the notes first. Most workspaces have none.
  if (!(await findNotes(directory, folders, above)).some(theirs)) return [];
  const all = await findAll(directory, folders, above);
  const out = all.filter(theirs);
  if (!byName) return out;
  const own = new Set(all.filter((found) => !theirs(found)).flatMap(({ names }) => names.map(lower)));
  // A name with a wildcard would hide others too. No skill of ours has one.
  return out.map(({ dir, names }) => ({ dir, names: names.filter((name) => !own.has(lower(name)) && !/[*?]/.test(name)) })).filter(({ names }) => names.length > 0);
}

/** A name for an agent that stays the same over restarts. */
export function agentId(wrapper: string, config: { agentCard?: { name?: string }; server?: { port?: number }; configDir?: string }): string {
  return `${wrapper} "${config.agentCard?.name ?? ""}" (port ${config.server?.port ?? "?"}, config ${sha256(nameKey(config.configDir ?? "")).slice(0, 8)})`;
}

type Placeable = Pick<PreparedWorkspace, "directory" | "skills"> & Partial<Pick<PreparedWorkspace, "includeProject" | "stateDir">>;

/**
 * Make the workspace have exactly the skills this agent needs, next to those of the project and of other agents. Returns
 * the folder of each skill by name: the project's own when it has the very same skill. Call it at every start, also without
 * skills and without a block: it removes what is no longer needed, and only reads a project that has nothing of this agent.
 *
 * Throws, and changes no skill, when the agent would find a different skill under the name of a configured one: of the project,
 * in this folder or one above it, or of another agent (unless {@link PlaceOptions.apart}).
 */
export async function placeSkills(prepared: Placeable, given: PlaceOptions): Promise<Map<string, string>> {
  const { directory, skills } = prepared;
  const { agent } = given;
  const options: PlaceOptions = {
    ...given,
    folder: plainFolder(given.folder),
    reads: given.reads?.map(plainFolder),
    mayRead: given.mayRead?.map(plainFolder),
    ...(given.formerly !== undefined ? { formerly: plainFolder(given.formerly) } : {}),
  };
  const folders = [options.folder, ...(options.reads ?? []), ...(options.mayRead ?? [])];
  await leaveOldPlace(prepared, options, folders);
  if (!directory) {
    if (skills.length > 0) throw new Error('skills need a workspace folder: set "workspace.directory"');
    return new Map();
  }
  const mine = await foldersWithSkillsOf(directory, folders, agent);
  // A project that needs nothing from us and has nothing of us is only read, never written to.
  if (skills.length === 0 && mine.length === 0) return new Map();

  // A start that is refused leaves no folder behind. This look is without the lock, so when another agent makes the folder at
  // the same time, it may have seen half of that, and only the look with the lock counts.
  const folder = path.join(directory, options.folder);
  if (skills.length > 0 && !(await exists(folder))) {
    await makePlan(prepared, options, () => {}).catch(async (error) => { if (!(await exists(folder))) throw error; });
  }
  if (skills.length > 0 && prepared.includeProject === false && !isInside(await fs.realpath(directory), await realOf(folder))) {
    log.warn(`the skills of "memory" are not put into the workspace: "${options.folder}" leads outside of it`);
    return new Map();
  }
  try {
    const target = skills.length > 0 ? await openTarget(directory, options.folder) : mine[0]!;
    const root = await fs.realpath(directory);
    const placed = await withLock(path.join(target, LOCK), async () => {
      await giveBack(target);
      const plan = skills.length === 0 ? [] : await makePlan(prepared, options, (message) => log.warn(message)).catch(async (error) => {
        await giveUp(target, agent, skills).catch(() => {});
        throw error;
      });
      await dropUnneeded(target, agent, new Set(plan.filter((p) => p.action !== "keep").map((p) => lower(path.basename(p.dir)))));
      const out = new Map<string, string>();
      for (const step of plan) {
        await carryOut(step, agent, root);
        out.set(step.skill.name, step.dir);
      }
      await rememberPlace(prepared, options);
      return out;
    });
    // Each folder has a lock of its own, and one at a time cannot block anybody for good.
    for (const other of mine.filter((dir) => dir !== target)) await leave(other, agent);
    return placed;
  } catch (error) {
    if (isReadOnly(error)) {
      throw new Error(`the skills could not be written to "${options.folder}" in the workspace ${directory}, where this agent looks for them: ${(error as Error).message}`);
    }
    throw error;
  }
}

// ─── Looking ────────────────────────────────────────────────────────────────

const lower = (name: string): string => name.toLowerCase();

interface Found {
  dir: string;
  /** The names agents may know it by: of its folder, and in its `SKILL.md`. */
  names: string[];
  folder: string;
  /** The note of the skill, or of the one it is a part of. */
  note?: Note;
  /** Inside a skill that a wrapper put there. It comes and goes with that one. */
  inner?: true;
}

/** The workspace and the folders above it: up to the root of the repository, or of the file system. */
async function basesOf(workspaceDir: string, above: boolean): Promise<string[]> {
  const bases = await projectFolders(workspaceDir);
  for (let dir = bases.at(-1); above && dir !== undefined && path.dirname(dir) !== dir;) bases.push((dir = path.dirname(dir)));
  return bases;
}

/** Only what has a note. The wrapper puts skills directly into the folder. */
async function findNotes(workspaceDir: string, folders: string[], above: boolean): Promise<Array<{ note?: Note }>> {
  const out: Array<{ note?: Note }> = [];
  const notes = noteReader();
  for (const base of await basesOf(workspaceDir, above)) {
    for (const folder of await realFolders(base, folders)) {
      for (const name of await fs.readdir(path.join(base, folder)).catch(() => [])) {
        if (!name.startsWith(".")) out.push({ note: await notes(path.join(base, folder, name)) });
      }
    }
  }
  return out;
}

/** Every skill below these folders of the project, also nested ones and those above the workspace. */
async function findAll(workspaceDir: string, folders: string[], above = false): Promise<Found[]> {
  const out: Found[] = [];
  const notes = noteReader();
  let visited = 0;
  const walk = async (dir: string, real: string, folder: string, depth: number, linked: boolean, around?: Note): Promise<void> => {
    if (linked && ++visited > MAX_FOLDERS) {
      if (visited === MAX_FOLDERS + 1) log.warn(`stopped following links to skills after ${MAX_FOLDERS} folders, at ${dir}. Do links there lead to each other?`);
      return;
    }
    const manifest = depth > 0 ? await readPlainFile(path.join(dir, "SKILL.md")).then((data) => data.toString("utf8"), () => undefined) : undefined;
    let note = depth === 1 ? await notes(dir) : around;
    // Another agent may just have put a new version of the whole folder there. Its note came with it.
    if (depth === 1 && manifest !== undefined) note ??= await notes(dir);
    // With a note it is ours to repair, also when somebody deleted its `SKILL.md`.
    if (manifest !== undefined || (note && depth === 1)) {
      const name = path.basename(dir);
      let own = name;
      try { own = parseSkillFile(manifest ?? "", name, { fillIn: true }).name; } catch { /* the name of its folder has to do */ }
      out.push({ dir, names: [...new Set([name, own])], folder, ...(note ? { note } : {}), ...(note && depth > 1 ? { inner: true } : {}) });
    }
    if (depth >= MAX_DEPTH) return;
    for (const entry of (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
      const below = path.join(dir, entry.name);
      const there = entry.isSymbolicLink() ? await fs.realpath(below).catch(() => undefined) : path.join(real, entry.name);
      // Not into a link that leads back to where it is.
      if (there !== undefined && !isInside(there, real)) await walk(below, there, folder, depth + 1, linked || entry.isSymbolicLink(), note);
    }
  };
  for (const base of await basesOf(workspaceDir, above)) {
    for (const folder of await realFolders(base, folders)) await walk(path.join(base, folder), await fs.realpath(path.join(base, folder)), folder, 0, false);
  }
  return out;
}

/** Those that exist, and each only once: a project can have `.claude/skills` as a link to `.agents/skills`. */
async function realFolders(base: string, folders: string[]): Promise<string[]> {
  const out = new Map<string, string>();
  for (const folder of folders) {
    const real = await fs.realpath(path.join(base, folder)).catch(() => undefined);
    if (real !== undefined && !out.has(real)) out.set(real, folder);
  }
  return [...out.values()];
}

interface Step {
  skill: PreparedSkill;
  dir: string;
  /** `keep`: the project has it. `write`: put it there. `overlay`: the way of the old `memory` block. */
  action: "keep" | "write" | "overlay";
  entries: SkillEntry[];
  /** {@link identity} */
  id: string;
  source: NotedSource;
  note?: Note;
  apart?: true;
}

/** What to do for each skill. Throws when one cannot be used. Writes nothing. */
async function makePlan(prepared: Placeable, options: PlaceOptions, warn: (message: string) => void): Promise<Step[]> {
  // The old block copied over whatever was there.
  const strict = prepared.includeProject !== false;
  const root = await fs.realpath(prepared.directory!);
  const target = path.join(root, options.folder);
  const all = await findAll(prepared.directory!, [options.folder, ...(options.reads ?? []), ...(options.mayRead ?? [])]);
  const wanted = await Promise.all(prepared.skills.map(async (skill) => {
    const entries = (await readFolder(skill.dir)).filter((entry) => !isAdded(entry.path));
    return { skill, entries, id: identity(entries), source: await noted(skill.source) };
  }));
  const plan: Step[] = [];
  const committed = await trackedNames(target);
  for (const { skill, entries, id, source } of wanted) {
    let step: Step = { skill, dir: path.join(target, skill.name), action: "write", entries, id, source };
    const besideName = apartName(skill.name, id);
    const beside = all.find((found) => found.dir === path.join(target, besideName));
    // Once it is there it stays, also when the name is free again: conversations know it by that name.
    let taken = options.apart === true && beside?.note?.apart === true && options.agent in beside.note.agents;
    for (const found of all.filter((f) => f.names.some((name) => lower(name) === lower(skill.name)))) {
      const here = path.dirname(found.dir) === target && lower(path.basename(found.dir)) === lower(skill.name);
      const others = Object.entries(found.note?.agents ?? {}).filter(([agent]) => agent !== options.agent);
      const isTaken = (): void => {
        if (!options.apart) throw agentClash(skill.name, found.dir, others.map(([agent]) => agent));
        taken = true;
      };
      if (found.inner) {
        // A part of another skill, which comes and goes with that one. It is not in the way when this agent has that one too.
        const ours = options.agent in found.note!.agents || wanted.some((other) => other.id === found.note!.skill);
        if (!ours && others.length > 0 && !(await isSameSkill(skill, found.dir))) isTaken();
        continue;
      }
      if (found.note) {
        const replaces = here && others.every(([, theirs]) => sameOrigin(theirs, source));
        if (others.length > 0 && found.note.skill !== id && !replaces) isTaken();
        else if (here) step = { ...step, dir: found.dir, note: found.note };
        continue;
      }
      const same = await isSameSkill(skill, found.dir);
      if (!same && options.apart && options.mayRead?.includes(found.folder)) {
        // Not in the way of this agent, but others find it, and would find ours instead.
        if (strict) taken = true;
        continue;
      }
      if (!same && strict) throw nameClash(skill.name, found.dir);
      if (!same) {
        // The copy an earlier version made, or what it copied over at every start.
        if (nameKey(found.dir) === nameKey(path.join(root, options.formerly ?? options.folder, skill.name))) step = { ...step, dir: found.dir, action: "overlay" };
        else warn(`the project has a different skill called "${skill.name}" (${found.dir}), and the agent may use that one`);
      } else if (here || (options.reads ?? []).includes(found.folder) || found.folder === options.folder) step = { ...step, dir: found.dir, action: "keep" };
    }
    // Somebody deleted the project's skill here, but the repository still has it. What is put there would be the project's again.
    if (!taken && step.action === "write" && !step.note && committed.has(nameKey(skill.name)) && !(await exists(step.dir))) {
      if (!options.apart) {
        throw new Error(`the project's repository still has the skill "${skill.name}" (${step.dir}), although its folder was deleted. Commit that it is gone, or restore the folder.`);
      }
      taken = true;
    }
    // A folder of the project where no earlier version wrote: it stays as it is.
    const former = path.join(root, options.formerly ?? options.folder, skill.name);
    if (options.apart && step.action === "write" && !step.note && (await exists(step.dir)) && (strict || nameKey(await realOf(step.dir)) !== nameKey(await realOf(former)))) taken = true;
    if (taken) {
      const dir = path.join(target, besideName);
      const own = inOneForm(entries, besideName);
      const there = !beside?.note?.apart && (await exists(dir));
      // Our own copy, which somebody committed.
      if (there && !(await isThere(dir, own))) throw nameClash(besideName, dir);
      plan.push({ skill, dir, action: there ? "keep" : "write", entries: own, id, source, ...(beside?.note ? { note: beside.note } : {}), apart: true });
      continue;
    }
    // Something of that name without a SKILL.md.
    if (step.action === "write" && !step.note && (await exists(step.dir))) {
      if (strict) throw new Error(`the folder ${step.dir} is in the place of the skill "${skill.name}", and has no SKILL.md. Delete it if nobody needs what is in it, or rename the skill`);
      step.action = "overlay";
    }
    plan.push(step);
  }
  return plan;
}

/** Where it leads, or would when it does not exist yet. */
const realOf = (file: string): Promise<string> => fs.realpath(file).catch(async () => (path.dirname(file) === file ? file : path.join(await realOf(path.dirname(file)), path.basename(file))));

const exists = (file: string): Promise<boolean> => fs.lstat(file).then(() => true, () => false);

// ─── Writing ────────────────────────────────────────────────────────────────

async function carryOut({ skill, dir, action, entries, id, source, note, apart }: Step, agent: string, root: string): Promise<void> {
  if (action === "keep") {
    log.info(`the project already has the skill "${skill.name}"; its own copy is used`, { dir });
    return;
  }
  if (action === "overlay") {
    for (const entry of entries) {
      if (await staysInside(root, path.join(dir, ...entry.path.split("/")))) continue;
      log.warn(`the skill "${skill.name}" is not updated in the workspace: ${path.join(dir, entry.path)} leads outside of it`);
      return;
    }
    // There is no note, so nobody knows whose it was: the project's, an earlier version's, or that of another agent here.
    log.warn(`the workspace had a different skill called "${skill.name}"; the old "memory" block replaces its files with those of the config`, { dir });
    for (const entry of entries) {
      const file = path.join(dir, ...entry.path.split("/"));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, entry.content);
    }
    return;
  }
  const next: Note = { comment: COMMENT, agents: { ...note?.agents, [agent]: source }, skill: id, ...(apart ? { apart } : {}), files: hashEach(entries) };
  if (apart) log.info(`the name "${skill.name}" is or was taken in this workspace by a different skill, so this agent has its own as "${path.basename(dir)}"`);
  if (note?.skill === id && (await isThere(dir, entries))) {
    if (JSON.stringify(note.agents) !== JSON.stringify(next.agents)) await writeNote(dir, next);
    return;
  }
  if (note?.skill === id) log.warn(`the skill "${skill.name}" in the workspace was changed since the last start; restored it`);
  else if (note) log.info(`updated the skill "${skill.name}" in the workspace`, { agents: Object.keys(next.agents) });
  try {
    await replaceFolder(dir, [
      // First, so that Git never sees the others.
      { path: IGNORE, content: Buffer.from(IGNORE_ALL), executable: false },
      ...entries,
      { path: NOTE, content: Buffer.from(noteText(next)), executable: false },
    ]);
  } catch (error) {
    if (note && isBusy(error)) throw new Error(`the skill "${skill.name}" in the workspace cannot be updated while a program works in ${dir}. Start again when it is done.`);
    throw error;
  }
}

/** Whether writing this file stays in the workspace, whatever links are on the way or in its place. */
async function staysInside(root: string, file: string): Promise<boolean> {
  for (let at = file; ; at = path.dirname(at)) {
    const real = await fs.realpath(at).catch(() => undefined);
    if (real !== undefined) return isInside(root, real);
    // It leads to something that does not exist, and writing would make that.
    if (await isLink(at)) return false;
  }
}

/** Whether the folder has these files, whoever wrote them there and with which line ends. */
async function isThere(dir: string, entries: SkillEntry[]): Promise<boolean> {
  try {
    const there = await Promise.all(entries.map(async (entry) => ({ ...entry, content: await readPlainFile(path.join(dir, ...entry.path.split("/"))) })));
    return identity(there) === identity(entries) && (await hasOnly(dir, entries));
  } catch {
    return false;
  }
}

/** This agent needs nothing in this folder any more. */
const leave = (folder: string, agent: string, timeoutMs?: number): Promise<void> => withLock(path.join(folder, LOCK), async () => {
  await giveBack(folder);
  await dropUnneeded(folder, agent, new Set());
}, timeoutMs);

/**
 * This agent cannot start, but it does not need the versions from its last start either. While its name is in their notes, no
 * other agent can replace them. Copies that only this agent has stay. Needs the lock of the folder.
 */
async function giveUp(target: string, agent: string, skills: PreparedSkill[]): Promise<void> {
  const wanted = await Promise.all(skills.map(async (skill) => identity((await readFolder(skill.dir)).filter((entry) => !isAdded(entry.path)))));
  const notes = noteReader();
  for (const name of await fs.readdir(target).catch(() => [])) {
    const dir = path.join(target, name);
    const note = name.startsWith(".") || (await isLink(dir)) ? undefined : await notes(dir);
    if (!note || !(agent in note.agents) || wanted.includes(note.skill)) continue;
    const { [agent]: _mine, ...agents } = note.agents;
    if (Object.keys(agents).length > 0) await writeNote(dir, { ...note, agents });
  }
}

/** Needs the lock of the folder. */
async function dropUnneeded(target: string, agent: string, needed: Set<string>): Promise<void> {
  const notes = noteReader();
  for (const name of await fs.readdir(target).catch(() => [])) {
    const dir = path.join(target, name);
    // Left by a server that died while it was writing, or in use then. Nobody else is writing now: we hold the lock.
    if (name.startsWith(TEMP_PREFIX)) await discard(dir);
    // A link is the project's, wherever it leads.
    const note = name.startsWith(".") || (await isLink(dir)) ? undefined : await notes(dir);
    if (!note || needed.has(name.toLowerCase()) || !(agent in note.agents || Object.keys(note.agents).length === 0)) continue;
    const { [agent]: _mine, ...agents } = note.agents;
    try {
      if (Object.keys(agents).length === 0) {
        await removeFolder(dir);
        log.info(`removed the skill "${name}" from the workspace: the config no longer has it`);
      } else {
        await writeNote(dir, { ...note, agents });
      }
    } catch (error) {
      if (!isBusy(error)) throw error;
      // Nobody's now, so the next start of any agent here takes it away.
      await writeNote(dir, { ...note, agents }).catch(() => {});
      log.warn(`the skill "${name}" is still in the workspace, because a program works in ${dir}`);
    }
  }
}

const COMMENT = "Put here by a2a-wrapper from an agent's config, and replaced at its next start. Do not edit.";

const noteText = (note: Note): string => `${JSON.stringify(note, null, 2)}\n`;

/** Written next to it and renamed, so another agent never reads half a note. */
async function writeNote(dir: string, note: Note): Promise<void> {
  const temp = path.join(dir, `${NOTE}.tmp`);
  try {
    // A new file: a repository can bring a link of this name, and writing would go through it to any place.
    await discard(temp);
    await fs.writeFile(temp, noteText(note), { flag: "wx" });
    // Other agents read the notes at every turn, and Windows does not replace a file somebody reads.
    await rename(temp, path.join(dir, NOTE));
  } catch (error) {
    await discard(temp);
    throw error;
  }
}

/** The folders in the workspace itself that have a skill of this agent. */
async function foldersWithSkillsOf(workspaceDir: string, folders: string[], agent: string): Promise<string[]> {
  const root = await fs.realpath(workspaceDir).catch(() => undefined);
  if (root === undefined) return [];
  const out: string[] = [];
  for (const folder of await realFolders(root, folders)) {
    const target = path.join(root, folder);
    if (!isInside(root, await fs.realpath(target).catch(() => root))) continue;
    for (const name of await fs.readdir(target).catch(() => [])) {
      const note = (await isLink(path.join(target, name))) ? undefined : await readNote(path.join(target, name));
      if (note && agent in note.agents) {
        out.push(target);
        break;
      }
    }
  }
  return out;
}

// ─── Another workspace ──────────────────────────────────────────────────────

interface Place { directory: string; folders: string[] }

const placeFile = (prepared: Placeable, agent: string): string => path.join(prepared.stateDir ?? defaultStateDir(), "agents", `${sha256(agent).slice(0, 24)}.json`);

/** The config names another workspace than at the last start: take this agent's skills out of the old one. */
async function leaveOldPlace(prepared: Placeable, options: PlaceOptions, folders: string[]): Promise<void> {
  const file = placeFile(prepared, options.agent);
  const old = await fs.readFile(file, "utf8").then((text) => JSON.parse(text) as Partial<Place>, () => undefined).catch(() => undefined);
  if (typeof old?.directory !== "string" || !Array.isArray(old.folders)) return;
  if (prepared.directory && path.relative(old.directory, prepared.directory) === "" && old.folders.every((folder) => folders.includes(folder))) return;
  try {
    for (const target of await foldersWithSkillsOf(old.directory, old.folders.filter((folder) => typeof folder === "string"), options.agent)) {
      await leave(target, options.agent, 10_000);
    }
    await fs.rm(file, { force: true });
  } catch (error) {
    log.warn(`could not take this agent's skills out of its former workspace ${old.directory}`, { problem: (error as Error).message });
  }
}

async function rememberPlace(prepared: Placeable, options: PlaceOptions): Promise<void> {
  const file = placeFile(prepared, options.agent);
  if (prepared.skills.length === 0) return void (await fs.rm(file, { force: true }).catch(() => {}));
  const place: Place = { directory: path.resolve(prepared.directory!), folders: [options.folder] };
  // Only a convenience: a read-only folder of the wrapper is fine.
  await fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify(place))).catch(() => {});
}
