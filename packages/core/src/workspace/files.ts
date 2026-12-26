/**
 * The files of one skill, read from a folder or from a Git commit, and written out again.
 *
 * A skill comes from somewhere else, so reading is where the rules are applied: everything stays inside the skill's own
 * folder, links included, and there is a limit on number and size. Nothing in a skill is ever run here.
 *
 * @module workspace/files
 */

import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";

/** Larger than any published skill we looked at (the largest: 132 files, or 5.4 MiB). */
export const MAX_FILES = 1000;
export const MAX_BYTES = 32 * 1024 * 1024;
/** Links can lead to the same folders again and again. */
const MAX_FOLDERS = 1000;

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

/** A file name as Windows and macOS compare it: without case, and without dots and spaces at the end. */
export const plainName = (name: string): string => name.toLowerCase().replace(/[. ]+$/, "");

/** Not part of a skill: version control, and files the operating system leaves behind. */
export function isIgnored(name: string): boolean {
  return [".git", "git~1", ".ds_store", "thumbs.db"].includes(plainName(name));
}

/** Whether `child` is `parent` or inside it. Both absolute. */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  // A name may start with two dots without leading out: Kubernetes mounts files that way.
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** What the releases before the `workspace` block copied of a skill, whatever else was next to it. */
const RELEASED = ["SKILL.md", "scripts", "references", "assets"];

/**
 * Read a skill folder completely. A link is followed only when it stays inside the folder.
 *
 * `asReleased`: only what earlier releases copied, and through every link, as they did. For the old `memory` block.
 */
export async function readFolder(dir: string, { asReleased = false }: { asReleased?: boolean } = {}): Promise<SkillEntry[]> {
  const root = await fs.realpath(dir);
  const budget = new Budget();
  const out: SkillEntry[] = [];
  let folders = 0;
  const walk = async (relative: string, ancestors: string[]): Promise<void> => {
    const here = path.join(root, relative);
    for (const entry of await fs.readdir(here, { withFileTypes: true })) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (isIgnored(entry.name) || (asReleased && relative === "" && !RELEASED.includes(entry.name))) continue;
      // The folders behind the links of a Kubernetes volume. The links themselves are read.
      if (relative === "" && entry.name.startsWith("..")) continue;
      const full = path.join(here, entry.name);
      const real = entry.isSymbolicLink() ? await fs.realpath(full).catch(() => undefined) : full;
      if (real === undefined) throw new Error(`"${rel}" is a link to something that does not exist`);
      if (entry.isSymbolicLink() && !asReleased && !isInside(root, real)) throw new Error(`"${rel}" is a link to a place outside the skill`);
      const stat = await fs.stat(real);
      if (stat.isDirectory()) {
        if (ancestors.includes(real)) throw new Error(`"${rel}" is a link to a folder it is in`);
        if (++folders > MAX_FOLDERS) throw new Error(`it has more than ${MAX_FOLDERS} folders`);
        await walk(rel, [...ancestors, real]);
      } else if (stat.isFile()) {
        budget.add(stat.size);
        out.push({ path: rel, content: await fs.readFile(real), executable: (stat.mode & 0o111) !== 0 && process.platform !== "win32" });
      } else {
        throw new Error(`"${rel}" is neither a file nor a folder`);
      }
    }
  };
  await walk("", [root]);
  return sortEntries(out);
}

export const sortEntries = <T extends { path: string }>(entries: T[]): T[] => entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

export function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/** A hash over names and contents. The executable bit is left out: it does not survive every file system. */
export function hashEntries(entries: SkillEntry[]): string {
  const hash = createHash("sha256");
  for (const entry of entries) hash.update(`${entry.path}\0${entry.content.length}\0`).update(entry.content);
  return hash.digest("hex");
}

/** A hash for each file, line ends aside. */
export const hashEach = (entries: SkillEntry[]): Record<string, string> => Object.fromEntries(entries.map((entry) => [entry.path, hashContent([{ ...entry, path: "" }])]));

/** The same for two copies of a skill that differ only in the line ends of their text files, as Git makes them on Windows. */
export function hashContent(entries: SkillEntry[]): string {
  return hashEntries(entries.map((entry) => entry.content.includes(0) || !entry.content.includes("\r\n")
    ? entry
    : { ...entry, content: Buffer.from(entry.content.toString("latin1").replace(/\r\n/g, "\n"), "latin1") }));
}

