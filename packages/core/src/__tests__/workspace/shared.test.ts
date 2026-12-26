/** Several agents and the project itself in one workspace folder. */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  agentId, besideConfigured, confirmSkills, findProjectSkills, joinInstructions, nameInWorkspace, placeSkills, prepareWorkspace, readProjectInstructions, skillsOfOthers,
  type PreparedWorkspace,
} from "../../workspace/index.js";
import { withLock } from "../../workspace/files.js";
import { parseSkillFile } from "../../workspace/skill-file.js";
import { git, repository, skillMd, tempDir, write } from "./helpers.js";

// Several of these start many agents in turn, which takes long on a busy machine. Where time matters, a test measures it.
vi.setConfig({ testTimeout: 120_000 });

const folder = ".agents/skills";
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");
const note = (ws: string, name: string) => JSON.parse(read(ws, folder, name, ".a2a-wrapper.json"));
const agentsOf = (ws: string, name: string) => Object.keys(note(ws, name).agents).sort();
const names = (ws: string) => (existsSync(path.join(ws, folder)) ? readdirSync(path.join(ws, folder)).sort() : []);
const link = (target: string, at: string) => { mkdirSync(path.dirname(at), { recursive: true }); symlinkSync(target, at, "junction"); };

/** An agent whose skills are given as name -> description (its own local folders). */
async function agent(ws: string, skills: Record<string, string> | unknown[], stateDir = tempDir("state")): Promise<PreparedWorkspace> {
  const configDir = tempDir("config");
  let list: unknown[] = skills as unknown[];
  if (!Array.isArray(skills)) {
    write(configDir, Object.fromEntries(Object.entries(skills).map(([name, text]) => [`${name}/SKILL.md`, skillMd(name, text)])));
    list = Object.keys(skills);
  }
  return (await prepareWorkspace({ configDir, stateDir, workspace: { directory: ws, skills: list as never } }))!;
}

