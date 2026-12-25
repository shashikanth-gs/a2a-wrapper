/**
 * Putting skills into the workspace, for an agent that only looks there.
 *
 * The folder belongs to the project, and several agents may share it. So every skill put there carries a note
 * ({@link NOTE}) that says which agents need it. What has no note is the project's and is never touched; what other agents
 * need stays when this one no longer does.
 *
 * An agent that can be told to leave out some skills ({@link PlaceOptions.apart}) is not shown those of the others
 * ({@link skillsOfOthers}). Then two agents can have different skills with the same name.
 *
 * @module workspace/placement
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import {
  TEMP_PREFIX, discard, hashContent, hashEntries, isBusy, isInside, isIntact, isManifest, isReadOnly, plainName, readFolder, removeFolder, rename, replaceFolder, sha256, withLock,
  type SkillEntry,
} from "./files.js";
import { projectFolders } from "./project.js";
import { parseSkillFile } from "./skill-file.js";
import { defaultStateDir } from "./store.js";
import type { PreparedSkill, PreparedWorkspace, SkillSource } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/** Marks a skill folder a wrapper made. */
export const NOTE = ".a2a-wrapper.json";
/** Keeps the copies out of the project's commits: it covers its own folder, itself included. */
const IGNORE = ".gitignore";
const LOCK = ".a2a-wrapper.lock";
/** How deep agents look for skills. */
const MAX_DEPTH = 6;

interface Note {
  comment: string;
  /** The agents that need this skill, and where each has it from. */
  agents: Record<string, SkillSource>;
  /** Hash of the files as they were written, without the two the wrapper adds. */
  files: string;
  /** Hash of the skill as it came from its source: `PreparedSkill.hash`. */
  skill: string;
  /** Its own name was taken, so it is here under {@link apartName}. */
  apart?: true;
}

async function readNote(dir: string): Promise<Note | undefined> {
  try {
    const note = JSON.parse(await fs.readFile(path.join(dir, NOTE), "utf8")) as Partial<Note>;
    const ok = note.agents !== null && typeof note.agents === "object" && !Array.isArray(note.agents) && typeof note.files === "string" && typeof note.skill === "string";
    return ok ? (note as Note) : undefined;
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
  return new Error(
    `the project already has a different skill called "${name}" (${projectDir}). Rename one of them, or remove "${name}" from the config. ` +
      'If an earlier version of the wrapper put that folder there (for the old "memory" block), delete it.',
  );
}

function agentClash(name: string, dir: string, agents: string[]): Error {
  return new Error(
    `another agent in this shared workspace uses a different skill called "${name}" (${agents.join(", ")}). Give both agents the same skill, or rename one. ` +
      `If that agent no longer works here, delete ${dir}.`,
  );
}

/** The files the wrapper adds, in any spelling the file system takes for them. */
const added = (relative: string): boolean => [NOTE, `${NOTE}.tmp`, IGNORE].includes(plainName(relative));

/** The same skill, maybe in another version: then the newer one replaces it for all agents. A pinned one is not the same. */
function sameOrigin(a: SkillSource, b: SkillSource): boolean {
  if (a.kind === "git" && b.kind === "git") return a.url === b.url && a.path === b.path && a.ref === b.ref;
  return a.kind === b.kind && a.path === b.path;
}

/** One spelling for a folder, whoever wrote it: `./.agents\skills/` is `.agents/skills`. */
const plainFolder = (folder: string): string => folder.split(/[\\/]+/).filter((s) => s && s !== ".").join("/");

/** Create the folder for the skills, one level at a time, and refuse a link that leads out of the workspace. Says what it made. */
async function openTarget(workspaceDir: string, folder: string): Promise<{ target: string; made: string[] }> {
  const root = await fs.realpath(workspaceDir);
  const made: string[] = [];
  let dir = root;
  for (const segment of folder.split("/")) {
    dir = path.join(dir, segment);
    if (await fs.mkdir(dir).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === "EEXIST") return false; throw error; })) made.unshift(dir);
    const real = await fs.realpath(dir);
    if (!isInside(root, real)) throw new Error(`"${folder}" in the workspace leads outside of it`);
  }
  return { target: dir, made };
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
const apartName = (skill: PreparedSkill): string => `${skill.name.slice(0, 55).replace(/[._-]+$/, "")}-${skill.hash.slice(0, 8)}`;

