/**
 * The wrapper's own folder, outside every workspace: fetched repositories and complete copies of skills.
 *
 * A copy lives under the hash of its content, so it is never changed while an agent uses it, two servers can share it, and
 * a restart finds it again.
 *
 * @module workspace/store
 */

import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { hashEntries, readFolder, replaceFolder, sha256, withLock, type SkillEntry } from "./files.js";
import type { PreparedSkill } from "./types.js";

/** `A2A_WRAPPER_HOME`, else `.a2a-wrapper` in the home folder of the user running the server. */
export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env["A2A_WRAPPER_HOME"] || path.join(homedir(), ".a2a-wrapper"));
}

/** Put files into `<state>/<kind>/<hash>/<name>` and return that folder. What is there already is checked, not trusted. */
export async function store(stateDir: string, kind: string, name: string, entries: SkillEntry[]): Promise<string> {
  const hash = hashEntries(entries);
  const parent = path.join(stateDir, kind, sha256(`${name}\0${hash}`).slice(0, 24));
  const dir = path.join(parent, name);
  const intact = async () => (await readFolder(dir, { unlimited: true }).then(hashEntries, () => "")) === hash;
  if (await intact()) return dir;
  await withLock(`${parent}.lock`, async () => {
    if (await intact()) return;
    await fs.mkdir(parent, { recursive: true });
    await replaceFolder(dir, entries);
  });
  return dir;
}

/**
 * One folder with several skills in it, for an agent that takes a folder and not a list: `skills/<name>/...`, plus files of
 * the wrapper's own such as a manifest. Returns the folder.
 */
export async function assembleSkills(stateDir: string, name: string, skills: PreparedSkill[], files: Record<string, string> = {}): Promise<string> {
  const entries: SkillEntry[] = Object.entries(files).map(([file, content]) => ({ path: file, content: Buffer.from(content), executable: false }));
  for (const skill of skills) {
    for (const entry of await readFolder(skill.dir)) entries.push({ ...entry, path: `skills/${skill.name}/${entry.path}` });
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return store(stateDir, "sets", name, entries);
}