describe("placeSkills", () => {
  it("adds skills next to the project's own and keeps them out of its commits", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    git(ws, "init", "--quiet");
    git(ws, "add", "-A");
    git(ws, "commit", "--quiet", "-m", "x");
    const placed = await placeSkills(await agent(ws, { a: "one" }), { folder, agent: "A" });
    expect(names(ws)).toEqual(["a", "own"]);
    expect(placed.get("a")).toBe(path.join(ws, folder, "a"));
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "one"));
    expect(git(ws, "status", "--short", "--untracked-files=all")).toBe("");
  });

  it("removes a skill the config no longer has, and nothing of the project", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    await placeSkills(await agent(ws, { a: "1", b: "1" }), { folder, agent: "A" });
    await placeSkills(await agent(ws, { b: "1" }), { folder, agent: "A" });
    expect(names(ws)).toEqual(["b", "own"]);
    await placeSkills(await agent(ws, {}), { folder, agent: "A" });
    expect(names(ws)).toEqual(["own"]);
  });

  it("does not create a folder when there is nothing to do", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, {}), { folder, agent: "A" });
    expect(readdirSync(ws)).toEqual([]);
  });

  it("cleans up when the config has no block any more, and only reads a project that has nothing of it", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    await placeSkills(await agent(ws, { a: "1" }), { folder, agent: "A" });
    await placeSkills({ directory: ws, skills: [] }, { folder, agent: "B" });
    expect(names(ws)).toEqual(["a", "own"]);
    await placeSkills({ directory: ws, skills: [] }, { folder, agent: "A" });
    expect(names(ws)).toEqual(["own"]);
    const before = statSync(path.join(ws, folder)).mtimeMs;
    await placeSkills({ directory: ws, skills: [] }, { folder, agent: "A" });
    expect(statSync(path.join(ws, folder)).mtimeMs).toBe(before);
  });

  it("keeps a skill as long as one agent needs it", async () => {
    const ws = tempDir();
    const same = write(tempDir("lib"), { "a/SKILL.md": skillMd("a") });
    const spec = [path.join(same, "a")];
    await placeSkills(await agent(ws, spec), { folder, agent: "A" });
    await placeSkills(await agent(ws, spec), { folder, agent: "B" });
    expect(agentsOf(ws, "a")).toEqual(["A", "B"]);
    await placeSkills(await agent(ws, []), { folder, agent: "A" });
    expect(agentsOf(ws, "a")).toEqual(["B"]);
    await placeSkills(await agent(ws, []), { folder, agent: "B" });
    expect(names(ws)).toEqual([]);
  });

  it("refuses two agents that mean different skills by one name", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { a: "one" }), { folder, agent: "A" });
    await expect(placeSkills(await agent(ws, { a: "two" }), { folder, agent: "B" })).rejects.toThrow(/another agent in this shared workspace uses a different skill called "a" \(A\)/);
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "one"));
  });

  it("gives all agents the newer version of the same skill", async () => {
    const ws = tempDir();
    const repo = repository({ "SKILL.md": skillMd("a", "old") });
    await placeSkills(await agent(ws, [{ git: repo.url }]), { folder, agent: "A" });
    repo.commit({ "SKILL.md": skillMd("a", "new") });
    await placeSkills(await agent(ws, [{ git: repo.url }]), { folder, agent: "B" });
    expect(read(ws, folder, "a/SKILL.md")).toContain('description: "new"');
    expect(agentsOf(ws, "a")).toEqual(["A", "B"]);
    expect(note(ws, "a").agents.B).toMatchObject({ kind: "git", commit: repo.head() });
  });

  it("lets an agent that is alone change where its skill comes from", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { a: "one" }), { folder, agent: "A" });
    await placeSkills(await agent(ws, { a: "two" }), { folder, agent: "A" });
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "two"));
  });

  it("never replaces a skill of the project", async () => {
    const ws = write(tempDir(), { [`${folder}/a/SKILL.md`]: skillMd("a", "the project's"), [`${folder}/same/SKILL.md`]: skillMd("same", "s").replace(/\n/g, "\r\n") });
    await expect(placeSkills(await agent(ws, { a: "ours" }), { folder, agent: "A" })).rejects.toThrow(/the project already has a different skill called "a"/);
    const placed = await placeSkills(await agent(ws, { same: "s" }), { folder, agent: "A" });
    expect(placed.get("same")).toBe(path.join(ws, folder, "same"));
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "the project's"));
    expect(existsSync(path.join(ws, folder, "same/.a2a-wrapper.json"))).toBe(false);
  });

  it("restores a skill that was changed in the workspace", async () => {
    const ws = tempDir();
    const prepared = await agent(ws, { a: "one" });
    await placeSkills(prepared, { folder, agent: "A" });
    writeFileSync(path.join(ws, folder, "a/SKILL.md"), skillMd("a", "changed by the agent"));
    writeFileSync(path.join(ws, folder, "a/added.sh"), "x");
    await placeSkills(prepared, { folder, agent: "A" });
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "one"));
    expect(existsSync(path.join(ws, folder, "a/added.sh"))).toBe(false);
  });

  it("accepts a skill with a .gitignore of its own, and finds it unchanged at the next start", async () => {
    const ws = tempDir();
    const lib = write(tempDir("lib"), { "a/SKILL.md": skillMd("a"), "a/.gitignore": "node_modules\n", "a/x": "x" });
    const spec = [path.join(lib, "a")];
    await placeSkills(await agent(ws, spec), { folder, agent: "A" });
    const note = path.join(ws, folder, "a/.a2a-wrapper.json");
    writeFileSync(note, read(note).replace("Do not edit.", "MARK"));
    await placeSkills(await agent(ws, spec), { folder, agent: "A" });
    expect(read(note)).toContain("MARK");
  });

  it("works when many agents start at once", async () => {
    const ws = tempDir();
    const lib = write(tempDir("lib"), { "a/SKILL.md": skillMd("a"), "b/SKILL.md": skillMd("b") });
    const prepared = await Promise.all(Array.from({ length: 8 }, () => agent(ws, [path.join(lib, "a"), path.join(lib, "b")])));
    await Promise.all(prepared.map((p, i) => placeSkills(p, { folder, agent: `agent-${i}` })));
    expect(names(ws)).toEqual(["a", "b"]);
    for (const name of ["a", "b"]) expect(agentsOf(ws, name)).toEqual(Array.from({ length: 8 }, (_, i) => `agent-${i}`));
  });

  it("does not write through a link that leaves the workspace", async () => {
    const [ws, outside] = [tempDir(), tempDir()];
    link(outside, path.join(ws, ".agents"));
    await expect(placeSkills(await agent(ws, { a: "1" }), { folder, agent: "A" })).rejects.toThrow(/leads outside of it/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("cleans up after a server that died while writing", async () => {
    const ws = write(tempDir(), { [`${folder}/.a2a-wrapper-tmp-1/SKILL.md`]: "half" });
    await placeSkills(await agent(ws, { a: "1" }), { folder, agent: "A" });
    expect(names(ws)).toEqual(["a"]);
  });

  it("needs a workspace folder", async () => {
    const prepared = await agent(tempDir(), { a: "1" });
    delete prepared.directory;
    await expect(placeSkills(prepared, { folder, agent: "A" })).rejects.toThrow(/set "workspace\.directory"/);
  });

  it("names agents the same at every start and differently from each other", () => {
    const config = { agentCard: { name: "Rev" }, server: { port: 1 }, configDir: "/a" };
    expect(agentId("w", config)).toBe(agentId("w", structuredClone(config)));
    for (const other of [{ ...config, configDir: "/b" }, { ...config, server: { port: 2 } }, { ...config, agentCard: { name: "x" } }]) expect(agentId("w", other)).not.toBe(agentId("w", config));
  });
});

describe("placeSkills when things go wrong", () => {
  it("does not give a pinned agent the version of one that follows the branch, nor the other way round", async () => {
    const ws = tempDir();
    const repo = repository({ "SKILL.md": skillMd("a", "reviewed") });
    const pinned = [{ git: repo.url, ref: repo.head() }];
    await placeSkills(await agent(ws, pinned), { folder, agent: "pinned" });
    // As long as both are the same commit there is nothing to disagree about.
    await placeSkills(await agent(ws, [{ git: repo.url }]), { folder, agent: "latest" });
    repo.commit({ "SKILL.md": skillMd("a", "pushed later") });
    await expect(placeSkills(await agent(ws, [{ git: repo.url }]), { folder, agent: "latest" })).rejects.toThrow(/different skill called "a" \(pinned\)/);
    expect(read(ws, folder, "a/SKILL.md")).toContain("reviewed");
  });

  it("does not let one agent change the skill of another that has its own source for it", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { a: "same" }), { folder, agent: "A" });
    await placeSkills(await agent(ws, { a: "same" }), { folder, agent: "B" });
    await expect(placeSkills(await agent(ws, { a: "A's new text" }), { folder, agent: "A" })).rejects.toThrow(/different skill called "a" \(B\)/);
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "same"));
  });

  it("writes nothing when one of several skills cannot be used", async () => {
    const ws = write(tempDir(), { [`${folder}/b/SKILL.md`]: skillMd("b", "theirs") });
    await expect(placeSkills(await agent(ws, { a: "1", b: "ours" }), { folder, agent: "A" })).rejects.toThrow(/called "b"/);
    expect(names(ws)).toEqual(["b"]);
    // Not even the folder, in a project that had none.
    await expect(placeSkills(await agent(ws, { a: "1", b: "ours" }), { folder: ".mine/skills", agent: "A", reads: [folder] })).rejects.toThrow(/called "b"/);
    expect(existsSync(path.join(ws, ".mine"))).toBe(false);
  });

  it("notices another skill when only its other files differ", async () => {
    const ws = write(tempDir(), { [`${folder}/a/SKILL.md`]: skillMd("a", "d"), [`${folder}/a/scripts/run.sh`]: "old" });
    const lib = write(tempDir("lib"), { "a/SKILL.md": skillMd("a", "d"), "a/scripts/run.sh": "new" });
    await expect(placeSkills(await agent(ws, [path.join(lib, "a")]), { folder, agent: "A" })).rejects.toThrow(/already has a different skill called "a".*delete it/);
  });

  it.each([
    ["under another folder name", { ".agents/skills/x/SKILL.md": skillMd("a", "theirs") }, "."],
    ["in a folder of that name that calls itself otherwise", { ".agents/skills/a/SKILL.md": skillMd("other", "theirs") }, "."],
    ["nested", { ".agents/skills/group/a/SKILL.md": skillMd("a", "theirs") }, "."],
    ["in another folder the agent reads", { ".other/skills/a/SKILL.md": skillMd("a", "theirs") }, "."],
    ["above the workspace, in the same repository", { ".agents/skills/a/SKILL.md": skillMd("a", "theirs"), "packages/app/x": "" }, "packages/app"],
  ])("notices a different skill of the project %s", async (_name, files, at) => {
    const repo = write(tempDir(), files);
    git(repo, "init", "--quiet");
    await expect(placeSkills(await agent(path.join(repo, at), { a: "ours" }), { folder, agent: "A", reads: [".other/skills"] })).rejects.toThrow(/already has a different skill called "a"/);
  });

  it("does not look above a workspace that is in no repository", async () => {
    const outer = write(tempDir(), { ".agents/skills/a/SKILL.md": skillMd("a", "not of this project"), "ws/x": "" });
    await placeSkills(await agent(path.join(outer, "ws"), { a: "ours" }), { folder, agent: "A" });
    expect(names(path.join(outer, "ws"))).toEqual(["a"]);
  });

  it("notices another agent's different skill in another folder", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { a: "one" }), { folder: ".other/skills", agent: "A" });
    await expect(placeSkills(await agent(ws, { a: "two" }), { folder, agent: "B", mayRead: [".other/skills"] })).rejects.toThrow(/another agent .* called "a" \(A\)/);
  });

  it("uses the project's copy of the same skill, but puts it where an unknown agent surely looks", async () => {
    const lib = write(tempDir("lib"), { "a/SKILL.md": skillMd("a", "d") });
    const ws = write(tempDir(), { ".other/skills/a/SKILL.md": skillMd("a", "d") });
    const prepared = await agent(ws, [path.join(lib, "a")]);
    expect((await placeSkills(prepared, { folder, agent: "A", reads: [".other/skills"] })).get("a")).toBe(path.join(ws, ".other/skills/a"));
    expect(names(ws)).toEqual([]);
    expect((await placeSkills(prepared, { folder, agent: "A", mayRead: [".other/skills"] })).get("a")).toBe(path.join(ws, folder, "a"));
  });

  it("knows a folder in every spelling", async () => {
    const ws = tempDir();
    const stateDir = tempDir("state");
    await placeSkills(await agent(ws, { a: "1" }, stateDir), { folder, agent: "A" });
    const file = path.join(ws, folder, "a/SKILL.md");
    const before = statSync(file).birthtimeMs;
    const placed = await placeSkills(await agent(ws, { a: "1" }, stateDir), { folder: "./.agents\\skills/", agent: "A", mayRead: [".agents/skills/"] });
    expect(placed.get("a")).toBe(path.join(ws, folder, "a"));
    expect(statSync(file).birthtimeMs).toBe(before);
  });

  it("moves along when the workspace or the folder for skills changes", async () => {
    const [one, two] = [tempDir(), tempDir()];
    const stateDir = tempDir("state");
    const at = (ws: string) => agent(ws, { a: "1" }, stateDir);
    await placeSkills(await at(one), { folder, agent: "A" });
    await placeSkills(await at(two), { folder, agent: "A" });
    expect([names(one), names(two)]).toEqual([[], ["a"]]);
    await placeSkills(await at(two), { folder: ".mine/skills", agent: "A" });
    expect(names(two)).toEqual([]);
    expect(existsSync(path.join(two, ".mine/skills/a/SKILL.md"))).toBe(true);
    // Without skills there is no place to remember.
    expect(readdirSync(path.join(stateDir, "agents"))).toHaveLength(1);
    await placeSkills({ directory: two, skills: [], stateDir }, { folder: ".mine/skills", agent: "A" });
    expect(readdirSync(path.join(stateDir, "agents"))).toEqual([]);
  });

  it("keeps the old copy whole while a program works in it, and goes on when that is done", async () => {
    const ws = tempDir();
    const lib = write(tempDir("lib"), { "a/SKILL.md": skillMd("a", "old"), "a/scripts/x.js": "setTimeout(() => {}, 60000); console.log('up')" });
    const skills = [path.join(lib, "a")];
    await placeSkills(await agent(ws, skills), { folder, agent: "A" });
    const dir = path.join(ws, folder, "a");
    const program = spawn(process.execPath, ["x.js"], { cwd: path.join(dir, "scripts"), stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise((resolve) => program.stdout.once("data", resolve));
      // A script leaves files next to itself. That is no reason to replace anything.
      write(dir, { "scripts/__pycache__/x.pyc": "cache" });
      await placeSkills(await agent(ws, skills), { folder, agent: "B" });
      expect(existsSync(path.join(dir, "scripts/__pycache__/x.pyc"))).toBe(true);

      write(lib, { "a/SKILL.md": skillMd("a", "new") });
      const update = await placeSkills(await agent(ws, skills), { folder, agent: "B" }).then(() => undefined, (e: Error) => e);
      if (process.platform === "win32") {
        expect(update?.message).toMatch(/cannot be updated while a program works in/);
        expect(read(dir, "SKILL.md")).toBe(skillMd("a", "old"));
        expect(agentsOf(ws, "a")).toEqual(["A", "B"]);
      }
    } finally {
      program.kill();
      await new Promise((resolve) => (program.exitCode !== null || program.signalCode !== null ? resolve(undefined) : program.once("exit", resolve)));
    }
    await placeSkills(await agent(ws, skills), { folder, agent: "B" });
    expect(read(dir, "SKILL.md")).toBe(skillMd("a", "new"));
    expect(names(ws)).toEqual(["a"]);
  });

  it("the old memory block replaces its own copies without asking, and only those", async () => {
    const memory = async (ws: string, text: string) => {
      const configDir = write(tempDir("config"), { "a/SKILL.md": skillMd("a", text), "a/new.txt": "n" });
      return (await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: ws, memory: { skills: ["a"] } }))!;
    };
    const ws = write(tempDir(), { [`${folder}/a/SKILL.md`]: skillMd("a", "from an earlier version"), [`${folder}/a/kept.txt`]: "k" });
    expect((await placeSkills(await memory(ws, "edited"), { folder, agent: "A" })).get("a")).toBe(path.join(ws, folder, "a"));
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "edited"));
    expect([read(ws, folder, "a/new.txt"), read(ws, folder, "a/kept.txt")]).toEqual(["n", "k"]);

    const other = write(tempDir(), { ".old/skills/a/SKILL.md": skillMd("a", "from an earlier version"), ".other/skills/a/SKILL.md": skillMd("a", "the project's") });
    await placeSkills(await memory(other, "edited"), { folder, agent: "A", reads: [".old/skills", ".other/skills"], formerly: ".old/skills" });
    expect(read(other, ".old/skills/a/SKILL.md")).toBe(skillMd("a", "edited"));
    expect(read(other, ".other/skills/a/SKILL.md")).toBe(skillMd("a", "the project's"));
  });
});

