/**
 * The skills of the `workspace` block on OpenCode: into a folder of the project it reads, and a check that it did.
 *
 * The rest of the block needs no files: the instructions go to each session (see `provider.ts`), and OpenCode reads the project's
 * own instruction files and skills by itself.
 */

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  agentId,
  besideConfigured,
  confirmSkills,
  findProjectSkills,
  placeSkills,
  type LoadedSkill,
  type PreparedSkill,
  type PreparedWorkspace,
} from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { sleep } from "../utils/deferred.js";
import { logger } from "../utils/logger.js";
import type { OpenCodeBackend } from "./backend.js";

const log = logger.child("workspace");

/** 1.x and 2.x read it, and so do other agents that may share the folder. */
const SKILLS_FOLDER = ".agents/skills";
/** Where else OpenCode looks in a project. Of two skills with one name it uses one, and nobody would know which. */
const OTHER_FOLDERS = [".opencode/skill", ".opencode/skills", ".claude/skills"];

/** How long the server gets to read the skills. A 2.x server answers before it has read all of a folder it did not know. */
const SKILLS_READY_MS = 10_000;

/** A configured skill, and where it was put. No `dir` when the project has the same skill in another folder: OpenCode may use that. */
export interface PlacedSkill {
  skill: PreparedSkill;
  dir?: string;
}

/** Put the configured skills into the project, and take out what an earlier start put there for this agent. */
export async function placeWorkspaceSkills(prepared: PreparedWorkspace, config: AgentConfig): Promise<PlacedSkill[]> {
  const { directory, skills } = prepared;
  const present = directory !== undefined && (await stat(directory).then((s) => s.isDirectory(), () => false));
  if (!present) {
    if (skills.length === 0) return [];
    const problem = directory === undefined
      ? 'skills need a workspace folder: set "workspace.directory"'
      : `the workspace folder "${directory}" does not exist on this machine. Skills are copied into it, so a2a-opencode and the OpenCode server have to see the same folder`;
    if (prepared.includeProject) throw new Error(problem);
    // The deprecated `memory` block never stopped a start.
    log.warn(`the skills of "memory" are not used: ${problem}`);
    return [];
  }

  const project = skills.length > 0 ? await findProjectSkills(prepared, OTHER_FOLDERS) : [];
  const beside = besideConfigured(skills, project);
  const same = new Set(project.filter((skill) => !beside.includes(skill)).map((skill) => skill.name.toLowerCase()));
  const placed = await placeSkills(prepared, { folder: SKILLS_FOLDER, agent: agentId("a2a-opencode", config) });
  return skills.map((skill) => (same.has(skill.name.toLowerCase()) ? { skill } : { skill, dir: placed.get(skill.name)! }));
}

/** The config has no block, or not any more: then what an earlier start put into the project goes. A project without it is only read. */
export async function removePlacedSkills(config: AgentConfig): Promise<void> {
  await placeSkills({ directory: config.opencode?.projectDirectory || undefined, skills: [] }, { folder: SKILLS_FOLDER, agent: agentId("a2a-opencode", config) });
}

/** Ask the server whether it has the configured skills. Throws when it answers and one is missing. Calls no model. */
export async function confirmWorkspaceSkills(client: OpenCodeBackend, placed: PlacedSkill[], directory: string | undefined, readyMs = SKILLS_READY_MS): Promise<void> {
  if (placed.length === 0) return;
  if (!client.skillList) return confirmSkills(placed, { unavailable: "this OpenCode client does not list them" });
  const deadline = Date.now() + readyMs;
  let reload = client.skillReload !== undefined;
  for (;;) {
    let loaded: LoadedSkill[];
    let complete: boolean;
    try {
      const answer = await client.skillList(directory);
      loaded = await identify(answer.skills, placed);
      complete = answer.complete;
    } catch (e) {
      return confirmSkills(placed, { unavailable: (e as Error).message });
    }
    const last = Date.now() >= deadline;
    if (complete || last) {
      try {
        return confirmSkills(placed, { loaded });
      } catch (e) {
        if (last) throw withHint(e as Error, placed, loaded, directory);
      }
      // 1.x: the server had read the folder before the skills were there.
      if (reload) await client.skillReload!(directory);
      reload = false;
    }
    await sleep(200);
  }
}

/**
 * The server names the file it loaded a skill from. When that file is on this machine and is not what was put into the project, it
 * is another skill with the same name (for example one of the user running the server), and its path is reported. A file that is not
 * here comes from a server that sees the folder under another path (a container, another machine): then only the name counts.
 */
function identify(loaded: LoadedSkill[], placed: PlacedSkill[]): Promise<LoadedSkill[]> {
  const text = (file: string) => readFile(file, "utf8").catch(() => undefined);
  return Promise.all(loaded.map(async (found) => {
    const dir = placed.find(({ skill }) => skill.name === found.name)?.dir;
    if (dir === undefined || found.path === undefined) return found;
    const [theirs, ours] = await Promise.all([text(found.path), text(join(dir, "SKILL.md"))]);
    return theirs === undefined || theirs === ours ? { name: found.name } : found;
  }));
}

function withHint(error: Error, placed: PlacedSkill[], loaded: LoadedSkill[], directory: string | undefined): Error {
  if (placed.every(({ skill }) => loaded.some(({ name }) => name === skill.name))) return error;
  return new Error(
    `${error.message}. a2a-opencode put the skills into "${join(directory ?? "", SKILLS_FOLDER)}". ` +
      "The OpenCode server has to see that same folder, also when it runs in a container or on another machine, and must not have project skills turned off.",
  );
}