/** The name an agent finds a configured skill under, in the folder {@link placeSkills} returned for it. */
export const nameInWorkspace = (skill: PreparedSkill, dir: string): string => (path.basename(dir) === apartName(skill) ? apartName(skill) : skill.name);

export interface OthersOptions extends Pick<PlaceOptions, "folder" | "reads" | "agent"> {
  /**
   * The agent can only leave out a name, not a folder. A name that one of its own skills has too, or one of the project, is
   * then not in the result: where one copy is hidden, all are.
   */
  byName?: boolean;
  /** Up to the root of the file system, not only to that of the repository. */
  above?: boolean;
}

/** The folders of the skills that a wrapper put into the workspace, or above it, for other agents only. They come and go. */
export async function skillsOfOthers(directory: string | undefined, { folder, reads = [], agent, byName = false, above = false }: OthersOptions): Promise<string[]> {
  const folders = [folder, ...reads].map(plainFolder);
  const bases = directory ? await projectFolders(directory) : [];
  for (let dir = bases.at(-1); above && dir !== undefined && path.dirname(dir) !== dir;) bases.push((dir = path.dirname(dir)));
  const out: string[] = [];
  const own = new Set<string>();
  for (const base of bases) {
    for (const below of new Set(folders)) {
      for (const name of (await fs.readdir(path.join(base, below)).catch(() => [])).sort()) {
        const note = name.startsWith(".") ? undefined : await readNote(path.join(base, below, name));
        if (note && !(agent in note.agents)) out.push(path.join(base, below, name));
        else if (note) own.add(name.toLowerCase());
      }
    }
  }
  if (!byName || out.length === 0) return out;
  for (const { names, note } of await findAll(directory!, folders)) if (!note) names.forEach((name) => own.add(name));
  return out.filter((dir) => !own.has(path.basename(dir).toLowerCase()));
}

/** A name for an agent that stays the same over restarts. */
export function agentId(wrapper: string, config: { agentCard?: { name?: string }; server?: { port?: number }; configDir?: string }): string {
  return `${wrapper} "${config.agentCard?.name ?? ""}" (port ${config.server?.port ?? "?"}, config ${sha256(config.configDir ?? "").slice(0, 8)})`;
}

type Placeable = Pick<PreparedWorkspace, "directory" | "skills"> & Partial<Pick<PreparedWorkspace, "includeProject" | "stateDir">>;

/**
 * Make the workspace have exactly the skills this agent needs, next to those of the project and of other agents. Returns
 * the folder of each skill by name: the project's own when it has the very same skill. Call it at every start, also without
 * skills and without a block: it removes what is no longer needed, and only reads a project that has nothing of this agent.
 *
 * Throws, and changes nothing, when the agent would find a different skill under the name of a configured one: of the project,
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

  let made: string[] = [];
  try {
    let target = mine[0]!;
    if (skills.length > 0) ({ target, made } = await openTarget(directory, options.folder));
    return await withLock(path.join(target, LOCK), async () => {
      const plan = skills.length > 0 ? await makePlan(prepared, options, target) : [];
      for (const dir of new Set([...mine, target])) {
        await dropUnneeded(dir, agent, new Set(dir === target ? plan.filter((p) => p.action !== "keep").map((p) => path.basename(p.dir).toLowerCase()) : []));
      }
      const placed = new Map<string, string>();
      for (const step of plan) {
        await carryOut(step, agent);
        placed.set(step.skill.name, step.dir);
      }
      await rememberPlace(prepared, options);
      return placed;
    });
  } catch (error) {
    // The folders made for this. Those that are not empty stay: another agent was faster.
    for (const dir of made) await fs.rmdir(dir).catch(() => {});
    if (isReadOnly(error)) {
      throw new Error(`the skills could not be written to "${options.folder}" in the workspace ${directory}, where this agent looks for them: ${(error as Error).message}`);
    }
    throw error;
  }
}

// ─── Looking ────────────────────────────────────────────────────────────────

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

/** Every skill below these folders of the project, also nested ones and those above the workspace. */
async function findAll(workspaceDir: string, folders: string[]): Promise<Found[]> {
  const out: Found[] = [];
  const walk = async (dir: string, folder: string, depth: number, around?: Note): Promise<void> => {
    const manifest = depth > 0 ? await fs.readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => undefined) : undefined;
    const note = around ?? (depth > 0 ? await readNote(dir) : undefined);
    // With a note it is ours to repair, also when somebody deleted its `SKILL.md`.
    if (manifest !== undefined || (note && !around)) {
      const name = path.basename(dir);
      let own = name;
      try { own = parseSkillFile(manifest ?? "", name, { fillIn: true }).name; } catch { /* the name of its folder has to do */ }
      out.push({ dir, names: [...new Set([name.toLowerCase(), own.toLowerCase()])], folder, note, ...(around ? { inner: true } : {}) });
    }
    if (depth >= MAX_DEPTH) return;
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.name.startsWith(".") && (entry.isDirectory() || entry.isSymbolicLink())) await walk(path.join(dir, entry.name), folder, depth + 1, note);
    }
  };
  for (const base of await projectFolders(workspaceDir)) {
    for (const folder of await realFolders(base, folders)) await walk(path.join(base, folder), folder, 0);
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
  note?: Note;
  apart?: true;
}