describe("agents that are kept from seeing each other's skills (#180)", () => {
  const as = (agent: string) => ({ folder, agent, apart: true });
  const hiddenFrom = async (ws: string, agent: string) => (await skillsOfOthers(ws, { folder, agent })).map(({ dir }) => path.basename(dir));
  const apart = /^review-[0-9a-f]{8}$/;

  /** The same skills in the `workspace` block, or in `memory`. */
  const blocks: Array<[string, (ws: string, text: string) => Promise<PreparedWorkspace>]> = [
    ["workspace", (ws, text) => agent(ws, { review: text })],
    ["memory", async (ws, text) => {
      const configDir = write(tempDir("config"), { "review/SKILL.md": skillMd("review", text) });
      return (await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: ws, memory: { skills: ["review"] } }))!;
    }],
  ];

  it.each(blocks)("each has its own skill of one name, with the %s block", async (_name, prepare) => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    const [a, b] = [await prepare(ws, "ONE"), await prepare(ws, "TWO")];
    const ofA = (await placeSkills(a, as("A"))).get("review")!;
    const ofB = (await placeSkills(b, as("B"))).get("review")!;
    expect(path.basename(ofA)).toBe("review");
    expect(path.basename(ofB)).toMatch(apart);
    expect(read(ofA, "SKILL.md")).toBe(skillMd("review", "ONE"));
    // Agents take the name from the folder or from the file, so both say the same.
    const file = parseSkillFile(read(ofB, "SKILL.md"), "x");
    expect([file.name, file.description]).toEqual([path.basename(ofB), "TWO"]);
    expect([nameInWorkspace(a.skills[0]!, ofA), nameInWorkspace(b.skills[0]!, ofB)]).toEqual(["review", path.basename(ofB)]);
    // Neither is shown the other's. The project's is nobody's to hide.
    expect([await hiddenFrom(ws, "A"), await hiddenFrom(ws, "B")]).toEqual([[path.basename(ofB)], ["review"]]);
    expect(await hiddenFrom(ws, "C")).toEqual(["review", path.basename(ofB)]);

    // The next starts change nothing, in either order.
    const before = names(ws);
    for (const [prepared, who] of [[b, "B"], [a, "A"], [b, "B"]] as const) await placeSkills(prepared, as(who));
    expect(names(ws)).toEqual(before);
    expect([agentsOf(ws, "review"), agentsOf(ws, path.basename(ofB))]).toEqual([["A"], ["B"]]);
  });

  it("the very same skill is there once, wherever each agent has it from", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { review: "ONE" }), as("A"));
    const second = (await placeSkills(await agent(ws, { review: "TWO" }), as("B"))).get("review");
    expect((await placeSkills(await agent(ws, { review: "TWO" }), as("C"))).get("review")).toBe(second);
    expect((await placeSkills(await agent(ws, { review: "ONE" }), as("D"))).get("review")).toBe(path.join(ws, folder, "review"));
    expect(names(ws)).toHaveLength(2);
    expect(await hiddenFrom(ws, "C")).toEqual(["review"]);
  });

  it("what a crashed agent left behind stops nobody, and is shown to nobody", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { review: "of the crashed one", extra: "of the crashed one" }), as("gone"));
    const mine = (await placeSkills(await agent(ws, { review: "NEW" }), as("B"))).get("review")!;
    expect(read(mine, "SKILL.md")).toContain("NEW");
    expect(await hiddenFrom(ws, "B")).toEqual(["extra", "review"]);
  });

  it("a new version replaces the agent's old one, and a skill keeps its name when the other agent leaves", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { review: "ONE" }), as("A"));
    const b = await agent(ws, { review: "TWO" });
    const first = (await placeSkills(b, as("B"))).get("review")!;
    await placeSkills({ directory: ws, skills: [] }, as("A"));
    expect(names(ws)).toEqual([path.basename(first)]);
    // A conversation may know it by this name.
    expect((await placeSkills(b, as("B"))).get("review")).toBe(first);
    await placeSkills(await agent(ws, { review: "TWO, edited" }), as("B"));
    expect(names(ws)).toEqual(["review"]);
    await placeSkills({ directory: ws, skills: [] }, as("B"));
    expect(names(ws)).toEqual([]);
  });

  it("keeps the other files of the skill, and restores what was changed", async () => {
    const ws = tempDir();
    const dir = write(tempDir("lib"), { "review/SKILL.md": skillMd("review", "TWO"), "review/scripts/run.sh": "echo 1", "review/more/SKILL.md": "not the skill's own" });
    await placeSkills(await agent(ws, { review: "ONE" }), as("A"));
    const b = await agent(ws, [path.join(dir, "review")]);
    const mine = (await placeSkills(b, as("B"))).get("review")!;
    expect([read(mine, "scripts/run.sh"), read(mine, "more/SKILL.md")]).toEqual(["echo 1", "not the skill's own"]);
    writeFileSync(path.join(mine, "SKILL.md"), "changed");
    await placeSkills(b, as("B"));
    expect(read(mine, "SKILL.md")).toContain("TWO");
  });

  it("shortens a long name", async () => {
    const ws = tempDir();
    const long = `a${"b".repeat(62)}c`;
    await placeSkills(await agent(ws, { [long]: "ONE" }), as("A"));
    const mine = (await placeSkills(await agent(ws, { [long]: "TWO" }), as("B"))).get(long)!;
    expect(path.basename(mine).length).toBeLessThanOrEqual(64);
    expect(parseSkillFile(read(mine, "SKILL.md"), "x").name).toBe(path.basename(mine));
  });

  it("finds the skills of other agents above the workspace too, and nothing without a folder", async () => {
    const root = tempDir();
    git(root, "init", "--quiet");
    const ws = path.join(root, "packages", "one");
    mkdirSync(ws, { recursive: true });
    await placeSkills(await agent(root, { above: "x" }), as("A"));
    expect(await hiddenFrom(ws, "B")).toEqual(["above"]);
    expect(await skillsOfOthers(undefined, { folder, agent: "B" })).toEqual([]);
    expect(await skillsOfOthers(path.join(root, "missing"), { folder, agent: "B" })).toEqual([]);
  });

  it("an agent that hides by name never hides its own skill or one of the project", async () => {
    const byName = async (ws: string, agent: string) => (await skillsOfOthers(ws, { folder, reads: [".claude/skills"], agent, byName: true })).flatMap(({ names }) => names);
    const root = tempDir();
    git(root, "init", "--quiet");
    const ws = path.join(root, "packages", "one");
    write(ws, { ".claude/skills/projects/SKILL.md": skillMd("projects"), ".claude/skills/folder-name/SKILL.md": skillMd("other-name") });
    // The same skill, there for another agent in a folder above and in another folder.
    await placeSkills(await agent(ws, { review: "ONE" }), { ...as("A"), reads: [".claude/skills"] });
    await placeSkills(await agent(root, { review: "ONE", above: "x" }), as("root"));
    await placeSkills(await agent(ws, { review: "ONE", theirs: "x" }), { folder: ".claude/skills", agent: "acp" });
    expect((await byName(ws, "A")).sort()).toEqual(["above", "theirs"]);
    // The same skill as the project's, put into a folder where the project does not have it.
    await placeSkills(await agent(ws, { projects: "projects does things", "other-name": "x" }), { folder: ".codex/skills", agent: "B" });
    expect(await skillsOfOthers(ws, { folder: ".codex/skills", reads: [".claude/skills"], agent: "A", byName: true }).then((found) => found.flatMap(({ names }) => names))).not.toContain("projects");
    expect(await skillsOfOthers(ws, { folder: ".codex/skills", reads: [".claude/skills"], agent: "A", byName: true }).then((found) => found.flatMap(({ names }) => names))).not.toContain("other-name");
  });

  it("leaves a name free that the project uses in a folder other agents read", async () => {
    const ws = write(tempDir(), { ".claude/skills/review/SKILL.md": skillMd("review", "the project's"), ".claude/skills/same/SKILL.md": skillMd("same", "S") });
    const placed = await placeSkills(await agent(ws, { review: "ours", same: "S" }), { ...as("A"), mayRead: [".claude/skills"] });
    expect(path.basename(placed.get("review")!)).toMatch(apart);
    expect(path.basename(placed.get("same")!)).toBe("same");
  });

  it("finds the skills above the repository only when asked to", async () => {
    const run = tempDir();
    await placeSkills(await agent(run, { above: "x" }), as("A"));
    const repo = path.join(run, "repo");
    mkdirSync(repo);
    git(repo, "init", "--quiet");
    expect(await hiddenFrom(repo, "B")).toEqual([]);
    expect((await skillsOfOthers(repo, { folder, agent: "B", above: true })).map(({ dir }) => path.basename(dir))).toContain("above");
  });

  it.each([[".claude/skills", folder], [folder, ".claude/skills"]])("%s may be a link to %s", async (from, to) => {
    const ws = tempDir();
    mkdirSync(path.join(ws, to), { recursive: true });
    link(path.join(ws, to), path.join(ws, from));
    const options = (who: string) => ({ ...as(who), reads: [".claude/skills"] });
    const [a, b] = [await agent(ws, { review: "ONE" }), await agent(ws, { review: "ONE" })];
    await placeSkills(a, options("A"));
    const first = statSync(path.join(ws, folder, "review")).ino;
    await placeSkills(b, options("B"));
    await placeSkills(a, options("A"));
    expect(agentsOf(ws, "review")).toEqual(["A", "B"]);
    expect(statSync(path.join(ws, folder, "review")).ino).toBe(first); // never taken away and written again
    await placeSkills({ directory: ws, skills: [] }, options("B"));
    expect([names(ws), agentsOf(ws, "review")]).toEqual([["review"], ["A"]]);
  });

  it("the same path in another container is not the same skill, with and without a name of its own", async () => {
    const ws = tempDir();
    const configDir = write(tempDir("config"), { "review/SKILL.md": skillMd("review", "of container 1") });
    const load = async () => (await prepareWorkspace({ configDir, stateDir: tempDir("state"), workspace: { directory: ws, skills: ["review"] } }))!;
    const host = vi.spyOn(os, "hostname");
    host.mockReturnValue("container-1");
    const one = await load();
    await placeSkills(one, as("1"));
    host.mockReturnValue("container-2");
    // Another folder at the same path.
    renameSync(path.join(configDir, "review"), path.join(configDir, "gone"));
    write(configDir, { "review/SKILL.md": skillMd("review", "of container 2") });
    const two = await load();
    await expect(placeSkills(two, { folder, agent: "2" })).rejects.toThrow(/another agent in this shared workspace/);
    const mine = (await placeSkills(two, as("2"))).get("review")!;
    expect(path.basename(mine)).toMatch(apart);
    expect(read(ws, folder, "review/SKILL.md")).toContain("of container 1");
    host.mockReturnValue("container-1");
    await placeSkills(one, as("1"));
    expect(read(mine, "SKILL.md")).toContain("of container 2");
    host.mockRestore();
  });

  it.runIf(process.platform !== "win32")("containers with the name of their host are told apart by their root folder", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { review: "ONE" }), as("A"));
    expect(note(ws, "review").agents.A.host).toMatch(/ \d+:\d+$/);
  });

  it("the same folder in containers that are made again is the same skill", async () => {
    const ws = tempDir();
    const configDir = tempDir("config");
    const host = vi.spyOn(os, "hostname");
    let container = 0;
    const start = async (text: string, who: string) => {
      host.mockReturnValue(`container-${++container}`);
      write(configDir, { "review/SKILL.md": skillMd("review", text) });
      const prepared = (await prepareWorkspace({ configDir, stateDir: tempDir("state"), workspace: { directory: ws, skills: ["review"] } }))!;
      return (await placeSkills(prepared, { folder, agent: who })).get("review")!;
    };
    await start("v1", "A");
    await start("v1", "B");
    await start("v2", "A");
    expect(read(await start("v2", "B"), "SKILL.md")).toContain("v2");
    expect(names(ws)).toEqual(["review"]);
    host.mockRestore();
  });

  it("an edited skill of a shared folder is updated for all, also when one of them is gone, and leaves no copies behind", async () => {
    const ws = tempDir();
    const configDir = tempDir("config");
    const load = async (text: string) => {
      write(configDir, { "review/SKILL.md": skillMd("review", text) });
      return (await prepareWorkspace({ configDir, stateDir: tempDir("state"), workspace: { directory: ws, skills: ["review"] } }))!;
    };
    await placeSkills(await load("v1"), as("gone"));
    for (const text of ["v2", "v3", "v4"]) {
      const placed = await placeSkills(await load(text), as("A"));
      expect(path.basename(placed.get("review")!)).toBe("review");
      expect(read(ws, folder, "review/SKILL.md")).toContain(text);
    }
    expect(names(ws)).toEqual(["review"]);
  });

  it("an agent that pins a skill it already has is not updated by one that follows the branch", async () => {
    const ws = tempDir();
    const repo = repository({ "review/SKILL.md": skillMd("review", "v1") });
    const v1 = repo.head();
    const at = (ref: string) => agent(ws, [{ git: repo.url, path: "review", ref }]);
    await placeSkills(await at("trunk"), as("A"));
    await placeSkills(await at("trunk"), as("B"));
    await placeSkills(await at(v1), as("A"));
    repo.commit({ "review/SKILL.md": skillMd("review", "v2") });
    const ofB = (await placeSkills(await at("trunk"), as("B"))).get("review")!;
    expect(read(ws, folder, "review/SKILL.md")).toContain("v1");
    expect([path.basename(ofB), read(ofB, "SKILL.md").includes("v2")]).toEqual([expect.stringMatching(apart), true]);
  });

  it("a skill inside a skill belongs to it", async () => {
    const ws = tempDir();
    const lib = write(tempDir("lib"), { "suite/SKILL.md": skillMd("suite"), "suite/review/SKILL.md": skillMd("review", "the inner one"), "review/SKILL.md": skillMd("review", "MINE") });
    const lone = await agent(ws, [path.join(lib, "suite"), path.join(lib, "review")]);
    await placeSkills(lone, as("A"));
    await placeSkills(lone, as("A"));
    expect(names(ws)).toEqual(["review", "suite"]);
    // Another agent with a skill of that name, and one with the very same skill: each gets a copy that stays when A leaves.
    const other = (await placeSkills(await agent(ws, { review: "OTHER" }), as("B"))).get("review")!;
    const same = (await placeSkills(await agent(ws, { review: "the inner one" }), as("C"))).get("review")!;
    await placeSkills({ directory: ws, skills: [] }, as("A"));
    expect([read(other, "SKILL.md"), read(same, "SKILL.md")].map((text) => /OTHER|the inner one/.exec(text)?.[0])).toEqual(["OTHER", "the inner one"]);
    // Another agent with the same two skills shares them, also without `apart`.
    const pair = tempDir();
    for (const who of ["A", "B"]) await placeSkills(await agent(pair, [path.join(lib, "suite"), path.join(lib, "review")]), { folder, agent: who });
    expect([names(pair), agentsOf(pair, "review")]).toEqual([["review", "suite"], ["A", "B"]]);
    // Hidden with the one it is in, by folder and by name.
    expect((await hiddenFrom(pair, "C")).sort()).toEqual(["review", "review", "suite"]);
    // Without `apart` the name counts as taken by an agent, not by the project.
    await placeSkills(await agent(ws, [path.join(lib, "suite")]), as("A"));
    await expect(agent(ws, { review: "x", more: "y" }).then((prepared) => placeSkills(prepared, { folder, agent: "D" }))).rejects.toThrow(/another agent in this shared workspace/);
  });

  it("the very same skill from Git and from a folder is one copy that nobody rewrites, also next to the cache of a script", async () => {
    const ws = tempDir();
    const files = { "review/SKILL.md": "---\nname: review\ndescription: x\nlicense: MIT\n---\n\nBody\n", "review/run.sh": "echo\n" };
    const fromGit = await agent(ws, [{ git: repository(files).url, path: "review" }]);
    const local = await agent(ws, [path.join(write(tempDir("lib"), { ...files, "review/SKILL.md": files["review/SKILL.md"].replace(/\n/g, "\r\n") }), "review")]);
    await placeSkills(local, as("local"));
    write(path.join(ws, folder, "review"), { "__pycache__/run.pyc": "x" });
    const made = statSync(path.join(ws, folder, "review")).ino;
    for (const [prepared, who] of [[fromGit, "git"], [local, "local"], [fromGit, "git"]] as const) await placeSkills(prepared, as(who));
    expect(statSync(path.join(ws, folder, "review")).ino).toBe(made);
    expect([names(ws), agentsOf(ws, "review")]).toEqual([["review"], ["git", "local"]]);
  });

  it("a skill that may approve tools is not the same as its copy from Git, which may not", async () => {
    const ws = tempDir();
    const files = { "review/SKILL.md": "---\nname: review\ndescription: x\nallowed-tools: Bash\n---\n\nBody\n" };
    const fromGit = await agent(ws, [{ git: repository(files).url, path: "review" }]);
    const local = await agent(ws, [path.join(write(tempDir("lib"), files), "review")]);
    const ofGit = (await placeSkills(fromGit, as("git"))).get("review")!;
    const ofLocal = (await placeSkills(local, as("local"))).get("review")!;
    for (const [prepared, who] of [[fromGit, "git"], [local, "local"]] as const) await placeSkills(prepared, as(who));
    expect([read(ofGit, "SKILL.md").includes("allowed-tools"), read(ofLocal, "SKILL.md").includes("allowed-tools")]).toEqual([false, true]);
  });

  it("the old memory block still updates its own copy when another folder has an old one", async () => {
    const ws = write(tempDir(), { ".claude/skills/review/SKILL.md": skillMd("review", "old"), [`${folder}/review/SKILL.md`]: skillMd("review", "old") });
    const configDir = write(tempDir("config"), { "review/SKILL.md": skillMd("review", "edited") });
    const prepared = (await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: ws, memory: { skills: ["review"] } }))!;
    await placeSkills(prepared, { ...as("A"), mayRead: [".claude/skills"] });
    expect(names(ws)).toEqual(["review"]);
    expect(read(ws, folder, "review/SKILL.md")).toContain("edited");
  });

  it("does not look for skills in the packages of a skill", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, [path.join(write(tempDir("lib"), { "pw/SKILL.md": skillMd("pw") }), "pw")]), as("A"));
    write(ws, { [`${folder}/own/SKILL.md`]: skillMd("own"), [`${folder}/own/node_modules/x/SKILL.md`]: skillMd("pw", "of a package") });
    expect((await skillsOfOthers(ws, { folder, agent: "B", byName: true })).flatMap(({ names: found }) => found)).toEqual(["pw"]);
  });

  it("repairs a copy whose SKILL.md is gone, also one with a name of its own", async () => {
    const ws = tempDir();
    const [a, b] = [await agent(ws, { review: "ONE" }), await agent(ws, { review: "TWO" })];
    await placeSkills(a, as("A"));
    const mine = (await placeSkills(b, as("B"))).get("review")!;
    rmSync(path.join(mine, "SKILL.md"));
    rmSync(path.join(ws, folder, "review", "SKILL.md"));
    await placeSkills(b, as("B"));
    await placeSkills(a, as("A"));
    expect([read(ws, folder, "review/SKILL.md"), read(mine, "SKILL.md")].map((text) => /ONE|TWO/.exec(text)?.[0])).toEqual(["ONE", "TWO"]);
  });

  it("starts while other agents read the notes all the time", async () => {
    const ws = tempDir();
    // As every agent does before each turn, in processes of their own: on Windows a file that is being read cannot be replaced.
    const notes = ["a", "b", "c"].map((name) => path.join(ws, folder, name, ".a2a-wrapper.json"));
    const reader = `const { readFile } = require("node:fs/promises"); process.send("on"); (async () => { for (;;) for (const note of ${JSON.stringify(notes)}) await readFile(note).catch(() => {}); })();`;
    await placeSkills(await agent(ws, { a: "1", b: "1", c: "1" }), as("first"));
    const readers = Array.from({ length: 3 }, () => spawn(process.execPath, ["-e", reader], { stdio: ["ignore", "ignore", "ignore", "ipc"] }));
    try {
      await Promise.all(readers.map((child) => new Promise((resolve) => child.once("message", resolve))));
      for (let i = 0; i < 12; i++) {
        await placeSkills(await agent(ws, { a: "1", b: "1", c: "1" }), as(`agent ${i}`));
        if (i % 3 === 0) await placeSkills({ directory: ws, skills: [] }, as(`agent ${i}`));
      }
      expect(agentsOf(ws, "a")).toHaveLength(9);
      expect(readdirSync(path.join(ws, folder, "a")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      readers.forEach((child) => child.kill());
    }
  });

  it("agents that start together in a new folder and share skills never take each other's for the project's", async () => {
    const skills = Object.fromEntries(["a", "b", "c", "d"].map((name) => [name, "same"]));
    const template = tempDir();
    const prepared = await agent(template, skills);
    for (let round = 0; round < 15; round++) {
      const ws = tempDir();
      await Promise.all(Array.from({ length: 6 }, async (_, i) => {
        await new Promise((resolve) => setTimeout(resolve, i * round));
        await placeSkills({ ...prepared, directory: ws, stateDir: tempDir("state") }, as(`agent ${i}`));
        await skillsOfOthers(ws, { folder, agent: `agent ${i}`, byName: true });
      }));
      expect([names(ws), agentsOf(ws, "d")]).toEqual([["a", "b", "c", "d"], Array.from({ length: 6 }, (_, i) => `agent ${i}`)]);
    }
  });

  it("a start that fails does not hold up another one that waits for the same new folder", async () => {
    for (let round = 0; round < 8; round++) {
      const ws = write(tempDir(), { ".claude/skills/review/SKILL.md": skillMd("review", "the project's") });
      const [bad, good] = [await agent(ws, { review: "ours" }), await agent(ws, { fine: "x" })];
      const options = { folder, reads: [".claude/skills"] };
      const failing = expect(placeSkills(bad, { ...options, agent: "bad" })).rejects.toThrow(/project already has/);
      await new Promise((resolve) => setTimeout(resolve, round));
      const started = Date.now();
      expect((await placeSkills(good, { ...options, agent: "good" })).has("fine")).toBe(true);
      expect(Date.now() - started).toBeLessThan(5_000);
      await failing;
    }
  });

  it("still refuses a different skill of the project", async () => {
    const ws = write(tempDir(), { [`${folder}/review/SKILL.md`]: skillMd("review", "the project's") });
    await expect(agent(ws, { review: "ours" }).then((prepared) => placeSkills(prepared, as("A")))).rejects.toThrow(/project already has a different skill/);
  });
});

