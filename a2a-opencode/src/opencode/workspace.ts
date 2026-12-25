/**
 * The skills of the `workspace` block on OpenCode: into a folder of the project it reads, and a check that it did.
 *
 * The rest of the block needs no files: the instructions go to each session (see `provider.ts`), and OpenCode reads the project's
 * own instruction files and skills by itself.
 */

import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import {
  WELL_KNOWN_PATHS,
  agentId,
  confirmSkills,
  nameInWorkspace,
  placeSkills,
  skillsOfOthers,
  type LoadedSkill,
  type PlaceOptions,
  type PreparedSkill,
  type PreparedWorkspace,
} from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { sleep } from "../utils/deferred.js";
import { logger } from "../utils/logger.js";
import type { OpenCodeBackend, ServerSkill } from "./backend.js";

const log = logger.child("workspace");

/** 1.x and 2.x read it, and so do other agents that may share the folder. */
const SKILLS_FOLDER = ".agents/skills";
/** Where else OpenCode looks in a project. Of two skills with one name it uses one, and nobody would know which. */
const OTHER_FOLDERS = [".opencode/skill", ".opencode/skills", ".claude/skills"];

/** How long the server gets to read the skills. A 2.x server answers before it has read all of a folder it did not know. */
const SKILLS_READY_MS = 10_000;

/** A configured skill, and the folder in the project that has it: the project's own when it has the same skill. */
export interface PlacedSkill {
  skill: PreparedSkill;
  dir: string;
}

/** What a start did to the project. */
export interface Placement {
  skills: PlacedSkill[];
  /** Names of the skills it took out. */
  removed: string[];
  /** Whether a skill the server does not have stops the start. Not with the deprecated `memory` block. */
  strict: boolean;
}

/** Where the releases before the `workspace` block copied what is in `memory`: it depended on the name of the model. */
export function formerPaths(model = ""): { instructionsPath: string; skillsBaseDir: string } {
  if (/\bclaude\b/i.test(model)) return WELL_KNOWN_PATHS.claude;
  if (/\bcodex\b/i.test(model)) return WELL_KNOWN_PATHS.codex;
  return WELL_KNOWN_PATHS.opencode;
}

const placeOptions = (config: AgentConfig): PlaceOptions => ({
  folder: SKILLS_FOLDER,
  agent: agentId("a2a-opencode", config),
  reads: OTHER_FOLDERS,
  formerly: formerPaths(config.opencode?.model).skillsBaseDir,
  apart: true,
});

/**
 * The names of the skills that are in the project only for other agents, at this moment. A session is told to leave them out. It
 * can only leave out a name, so one that this agent or the project uses as well is not among them. A 2.x server also reads the
 * folders above the project.
 */
export const othersSkills = async (directory: string | undefined, config: AgentConfig): Promise<string[]> =>
  [...new Set((await skillsOfOthers(directory, { ...placeOptions(config), byName: true, above: true })).flatMap(({ names }) => names))];

/** Put the configured skills into the project, and take out what an earlier start put there for this agent. */
export async function placeWorkspaceSkills(prepared: PreparedWorkspace, config: AgentConfig): Promise<Placement> {
  const { directory, includeProject: strict } = prepared;
  let { skills } = prepared;
  const present = directory !== undefined && (await stat(directory).then((s) => s.isDirectory(), () => false));
  if (!present && skills.length > 0) {
    const problem = directory === undefined
      ? 'skills need a workspace folder: set "workspace.directory"'
      : `the workspace folder "${directory}" does not exist on this machine. Skills are copied into it, so a2a-opencode and the OpenCode server have to see the same folder`;
    if (strict) throw new Error(problem);
    // The deprecated `memory` block never stopped a start.
    log.warn(`the skills of "memory" are not used: ${problem}`);
    skills = [];
  }
  const before = await skillFolders(directory);
  const placed = await placeSkills({ ...prepared, skills }, placeOptions(config));
  const after = await skillFolders(directory);
  return { skills: skills.filter(({ name }) => placed.has(name)).map((skill) => ({ skill, dir: placed.get(skill.name)! })), removed: before.filter((name) => !after.includes(name)), strict };
}

/** The config has no block, or not any more: then what an earlier start put into the project goes. A project without it is only read. */
export async function removePlacedSkills(config: AgentConfig): Promise<Placement> {
  const directory = config.opencode?.projectDirectory || undefined;
  const before = await skillFolders(directory);
  await placeSkills({ directory, skills: [] }, placeOptions(config));
  const after = await skillFolders(directory);
  return { skills: [], removed: before.filter((name) => !after.includes(name)), strict: false };
}

const skillFolders = (directory: string | undefined): Promise<string[]> =>
  directory === undefined ? Promise.resolve([]) : readdir(join(directory, SKILLS_FOLDER)).catch(() => []);

/**
 * Ask the server whether it has the configured skills, as they are now. Throws when it answers and one is missing. Calls no
 * model. When nothing was configured or taken out, the server is not asked.
 */
