/**
 * What a project's repository has, read from the list Git itself goes by: the file `index` in its `.git` folder.
 *
 * Git is not asked, and must not be. It would have to run in the project, whose files nobody has checked. There it takes
 * settings that name programs to run, also from a folder that only looks like a repository, and Windows starts a `git.exe` it
 * finds in that folder before the real one. Reading a list cannot start anything.
 *
 * The format: https://git-scm.com/docs/index-format
 *
 * @module workspace/git-index
 */

import { promises as fs } from "node:fs";
import path from "node:path";

/** A repository with a million files stays far below. */
const MAX_INDEX_BYTES = 256 * 1024 * 1024;
const MAX_PATH_BYTES = 16 * 1024;
/** All paths together. A few bytes can stand for a long path, when it begins like the one before. */
const MAX_ALL_PATHS_BYTES = 256 * 1024 * 1024;

const FILE = 0o10;
const LINK = 0o12;
const SUBMODULE = 0o16;
const FOLDER = 0o4;

/** As the file system compares names. */
export const nameKey = (name: string): string => {
  if (process.platform === "win32") return name.toLowerCase();
  // macOS may also give the letters of a name back in another form than Git has them.
  return process.platform === "darwin" ? name.normalize("NFC").toLowerCase() : name;
};

/**
 * The files below a folder that the project's repository has, relative to it: committed, or added for the next commit. Whether
 * they are on the disk is another question. None without a repository.
 */
export async function trackedBelow(folder: string): Promise<string[]> {
  const real = await fs.realpath(folder).catch(() => undefined);
  if (real === undefined) return [];
  for (let root = real; ; root = path.dirname(root)) {
    const gitDir = await gitDirOf(root);
    if (gitDir !== undefined) {
      const names = path.relative(root, real).split(path.sep).filter(Boolean);
      const inside = nameKey(names.map((name) => `${name}/`).join(""));
      return (await trackedFiles(gitDir, (file) => nameKey(file).startsWith(inside))).map((file) => file.split("/").slice(names.length).join("/"));
    }
    if (path.dirname(root) === root) return [];
  }
}

type Wanted = (file: string) => boolean;

/** The folder with the index, when this folder is the top of a repository. */
async function gitDirOf(root: string): Promise<string | undefined> {
  const dotGit = path.join(root, ".git");
  const stat = await fs.stat(dotGit).catch(() => undefined);
  if (stat?.isDirectory()) return (await fs.stat(path.join(dotGit, "HEAD")).catch(() => undefined))?.isFile() ? dotGit : undefined;
  if (!stat?.isFile() || stat.size > MAX_PATH_BYTES) return undefined;
  // A submodule or a linked worktree: a file that names the folder.
  const named = /^gitdir: (.+?)\r?\n?$/.exec(await fs.readFile(dotGit, "utf8").catch(() => ""))?.[1];
  if (named === undefined) return undefined;
  const dir = path.resolve(root, named);
  // Not on another computer: Windows would sign in there as the user of the server.
  const place = (folder: string) => path.parse(folder).root.toLowerCase();
  return dir.startsWith("\\\\") && place(dir) !== place(root) ? undefined : dir;
}

/** The wanted paths in the index. None when there is no index yet, or one that Git could not read either. */
async function trackedFiles(gitDir: string, wanted: Wanted): Promise<string[]> {
  const index = await readIndex(path.join(gitDir, "index"), wanted);
  if (!index) return [];
  if (index.base === undefined) return index.files;
  // A split index: the other part has most of the files. What was removed since then still counts until Git joins the parts.
  return [...index.files, ...((await readIndex(path.join(gitDir, `sharedindex.${index.base}`), wanted))?.files ?? [])];
}

interface Index {
  files: string[];
  /** The name of the other part of a split index. */
  base?: string;
}

async function readIndex(file: string, wanted: Wanted): Promise<Index | undefined> {
  const stat = await fs.stat(file).catch(() => undefined);
  if (!stat?.isFile() || stat.size > MAX_INDEX_BYTES) return undefined;
  const data = await fs.readFile(file).catch(() => undefined);
  // The index does not say which hash the repository uses. With the wrong one, the lengths in it do not fit.
  return data && (parseIndex(data, 20, wanted) ?? parseIndex(data, 32, wanted));
}

/** `hashBytes`: 20 for SHA-1, 32 for SHA-256. Nothing when it is not a complete index with such hashes. */
export function parseIndex(data: Buffer, hashBytes: number, wanted: Wanted = () => true): Index | undefined {
  try {
    const version = data.readUInt32BE(4);
    if (data.toString("latin1", 0, 4) !== "DIRC" || version < 2 || version > 4) return undefined;
    const files: string[] = [];
    let at = 12;
    let all = 0;
    let previous: Buffer = Buffer.alloc(0);
    for (let count = data.readUInt32BE(8); count > 0; count--) {
      const kind = data.readUInt32BE(at + 24) >>> 12;
      if (![FILE, LINK, SUBMODULE, FOLDER].includes(kind)) return undefined;
      const flags = data.readUInt16BE(at + 40 + hashBytes);
      let nameAt = at + 42 + hashBytes + (version >= 3 && (flags & 0x4000) !== 0 ? 2 : 0);
      // Version 4 has only what is different from the path before.
      let kept = 0;
      if (version === 4) {
        let byte = data.readUInt8(nameAt++);
        let dropped = byte & 127;
        while (byte & 128) {
          byte = data.readUInt8(nameAt++);
          dropped = (dropped + 1) * 128 + (byte & 127);
        }
        kept = previous.length - dropped;
      }
      const end = data.indexOf(0, nameAt);
      const length = kept + end - nameAt;
      if (kept < 0 || end < 0 || length > MAX_PATH_BYTES || (flags & 0xfff) !== Math.min(length, 0xfff)) return undefined;
      if ((all += length) > MAX_ALL_PATHS_BYTES) return undefined;
      const name = kept > 0 ? Buffer.concat([previous.subarray(0, kept), data.subarray(nameAt, end)]) : data.subarray(nameAt, end);
      previous = name;
      // No name: it only changes an entry of the other part. A folder: a sparse checkout, which has nothing of it on the disk.
      if (kind !== FOLDER && length > 0) {
        const file = name.toString("utf8");
        if (wanted(file)) files.push(file);
      }
      // Filled up with 1 to 8 zeros to a multiple of 8.
      at = version === 4 ? end + 1 : at + ((end - at + 8) & ~7);
    }
    let base: string | undefined;
    const end = data.length - hashBytes;
    for (; at < end; at += 8 + data.readUInt32BE(at + 4)) {
      if (data.toString("latin1", at, at + 4) === "link") base = data.toString("hex", at + 8, at + 8 + hashBytes);
    }
    if (at !== end) return undefined;
    return { files, ...(base !== undefined && /[1-9a-f]/.test(base) ? { base } : {}) };
  } catch {
    // It ends in the middle.
    return undefined;
  }
}
