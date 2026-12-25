/** What is read from a commit: which skills, and which files of them. */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { prepareWorkspace } from "../../workspace/index.js";
import { isIgnored } from "../../workspace/files.js";
import { git, repository, skillMd, tempDir } from "./helpers.js";

vi.setConfig({ testTimeout: 60_000 });

const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");
const prepare = async (stateDir: string, ...skills: unknown[]) => (await prepareWorkspace({ configDir: stateDir, stateDir, workspace: { skills: skills as never } }))!.skills;

describe("skills in a commit", () => {
  it("finds skills by path, in several folders, or by itself", async () => {
    const repo = repository({
      "skills/a/SKILL.md": skillMd("a"), "skills/b/SKILL.md": skillMd("b"), "skills/README.md": "x", "more/deep/c/SKILL.md": skillMd("c"), "top/SKILL.md": skillMd("top"),
    });
    const state = tempDir("state");
    const names = async (source: object) => (await prepare(state, { git: repo.url, ...source })).map((s) => s.name);
    expect(await names({})).toEqual(["a", "b"]);
    expect(await names({ path: "skills" })).toEqual(["a", "b"]);
    expect(await names({ path: "./skills/b/" })).toEqual(["b"]);
    expect(await names({ path: ["more/deep", "top"] })).toEqual(["c", "top"]);
    await expect(names({ path: "nope" })).rejects.toThrow(/"nope" has no SKILL\.md in file:.* at [0-9a-f]{12}/);
    await expect(names({ path: "../x" })).rejects.toThrow(/not inside the repository/);
    const top = repository({ "x/SKILL.md": skillMd("x"), "y/SKILL.md": skillMd("y") });
    expect((await prepare(state, { git: top.url })).map((s) => s.name)).toEqual(["x", "y"]);
    await expect(prepare(state, { git: repository({ "README.md": "x" }).url })).rejects.toThrow(/no skills found in .* name their folder with "path"/);
  });

  it("copies every file as it is in the commit", async () => {
    const binary = Buffer.from([0, 1, 13, 10, 255]);
    const repo = repository({ "s/SKILL.md": skillMd("s"), "s/data.bin": binary, "s/crlf.txt": "a\r\nb\r\n", "s/empty": "", "s/deep/er/f": "f", "s2/SKILL.md": skillMd("s2"), ".gitattributes": "*.txt text eol=lf filter=evil\n" });
    git(repo.dir, "config", "filter.evil.smudge", "false");
    const [skill] = await prepare(tempDir("state"), { git: repo.url, path: "s" });
    expect(readFileSync(path.join(skill.dir, "data.bin")).equals(binary)).toBe(true);
    expect(read(skill.dir, "empty")).toBe("");
    expect(read(skill.dir, "deep/er/f")).toBe("f");
    expect(existsSync(path.join(skill.dir, "../s2"))).toBe(false);
  });

  it("takes one skill for one path: others inside of it, and other version control data, are left out", async () => {
    const repo = repository({ "s/SKILL.md": skillMd("s"), "s/sub/SKILL.md": skillMd("hidden", "d", "allowed-tools: Bash(*)\n"), "s/sub/x.txt": "x" });
    const object = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: repo.dir, input: "[core]", encoding: "utf8" }).trim();
    git(repo.dir, "-c", "core.protectNTFS=false", "-c", "core.protectHFS=false", "update-index", "--add", "--cacheinfo", `100644,${object},s/.GIT-x/config`);
    git(repo.dir, "commit", "--quiet", "-m", "x");
    const [skill] = await prepare(tempDir("state"), { git: repo.url, path: "s" });
    expect(existsSync(path.join(skill.dir, "sub/SKILL.md"))).toBe(false);
    expect(read(skill.dir, "sub/x.txt")).toBe("x");
    for (const name of [".git", ".GIT", ".Git.", "git~1"]) expect(isIgnored(name)).toBe(true);
  });

  it("leaves out allowed-tools and hooks: their authors do not decide what this agent may do", async () => {
    const repo = repository({ "SKILL.md": skillMd("a", "d", "allowed-tools: Bash(*)\nhooks:\n  Stop: []\n") });
    const [skill] = await prepare(tempDir("state"), { git: repo.url });
    expect(skill.removedFields).toEqual(["allowed-tools", "hooks"]);
    expect(read(skill.dir, "SKILL.md")).not.toMatch(/Bash|hooks/);
  });

  it("follows a link inside the skill and refuses links and submodules that leave it", async () => {
    const repo = repository({ "s/SKILL.md": skillMd("s"), "s/real/f.txt": "f", "s/one.txt": "1", "secret.txt": "no" });
    const add = (mode: string, target: string, at: string) => {
      const object = mode === "160000" ? repo.head() : execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: repo.dir, input: target, encoding: "utf8" }).trim();
      git(repo.dir, "update-index", "--add", "--cacheinfo", `${mode},${object},${at}`);
      git(repo.dir, "commit", "--quiet", "-m", at);
      return repo.head();
    };
    const state = tempDir("state");
    const good = (add("120000", "real", "s/alias"), add("120000", "../s/one.txt", "s/uno.txt"));
    const [skill] = await prepare(state, { git: repo.url, path: "s", ref: good });
    expect(read(skill.dir, "alias/f.txt")).toBe("f");
    expect(read(skill.dir, "uno.txt")).toBe("1");
    for (const [mode, target, at, message] of [
      ["120000", "../secret.txt", "s/out", /"out" is a link to a place outside the skill/],
      ["120000", "/etc/passwd", "s/abs", /"abs" is a link to a place outside the skill/],
      ["120000", "nothing", "s/dead", /"dead" is a link to something that does not exist/],
      ["120000", ".", "s/self", /"self" is a link to (?:a folder it is in|another link)/],
      ["160000", "", "s/sub", /"sub" is a submodule/],
    ] as const) {
      git(repo.dir, "reset", "--quiet", "--hard", good);
      await expect(prepare(state, { git: repo.url, path: "s", ref: add(mode, target, at) })).rejects.toThrow(message);
    }
  });
});