/** A skill next to the one that has its name. */
async function besideOther(skill: PreparedSkill, entries: SkillEntry[], dir: string, there: Found | undefined): Promise<Step> {
  const name = apartName(skill);
  if (!there?.note?.apart && (await fs.lstat(dir).then(() => true, () => false))) throw nameClash(name, dir);
  const renamed = entries.map((entry) => entry.path.includes("/") || !isManifest(entry.path)
    ? entry
    : { ...entry, content: Buffer.from(parseSkillFile(entry.content.toString("utf8"), skill.name).content({ trusted: true, as: name })) });
  return { skill, dir, action: "write", entries: renamed, note: there?.note, apart: true };
}

/** What to do for each skill. Throws when one cannot be used; nothing has been written then. */
async function makePlan(prepared: Placeable, options: PlaceOptions, target: string): Promise<Step[]> {
  // The old block copied over whatever was there.
  const strict = prepared.includeProject !== false;
  const root = await fs.realpath(prepared.directory!);
  const all = await findAll(prepared.directory!, [options.folder, ...(options.reads ?? []), ...(options.mayRead ?? [])]);
  const plan: Step[] = [];
  for (const skill of prepared.skills) {
    const entries = (await readFolder(skill.dir)).filter((entry) => !added(entry.path));
    let step: Step = { skill, dir: path.join(target, skill.name), action: "write", entries };
    const beside = path.join(target, apartName(skill));
    const there = all.find((found) => found.dir === beside);
    // Once it is there it stays, also when the name is free again: conversations know it by that name.
    let taken = options.apart === true && there?.note?.apart === true && options.agent in there.note.agents;
    for (const found of all.filter((f) => f.names.includes(skill.name.toLowerCase()))) {
      const here = path.dirname(found.dir) === target && path.basename(found.dir).toLowerCase() === skill.name.toLowerCase();
      if (found.inner && options.agent in found.note!.agents) continue;
      if (found.note) {
        const others = Object.entries(found.note.agents).filter(([agent]) => agent !== options.agent);
        // Without need nobody's skill is replaced. The same path is not the same skill: another machine, another container.
        const replaces = here && (!options.apart || skill.source.kind === "git") && others.every(([, source]) => sameOrigin(source, skill.source));
        if (others.length > 0 && (found.inner || (found.note.skill !== skill.hash && !replaces))) {
          if (!options.apart) throw agentClash(skill.name, found.dir, others.map(([agent]) => agent));
          taken = true;
        } else if (here) step = { ...step, dir: found.dir, note: found.note };
        continue;
      }
      const same = hashContent(await readFolder(found.dir).catch(() => [])) === skill.hash;
      if (!same && options.apart && options.mayRead?.includes(found.folder)) {
        taken = true;
        continue;
      }
      if (!same && strict) throw nameClash(skill.name, found.dir);
      if (!same) {
        // The copy an earlier version made, or what it copied over at every start.
        if (found.dir === path.join(root, options.formerly ?? options.folder, path.basename(found.dir))) step = { ...step, dir: found.dir, action: "overlay" };
        else log.warn(`the project has a different skill called "${skill.name}" (${found.dir}), and the agent may use that one`);
      } else if (here || (options.reads ?? []).includes(found.folder) || found.folder === options.folder) step = { ...step, dir: found.dir, action: "keep" };
    }
    if (taken) {
      plan.push(await besideOther(skill, entries, beside, there));
      continue;
    }
    // Something of that name without a SKILL.md.
    if (step.action === "write" && !step.note && (await fs.lstat(step.dir).then(() => true, () => false))) {
      if (strict) throw nameClash(skill.name, step.dir);
      step.action = "overlay";
    }
    plan.push(step);
  }
  return plan;
}