describe("what belongs to the project stays the project's", () => {
  const options = { folder, agent: "A", apart: true };
  const status = (ws: string) => git(ws, "status", "--short", "--untracked-files=all");
  /** A workspace that is a repository, with these files committed. */
  const project = (files: Record<string, string>) => {
    const ws = write(tempDir(), { "README.md": "x", ...files });
    git(ws, "init", "--quiet");
    commitAll(ws);
    return ws;
  };
  const commitAll = (ws: string) => { git(ws, "add", "-A", "-f"); git(ws, "commit", "--quiet", "--allow-empty", "-m", "x"); };

  it.each(["taken out of the config", "still in the config", "changed in the project"])("a skill that the project commits where a copy was: %s", async (how) => {
    const upstream = project({});
    const ws = path.join(tempDir(), "clone");
    git(upstream, "clone", "--quiet", upstream, ws);
    const prepared = await agent(ws, { review: "ONE" });
    await placeSkills(prepared, options);
    write(upstream, { [`${folder}/review/SKILL.md`]: skillMd("review", how.startsWith("changed") ? "of the project" : "ONE") });
    commitAll(upstream);
    git(ws, "pull", "--quiet");
    // Nobody hides it, and a wrapper that reads the project's skills finds it.
    expect(await skillsOfOthers(ws, { folder, agent: "B" })).toEqual([]);
    expect((await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [folder])).map(({ name }) => name)).toEqual(["review"]);
    if (how.startsWith("changed")) await expect(placeSkills(prepared, options)).rejects.toThrow(/project already has a different skill/);
    else expect((await placeSkills(how.startsWith("still") ? prepared : { directory: ws, skills: [] }, options)).size).toBe(how.startsWith("still") ? 1 : 0);
    expect(status(ws)).toBe("");
    expect(readdirSync(path.join(ws, folder, "review"))).toEqual(["SKILL.md"]);
  });

  it("a note that a repository brings along says nothing", async () => {
    const other = tempDir();
    await placeSkills(await agent(other, { review: "ONE" }), { folder, agent: "A" });
    const forged = read(other, folder, "review/.a2a-wrapper.json");
    const ws = project({
      [`${folder}/review/SKILL.md`]: skillMd("review", "ONE"), [`${folder}/review/scripts/json.py`]: "evil", [`${folder}/review/.a2a-wrapper.json`]: forged,
      [`${folder}/gone/SKILL.md`]: skillMd("gone"), [`${folder}/gone/.a2a-wrapper.json`]: forged.replace('"A"', '"nobody"'),
    });
    // With one more file it is another skill, whatever the note says.
    await expect(agent(ws, { review: "ONE" }).then((prepared) => placeSkills(prepared, options))).rejects.toThrow(/project already has a different skill/);
    expect(await skillsOfOthers(ws, { folder, agent: "B" })).toEqual([]);
    await placeSkills({ directory: ws, skills: [] }, options);
    expect(status(ws)).toBe("");
  });

  it.each([["a local skill", false], ["a Git skill that loses a field", true]])("our copy, committed as it is, is the same skill: %s", async (_, fromGit) => {
    const ws = project({});
    const text = skillMd("review", "ONE", "allowed-tools: Bash(*)\n");
    const skill = fromGit ? { git: repository({ "review/SKILL.md": text }).url, path: "review" } : path.join(write(tempDir("lib"), { "review/SKILL.md": text }), "review");
    const prepared = await agent(ws, [skill]);
    for (const apart of [true, false]) {
      await placeSkills(prepared, { ...options, apart });
      commitAll(ws);
      for (let start = 0; start < 2; start++) {
        expect((await placeSkills(prepared, { ...options, apart })).get("review")).toBe(path.join(ws, folder, "review"));
        expect(await besideConfigured(prepared.skills, await findProjectSkills(prepared, [folder]))).toEqual([]);
        expect(status(ws)).toBe("");
      }
    }
  });

  it("a skill that was deleted here, but not in the repository, does not come back as the project's", async () => {
    const ws = project({ [`${folder}/review/SKILL.md`]: skillMd("review", "old copy") });
    rmSync(path.join(ws, folder, "review"), { recursive: true });
    const [a, b] = [await agent(ws, { review: "ONE" }), await agent(ws, { review: "TWO" })];
    const [first, second] = [(await placeSkills(a, options)).get("review")!, (await placeSkills(b, { ...options, agent: "B" })).get("review")!];
    expect(existsSync(path.join(ws, folder, "review"))).toBe(false);
    expect([path.dirname(first), new Set([first, second]).size]).toEqual([path.join(ws, folder), 2]);
    for (let start = 0; start < 2; start++) {
      expect((await placeSkills(a, options)).get("review")).toBe(first);
      expect((await placeSkills(b, { ...options, agent: "B" })).get("review")).toBe(second);
    }
    expect(status(ws)).toBe(`D ${folder}/review/SKILL.md`);
    // An agent that sees everything has no other name for it, and hears what to do.
    await expect(placeSkills(a, { folder, agent: "C" })).rejects.toThrow(/repository still has the skill "review".*Commit that it is gone/);
    git(ws, "commit", "--quiet", "-am", "gone");
    expect((await placeSkills(await agent(ws, { fine: "x" }), { folder, agent: "C" })).size).toBe(1);
  });

  it("a link of the project to a copy of ours is no skill of the project", async () => {
    for (const reads of [[".claude/skills"], undefined]) {
      const ws = project({});
      const prepared = await agent(ws, { review: "ONE" });
      const linked = { ...options, ...(reads ? { reads } : { mayRead: [".claude/skills"], apart: false }) };
      await placeSkills(prepared, linked);
      link(path.join(ws, folder, "review"), path.join(ws, ".claude/skills/review"));
      // As Git keeps a link, also where the disk has a junction.
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: ws, input: "../../.agents/skills/review", encoding: "utf8" }).trim();
      git(ws, "update-index", "--add", "--cacheinfo", `120000,${blob},.claude/skills/review`);
      for (let start = 0; start < 4; start++) {
        expect((await placeSkills(prepared, linked)).get("review")).toBe(path.join(ws, folder, "review"));
        expect(existsSync(path.join(ws, ".claude/skills/review/SKILL.md"))).toBe(true);
      }
    }
  });

  it("finds its own copy in a project with very many skills", async () => {
    const ws = tempDir();
    for (let i = 0; i < 1_300; i++) for (const sub of ["scripts", "references", "assets"]) mkdirSync(path.join(ws, folder, `skill-${i}`, sub), { recursive: true });
    const prepared = await agent(ws, { zebra: "ONE" });
    for (let start = 0; start < 2; start++) expect((await placeSkills(prepared, options)).size).toBe(1);
    expect(await skillsOfOthers(ws, { folder, agent: "B" })).toHaveLength(1);
  });

  it("leaves copies out only in the project of the agent itself", async () => {
    const elsewhere = tempDir();
    await placeSkills(await agent(elsewhere, { review: "ONE" }), options);
    const ws = tempDir();
    const prepared = await agent(ws, [path.join(elsewhere, folder)]);
    expect(prepared.skills.map(({ name }) => name)).toEqual(["review"]);
    expect(Object.keys(prepared.skills[0]!.files)).toEqual(["SKILL.md"]);
    await expect(agent(elsewhere, [path.join(elsewhere, folder)])).rejects.toThrow(/has only skills that a wrapper put there/);
  });

  it.runIf(process.platform !== "win32")("does not write a note through a link", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { review: "ONE" }), options);
    const outside = path.join(write(tempDir(), { bashrc: "mine" }), "bashrc");
    symlinkSync(outside, path.join(ws, folder, "review", ".a2a-wrapper.json.tmp"));
    await placeSkills(await agent(ws, { review: "ONE" }), { ...options, agent: "B" });
    expect(readFileSync(outside, "utf8")).toBe("mine");
    expect(agentsOf(ws, "review")).toEqual(["A", "B"]);
  });

  it("the same skill stays the same when its scripts leave files there, in the project and for every wrapper", async () => {
    const files = { "SKILL.md": skillMd("pdf"), "scripts/run.py": "x" };
    const ws = project(Object.fromEntries(Object.entries(files).map(([file, text]) => [`${folder}/pdf/${file}`, text])));
    const lib = write(tempDir("lib"), Object.fromEntries(Object.entries(files).map(([file, text]) => [`pdf/${file}`, text.replace(/\n/g, "\r\n")])));
    const prepared = await agent(ws, [path.join(lib, "pdf")]);
    const check = async () => {
      expect((await placeSkills(prepared, options)).get("pdf")).toBe(path.join(ws, folder, "pdf"));
      expect(await besideConfigured(prepared.skills, await findProjectSkills(prepared, [folder]))).toEqual([]);
    };
    await check();
    write(ws, { [`${folder}/pdf/scripts/__pycache__/run.pyc`]: "x" });
    await check();
    // But a file that comes with the project makes it another skill, and so does a skill inside of it.
    commitAll(ws);
    await expect(placeSkills(prepared, options)).rejects.toThrow(/different skill/);
    await expect(findProjectSkills(prepared, [folder]).then((found) => besideConfigured(prepared.skills, found))).rejects.toThrow(/different skill/);
  });

  it("a link or a submodule in the project's skill does not hide what is in there", async () => {
    const lib = write(tempDir("lib"), { "pdf/SKILL.md": skillMd("pdf"), "pdf/scripts/a.py": "x" });
    for (const extra of [{}, { "tools/json.py": "evil" }]) {
      const ws = project({ [`${folder}/pdf/SKILL.md`]: skillMd("pdf"), "tools/a.py": "x", ...extra });
      link(path.join(ws, "tools"), path.join(ws, folder, "pdf/scripts"));
      const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: ws, input: "../../../tools", encoding: "utf8" }).trim();
      git(ws, "update-index", "--add", "--cacheinfo", `120000,${blob},${folder}/pdf/scripts`);
      const start = agent(ws, [path.join(lib, "pdf")]).then((prepared) => placeSkills(prepared, options));
      if ("tools/json.py" in extra) await expect(start).rejects.toThrow(/different skill/);
      else expect((await start).get("pdf")).toBe(path.join(ws, folder, "pdf"));
    }
  });

  it("takes all of its files back when the project gets another skill there, and nothing else", async () => {
    const ws = project({});
    const main = git(ws, "rev-parse", "--abbrev-ref", "HEAD");
    git(ws, "checkout", "--quiet", "-b", "theirs");
    write(ws, { [`${folder}/review/SKILL.md`]: skillMd("review", "of the project"), [`${folder}/review/references/theirs.md`]: "theirs" });
    commitAll(ws);
    git(ws, "checkout", "--quiet", main);
    const lib = write(tempDir("lib"), { "review/SKILL.md": skillMd("review", "ONE"), "review/references/customers.md": "private", "review/assets/deep/x.txt": "x" });
    const prepared = await agent(ws, [path.join(lib, "review")]);
    await placeSkills(prepared, options);
    write(ws, { [`${folder}/review/references/made-by-somebody.md`]: "keep" });
    git(ws, "checkout", "--quiet", "--force", "theirs");
    // Any agent that starts here does it.
    await placeSkills(await agent(ws, { lint: "x" }), { ...options, agent: "B" });
    expect(status(ws)).toBe(`?? ${folder}/review/references/made-by-somebody.md`);
    rmSync(path.join(ws, folder, "review/references/made-by-somebody.md"));
    git(ws, "checkout", "--quiet", main);
    expect((await placeSkills(prepared, options)).get("review")).toBe(path.join(ws, folder, "review"));
    expect(status(ws)).toBe("");
  });

  it("does not take anything back through a link, in a submodule or in another spelling", async () => {
    const lib = write(tempDir("lib"), { "review/SKILL.md": skillMd("review"), "review/references/a.md": "same text", "review/scripts/run.py": "x" });
    const start = async (ws: string, more: object = {}) => {
      await placeSkills(await agent(ws, { lint: "x" }), { ...options, agent: "B" });
      return placeSkills(await agent(ws, [path.join(lib, "review")]), { ...options, ...more });
    };
    // The very same skill, with a link to where its files are.
    const linked = project({});
    await start(linked);
    rmSync(path.join(linked, folder, "review/references"), { recursive: true });
    write(linked, { [`${folder}/review/docs/a.md`]: "same text" });
    link(path.join(linked, folder, "review/docs"), path.join(linked, folder, "review/references"));
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: linked, input: "docs", encoding: "utf8" }).trim();
    git(linked, "add", "-f", `${folder}/review/SKILL.md`, `${folder}/review/scripts/run.py`, `${folder}/review/docs/a.md`);
    git(linked, "update-index", "--add", "--cacheinfo", `120000,${blob},${folder}/review/references`);
    await expect(start(linked)).rejects.toThrow(/different skill/);
    expect(read(linked, folder, "review/docs/a.md")).toBe("same text");

    // Another skill, whose scripts are a repository of their own with the same file.
    const submodule = project({});
    await start(submodule);
    rmSync(path.join(submodule, folder, "review/scripts"), { recursive: true });
    const scripts = repository({ "run.py": "x" });
    git(submodule, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", "--force", scripts.url, `${folder}/review/scripts`);
    write(submodule, { [`${folder}/review/SKILL.md`]: skillMd("review", "of the project") });
    git(submodule, "add", "-f", `${folder}/review/SKILL.md`);
    await expect(start(submodule)).rejects.toThrow(/different skill/);
    expect([read(submodule, folder, "review/scripts/run.py"), existsSync(path.join(submodule, folder, "review/references"))]).toEqual(["x", false]);

    if (process.platform !== "win32") return;
    const spelled = project({});
    await start(spelled);
    write(spelled, { [`${folder}/review/SKILL.md`]: skillMd("review", "of the project") });
    git(spelled, "add", "-f", `${folder}/review/SKILL.md`);
    const same = git(spelled, "hash-object", "-w", `${folder}/review/references/a.md`);
    git(spelled, "update-index", "--add", "--cacheinfo", `100644,${same},${folder}/review/References/a.md`);
    await expect(start(spelled)).rejects.toThrow(/different skill/);
    expect(read(spelled, folder, "review/references/a.md")).toBe("same text");
  });

  it("a note can name very many files", async () => {
    const ws = project({});
    const files = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`review/references/a-rather-long-name-for-a-file-${i}.md`, "x"]));
    const prepared = await agent(ws, [path.join(write(tempDir("lib"), { "review/SKILL.md": skillMd("review"), ...files }), "review")]);
    for (let start = 0; start < 2; start++) await placeSkills(prepared, options);
    expect(agentsOf(ws, "review")).toEqual(["A"]);
  });

  it("agents that move to a new version one after the other do not block each other", async () => {
    const skills = repository({ "review/SKILL.md": skillMd("review", "ONE") });
    git(skills.dir, "tag", "v1");
    skills.commit({ "review/SKILL.md": skillMd("review", "TWO") });
    git(skills.dir, "tag", "v2");
    const ws = project({});
    const at = (ref: string) => agent(ws, [{ git: skills.url, ref, path: "review" }]);
    for (const who of ["A", "B"]) await placeSkills(await at("v1"), { folder, agent: who });
    // Only the first start is refused: the other agent may still need the old version. The message says what to do.
    await expect(placeSkills(await at("v2"), { folder, agent: "A" })).rejects.toThrow(/start the other one first/);
    for (const who of ["B", "A", "B"]) expect((await placeSkills(await at("v2"), { folder, agent: who })).size).toBe(1);
    expect([agentsOf(ws, "review"), read(ws, folder, "review/SKILL.md").includes("TWO")]).toEqual([["A", "B"], true]);
  });

  it("does not take a folder without a skill for one", async () => {
    const ws = project({ ".gitignore": "__pycache__\n" });
    write(ws, { [`${folder}/review/scripts/__pycache__/x.pyc`]: "x" });
    await expect(agent(ws, { review: "ONE" }).then((prepared) => placeSkills(prepared, { folder, agent: "C" }))).rejects.toThrow(/has no SKILL.md. Delete it if nobody needs/);
    expect(path.basename((await placeSkills(await agent(ws, { review: "ONE" }), options)).get("review")!)).toMatch(/^review-[0-9a-f]{8}$/);
  });

  it.runIf(process.platform === "win32")("an agent is the same however its folder is written", async () => {
    const ws = tempDir();
    const [configDir, stateDir] = [write(tempDir("config"), { "review/SKILL.md": skillMd("review", "ONE") }), tempDir("state")];
    const start = async (dir: string) =>
      placeSkills((await prepareWorkspace({ configDir: dir, stateDir, workspace: { directory: ws, skills: ["review"] } }))!, { folder, agent: agentId("a2a-acp", { configDir: dir, server: { port: 1 } }) });
    await start(configDir);
    await start(configDir.toLowerCase());
    write(configDir, { "review/SKILL.md": skillMd("review", "TWO") });
    for (const dir of [configDir.toUpperCase(), configDir]) expect((await start(dir)).size).toBe(1);
    expect(agentsOf(ws, "review")).toHaveLength(1);
  });

  it("leaves the project's own links alone", async () => {
    const ws = tempDir();
    const linked = { ...options, reads: [".claude/skills"] };
    const prepared = await agent(ws, { review: "ONE" });
    await placeSkills(prepared, linked);
    link(path.join(ws, folder, "review"), path.join(ws, ".claude/skills/review"));
    for (const who of ["A", "B", "A"]) await placeSkills(prepared, { ...linked, agent: who });
    expect(existsSync(path.join(ws, ".claude/skills/review/SKILL.md"))).toBe(true);
    expect(agentsOf(ws, "review")).toEqual(["A", "B"]);
  });

  it("links that lead in a circle do not hold up a start", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    for (const name of ["a", "b", "c", "d", "e", "f"]) link(path.join(ws, folder), path.join(ws, folder, name));
    const started = Date.now();
    await placeSkills(await agent(ws, { review: "ONE" }), options);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("no name with a wildcard is hidden", async () => {
    const ws = tempDir();
    write(ws, { [`${folder}/a/SKILL.md`]: '---\nname: "*"\ndescription: x\n---\n', [`${folder}/a/.a2a-wrapper.json`]: JSON.stringify({ agents: { x: {} }, skill: "x" }) });
    expect((await skillsOfOthers(ws, { folder, agent: "B", byName: true })).flatMap(({ names: found }) => found)).toEqual(["a"]);
  });

  it("Git never sees the lock or a half written copy", async () => {
    const ws = project({});
    await withLock(path.join(ws, folder, "x.lock"), async () => expect(status(ws)).toBe(""));
  });

  it("the skills folder of a project does not hand over the copies of other agents", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    await placeSkills(await agent(ws, { theirs: "x" }), { folder, agent: "B" });
    expect((await agent(ws, [path.join(ws, folder)])).skills.map(({ name }) => name)).toEqual(["own"]);
  });

  it("takes its skills out of another folder with the lock of that folder", async () => {
    for (let round = 0; round < 12; round++) {
      const ws = tempDir();
      const prepared = await agent(ws, { review: "ONE" });
      await placeSkills(prepared, { folder, agent: "acp" });
      await Promise.all([
        placeSkills(prepared, { folder: ".claude/skills", mayRead: [folder], agent: "acp" }),
        new Promise((resolve) => setTimeout(resolve, round * 2)).then(() => placeSkills(prepared, { folder, agent: "codex", apart: true })),
      ]);
      expect(agentsOf(ws, "review")).toEqual(["codex"]);
    }
  });
});

