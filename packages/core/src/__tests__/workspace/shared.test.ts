/** Several agents and the project itself in one workspace folder. */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  agentId, besideConfigured, confirmSkills, findProjectSkills, joinInstructions, placeSkills, prepareWorkspace, readProjectInstructions, type PreparedWorkspace,
} from "../../workspace/index.js";
import { git, repository, skillMd, tempDir, write } from "./helpers.js";

vi.setConfig({ testTimeout: 30_000 });

const folder = ".agents/skills";
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");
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
    expect(JSON.parse(read(ws, folder, "a/.a2a-wrapper.json")).agents).toEqual(["A", "B"]);
    await placeSkills(await agent(ws, []), { folder, agent: "A" });
    expect(JSON.parse(read(ws, folder, "a/.a2a-wrapper.json")).agents).toEqual(["B"]);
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
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "new"));
    expect(JSON.parse(read(ws, folder, "a/.a2a-wrapper.json"))).toMatchObject({ agents: ["A", "B"], source: { kind: "git", commit: repo.head() } });
  });

  it("lets an agent that is alone change where its skill comes from", async () => {
    const ws = tempDir();
    await placeSkills(await agent(ws, { a: "one" }), { folder, agent: "A" });
    await placeSkills(await agent(ws, { a: "two" }), { folder, agent: "A" });
    expect(read(ws, folder, "a/SKILL.md")).toBe(skillMd("a", "two"));
  });

  it("never replaces a skill of the project", async () => {
    const ws = write(tempDir(), { [`${folder}/a/SKILL.md`]: skillMd("a", "the project's"), [`${folder}/same/SKILL.md`]: skillMd("same", "s").replace(/\n/g, "\r\n"), [`${folder}/same/extra`]: "x" });
    await expect(placeSkills(await agent(ws, { a: "ours" }), { folder, agent: "A" })).rejects.toThrow(/the project already has a different skill called "a"/);
    await placeSkills(await agent(ws, { same: "s" }), { folder, agent: "A" });
    expect(read(ws, folder, "same/extra")).toBe("x");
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
    for (const name of ["a", "b"]) expect(JSON.parse(read(ws, folder, name, ".a2a-wrapper.json")).agents.sort()).toEqual(Array.from({ length: 8 }, (_, i) => `agent-${i}`));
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

describe("the project's own files", () => {
  it("finds its skills, but not those an agent put there or broken ones", async () => {
    const ws = write(tempDir(), { [`${folder}/own/SKILL.md`]: skillMd("own", "d", "allowed-tools: Bash\n"), [`${folder}/broken/SKILL.md`]: "x", ".other/skills/own/SKILL.md": skillMd("own", "second"), ".other/skills/two/SKILL.md": skillMd("two") });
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
    expect(besideConfigured((await agent(ws, { same: "s", x: "x" })).skills, project).map((s) => s.name)).toEqual(["clash", "own"]);
    const { skills } = await agent(ws, { clash: "ours" });
    expect(() => besideConfigured(skills, project)).toThrow(/the project already has a different skill called "clash"/);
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
  it("does not stop a server whose agent cannot be asked", () => {
    expect(() => confirmSkills([{ skill: skill("a") }], { unavailable: "no such call" })).not.toThrow();
  });
});
