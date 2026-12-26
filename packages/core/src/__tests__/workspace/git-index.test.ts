import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseIndex, trackedBelow } from "../../workspace/git-index.js";
import { git, tempDir, write } from "./helpers.js";

const asGit = (dir: string): string[] => [...new Set(git(dir, "ls-files", "-z").split("\0").filter(Boolean))].sort();
const FILES = Object.fromEntries([".agents/skills/review/SKILL.md", ".agents/skills/review/scripts/x.py", ".agents/other", "a", `long/${"deep-folder/".repeat(12)}file`, "b c/Ünï/d e",
  ...Array.from({ length: 24 }, (_, i) => `src/${"n".repeat(i)}${i}.ts`)].map((file) => [file, file]));

/** What Git says, and what is read here, for the whole repository and for the skills in it. */
async function expectSame(dir: string): Promise<void> {
  for (const folder of [dir, path.join(dir, ".agents/skills")]) expect([...new Set(await trackedBelow(folder))].sort()).toEqual(asGit(folder));
}

describe("trackedBelow", () => {
  it.each([["sha1", "2"], ["sha1", "4"], ["sha256", "2"], ["sha256", "4"]])("says what git says: %s, version %s", async (format, version) => {
    const dir = write(tempDir(), { ".agents/skills/x/SKILL.md": "x" });
    git(dir, "init", "--quiet", `--object-format=${format}`);
    git(dir, "add", "-A");
    git(dir, "update-index", "--index-version", version!);
    // One file: with the wrong kind of hash this could still look like an index.
    await expectSame(dir);
    write(dir, FILES);
    git(dir, "add", "-A");
    await expectSame(dir);
    git(dir, "commit", "--quiet", "-m", "x");
    await expectSame(dir);
  });

  it("says what git says after more unusual commands", async () => {
    const dir = write(tempDir(), FILES);
    git(dir, "init", "--quiet");
    expect(await trackedBelow(dir)).toEqual([]);
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "x");
    write(dir, { ".agents/skills/new/SKILL.md": "x" });
    git(dir, "add", "-N", ".agents/skills/new/SKILL.md");
    await expectSame(dir);
    git(dir, "update-index", "--skip-worktree", "a");
    await expectSame(dir);
    git(dir, "rm", "-r", "--quiet", "--cached", ".agents/skills/new");
    await expectSame(dir);
    git(dir, "update-index", "--split-index");
    git(dir, "add", "-A");
    await expectSame(dir);
    git(dir, "commit", "--quiet", "-m", "y");
    const worktree = path.join(tempDir(), "worktree");
    git(dir, "worktree", "add", "--quiet", worktree);
    await expectSame(worktree);
    const outer = tempDir();
    git(outer, "init", "--quiet");
    git(outer, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", dir, "sub");
    await expectSame(path.join(outer, "sub"));
    expect((await trackedBelow(outer)).sort()).toEqual([".gitmodules", "sub"]);
  });

  it("has nothing without a repository, and nothing of a broken one", async () => {
    const dir = write(tempDir(), { "x/SKILL.md": "x" });
    expect(await trackedBelow(path.join(dir, "missing"))).toEqual([]);
    write(dir, { ".git": "gitdir: ./nowhere\n" });
    expect(await trackedBelow(dir)).toEqual([]);
    const other = write(tempDir(), { ".git/HEAD": "ref: refs/heads/main\n", ".git/index": "DIRC and then something else" });
    expect(await trackedBelow(other)).toEqual([]);
  });

  it("follows a .git file only on this computer", async () => {
    const dir = write(tempDir(), { ".git": "gitdir: \\\\localhost\\c$\\x\n", "x/SKILL.md": "x" });
    expect(await trackedBelow(dir)).toEqual([]);
  });

  it("keeps only what it looks for, and stops when a small index stands for very much", () => {
    // Version 4 says how much of the path before stays. So a few bytes can be a long path, as often as one likes.
    const entry = (kept: number, before: number, name: string, length: number) => {
      const head = Buffer.alloc(62);
      head.writeUInt32BE(0o100644, 24);
      head.writeUInt16BE(Math.min(length, 0xfff), 60);
      let drop = before - kept;
      const bytes = [drop & 127];
      while ((drop >>= 7)) bytes.unshift(128 | (--drop & 127));
      return Buffer.concat([head, Buffer.from(bytes), Buffer.from(`${name}\0`)]);
    };
    const long = "a/".repeat(7_900);
    const index = (count: number) => {
      const header = Buffer.from("DIRC\0\0\0\x04\0\0\0\0", "latin1");
      header.writeUInt32BE(count, 8);
      return Buffer.concat([header, entry(0, 0, `${long}00000`, long.length + 5), ...Array.from({ length: count - 1 }, (_, i) => entry(long.length, long.length + 5, String(i + 1).padStart(5, "0"), long.length + 5)), Buffer.alloc(20)]);
    };
    expect(parseIndex(index(50), 20)?.files.at(-1)).toBe(`${long}00049`);
    expect(parseIndex(index(50), 20, (file) => file.endsWith("7"))?.files).toHaveLength(5);
    expect(parseIndex(index(20_000), 20, () => false)).toBeUndefined();
  });

  it("reads no further than the end of a damaged index", () => {
    const dir = write(tempDir(), FILES);
    git(dir, "init", "--quiet");
    git(dir, "add", "-A");
    const index = readFileSync(path.join(dir, ".git/index"));
    expect(parseIndex(index, 20)?.files).toHaveLength(Object.keys(FILES).length);
    expect(parseIndex(index, 32)).toBeUndefined();
    for (let length = 0; length < index.length; length += 7) expect(parseIndex(index.subarray(0, length), 20)).toBeUndefined();
    // Any byte may be wrong: no endless loop, and no exception.
    for (let at = 0; at < index.length; at += 3) {
      const damaged = Buffer.from(index);
      damaged[at] = damaged[at]! ^ 0xff;
      parseIndex(damaged, 20);
      parseIndex(damaged, 32);
    }
  });
});

describe("a project that wants its own program to run", () => {
  it("does not get its settings used", async () => {
    const workspace = write(tempDir(), { "README.md": "x", ".agents/skills/review/SKILL.md": "x" });
    git(workspace, "init", "--quiet");
    // Files anybody can commit. For Git they are a repository of its own, in the skills folder, whose settings name a program.
    const proof = path.join(tempDir(), "it-ran");
    const skills = write(path.join(workspace, ".agents/skills"), { HEAD: "ref: refs/heads/main\n", "refs/keep": "", "objects/keep": "",
      config: `[core]\n\tbare = true\n[alias]\n\ttrap = "!touch '${proof.replace(/\\/g, "/")}'"\n` });
    git(workspace, "add", "-A");
    // The repository of the project counts, not the one its files pretend to be.
    expect((await trackedBelow(skills)).sort()).toEqual(["HEAD", "config", "objects/keep", "refs/keep", "review/SKILL.md"]);
    expect(existsSync(proof)).toBe(false);
    // The trap is a real one: git itself takes these settings.
    git(skills, "-c", "safe.bareRepository=all", "trap");
    expect(existsSync(proof)).toBe(true);
  });

  it("no module that looks at projects can start a program", () => {
    // Windows starts a `git.exe` that lies in the folder it is to run in, whatever is asked of it.
    const folder = path.resolve(import.meta.dirname, "../../workspace");
    for (const file of ["git-index.ts", "placement.ts", "project.ts", "prepare.ts", "files.ts"]) expect(readFileSync(path.join(folder, file), "utf8")).not.toMatch(/child_process/);
  });
});