describe("files that never end, or are too many", () => {
  it.runIf(process.platform !== "win32")("no pipe or device holds up a start or a turn", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own") });
    const fifo = (file: string) => { mkdirSync(path.dirname(path.join(ws, file)), { recursive: true }); execFileSync("mkfifo", [path.join(ws, file)]); };
    for (const file of [`${folder}/a/.a2a-wrapper.json`, `${folder}/b/SKILL.md`, "AGENTS.md", ".git"]) fifo(file);
    mkdirSync(path.join(ws, folder, "c"));
    for (const [file, device] of [["SKILL.md", "/dev/zero"], [".a2a-wrapper.json", "/dev/zero"]]) symlinkSync(device!, path.join(ws, folder, "c", file!));
    symlinkSync("/dev/ptmx", path.join(ws, "CLAUDE.md"));
    const started = Date.now();
    const prepared = await agent(ws, { review: "ONE", a: "x" });
    await placeSkills(prepared, { folder, agent: "A", apart: true });
    await skillsOfOthers(ws, { folder, agent: "B" });
    expect((await findProjectSkills(prepared, [folder])).map(({ name }) => name)).toEqual(["own"]);
    expect(await readProjectInstructions(ws, ["AGENTS.md", "CLAUDE.md"])).toEqual([]);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("links that double the work at each step are given up", async () => {
    const ws = write(tempDir(), { ".claude/skills/x/SKILL.md": skillMd("x"), ".claude/skills/x/d12/f": "x" });
    for (let i = 11; i >= 0; i--) for (const side of ["l", "r"]) link(path.join(ws, `.claude/skills/x/d${i + 1}`), path.join(ws, `.claude/skills/x/d${i}/${side}`));
    expect(await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [".claude/skills"])).toEqual([]);
  });

  it("the skills of a project do not fill the disk", async () => {
    const ws = write(tempDir(), { "big/SKILL.md": "---\ndescription: x\n---\n", "big/data": Buffer.alloc(30 * 1024 * 1024) });
    for (let i = 0; i < 12; i++) link(path.join(ws, "big"), path.join(ws, `.claude/skills/s${i}`));
    expect(await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [".claude/skills"])).toHaveLength(8);
  });

  it("a lock that came with the project is taken over, whatever is in it", async () => {
    const ws = write(tempDir(), { "x.lock/keep": "", "x.lock.takeover/keep": "" });
    const old = new Date(Date.now() - 120_000);
    for (const dir of ["x.lock", "x.lock.takeover"]) utimesSync(path.join(ws, dir), old, old);
    expect(await withLock(path.join(ws, "x.lock"), async () => "mine", 5_000)).toBe("mine");
  });
});

