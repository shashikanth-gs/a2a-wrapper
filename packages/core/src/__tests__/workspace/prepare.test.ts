import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyWorkspaceBlock, assembleSkills, prepareWorkspace } from "../../workspace/index.js";
import { skillMd, tempDir, write } from "./helpers.js";

// Many small files, which is slow on Windows when other suites run at the same time.
vi.setConfig({ testTimeout: 30_000 });

const setup = (files: Record<string, string | Buffer> = {}) => ({ configDir: write(tempDir("config"), files), stateDir: tempDir("state") });
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8");
/** A folder link that needs no special right on Windows. */
const link = (target: string, at: string) => { mkdirSync(path.dirname(at), { recursive: true }); symlinkSync(target, at, "junction"); };

describe("the workspace block", () => {
  it("is optional", async () => {
    await expect(prepareWorkspace(setup())).resolves.toBeUndefined();
  });

  it("reads instructions from a file next to the config, or from the config", async () => {
    const s = setup({ "base.md": "\uFEFFBe brief.\n" });
    expect((await prepareWorkspace({ ...s, workspace: { instructions: "./base.md" } }))?.instructions).toBe("Be brief.\n");
    expect((await prepareWorkspace({ ...s, workspace: { instructions: { text: "Be kind." } } }))?.instructions).toBe("Be kind.");
  });

  it("copies every file of a skill, and makes them the same at every start", async () => {
    const binary = Buffer.from([0, 255, 1, 254]);
    const s = setup({
      "skills/pdf/SKILL.md": skillMd("pdf"), "skills/pdf/FORMS.md": "forms", "skills/pdf/templates/a/b.txt": "t",
      "skills/pdf/scripts/run.sh": "echo", "skills/pdf/assets/x.bin": binary, "skills/pdf/.hidden": "h", "skills/pdf/.git/config": "no",
    });
    const first = (await prepareWorkspace({ ...s, workspace: { skills: ["./skills/pdf"] } }))!;
    expect(first.skills).toHaveLength(1);
    const [skill] = first.skills;
    expect(skill).toMatchObject({ name: "pdf", description: "pdf does things", hasScripts: true, removedFields: [], source: { kind: "local" } });
    expect(path.basename(skill.dir)).toBe("pdf");
    expect(path.relative(s.stateDir, skill.dir)).not.toMatch(/^\.\./);
    for (const [file, content] of [["FORMS.md", "forms"], ["templates/a/b.txt", "t"], ["scripts/run.sh", "echo"], [".hidden", "h"]]) expect(read(skill.dir, file)).toBe(content);
    expect(readFileSync(path.join(skill.dir, "assets/x.bin")).equals(binary)).toBe(true);
    expect(existsSync(path.join(skill.dir, ".git"))).toBe(false);
    expect((await prepareWorkspace({ ...s, workspace: { skills: ["./skills/pdf"] } }))!.skills[0].dir).toBe(skill.dir);
  });

  it("repairs a copy that was changed", async () => {
    const s = setup({ "a/SKILL.md": skillMd("a") });
    const options = { ...s, workspace: { skills: ["./a"] } };
    const { dir } = (await prepareWorkspace(options))!.skills[0];
    writeFileSync(path.join(dir, "SKILL.md"), skillMd("a", "do something else"));
    writeFileSync(path.join(dir, "extra.sh"), "x");
    expect((await prepareWorkspace(options))!.skills[0].dir).toBe(dir);
    expect(read(dir, "SKILL.md")).toBe(skillMd("a"));
    expect(existsSync(path.join(dir, "extra.sh"))).toBe(false);
  });

  it("takes all skills of a folder", async () => {
    const s = setup({ "skills/b/SKILL.md": skillMd("b"), "skills/a/SKILL.md": skillMd("a"), "skills/README.md": "x", "skills/notes/x.md": "x", "skills/.old/SKILL.md": skillMd("old") });
    expect((await prepareWorkspace({ ...s, workspace: { skills: ["skills"] } }))!.skills.map((x) => x.name)).toEqual(["a", "b"]);
  });

  it("names the copy after the skill, not after its folder", async () => {
    const s = setup({ "folder/SKILL.md": skillMd("real-name") });
    expect(path.basename((await prepareWorkspace({ ...s, workspace: { skills: ["folder"] } }))!.skills[0].dir)).toBe("real-name");
  });

  it.each(["workspace", "memory"])("with A2A_UNTRUSTED_SKILLS, a local skill of the %s block gets no rights either", async (block) => {
    const files = { "a/SKILL.md": skillMd("a", "d", "allowedTools: [Bash]\nhooks: {PreToolUse: []}\nlicense: MIT\n"), "a/inner/SKILL.md": skillMd("inner") };
    const configDir = write(tempDir("config"), files);
    const load = async () => (await prepareWorkspace({ configDir, stateDir: tempDir("state"), directory: tempDir(), [block]: { skills: ["./a"] } }))!.skills[0]!;
    const saved = process.env["A2A_UNTRUSTED_SKILLS"];
    try {
      for (const value of ["1", "true"]) {
        process.env["A2A_UNTRUSTED_SKILLS"] = value;
        const skill = await load();
        expect(skill.removedFields.sort()).toEqual(["allowed-tools", "hooks"]);
        expect(skill.allowedTools).toBeUndefined();
        expect(read(skill.dir, "SKILL.md")).toMatch(/license/);
        expect(read(skill.dir, "SKILL.md")).not.toMatch(/allowed|hooks/i);
        expect(existsSync(path.join(skill.dir, "inner", "SKILL.md"))).toBe(false);
      }
      for (const value of ["", "0", "false"]) {
        process.env["A2A_UNTRUSTED_SKILLS"] = value;
        expect(read((await load()).dir, "SKILL.md")).toMatch(/hooks/);
      }
    } finally {
      if (saved === undefined) delete process.env["A2A_UNTRUSTED_SKILLS"];
      else process.env["A2A_UNTRUSTED_SKILLS"] = saved;
    }
  });

  it("keeps allowed-tools and hooks of the operator's own skill", async () => {
    const s = setup({ "a/SKILL.md": skillMd("a", "d", "allowed-tools: Read\n") });
    const [skill] = (await prepareWorkspace({ ...s, workspace: { skills: ["a"] } }))!.skills;
    expect(read(skill.dir, "SKILL.md")).toContain("allowed-tools: Read");
  });

  it.each([
    ["a missing instructions file", { instructions: "no.md" }, /instructions file .*no\.md" does not exist/],
    ["an empty instructions file", { instructions: "empty.md" }, /is empty/],
    ["a missing skill folder", { skills: ["nope"] }, /skill folder .*nope" does not exist/],
    ["a folder without a skill", { skills: ["empty"] }, /has no SKILL\.md/],
    ["a broken skill", { skills: ["broken"] }, /broken" cannot be used: SKILL\.md has no description/],
    ["two skills with one name", { skills: ["one", "two"] }, /two different skills are called/],
    ["a missing workspace folder", { directory: "gone" }, /workspace folder .*gone" does not exist/],
    ["an unknown setting", { skill: [] }, /unknown setting "skill" \(known: directory, instructions, skills\)/],
    ["an unknown setting of a Git skill", { skills: [{ git: "https://x/y", branch: "main" }] }, /skills\[0\] has an unknown setting "branch"/],
    ["a Git skill without a URL", { skills: [{ path: "x" }] }, /skills\[0\]\.git must be a repository URL/],
    ["an empty list of paths", { skills: [{ git: "https://x/y", path: [] }] }, /skills\[0\]\.path/],
    ["skills that are no list", { skills: "x" }, /skills must be a list/],
  ])("does not start with %s", async (_name, workspace, message) => {
    const s = setup({ "empty.md": " \n", "empty/x.md": "", "broken/SKILL.md": "---\nname: broken\n---\n", "one/SKILL.md": skillMd("same", "one"), "two/SKILL.md": skillMd("Same", "two") });
    await expect(prepareWorkspace({ ...s, workspace: workspace as never })).rejects.toThrow(message);
  });

  it("accepts the same skill named twice", async () => {
    const s = setup({ "a/SKILL.md": skillMd("a") });
    expect((await prepareWorkspace({ ...s, workspace: { skills: ["a", "./a"] } }))!.skills).toHaveLength(1);
  });

  it("follows a link inside a skill and refuses one that leaves it", async () => {
    const s = setup({ "ok/SKILL.md": skillMd("ok"), "ok/real/x.txt": "x", "bad/SKILL.md": skillMd("bad"), "loop/SKILL.md": skillMd("loop"), "secret/key.txt": "secret" });
    link(path.join(s.configDir, "ok/real"), path.join(s.configDir, "ok/alias"));
    link(path.join(s.configDir, "secret"), path.join(s.configDir, "bad/scripts"));
    link(path.join(s.configDir, "loop"), path.join(s.configDir, "loop/again"));
    const [ok] = (await prepareWorkspace({ ...s, workspace: { skills: ["ok"] } }))!.skills;
    expect(read(ok.dir, "alias/x.txt")).toBe("x");
    await expect(prepareWorkspace({ ...s, workspace: { skills: ["bad"] } })).rejects.toThrow(/"scripts" is a link to a place outside the skill/);
    await expect(prepareWorkspace({ ...s, workspace: { skills: ["loop"] } })).rejects.toThrow(/link to a folder it is in/);
  });

  it("reads a folder as Kubernetes mounts it: links to a hidden folder next to them", async () => {
    const s = setup({ "a/..2027_01_01/SKILL.md": skillMd("a"), "a/..2027_01_01/docs/x.md": "x", "a/SKILL.md": skillMd("a") });
    link(path.join(s.configDir, "a/..2027_01_01"), path.join(s.configDir, "a/..data"));
    link(path.join(s.configDir, "a/..data/docs"), path.join(s.configDir, "a/docs"));
    const [skill] = (await prepareWorkspace({ ...s, workspace: { skills: ["a"] } }))!.skills;
    expect(readdirSync(skill.dir).sort()).toEqual(["SKILL.md", "docs"]);
    expect(read(skill.dir, "docs/x.md")).toBe("x");
  });

  it("refuses a skill with too many files", async () => {
    const files: Record<string, string> = { "big/SKILL.md": skillMd("big") };
    for (let i = 0; i < 1000; i++) files[`big/f/${i}`] = "";
    await expect(prepareWorkspace({ ...setup(files), workspace: { skills: ["big"] } })).rejects.toThrow(/more than 1000 files/);
  });

  it("replaces environment variables in paths", async () => {
    const s = setup({ "a/SKILL.md": skillMd("a") });
    process.env["A2A_TEST_SKILLS"] = s.configDir;
    try {
      expect((await prepareWorkspace({ ...s, configDir: tempDir(), workspace: { skills: ["${A2A_TEST_SKILLS}/a"] } }))!.skills).toHaveLength(1);
    } finally {
      delete process.env["A2A_TEST_SKILLS"];
    }
  });

  it("uses the wrapper's own setting for the folder when it has one: a flag may have set it", async () => {
    const s = setup();
    const [flag, block] = [tempDir(), tempDir()];
    expect((await prepareWorkspace({ ...s, directory: flag, workspace: { directory: block } }))!.directory).toBe(flag);
    expect((await prepareWorkspace({ ...s, workspace: { directory: block } }))!.directory).toBe(block);
  });
});

describe("one block for several agents", () => {
  it("is read from its own file, with paths from there", async () => {
    const s = setup({ "shared/workspace.json": JSON.stringify({ $comment: "x", instructions: "base.md", skills: ["skills/a"] }), "shared/base.md": "Shared.", "shared/skills/a/SKILL.md": skillMd("a") });
    const prepared = (await prepareWorkspace({ ...s, workspace: "./shared/workspace.json" }))!;
    expect(prepared).toMatchObject({ instructions: "Shared.", skills: [{ name: "a" }] });
  });

  it("names the file when something is wrong with it", async () => {
    const s = setup({ "bad.json": "{", "typo.json": '{"skils":[]}' });
    await expect(prepareWorkspace({ ...s, workspace: "bad.json" })).rejects.toThrow(/could not read the shared workspace file .*bad\.json/);
    await expect(prepareWorkspace({ ...s, workspace: "typo.json" })).rejects.toThrow(/typo\.json\) has an unknown setting "skils"/);
  });
});

describe("the deprecated memory block", () => {
  it("works like the workspace block, but warns where that refuses", async () => {
    const s = setup({ "i.md": "Hi.", "a/SKILL.md": skillMd("a"), "bad/SKILL.md": "x" });
    const directory = path.join(s.configDir, "not-there");
    const prepared = (await prepareWorkspace({ ...s, memory: { instructions: "i.md", skills: ["a", "gone", "bad"] }, directory }))!;
    expect(existsSync(directory)).toBe(false);
    await prepareWorkspace({ ...s, memory: {}, directory, createForMemory: true });
    expect(existsSync(directory)).toBe(true); // what some wrappers have always done
    expect(prepared).toMatchObject({ instructions: "Hi.", includeProject: false, skills: [{ name: "a" }] });
    expect((await prepareWorkspace({ ...s, memory: { instructions: "gone.md" } }))!.instructions).toBeUndefined();
  });

  it("cannot be combined with it", async () => {
    await expect(prepareWorkspace({ ...setup(), workspace: {}, memory: {} })).rejects.toThrow(/both "workspace" and "memory"/);
  });
});

describe("applyWorkspaceBlock, for config loaders", () => {
  const section = { name: "agent", directoryKey: "cwd" };
  it("leaves a config without the block alone", () => {
    const config = { agent: { cwd: "x" }, memory: {} };
    expect(applyWorkspaceBlock(config, "/", section)).toBe(config);
  });

  it("copies the folder into the wrapper's own setting and makes every path absolute", () => {
    const dir = tempDir();
    const out = applyWorkspaceBlock({ agent: { model: "m" }, workspace: { directory: "ws", instructions: "i.md", skills: ["s", { git: "https://h/r" }] } }, dir, section) as any;
    expect(out).toEqual({
      agent: { model: "m", cwd: path.join(dir, "ws") },
      workspace: { directory: path.join(dir, "ws"), instructions: path.join(dir, "i.md"), skills: [path.join(dir, "s"), { git: "https://h/r" }] },
    });
  });

  it("refuses two different folders, and accepts the same one twice", () => {
    const dir = tempDir();
    expect(() => applyWorkspaceBlock({ agent: { cwd: "/other" }, workspace: { directory: "ws" } }, dir, section)).toThrow(/"workspace\.directory" .* and "agent\.cwd" .* different folders/);
    expect(() => applyWorkspaceBlock({ agent: { cwd: path.join(dir, "ws") }, workspace: { directory: "ws" } }, dir, section)).not.toThrow();
    if (process.platform === "win32") expect(() => applyWorkspaceBlock({ agent: { cwd: path.join(dir, "ws").toUpperCase() }, workspace: { directory: "ws" } }, dir, section)).not.toThrow();
  });

  it("refuses both blocks", () => {
    expect(() => applyWorkspaceBlock({ workspace: {}, memory: {} }, "/", section)).toThrow(/"memory" is the old name/);
  });
});

describe("assembleSkills", () => {
  it("does not write a large set again that is already there", async () => {
    const files: Record<string, string> = {};
    for (const name of ["a", "b", "c"]) {
      files[`${name}/SKILL.md`] = skillMd(name);
      for (let i = 0; i < 400; i++) files[`${name}/f/${i}`] = "";
    }
    const s = setup(files);
    const { skills } = (await prepareWorkspace({ ...s, workspace: { skills: ["a", "b", "c"] } }))!;
    const dir = await assembleSkills(s.stateDir, "set", skills);
    const before = statSync(dir).birthtimeMs;
    expect(await assembleSkills(s.stateDir, "set", skills)).toBe(dir);
    expect(statSync(dir).birthtimeMs).toBe(before);
  });

  it("puts skills and the wrapper's own files into one folder, the same for the same content", async () => {
    const s = setup({ "a/SKILL.md": skillMd("a"), "a/x/y.txt": "y", "b/SKILL.md": skillMd("b") });
    const { skills } = (await prepareWorkspace({ ...s, workspace: { skills: ["a", "b"] } }))!;
    const dir = await assembleSkills(s.stateDir, "set", skills, { ".meta/plugin.json": "{}" });
    expect(path.basename(dir)).toBe("set");
    expect(read(dir, ".meta/plugin.json")).toBe("{}");
    expect(read(dir, "skills/a/x/y.txt")).toBe("y");
    expect(read(dir, "skills/b/SKILL.md")).toBe(skillMd("b"));
    expect(await assembleSkills(s.stateDir, "set", skills, { ".meta/plugin.json": "{}" })).toBe(dir);
    expect(await assembleSkills(s.stateDir, "set", skills.slice(1), { ".meta/plugin.json": "{}" })).not.toBe(dir);
  });
});
