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

import { execFile, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import { Budget, isIgnored, isReadOnly, sha256, sortEntries, withLock, type SkillEntry } from "./files.js";
import type { GitSkillSource } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

const FETCH_TIMEOUT_MS = 120_000;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A repository address, taken apart so that nothing secret in it gets into a log, a file or a command line. */
export interface Repository {
  /** For git and for people: no user name, password or token for `https`. */
  url: string;
  /** What to send as `Authorization`, from the user name and password in the address. */
  authorization?: string;
  /** Texts to take out of whatever git says. */
  secrets: string[];
}

/** Take an address apart. Refuses what is not a plain one: git itself has transports that run a command (`ext::`). */
export function parseRepository(address: string): Repository {
  if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s:][^\s]*$/.test(address) && !address.includes("://")) return { url: address, secrets: [] };
  const refuse = (): never => {
    // Up to the last "@" it may be a password, also when the address is written wrongly.
    throw new Error(`"${address.replace(/^.*@/s, "")}" is not a repository URL: use https://..., ssh://... or git@host:owner/repo`);
  };
  if (!/^(?:https|ssh|file):\/\/[^\s]+$/i.test(address)) return refuse();
  if (/^file:/i.test(address)) return { url: address, secrets: [] };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return refuse();
  }
  if (!url.hostname) return refuse();
  const decode = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
  const [user, password] = [url.username, url.password];
  if (/^ssh:/i.test(address)) {
    // The user name belongs to an ssh address and is no secret.
    if (!password) return { url: address, secrets: [] };
    return refuse();
  }
  if (!user && !password) return { url: address, secrets: [] };
  url.username = "";
  url.password = "";
  return {
    url: url.href,
    authorization: `Basic ${Buffer.from(`${decode(user)}:${decode(password)}`).toString("base64")}`,
    secrets: [address, `${user}:${password}`, password, decode(password), ...(password ? [] : [user, decode(user)])].filter((secret) => secret.length > 1),
  };
}