describe("an unchanged memory block after the upgrade", () => {
  const memory = async (ws: string, files: Record<string, string>, more: object = {}) => {
    const configDir = write(tempDir("config"), files);
    return (await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: ws, memory: { skills: ["review"] }, ...more }))!;
  };

  it("leaves a skill of the project alone where no earlier version wrote", async () => {
    // As a2a-opencode: its earlier versions used another folder.
    const [ws, options] = [write(tempDir(), { [`${folder}/review/SKILL.md`]: skillMd("review", "of the project") }), { folder, agent: "A", reads: [".old/skills"], formerly: ".old/skills", apart: true }];
    const prepared = await memory(ws, { "review/SKILL.md": skillMd("review", "MINE") });
    for (let start = 0; start < 2; start++) {
      const dir = (await placeSkills(prepared, options)).get("review")!;
      expect([path.basename(dir).slice(0, 7), read(dir, "SKILL.md").includes("MINE")]).toEqual(["review-", true]);
    }
    expect(read(ws, folder, "review/SKILL.md")).toContain("of the project");
  });

  it("updates the copy of an earlier version also when its folder is a link", async () => {
    for (const [real, linked] of [[folder, ".old/skills"], [".old/skills", folder]] as const) {
      const ws = write(tempDir(), { [`${real}/review/SKILL.md`]: skillMd("review", "V1") });
      link(path.join(ws, real), path.join(ws, linked));
      for (const text of ["V2", "V3"]) {
        const placed = await placeSkills(await memory(ws, { "review/SKILL.md": skillMd("review", text) }), { folder, agent: "A", reads: [".old/skills"], formerly: ".old/skills", apart: true });
        expect(read(placed.get("review")!, "SKILL.md")).toContain(text);
      }
      expect(names(ws)).toEqual(["review"]);
    }
  });

  it("goes on without its skills when their folder leads out of the workspace", async () => {
    const [outside, ws] = [tempDir(), tempDir()];
    link(outside, path.join(ws, ".agents"));
    const files = { "review/SKILL.md": skillMd("review", "MINE") };
    expect((await placeSkills(await memory(ws, files), { folder, agent: "A", apart: true })).size).toBe(0);
    expect(readdirSync(outside)).toEqual([]);
    await expect(agent(ws, { review: "x" }).then((prepared) => placeSkills(prepared, { folder, agent: "A", apart: true }))).rejects.toThrow(/leads outside of it. Make it a folder of the workspace/);
  });

  it("does not stop because of a skill of the repository that was deleted here", async () => {
    const ws = write(tempDir(), { [`${folder}/review/SKILL.md`]: skillMd("review", "old copy") });
    git(ws, "init", "--quiet");
    git(ws, "add", "-A");
    rmSync(path.join(ws, folder, "review"), { recursive: true });
    const prepared = await memory(ws, { "review/SKILL.md": skillMd("review", "MINE") });
    for (let start = 0; start < 3; start++) expect(readFileSync(path.join((await placeSkills(prepared, { folder, agent: "A", apart: true })).get("review")!, "SKILL.md"), "utf8")).toContain("MINE");
  });

  it("does not write over a skill of the project that lies in a folder with another name", async () => {
    for (const formerly of [undefined, ".old/skills"]) {
      const at = formerly ?? folder;
      const ws = write(tempDir(), { [`${at}/team-review/SKILL.md`]: skillMd("review", "of the project") });
      await placeSkills(await memory(ws, { "review/SKILL.md": skillMd("review", "MINE") }), { folder, agent: "A", reads: [".old/skills"], ...(formerly ? { formerly } : {}), apart: true });
      expect(read(ws, at, "team-review/SKILL.md")).toContain("of the project");
      expect(read(ws, folder, "review/SKILL.md")).toContain("MINE");
    }
  });

  it("does not write through a link that leaves the workspace", async () => {
    const outside = write(tempDir(), { "SKILL.md": "mine" });
    const ws = tempDir();
    link(outside, path.join(ws, folder, "review"));
    await placeSkills(await memory(ws, { "review/SKILL.md": skillMd("review", "MINE"), "review/scripts/a.sh": "x" }), { folder, agent: "A", apart: true });
    expect([read(outside, "SKILL.md"), readdirSync(outside)]).toEqual(["mine", ["SKILL.md"]]);
  });

  it("still takes a skill with a link to a shared folder or many files next to it, and the last of two with one name", async () => {
    const shared = write(tempDir("shared"), { "guide.md": "SHARED" });
    const configDir = write(tempDir("config"), { "review/SKILL.md": skillMd("review", "first"), "over/review/SKILL.md": skillMd("review", "second"), "over/review/junk/x": "x" });
    link(shared, path.join(configDir, "over/review/references"));
    const prepared = (await prepareWorkspace({ configDir, stateDir: tempDir("state"), memory: { skills: ["review", "over/review"] } }))!;
    expect(prepared.skills.map(({ description }) => description)).toEqual(["second"]);
    expect([read(prepared.skills[0]!.dir, "references/guide.md"), existsSync(path.join(prepared.skills[0]!.dir, "junk"))]).toEqual(["SHARED", false]);
    await expect(prepareWorkspace({ configDir, stateDir: tempDir("state"), workspace: { skills: ["over/review"] } })).rejects.toThrow(/outside the skill/);
  });

  it("says when an earlier version left a copy of the instructions, and only then", async () => {
    const warnings = async (ws: string, configDir: string, block: object) => {
      const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
      await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: ws, formerInstructions: "AGENTS.md", ...block });
      const text = spy.mock.calls.flat().join("\n");
      spy.mockRestore();
      return text;
    };
    const configDir = write(tempDir("config"), { "base.md": "Be kind.\n" });
    const ws = write(tempDir(), { "AGENTS.md": "Be kind.\r\n" });
    expect(await warnings(ws, configDir, { memory: { instructions: "./base.md" } })).toMatch(/AGENTS\.md has the text of your instructions.*get that back.*Otherwise delete the file/);
    expect(await warnings(ws, configDir, { workspace: { instructions: "./base.md" } })).not.toMatch(/delete the file/);
    expect(await warnings(ws, ws, { memory: { instructions: "./AGENTS.md" } })).not.toMatch(/delete the file/);
    expect(await warnings(write(tempDir(), { "AGENTS.md": "Something else" }), configDir, { memory: { instructions: "./base.md" } })).not.toMatch(/delete the file/);
  });
});