export async function confirmWorkspaceSkills(
  client: OpenCodeBackend,
  placement: Placement,
  directory: string | undefined,
  { readyMs = SKILLS_READY_MS, hidden = [] }: { readyMs?: number; hidden?: string[] } = {},
): Promise<void> {
  const { skills, removed, strict } = placement;
  // Only a 1.x server can still have a skill that was taken out: a 2.x server watches the folder.
  if (skills.length === 0 && (removed.length === 0 || !client.skillReload)) return;
  // A 2.x server names a skill after its folder, and a project's folder can be called something else.
  const expected = skills.map(({ skill, dir }) => ({ skill, dir, name: client.kind === "v2" ? basename(dir) : nameInWorkspace(skill, dir) }));
  if (!client.skillList) return confirmSkills(expected, { unavailable: "this OpenCode client does not list them" });
  let deadline = Date.now() + readyMs;
  let checkText = client.skillReload !== undefined;
  for (;;) {
    let answer: { skills: ServerSkill[]; complete: boolean };
    try {
      answer = await client.skillList(directory);
    } catch (e) {
      return confirmSkills(expected, { unavailable: (e as Error).message });
    }
    if (checkText) {
      checkText = false;
      const outdated = await hasOutdated(answer.skills, skills);
      if (outdated || (await hasGone(answer.skills, removed, directory))) {
        try {
          await client.skillReload!(directory);
        } catch (e) {
          if (outdated && strict) throw e;
          log.warn(`the OpenCode server goes on with the skills it read earlier: ${(e as Error).message}`);
          deadline = 0; // Waiting would not change its list.
        }
        continue;
      }
    }
    if (expected.length === 0) return;
    const last = Date.now() >= deadline;
    if (answer.complete || last) {
      // The server lists them all, also those the sessions of this agent will not have.
      const loaded = (await identify(answer.skills, expected)).filter(({ name }) => !hidden.includes(name));
      try {
        return confirmSkills(expected, { loaded }, { strict: strict || !last });
      } catch (e) {
        if (last) throw withHint(e as Error, expected, loaded);
      }
    }
    await sleep(200);
  }
}

type Expected = PlacedSkill & { name: string };

const readText = (file: string): Promise<string | undefined> => readFile(file, "utf8").catch(() => undefined);

/** Does the server lack a configured skill, or have it with a text from before? */
async function hasOutdated(loaded: ServerSkill[], skills: PlacedSkill[]): Promise<boolean> {
  const plain = (text: string) => text.replace(/\r\n/g, "\n").trim();
  for (const { skill, dir } of skills) {
    const theirs = loaded.find(({ name }) => name === nameInWorkspace(skill, dir));
    if (!theirs) return true;
    if (theirs.description !== undefined && plain(theirs.description) !== plain(skill.description)) return true;
    const file = await readText(join(dir, "SKILL.md"));
    // The server's `content` is what comes after the frontmatter.
    const body = file?.slice(file.indexOf("\n---", file.indexOf("---") + 3) + 4);
    if (theirs.content !== undefined && body !== undefined && plain(theirs.content) !== plain(body)) return true;
  }
  return false;
}

/** Does the server still offer a skill of this folder whose file is gone, removed at this start or at an earlier one? */
async function hasGone(loaded: ServerSkill[], removed: string[], directory: string | undefined): Promise<boolean> {
  const roots = directory === undefined ? [] : [directory, await realpath(directory).catch(() => directory)];
  for (const { name, path } of loaded) {
    // Built-in skills have no path. In a container the server has other paths than we do: then the name tells.
    if (path === undefined || !isAbsolute(path)) continue;
    const ours = removed.includes(name) || roots.some((root) => isInside(root, path));
    if (ours && (await readText(path)) === undefined) return true;
  }
  return false;
}

function isInside(parent: string, child: string): boolean {
  const way = relative(parent, child);
  return way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way);
}

/**
 * The server names the file it loaded a skill from. When that file is on this machine and is not the one in the project, it is
 * another skill with the same name (for example one of the user running the server), and its path is reported. A file that is not
 * here comes from a server that sees the folder under another path (a container, another machine): then only the name counts.
 */
function identify(loaded: LoadedSkill[], expected: Expected[]): Promise<LoadedSkill[]> {
  return Promise.all(loaded.map(async ({ name, path }) => {
    const dir = expected.find((e) => e.name === name)?.dir;
    if (dir === undefined || path === undefined) return { name, path };
    const [theirs, ours] = await Promise.all([readText(path), readText(join(dir, "SKILL.md"))]);
    return theirs === undefined || theirs === ours ? { name } : { name, path };
  }));
}

function withHint(error: Error, expected: Expected[], loaded: LoadedSkill[]): Error {
  const missing = expected.filter(({ name }) => !loaded.some((found) => found.name === name));
  if (missing.length === 0) return error;
  return new Error(
    `${error.message}. The files are in ${missing.map(({ dir }) => `"${dir}"`).join(" and ")}. ` +
      "The OpenCode server has to see that same folder, also when it runs in a container or on another machine, and must not have project skills turned off.",
  );
}
