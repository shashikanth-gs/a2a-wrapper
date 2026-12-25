import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll } from "vitest";

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A new empty folder, removed after the tests of the file. */
export function tempDir(name = "ws"): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `a2a-core-${name}-`)));
  made.push(dir);
  return dir;
}

/** Write files; keys are paths relative to `root`. */
export function write(root: string, files: Record<string, string | Buffer>): string {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

export const skillMd = (name: string, description = `${name} does things`, more = "", body = "Do it.\n"): string =>
  `---\nname: ${name}\ndescription: ${description}\n${more}---\n\n${body}`;

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A repository with one commit; the URL works with `git fetch` without a network. */
export function repository(files: Record<string, string | Buffer>, branch = "trunk"): { dir: string; url: string; commit: (files: Record<string, string>, message?: string) => string; head: () => string } {
  const dir = tempDir("repo");
  git(dir, "init", "--quiet", "-b", branch);
  // Lets a test fetch a commit that is not the tip of a branch, as the public hosts do.
  git(dir, "config", "uploadpack.allowAnySHA1InWant", "true");
  const commit = (more: Record<string, string | Buffer>, message = "change") => {
    write(dir, more);
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  commit(files, "first");
  return { dir, url: pathToFileURL(dir).href, commit, head: () => git(dir, "rev-parse", "HEAD") };
}