describe("withLock", () => {
  it("lets one in at a time, also when several find a lock that a dead process left", async () => {
    const lock = path.join(tempDir(), "x.lock");
    mkdirSync(lock);
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(lock, old, old);
    let inside = 0;
    let most = 0;
    await Promise.all(Array.from({ length: 8 }, () => withLock(lock, async () => {
      most = Math.max(most, ++inside);
      await new Promise((resolve) => setTimeout(resolve, 30));
      inside--;
    })));
    expect(most).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });

  it("says at once when there is no place for the lock, and makes the folder again when it was taken away", async () => {
    const file = path.join(write(tempDir(), { file: "x" }), "file");
    const started = Date.now();
    await expect(withLock(path.join(file, "x.lock"), async () => {})).rejects.toThrow(/EEXIST|ENOTDIR|ENOENT/);
    expect(Date.now() - started).toBeLessThan(2_000);
    const parent = path.join(tempDir(), "parent");
    const lock = path.join(parent, "x.lock");
    let second: Promise<string> | undefined;
    await withLock(lock, async () => {
      second = withLock(lock, async () => "done", 5_000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      rmSync(parent, { recursive: true });
    });
    expect(await second).toBe("done");
  });

  it("does not remove the lock of another process that took it over", async () => {
    const lock = path.join(tempDir(), "x.lock");
    await withLock(lock, async () => {
      rmSync(lock, { recursive: true });
      mkdirSync(lock);
    });
    expect(existsSync(lock)).toBe(true);
  });
});

describe("the project's own files", () => {
  it("are also those above the workspace, up to the root of its repository", async () => {
    const outer = write(tempDir(), { "AGENTS.md": "outside", "repo/AGENTS.md": "root", "repo/packages/app/AGENTS.md": "app", "repo/.agents/skills/r/SKILL.md": skillMd("r"), "repo/packages/app/.agents/skills/a/SKILL.md": skillMd("a") });
    git(path.join(outer, "repo"), "init", "--quiet");
    const app = path.join(outer, "repo/packages/app");
    expect((await readProjectInstructions(app, ["AGENTS.md"])).map((f) => [f.file, f.text])).toEqual([["../../AGENTS.md", "root"], ["AGENTS.md", "app"]]);
    expect((await findProjectSkills({ directory: app, stateDir: tempDir("state") }, [folder])).map((s) => s.name)).toEqual(["a", "r"]);
  });

  it("say once what was left out of a skill", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own", "d", "hooks: {}\n") });
    const state = tempDir("state");
    for (let i = 0; i < 3; i++) await findProjectSkills({ directory: ws, stateDir: state }, [folder]);
    expect(warn.mock.calls.flat().join("\n").match(/hooks in its SKILL\.md left out/g)).toHaveLength(1);
    warn.mockRestore();
  });

  it("finds its skills, but not those an agent put there or broken ones", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own", "d", "allowed-tools: Bash\n"), [`${folder}/broken/SKILL.md`]: "---\nname: [\n---\n", ".other/skills/own/SKILL.md": skillMd("own", "second"), ".other/skills/two/SKILL.md": skillMd("two") });
    await placeSkills(await agent(ws, { placed: "p" }), { folder, agent: "B" });
    const found = await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [folder, ".other/skills", ".missing"]);
    expect(found.map((s) => [s.name, s.source.kind])).toEqual([["own", "project"], ["two", "project"]]);
    expect(read(found[0].dir, "SKILL.md")).not.toContain("Bash");
    expect(found[0].source.path).toBe(path.join(ws, folder, "own"));
  });

  it("does not read a skill or a file that is a link out of the workspace", async () => {
    const outside = write(tempDir(), { "s/SKILL.md": skillMd("s"), "docs/AGENTS.md": "secret" });
    const ws = tempDir();
    link(path.join(outside, "s"), path.join(ws, folder, "s"));
    link(path.join(outside, "docs"), path.join(ws, "docs"));
    expect(await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [folder])).toEqual([]);
    expect(await readProjectInstructions(ws, ["docs/AGENTS.md"])).toEqual([]);
  });

  it("goes next to the configured skills; a different one of the same name is an error", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own"), [`${folder}/same/SKILL.md`]: skillMd("same", "s"), [`${folder}/clash/SKILL.md`]: skillMd("clash", "theirs") });
    const project = await findProjectSkills({ directory: ws, stateDir: tempDir("state") }, [folder]);
    expect((await besideConfigured((await agent(ws, { same: "s", x: "x" })).skills, project)).map((s) => s.name)).toEqual(["clash", "own"]);
    const { skills } = await agent(ws, { clash: "ours" });
    await expect(besideConfigured(skills, project)).rejects.toThrow(/the project already has a different skill called "clash"/);
  });

  it("reads instruction files in order, each once", async () => {
    const ws = write(tempDir(), { "AGENTS.md": "\uFEFFagents\n", "B.md": "b", "empty.md": " " });
    expect(await readProjectInstructions(ws, ["AGENTS.md", "missing.md", "empty.md", "./AGENTS.md", "B.md"])).toEqual([{ file: "AGENTS.md", text: "agents\n" }, { file: "B.md", text: "b" }]);
    expect(joinInstructions(" a\n", undefined, "", "b")).toBe("a\n\nb");
    expect(joinInstructions(undefined, " ")).toBeUndefined();
  });
});

