/**
 * The project's own instruction files and skills. Most agents read them by themselves; this is for a wrapper whose agent
 * does not, or not in the way the wrapper runs it.
 *
 * The project is the Git repository the workspace is in, so a workspace that is a folder inside of one has the files of the
 * folders above it too, as agents see it.
 *
 * @module workspace/project
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import { isInside, readFolder, readPlainFile } from "./files.js";
import { isPlacedSkill, isSameSkill, nameClash, noteReader } from "./placement.js";
import { findSkillFolders, reportRemoved, takeSkill } from "./prepare.js";
import type { PreparedSkill, PreparedWorkspace } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/** All skills of a project together. The wrapper makes copies of them, and links can lead to the same files again and again. */
const MAX_PROJECT_BYTES = 256 * 1024 * 1024;

/** The project is read again and again. What is wrong with it is said once. */
const said = new Set<string>();
export function once(key: string, say: () => void): void {
  if (said.has(key)) return;
  said.add(key);
  say();
}

/** The workspace and the folders above it up to the root of its Git repository. The workspace first; alone when there is none. */
export async function projectFolders(workspaceDir: string): Promise<string[]> {
  const start = await fs.realpath(workspaceDir).catch(() => undefined);
  if (start === undefined) return [];
  const folders: string[] = [];
  for (let dir = start; ; dir = path.dirname(dir)) {
    folders.push(dir);
    if (await fs.access(path.join(dir, ".git")).then(() => true, () => false)) return folders;
    if (path.dirname(dir) === dir) return [start];
  }
}

export interface ProjectInstructions {
  /** The file, relative to the workspace. */
  file: string;
  text: string;
}

/**
 * The text of the project's instruction files that exist: from the root of the repository down to the workspace, and in each
 * folder in the given order. Read it when a session starts, not once: the project changes while the server runs. A file that
 * is really a link out of the project is not read.
 */
export async function readProjectInstructions(workspaceDir: string, files: string[]): Promise<ProjectInstructions[]> {
  const folders = await projectFolders(workspaceDir);
  const root = folders.at(-1);
  const out: ProjectInstructions[] = [];
  const seen = new Set<string>();
  for (const folder of folders.reverse()) {
    for (const file of files) {
      const full = path.join(folder, file);
      const real = await fs.realpath(full).catch(() => undefined);
      // Projects often link one of these files to the other.
      if (real === undefined || seen.has(real)) continue;
      seen.add(real);
      if (!isInside(root!, real)) {
        once(full, () => log.warn(`${full} is a link to a place outside the project, and is not read`));
        continue;
      }
      const text = await readPlainFile(real).then((data) => data.toString("utf8"), () => "");
      if (text.trim()) out.push({ file: path.relative(folders.at(-1)!, full).replace(/\\/g, "/"), text: text.replace(/^\uFEFF/, "") });
    }
  }
  return out;
}

/** Join instruction texts, leaving out what is empty. */
export function joinInstructions(...parts: Array<string | undefined>): string | undefined {
  const texts = parts.filter((part): part is string => !!part?.trim()).map((part) => part.trim());
  return texts.length > 0 ? texts.join("\n\n") : undefined;
}

/**
 * The skills the project has in `folders` (relative to the workspace and to the folders above it), without those that a
 * wrapper put there. When two have the same name, the one closer to the workspace counts, then the one in the earlier folder.
 * A skill that cannot be read is the project's own business: it is reported and left out.
 */
export async function findProjectSkills(prepared: Pick<PreparedWorkspace, "directory" | "stateDir">, folders: string[]): Promise<PreparedSkill[]> {
  const out: PreparedSkill[] = [];
  let left = MAX_PROJECT_BYTES;
  const bases = prepared.directory ? await projectFolders(prepared.directory) : [];
  const notes = noteReader();
  for (const base of bases) {
    for (const folder of folders) {
      for (const dir of await findSkillFolders(path.join(base, folder)).catch(() => [])) {
        try {
          if (!isInside(bases.at(-1)!, await fs.realpath(dir))) throw new Error("it is a link to a place outside the project");
          if (await isPlacedSkill(dir, notes)) continue;
          const entries = await readFolder(dir);
          left -= entries.reduce((sum, entry) => sum + entry.content.length, 0);
          if (left < 0) {
            once(`${base}\0size`, () => log.warn(`the skills of the project are larger than ${MAX_PROJECT_BYTES / 1024 / 1024} MiB together: those from "${dir}" on are left out`));
            return out;
          }
          const skill = await takeSkill(entries, path.basename(dir), { kind: "project", path: dir }, prepared.stateDir);
          if (out.some((other) => other.name.toLowerCase() === skill.name.toLowerCase())) continue;
          once(`${dir}\0${skill.hash}`, () => reportRemoved(skill));
          out.push(skill);
        } catch (error) {
          const problem = (error as Error).message;
          once(`${dir}\0${problem}`, () => log.warn(`the wrapper cannot read the project's skill "${dir}": ${problem}`));
        }
      }
    }
  }
  return out;
}

/**
 * The project's skills that go next to the configured ones. The same skill in both is used once. A different skill with
 * the same name is an error, because an agent would pick one of them and nobody would know which.
 */
export async function besideConfigured(configured: PreparedSkill[], project: PreparedSkill[]): Promise<PreparedSkill[]> {
  const out: PreparedSkill[] = [];
  for (const skill of project) {
    const ours = configured.find((other) => other.name.toLowerCase() === skill.name.toLowerCase());
    if (!ours) out.push(skill);
    else if (!(await isSameSkill(ours, skill.source.path))) throw nameClash(skill.name, skill.source.path);
  }
  return out;
}
