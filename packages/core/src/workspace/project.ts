/**
 * The project's own instruction files and skills. Most agents read them by themselves; this is for a wrapper whose agent
 * does not, or not in the way the wrapper runs it.
 *
 * @module workspace/project
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import { isInside, readFolder } from "./files.js";
import { isPlacedSkill, nameClash } from "./placement.js";
import { findSkillFolders, takeSkill } from "./prepare.js";
import type { PreparedSkill, PreparedWorkspace } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/**
 * The text of the project's instruction files that exist, in the given order. Read it when a session starts, not once: the
 * project changes while the server runs. A file that is really a link out of the workspace is not read.
 */
export async function readProjectInstructions(workspaceDir: string, files: string[]): Promise<Array<{ file: string; text: string }>> {
  const root = await fs.realpath(workspaceDir).catch(() => undefined);
  if (root === undefined) return [];
  const out: Array<{ file: string; text: string }> = [];
  const seen = new Set<string>();
  for (const file of files) {
    const real = await fs.realpath(path.join(root, file)).catch(() => undefined);
    // Projects often link one of these files to the other.
    if (real === undefined || seen.has(real)) continue;
    seen.add(real);
    if (!isInside(root, real)) {
      log.warn(`${file} in the workspace is a link to a place outside it, and is not read`);
      continue;
    }
    const text = await fs.readFile(real, "utf8").catch(() => "");
    if (text.trim()) out.push({ file, text: text.replace(/^\uFEFF/, "") });
  }
  return out;
}

/** Join instruction texts, leaving out what is empty. */
export function joinInstructions(...parts: Array<string | undefined>): string | undefined {
  const texts = parts.filter((part): part is string => !!part?.trim()).map((part) => part.trim());
  return texts.length > 0 ? texts.join("\n\n") : undefined;
}

/**
 * The skills the project has in `folders` (relative to the workspace), without those that a wrapper put there. Earlier
 * folders win when two have the same skill. A broken skill is the project's own business: it is reported and left out.
 */
export async function findProjectSkills(prepared: Pick<PreparedWorkspace, "directory" | "stateDir">, folders: string[]): Promise<PreparedSkill[]> {
  const out: PreparedSkill[] = [];
  if (!prepared.directory) return out;
  const root = await fs.realpath(prepared.directory).catch(() => undefined);
  if (root === undefined) return out;
  for (const folder of folders) {
    for (const dir of await findSkillFolders(path.join(root, folder)).catch(() => [])) {
      try {
        const real = await fs.realpath(dir);
        if (!isInside(root, real)) throw new Error("it is a link to a place outside the workspace");
        if (await isPlacedSkill(dir)) continue;
        const skill = await takeSkill(await readFolder(dir), path.basename(dir), { kind: "project", path: dir }, prepared.stateDir);
        if (!out.some((other) => other.name.toLowerCase() === skill.name.toLowerCase())) out.push(skill);
      } catch (error) {
        log.warn(`the project's skill "${dir}" is not used: ${(error as Error).message}`);
      }
    }
  }
  return out;
}

/**
 * The project's skills that go next to the configured ones. The same skill in both is used once. A different skill with
 * the same name is an error, because an agent would pick one of them and nobody would know which.
 */
export function besideConfigured(configured: PreparedSkill[], project: PreparedSkill[]): PreparedSkill[] {
  return project.filter((skill) => {
    const same = configured.find((other) => other.name.toLowerCase() === skill.name.toLowerCase());
    if (!same) return true;
    if (same.manifestHash !== skill.manifestHash) throw nameClash(skill.name, skill.source.path);
    return false;
  });
}