/** Refuse a `ref` that Git would read as an option or as a refspec. */
export function assertRef(ref: string): void {
  if (!/^[A-Za-z0-9_][^\s~^:?*[\\\u0000-\u001f\u007f]*$/.test(ref) || ref.includes("..") || ref.includes("@{")) {
    throw new Error(`"${ref}" is not a commit, tag or branch name`);
  }
}

interface GitResult { code: number | null; stdout: Buffer; stderr: string }

interface GitOptions {
  /** The repository in the cache. Always named: git would otherwise look for one, and could find another above this folder. */
  dir: string;
  input?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

function git(args: string[], { dir, input, timeoutMs, env: more }: GitOptions): Promise<GitResult> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Set when the server is started from a Git hook: they would point every command at that repository.
  for (const name of ["GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR", "GIT_NAMESPACE"]) delete env[name];
  Object.assign(env, {
    GIT_DIR: dir,
    GIT_ALLOW_PROTOCOL: "https:ssh:file",
    // Nobody is there to answer a prompt: fail instead of waiting.
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LC_ALL: "C",
  }, more);
  return new Promise((resolve, reject) => {
    // In a group of its own (not on Windows): git starts programs that have to end with it.
    const child = spawn("git", args, { cwd: dir, env, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = timeoutMs ? setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
      else try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    }, timeoutMs) : undefined;
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === "ENOENT" ? new Error("git is not installed, and skills from a Git repository need it") : error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      // Only now: the caller may clean up after it.
      if (timedOut) reject(new Error(`git did not finish within ${timeoutMs! / 1000} seconds`));
      else resolve({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString("utf8") });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}

/**
 * The files below a folder that the project's repository has, relative to it. None without a repository or without git.
 *
 * `safe.directory`: git refuses a repository of another user, as a mounted one is in a container. `core.fsmonitor`: a program
 * that the project's own git settings can name, and that must not run.
 */
export function trackedBelow(folder: string): Promise<string[]> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
  return new Promise((resolve) => {
    execFile("git", ["-c", "safe.directory=*", "-c", "core.fsmonitor=false", "ls-files", "-z"], { cwd: folder, env, windowsHide: true, timeout: 20_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) => resolve(error ? [] : stdout.split("\0").filter(Boolean)));
  });
}

async function run(args: string[], dir: string, input?: string): Promise<Buffer> {
  const result = await git(args, { dir, input });
  if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** What a fetch needs in its environment: the credentials, which other users could read on a command line, and no questions from ssh. */
export async function accessEnv(repository: Repository, dir: string): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = {};
  if (repository.authorization) {
    const n = Number(process.env["GIT_CONFIG_COUNT"]) || 0;
    env["GIT_CONFIG_COUNT"] = String(n + 1);
    env[`GIT_CONFIG_KEY_${n}`] = `http.${new URL(repository.url).origin}/.extraHeader`;
    env[`GIT_CONFIG_VALUE_${n}`] = `Authorization: ${repository.authorization}`;
  }
  // Only when the user has no ssh setup of their own, which this would replace.
  if (!process.env["GIT_SSH_COMMAND"] && !process.env["GIT_SSH"] && (await git(["config", "--get", "core.sshCommand"], { dir })).code !== 0) {
    env["GIT_SSH_COMMAND"] = "ssh -o BatchMode=yes";
  }
  return env;
}

/** A commit in the cache. */
export interface CachedCommit {
  /** The bare repository in the cache that has it. */
  repository: string;
  commit: string;
}

/**
 * Get the commit a source names into the cache. A commit id that is already there needs no network and writes nothing.
 * Everything else is looked up; when that fails and an earlier start fetched the same ref, that commit is used with a warning.
 */
export async function fetchCommit(source: Pick<GitSkillSource, "git" | "ref">, stateDir: string): Promise<CachedCommit> {
  const { ref } = source;
  const remote = parseRepository(source.git);
  if (ref !== undefined) assertRef(ref);
  const label = ref === undefined ? `the default branch of ${remote.url}` : `"${ref}" of ${remote.url}`;
  const repository = path.join(stateDir, "git", sha256(remote.url).slice(0, 20));
  const has = async (commit: string) => (await exists(repository)) && (await git(["cat-file", "-e", `${commit}^{commit}`], { dir: repository })).code === 0;
  if (ref !== undefined && COMMIT.test(ref) && (await has(ref))) return { repository, commit: ref };

  // Remembers what each ref was, for a start without a network. Kept as Git refs, so the commits are not pruned either.
  const remembered = `refs/a2a/${sha256(ref ?? "").slice(0, 20)}`;
  let problem: string;
  try {
    // Longer than a fetch may take: another server may be fetching the same repository.
    return await withLock(`${repository}.lock`, () => fetch(remote, ref, repository, remembered, label), FETCH_TIMEOUT_MS + 60_000);
  } catch (error) {
    if (error instanceof RefNotFoundError) throw error;
    problem = clean((error as Error).message, remote);
    if (isReadOnly(error)) problem += `. The folder ${stateDir} has to be writable for that; A2A_WRAPPER_HOME names another one`;
  }
  const earlier = (await exists(repository)) ? await git(["rev-parse", "--verify", "--quiet", `${remembered}^{commit}`], { dir: repository }) : undefined;
  if (earlier?.code === 0) {
    const commit = earlier.stdout.toString("utf8").trim();
    log.warn(`could not fetch ${label}; using the copy from an earlier start`, { commit, problem });
    return { repository, commit };
  }
  throw new Error(`could not fetch ${label}: ${problem}`);
}

/** The part of {@link fetchCommit} that writes. Runs under the lock of the repository. */
async function fetch(remote: Repository, ref: string | undefined, repository: string, remembered: string, label: string): Promise<CachedCommit> {
  // A damaged one (a crash while it was made) is made again: everything in it can be fetched.
  if (!(await exists(repository)) || (await git(["rev-parse", "--git-dir"], { dir: repository })).code !== 0) {
    await fs.rm(repository, { recursive: true, force: true });
    await fs.mkdir(repository, { recursive: true });
    await run(["init", "--bare", "--quiet"], repository);
  }
  // Left by a git that was killed. No other one works here: we hold the lock.
  for (const file of await fs.readdir(repository, { recursive: true })) {
    if (file.endsWith(".lock")) await fs.rm(path.join(repository, file), { force: true });
  }

  const result = await git(["fetch", "--quiet", "--depth", "1", "--no-tags", "--no-recurse-submodules", "--end-of-options", remote.url, ref ?? "HEAD"],
    { dir: repository, timeoutMs: FETCH_TIMEOUT_MS, env: await accessEnv(remote, repository) });
  if (result.code !== 0) {
    if (/couldn't find remote ref|not our ref|no such remote ref/i.test(result.stderr)) {
      // The repository answered: the ref is wrong or gone. An older copy would hide that.
      const hint = ref !== undefined && /^[0-9a-f]{7,39}$/.test(ref) ? " A commit has to be given in full (40 characters)." : "";
      throw new RefNotFoundError(`${label} does not exist.${hint}`);
    }
    throw new Error(result.stderr.trim().split("\n").filter(Boolean).slice(0, 3).join(" "));
  }
  const commit = (await run(["rev-parse", "--verify", "FETCH_HEAD^{commit}"], repository)).toString("utf8").trim();
  await run(["update-ref", remembered, commit], repository);
  return { repository, commit };
}

/** A message without what is secret in the address. */
function clean(message: string, remote: Repository): string {
  return [...remote.secrets].sort((a, b) => b.length - a.length).reduce((text, secret) => text.replaceAll(secret, "***"), message);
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
    return sortEntries(files.map(({ path: relative, entry }, i) => ({ path: relative, content: contents[i], executable: entry.mode === "100755" })));
  }

  /** The files a link stands for: a file or a folder inside the same skill. */
  private async follow(link: TreeEntry, prefix: string, relative: string): Promise<Array<{ path: string; entry: TreeEntry }>> {
    const [content] = await this.blobs([link.object]);
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(link.path), content.toString("utf8")));
    if (path.posix.isAbsolute(content.toString("utf8")) || !`${target}/`.startsWith(prefix) || target === ".." || target.startsWith("../")) {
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