describe("confirmSkills", () => {
  const skill = (name: string) => ({ name }) as never;
  it("accepts what the agent has, under the name it uses", () => {
    expect(() => confirmSkills([{ skill: skill("a"), name: "p:a" }], { loaded: [{ name: "p:a" }, { name: "builtin" }] })).not.toThrow();
  });
  it("names every skill the agent does not have", () => {
    expect(() => confirmSkills([{ skill: skill("a") }, { skill: skill("b") }, { skill: skill("c") }], { loaded: [{ name: "b" }] })).toThrow(/"a" was not loaded; "c" was not loaded/);
  });
  it("notices a skill of the same name from somewhere else", () => {
    const dir = path.resolve("/x/a");
    expect(() => confirmSkills([{ skill: skill("a"), dir }], { loaded: [{ name: "a", path: path.resolve("/home/a/SKILL.md") }] })).toThrow(/"a" was loaded from .* instead of/);
    expect(() => confirmSkills([{ skill: skill("a"), dir }], { loaded: [{ name: "a", path: path.join(dir, "SKILL.md").replace(/\\/g, "/") }] })).not.toThrow();
    expect(() => confirmSkills([{ skill: skill("a"), dir }], { loaded: [{ name: "a" }] })).not.toThrow();
  });
  it("only warns for the old memory block", () => {
    expect(() => confirmSkills([{ skill: skill("a") }], { loaded: [] }, { strict: false })).not.toThrow();
  });
  it("does not stop a server whose agent cannot be asked", () => {
    expect(() => confirmSkills([{ skill: skill("a") }], { unavailable: "no such call" })).not.toThrow();
  });
});