// ─── Writing ────────────────────────────────────────────────────────────────

async function carryOut({ skill, dir, action, entries, note, apart }: Step, agent: string): Promise<void> {
  if (action === "keep") {
    log.info(`the project already has the skill "${skill.name}"; its own copy is used`, { dir });
    return;
  }
  if (action === "overlay") {
    // There is no note, so nobody knows whose it was: the project's, an earlier version's, or that of another agent here.
    log.warn(`the workspace had a different skill called "${skill.name}"; the old "memory" block replaces its files with those of the config`, { dir });
    for (const entry of entries) {
      const file = path.join(dir, ...entry.path.split("/"));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, entry.content);
    }
    return;
  }
  const files = hashEntries(entries);
  const agents = { ...note?.agents, [agent]: skill.source };
  const next: Note = { comment: COMMENT, agents, files, skill: skill.hash, ...(apart ? { apart } : {}) };
  if (apart) log.info(`the name "${skill.name}" is taken in this workspace by a different skill, so this agent has its own as "${path.basename(dir)}"`);
  if (note?.skill === skill.hash && Object.keys(note.agents).some((other) => other !== agent) && (await isGoodFor(skill, dir, note))) {
    if (!(agent in note.agents)) await writeNote(dir, { ...note, agents });
    return;
  }
  if (note?.files === files && (await isIntact(dir, entries))) {
    if (JSON.stringify(note.agents) !== JSON.stringify(agents) || note.skill !== skill.hash) await writeNote(dir, next);
    return;
  }
  if (note?.files === files) log.warn(`the skill "${skill.name}" in the workspace was changed since the last start; restored it`);
  else if (note) log.info(`updated the skill "${skill.name}" in the workspace`, { agents: Object.keys(agents) });
  try {
    await replaceFolder(dir, [
      ...entries,
      { path: NOTE, content: Buffer.from(noteText(next)), executable: false },
      { path: IGNORE, content: Buffer.from("*\n"), executable: false },
    ]);
  } catch (error) {
    if (note && isBusy(error)) throw new Error(`the skill "${skill.name}" in the workspace cannot be updated while a program works in ${dir}. Start again when it is done.`);
    throw error;
  }
}

/**
 * Another agent has the very same skill there. Its files can be written differently (line ends, a frontmatter that was written
 * again), which is no reason to take them away from under it. But fields this agent must not have are not there.
 */
async function isGoodFor(skill: PreparedSkill, dir: string, note: Note): Promise<boolean> {
  try {
    const files = (await readFolder(dir)).filter((entry) => !added(entry.path));
    if (hashEntries(files) !== note.files) return false;
    const manifest = files.find((entry) => !entry.path.includes("/") && isManifest(entry.path));
    return skill.removedFields.length === 0 || parseSkillFile(manifest!.content.toString("utf8"), skill.name).restricted.length === 0;
  } catch {
    return false;
  }
}

async function dropUnneeded(target: string, agent: string, needed: Set<string>): Promise<void> {
  for (const name of await fs.readdir(target).catch(() => [])) {
    const dir = path.join(target, name);
    // Left by a server that died while it was writing, or in use then. Nobody else is writing now: we hold the lock.
    if (name.startsWith(TEMP_PREFIX)) await discard(dir);
    const note = await readNote(dir);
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
    await fs.writeFile(temp, noteText(note));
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
      const note = await readNote(path.join(target, name));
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
      await withLock(path.join(target, LOCK), () => dropUnneeded(target, options.agent, new Set()), 10_000);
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
