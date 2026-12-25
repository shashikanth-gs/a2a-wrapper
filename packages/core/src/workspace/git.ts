/**
 * Skills from a Git repository.
 *
 * Only `git fetch` talks to the network. Files are read straight from the commit (`ls-tree`, `cat-file`), never checked
 * out: no hook, filter or submodule of the repository gets to run, and sizes are known before anything is read.
 *
 * Fetched commits stay in the cache, so a start without a network uses the last known one.
 *
 * @module workspace/git
 */

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import { Budget, isIgnored, sha256, withLock, type SkillEntry } from "./files.js";
import type { GitSkillSource } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

const FETCH_TIMEOUT_MS = 120_000;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The URL without a user name, password or token in it: for logs, errors and files. */
export function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, (_match, scheme: string) => scheme);
}

/** Refuse what is not a plain repository address. Git itself has transports that run a command (`ext::`). */
export function assertRepositoryUrl(url: string): void {
  const ok = /^(?:https|ssh|file):\/\/[^\s]+$/i.test(url) || /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s:][^\s]*$/.test(url);
  if (!ok) throw new Error(`"${withoutCredentials(url)}" is not a repository URL: use https://..., ssh://... or git@host:owner/repo`);
}

/** Refuse a `ref` that Git would read as an option or as a refspec. */
export function assertRef(ref: string): void {
  if (!/^[A-Za-z0-9_][^\s~^:?*[\\\u0000-\u001f\u007f]*$/.test(ref) || ref.includes("..") || ref.includes("@{")) {
    throw new Error(`"${ref}" is not a commit, tag or branch name`);
  }
}

interface GitResult { code: number | null; stdout: Buffer; stderr: string }

function git(args: string[], options: { cwd: string; input?: string; timeoutMs?: number }): Promise<GitResult> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Set when the server is started from a Git hook: they would point every command at that repository.
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", "GIT_NAMESPACE"]) delete env[name];
  Object.assign(env, {
    GIT_ALLOW_PROTOCOL: "https:ssh:file",
    // Nobody is there to answer a prompt: fail instead of waiting.
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    GIT_SSH_COMMAND: process.env["GIT_SSH_COMMAND"] ?? "ssh -o BatchMode=yes",
    LC_ALL: "C",
  });
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd: options.cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = options.timeoutMs ? setTimeout(() => {
      child.kill();
      reject(new Error(`git did not finish within ${options.timeoutMs! / 1000} seconds`));
    }, options.timeoutMs) : undefined;
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === "ENOENT" ? new Error("git is not installed, and skills from a Git repository need it") : error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString("utf8") });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}

