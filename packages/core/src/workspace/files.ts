/**
 * The files of one skill, read from a folder or from a Git commit, and written out again.
 *
 * A skill comes from somewhere else, so reading is where the rules are applied: everything stays inside the skill's own
 * folder, links included, and there is a limit on number and size. Nothing in a skill is ever run here.
 *
 * @module workspace/files
 */

import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/** Larger than any published skill we looked at (the largest: 132 files, or 5.4 MiB). */
export const MAX_FILES = 1000;
export const MAX_BYTES = 32 * 1024 * 1024;

export interface SkillEntry {
  /** Path inside the skill folder, with forward slashes. */
  path: string;
  content: Buffer;
  executable: boolean;
}

/** Counts what is read and refuses to go over the limits. */
export class Budget {
  private files = 0;
  private bytes = 0;
  add(bytes: number): void {
    this.files += 1;
    this.bytes += bytes;
    if (this.files > MAX_FILES) throw new Error(`it has more than ${MAX_FILES} files`);
    if (this.bytes > MAX_BYTES) throw new Error(`it is larger than ${MAX_BYTES / 1024 / 1024} MiB`);
  }
}

/** Not part of a skill: version control, and files the operating system leaves behind. */
export function isIgnored(name: string): boolean {
  return name === ".git" || name === ".DS_Store" || name === "Thumbs.db";
}

/** Whether `child` is `parent` or inside it. Both absolute. */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

interface ReadOptions {
  /** Leave these paths out. */
  skip?: (relative: string) => boolean;
  /** Do not apply the limits: a folder the wrapper made itself, which can hold many skills. */
  unlimited?: boolean;
}

/** Read a skill folder completely. A link is followed only when it stays inside the folder. */
export async function readFolder(dir: string, { skip = () => false, unlimited = false }: ReadOptions = {}): Promise<SkillEntry[]> {
  const root = await fs.realpath(dir);
  const budget = new Budget();
  const out: SkillEntry[] = [];
  const walk = async (relative: string, ancestors: string[]): Promise<void> => {
    const here = path.join(root, relative);
    for (const entry of await fs.readdir(here, { withFileTypes: true })) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (isIgnored(entry.name) || skip(rel)) continue;
      const full = path.join(here, entry.name);
      const real = entry.isSymbolicLink() ? await fs.realpath(full).catch(() => undefined) : full;
      if (real === undefined) throw new Error(`"${rel}" is a link to something that does not exist`);
      if (entry.isSymbolicLink() && !isInside(root, real)) throw new Error(`"${rel}" is a link to a place outside the skill`);
      const stat = await fs.stat(real);
      if (stat.isDirectory()) {
        if (ancestors.includes(real)) throw new Error(`"${rel}" is a link to a folder it is in`);
        await walk(rel, [...ancestors, real]);
      } else if (stat.isFile()) {
        if (!unlimited) budget.add(stat.size);
        out.push({ path: rel, content: await fs.readFile(real), executable: (stat.mode & 0o111) !== 0 && process.platform !== "win32" });
      } else {
        throw new Error(`"${rel}" is neither a file nor a folder`);
      }
    }
  };
  await walk("", [root]);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** A hash over names and contents. The executable bit is left out: it does not survive every file system. */
export function hashEntries(entries: SkillEntry[]): string {
  const hash = createHash("sha256");
  for (const entry of entries) hash.update(`${entry.path}\0${entry.content.length}\0`).update(entry.content);
  return hash.digest("hex");
}

/** Write files into a new folder. */
export async function writeEntries(dir: string, entries: SkillEntry[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  for (const entry of entries) {
    const target = path.join(dir, ...entry.path.split("/"));
    if (!isInside(dir, target)) throw new Error(`"${entry.path}" would be written outside the skill`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, entry.content, { flag: "wx", mode: entry.executable ? 0o755 : 0o644 });
  }
}

/** A folder that is still being written. Hidden, so that no agent takes it for a skill. */
export const TEMP_PREFIX = ".a2a-wrapper-tmp-";

/** Replace `dir` as a whole: the files are complete in a sibling folder before they get the name. */
export async function replaceFolder(dir: string, entries: SkillEntry[]): Promise<void> {
  const temp = path.join(path.dirname(dir), TEMP_PREFIX + randomUUID());
  try {
    await writeEntries(temp, entries);
    await fs.rm(dir, { recursive: true, force: true });
    await rename(temp, dir);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

/** `fs.rename`, again for a moment when Windows still holds the folder (a virus scanner, an indexer). */
async function rename(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 20 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/**
 * Run `work` while holding a lock folder, so that several servers can share one directory. A lock that was not refreshed
 * for a minute was left behind by a process that died, and is taken over.
 */
export async function withLock<T>(lock: string, work: () => Promise<T>, timeoutMs = 120_000): Promise<T> {
  const STALE_MS = 60_000;
  await fs.mkdir(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  for (let refused = 0; ;) {
    try {
      await fs.mkdir(lock);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows answers EPERM for a moment while another process is removing the folder. Longer means: not allowed.
      if (code !== "EEXIST" && !(code === "EPERM" && process.platform === "win32" && ++refused < 20)) throw error;
      const age = await fs.stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > STALE_MS) {
        await fs.rm(lock, { recursive: true, force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error(`another process holds the lock ${lock}`);
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 100));
    }
  }
  const refresh = setInterval(() => void fs.utimes(lock, new Date(), new Date()).catch(() => {}), STALE_MS / 4);
  refresh.unref();
  try {
    return await work();
  } finally {
    clearInterval(refresh);
    await fs.rm(lock, { recursive: true, force: true });
  }
}