/** Write files into a new folder. */
async function writeEntries(dir: string, entries: SkillEntry[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  for (const entry of entries) {
    const target = path.join(dir, ...entry.path.split("/"));
    if (!isInside(dir, target)) throw new Error(`"${entry.path}" would be written outside the skill`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, entry.content, { flag: "wx", mode: entry.executable ? 0o755 : 0o644 });
  }
}

/** Whether the folder still has these files as they were written, and is {@link hasOnly} them. */
export async function isIntact(dir: string, entries: SkillEntry[]): Promise<boolean> {
  try {
    for (const entry of entries) {
      if (!(await fs.readFile(path.join(dir, ...entry.path.split("/")))).equals(entry.content)) return false;
    }
    return await hasOnly(dir, entries);
  } catch {
    return false;
  }
}

/**
 * Whether the folder has no other skill than in these files. More files are fine: a script leaves its cache next to itself,
 * maybe while another agent runs it. A further `SKILL.md` is not, because agents would take it for a skill.
 */
export async function hasOnly(dir: string, entries: SkillEntry[]): Promise<boolean> {
  const known = new Set(entries.map((entry) => entry.path));
  const files = await fs.readdir(dir, { recursive: true });
  return !files.some((file) => isManifest(file) && !known.has(file.replace(/\\/g, "/")));
}

/**
 * Read a file of the project. Only a normal one of up to `max` bytes: a repository can have a link to a device there, and an
 * agent can make a pipe. Reading one of them may never end.
 */
export async function readPlainFile(file: string, max = MAX_BYTES): Promise<Buffer> {
  const check = (stat: { isFile(): boolean; size: number }): void => { if (!stat.isFile() || stat.size > max) throw new Error(`${file} is not a file of up to ${max} bytes`); };
  // Before it is opened, which can already do something or wait. And after, because it may be another one by then.
  check(await fs.stat(file));
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    check(await handle.stat());
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** Whether a path names a `SKILL.md`, in any case. */
export const isManifest = (file: string): boolean => plainName(file.split(/[\\/]/).pop()!) === "skill.md";

/** A folder that is still being written, or on its way out. Hidden, so that no agent takes it for a skill. */
export const TEMP_PREFIX = ".a2a-wrapper-tmp-";

/**
 * Replace `dir` as a whole. The files are complete before they get the name, and the old folder keeps everything until then:
 * when it cannot be moved because a program works in it (Windows), nothing has happened.
 */
export async function replaceFolder(dir: string, entries: SkillEntry[]): Promise<void> {
  const fresh = path.join(path.dirname(dir), TEMP_PREFIX + randomUUID());
  try {
    await writeEntries(fresh, entries);
    const old = await setAside(dir);
    try {
      await rename(fresh, dir);
    } catch (error) {
      if (old) await rename(old, dir);
      throw error;
    }
    if (old) await discard(old);
  } finally {
    await discard(fresh);
  }
}

/** Take a folder away: all of it, or, when a program works in it, nothing of it (then this throws). */
export async function removeFolder(dir: string): Promise<void> {
  const old = await setAside(dir);
  if (old) await discard(old);
}

/** Give a folder a temporary name. Returns it, or nothing when there is no such folder. */
async function setAside(dir: string): Promise<string | undefined> {
  const aside = path.join(path.dirname(dir), TEMP_PREFIX + randomUUID());
  try {
    await rename(dir, aside);
    return aside;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Delete what has a temporary name. What cannot be deleted now is deleted at a later start. */
export async function discard(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/** `fs.rename`, again for a moment when Windows still holds the file or folder (another agent reads it, a virus scanner). */
export async function rename(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (attempt >= 60 || !isBusy(error)) throw error;
      // Never in step with somebody who reads it again and again.
      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 50));
    }
  }
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | undefined)?.code;
/** Windows says one of these when a program has the file or folder open. */
export const isBusy = (error: unknown): boolean => ["EPERM", "EACCES", "EBUSY"].includes(codeOf(error) ?? "");
/** The place cannot be written to. */
export const isReadOnly = (error: unknown): boolean => ["EROFS", "EACCES", "EPERM"].includes(codeOf(error) ?? "");

export class LockTimeoutError extends Error {}

const STALE_MS = 60_000;

/**
 * Run `work` while holding a lock folder, so that several servers can share one directory. A lock that was not refreshed
 * for a minute was left behind by a process that died, and is taken over.
 */
export async function withLock<T>(lock: string, work: () => Promise<T>, timeoutMs = 120_000): Promise<T> {
  // A place that is not there is an error of its own, not a lock of somebody.
  await fs.mkdir(path.dirname(lock), { recursive: true });
  // Says whose lock it is. A process that was asleep for longer than a minute may have lost it to another one.
  const owner = path.join(lock, randomUUID());
  const deadline = Date.now() + timeoutMs;
  for (let refused = 0; ;) {
    try {
      await fs.mkdir(lock);
      await fs.writeFile(path.join(lock, ".gitignore"), "*\n");
      await fs.writeFile(owner, "");
      break;
    } catch (error) {
      const code = codeOf(error);
      // Windows answers EPERM for a moment while another process is removing the folder. Longer means: not allowed.
      // Somebody took the folder around it away while we waited.
      if (code === "ENOENT") await fs.mkdir(path.dirname(lock), { recursive: true });
      if (code !== "EEXIST" && code !== "ENOENT" && !(code === "EPERM" && process.platform === "win32" && ++refused < 20)) throw error;
      if (Date.now() > deadline) throw new LockTimeoutError(`another process holds the lock ${lock}`);
      if (!(await isStale(lock)) || !(await takeOver(lock))) await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 100));
    }
  }
  const mine = () => fs.access(owner).then(() => true, () => false);
  const refresh = setInterval(() => void mine().then((yes) => (yes ? fs.utimes(lock, new Date(), new Date()) : undefined)).catch(() => {}), STALE_MS / 4);
  refresh.unref();
  try {
    return await work();
  } finally {
    clearInterval(refresh);
    if (await mine()) await fs.rm(lock, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

const isStale = (lock: string): Promise<boolean> => fs.stat(lock).then((s) => Date.now() - s.mtimeMs > STALE_MS, () => false);

/**
 * Remove a stale lock. One process at a time, and only after looking again: another one may have done it already, and the
 * lock that is there now is then a new one.
 */
async function takeOver(lock: string): Promise<boolean> {
  const guard = `${lock}.takeover`;
  try {
    await fs.mkdir(guard);
  } catch {
    // Left by a process that died in here.
    if (await isStale(guard)) await fs.rm(guard, { recursive: true, force: true }).catch(() => {});
    return false;
  }
  try {
    if (!(await isStale(lock))) return false;
    await fs.rm(lock, { recursive: true, force: true });
    return true;
  } finally {
    await fs.rmdir(guard).catch(() => {});
  }
}