async function run(args: string[], cwd: string, input?: string): Promise<Buffer> {
  const result = await git(args, { cwd, input });
  if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** A commit in the cache. */
export interface CachedCommit {
  /** The bare repository in the cache that has it. */
  repository: string;
  commit: string;
}

/**
 * Get the commit a source names into the cache. A commit id that is already there needs no network. Everything else is
 * looked up; when that fails and an earlier start fetched the same ref, that commit is used with a warning.
 */
export async function fetchCommit(source: Pick<GitSkillSource, "git" | "ref">, stateDir: string): Promise<CachedCommit> {
  const { git: url, ref } = source;
  assertRepositoryUrl(url);
  if (ref !== undefined) assertRef(ref);
  const shown = withoutCredentials(url);
  const label = ref === undefined ? `the default branch of ${shown}` : `"${ref}" of ${shown}`;
  const repository = path.join(stateDir, "git", sha256(shown).slice(0, 20));

  return withLock(`${repository}.lock`, async () => {
    if (!(await exists(path.join(repository, "HEAD")))) {
      await fs.mkdir(repository, { recursive: true });
      await run(["init", "--bare", "--quiet"], repository);
    }
    const has = async (commit: string) => (await git(["cat-file", "-e", `${commit}^{commit}`], { cwd: repository })).code === 0;
    if (ref !== undefined && COMMIT.test(ref) && (await has(ref))) return { repository, commit: ref };

    // Remembers what each ref was, for a start without a network. Kept as Git refs, so the commits are not pruned either.
    const remembered = `refs/a2a/${sha256(ref ?? "").slice(0, 20)}`;
    let problem: string;
    try {
      const fetched = await git(["fetch", "--quiet", "--depth", "1", "--no-tags", "--no-recurse-submodules", "--end-of-options", url, ref ?? "HEAD"],
        { cwd: repository, timeoutMs: FETCH_TIMEOUT_MS });
      if (fetched.code === 0) {
        const commit = (await run(["rev-parse", "--verify", "FETCH_HEAD^{commit}"], repository)).toString("utf8").trim();
        await run(["update-ref", remembered, commit], repository);
        return { repository, commit };
      }
      problem = fetched.stderr.trim().split("\n").filter(Boolean).slice(0, 3).join(" ").replaceAll(url, shown);
      if (/couldn't find remote ref|not our ref|no such remote ref/i.test(problem)) {
        // The repository answered: the ref is wrong or gone. An older copy would hide that.
        const hint = ref !== undefined && /^[0-9a-f]{7,39}$/.test(ref) ? " A commit has to be given in full (40 characters)." : "";
        throw new RefNotFoundError(`${label} does not exist.${hint}`);
      }
    } catch (error) {
      if (error instanceof RefNotFoundError) throw error;
      problem = (error as Error).message.replaceAll(url, shown);
    }

    const earlier = await git(["rev-parse", "--verify", "--quiet", `${remembered}^{commit}`], { cwd: repository });
    if (earlier.code === 0) {
      const commit = earlier.stdout.toString("utf8").trim();
      log.warn(`could not fetch ${label}; using the copy from an earlier start`, { commit, problem });
      return { repository, commit };
    }
    throw new Error(`could not fetch ${label}: ${problem}`);
    // Longer than a fetch may take: another server may be fetching the same repository.
  }, FETCH_TIMEOUT_MS + 60_000);
}

class RefNotFoundError extends Error {}

const exists = (file: string): Promise<boolean> => fs.access(file).then(() => true, () => false);

interface TreeEntry { mode: string; object: string; size: number; path: string }

/** A commit's files. Paths have forward slashes and no leading one. */
export class CommitTree {
  private constructor(private readonly repository: string, private readonly entries: Map<string, TreeEntry>) {}

  static async open({ repository, commit }: CachedCommit): Promise<CommitTree> {
    const listing = (await run(["ls-tree", "-r", "-l", "-z", "--full-tree", commit], repository)).toString("utf8");
    const entries = new Map<string, TreeEntry>();
    for (const line of listing.split("\0")) {
      const match = /^(\d+) \w+ ([0-9a-f]+) +(\d+|-)\t([\s\S]+)$/.exec(line);
      if (match) entries.set(match[4], { mode: match[1], object: match[2], size: match[3] === "-" ? 0 : Number(match[3]), path: match[4] });
    }
    return new CommitTree(repository, entries);
  }

  /** Whether `folder` ("" is the repository itself) has a `SKILL.md`. */
  isSkill(folder: string): boolean {
    return this.entries.has(folder ? `${folder}/SKILL.md` : "SKILL.md");
  }

  /** The folders directly inside `folder` that are skills. */
  skillsIn(folder: string): string[] {
    const prefix = folder ? `${folder}/` : "";
    const found = new Set<string>();
    for (const file of this.entries.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length).split("/");
      if (rest.length === 2 && rest[1] === "SKILL.md") found.add(prefix + rest[0]);
    }
    return [...found].sort();
  }

  /** Read one skill completely. */
  async read(folder: string): Promise<SkillEntry[]> {
    const prefix = folder ? `${folder}/` : "";
    const budget = new Budget();
    const files: Array<{ path: string; entry: TreeEntry }> = [];
    for (const entry of this.entries.values()) {
      if (!entry.path.startsWith(prefix)) continue;
      const relative = entry.path.slice(prefix.length);
      const segments = relative.split("/");
      if (segments.some(isIgnored)) continue;
      // Git allows names a file system would read differently (a backslash on Windows, "..").
      if (segments.some((s) => s === "" || s === "." || s === ".." || /[\\\u0000-\u001f]/.test(s) || (process.platform === "win32" && /[<>:"|?*]/.test(s)))) {
        throw new Error(`"${relative}" is not a usable file name`);
      }
      if (entry.mode === "160000") throw new Error(`"${relative}" is a submodule`);
      if (entry.mode === "120000") {
        for (const linked of await this.follow(entry, prefix, relative)) {
          budget.add(linked.entry.size);
          files.push(linked);
        }
        continue;
      }
      budget.add(entry.size);
      files.push({ path: relative, entry });
    }
    const contents = await this.blobs(files.map((f) => f.entry.object));
    return files
      .map(({ path: relative, entry }, i) => ({ path: relative, content: contents[i], executable: entry.mode === "100755" }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  /** The files a link stands for: a file or a folder inside the same skill. */
  private async follow(link: TreeEntry, prefix: string, relative: string): Promise<Array<{ path: string; entry: TreeEntry }>> {
    const [content] = await this.blobs([link.object]);
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(link.path), content.toString("utf8")));
    if (path.posix.isAbsolute(content.toString("utf8")) || !`${target}/`.startsWith(prefix) || target.startsWith("..")) {
      throw new Error(`"${relative}" is a link to a place outside the skill`);
    }
    const file = this.entries.get(target);
    const found = file
      ? [{ path: relative, entry: file }]
      : [...this.entries.values()].filter((e) => e.path.startsWith(`${target}/`)).map((entry) => ({ path: relative + entry.path.slice(target.length), entry }));
    if (found.length === 0) throw new Error(`"${relative}" is a link to something that does not exist`);
    if (`${relative}/`.startsWith(`${target.slice(prefix.length)}/`)) throw new Error(`"${relative}" is a link to a folder it is in`);
    if (found.some((f) => f.entry.mode === "120000" || f.entry.mode === "160000")) throw new Error(`"${relative}" is a link to another link`);
    return found;
  }

  private async blobs(objects: string[]): Promise<Buffer[]> {
    if (objects.length === 0) return [];
    const out = await run(["cat-file", "--batch"], this.repository, objects.join("\n") + "\n");
    const contents: Buffer[] = [];
    let at = 0;
    for (const object of objects) {
      const end = out.indexOf(0x0a, at);
      const [, type, size] = out.subarray(at, end).toString("utf8").split(" ");
      if (type !== "blob") throw new Error(`git has no file ${object}`);
      contents.push(out.subarray(end + 1, end + 1 + Number(size)));
      at = end + 1 + Number(size) + 1;
    }
    return contents;
  }
}
