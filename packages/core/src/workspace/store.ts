/**
 * The wrapper's own folder, outside every workspace: fetched repositories and complete copies of skills.
 *
 * A copy lives under the hash of its content, so it is never changed while an agent uses it, two servers can share it, and
 * a restart finds it again.
 *
 * @module workspace/store
 */

import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { hashEntries, isBusy, isIntact, isReadOnly, readFolder, replaceFolder, sha256, sortEntries, withLock, type SkillEntry } from "./files.js";
import type { PreparedSkill } from "./types.js";

/** `A2A_WRAPPER_HOME`, else `.a2a-wrapper` in the home folder of the user running the server. */
export function defaultStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env["A2A_WRAPPER_HOME"] || path.join(homedir(), ".a2a-wrapper"));
}

/** For a server whose own folder is read-only: a container with the skills in its image. Private to this process. */
let temporary: Promise<string> | undefined;

/** Put files into `<state>/<kind>/<hash>/<name>` and return that folder. What is there already is checked, not trusted. */
export async function store(stateDir: string, kind: string, name: string, entries: SkillEntry[]): Promise<string> {
  const key = sha256(`${name}\0${hashEntries(entries)}`).slice(0, 24);
  // The next number when a copy was damaged and cannot be repaired, because a program works in it.
  for (let n = 1; ; n++) {
    const parent = path.join(stateDir, kind, n === 1 ? key : `${key}-${n}`);
    const dir = path.join(parent, name);
    if (await isIntact(dir, entries)) return dir;
    try {
      await withLock(`${parent}.lock`, async () => {
        if (await isIntact(dir, entries)) return;
        await fs.mkdir(parent, { recursive: true });
        await replaceFolder(dir, entries);
      });
      return dir;
    } catch (error) {
      const present = await fs.access(dir).then(() => true, () => false);
      if (present && isBusy(error) && n < 5) continue;
      if (!isReadOnly(error)) throw error;
      const fallback = await (temporary ??= fs.mkdtemp(path.join(tmpdir(), "a2a-wrapper-"))).catch((problem: Error) => {
        temporary = undefined;
        throw new Error(`skills need a folder that can be written: ${stateDir} cannot, and neither can the folder for temporary files (${problem.message}). Set A2A_WRAPPER_HOME to one that can`);
      });
      if (stateDir === fallback) throw error;
      return store(fallback, kind, name, entries);
    }
  }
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
  return store(stateDir, "sets", name, sortEntries(entries));
}
