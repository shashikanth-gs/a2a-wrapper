/**
 * The `workspace` block (and the old `memory`): its folder through `resolveConfig`, its instructions on each way a server takes
 * them, its skills in the project, and the check that the server has them. Without the block nothing of this happens.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRunStore, prepareWorkspace, type LoadedSkill } from "@a2a-wrapper/core";
import { resolveConfig } from "../config/loader.js";
import type { AgentConfig } from "../config/types.js";
import { OpenCodeApiError } from "../opencode/backend.js";
import { OpenCodeProvider } from "../opencode/provider.js";
import { confirmWorkspaceSkills, placeWorkspaceSkills } from "../opencode/workspace.js";
import { FakeBackend, reply } from "./helpers/fake-backend.js";
import { serve, streamText, useConfig } from "./helpers/harness.js";

const ctx = useConfig();
const made: string[] = [];
const saved = { home: process.env["A2A_WRAPPER_HOME"], directory: process.env["DIRECTORY"] };
/** The project folder, and the folder of the config file. */
let ws: string;
let conf: string;

function folder(files: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "a2a-opencode-ws-")));
  made.push(dir);
  return write(dir, files);
}
function write(dir: string, files: Record<string, string>): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}
const skillMd = (name: string, description = `${name} does things`) => `---\nname: ${name}\ndescription: ${description}\n---\n\nDo it.\n`;
const placedIn = (dir: string) => (existsSync(join(dir, ".agents/skills")) ? readdirSync(join(dir, ".agents/skills")).sort() : []);

beforeEach(() => {
  process.env["A2A_WRAPPER_HOME"] = folder();
  delete process.env["DIRECTORY"];
  ws = folder();
  conf = folder({ "base.md": "OUR TEXT\n", "skills/a/SKILL.md": skillMd("a"), "skills/b/SKILL.md": skillMd("b"), "skills/b/scripts/run.sh": "echo\n" });
  ctx.config.configDir = conf;
  ctx.config.opencode.projectDirectory = ws;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const [key, value] of [["A2A_WRAPPER_HOME", saved.home], ["DIRECTORY", saved.directory]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

type SkillAnswer = { skills: LoadedSkill[]; complete: boolean };

/** A fake server that reads the skills in the project's `.agents/skills`, as the real one does, and keeps session instructions. */
class Server extends FakeBackend {
  readonly instructions: string[] = [];
  async skillList(directory?: string): Promise<SkillAnswer> {
    this.calls.push("skillList");
    return { skills: placedIn(directory!).map((name) => ({ name, path: join(directory!, ".agents/skills", name, "SKILL.md") })), complete: true };
  }
  async sessionInstructions(sessionID: string, text: string): Promise<boolean> {
    this.calls.push(`instructions:${sessionID}`);
    this.instructions.push(text);
    return true;
  }
}
const promptText = (backend: FakeBackend, i: number) => backend.prompts[i]!.body.parts[0].text as string;
const provider = (backend: unknown) => new OpenCodeProvider(ctx.config, { backendFactory: async () => backend as never });

describe("the block in a config file", () => {
  const load = (config: object, overrides?: Partial<AgentConfig>) => {
    const file = join(conf, "config.json");
    writeFileSync(file, JSON.stringify(config));
    return resolveConfig(file, overrides);
  };

  it("sets the project directory, from the config file's folder; the variable and the flag still override it", () => {
    const block = { workspace: { directory: "./project", instructions: "./base.md", skills: ["./skills"] } };
    const config = load(block);
    expect(config.opencode.projectDirectory).toBe(join(conf, "project"));
    expect(config.workspace).toEqual({ directory: join(conf, "project"), instructions: join(conf, "base.md"), skills: [join(conf, "skills")] });
    process.env["DIRECTORY"] = "/from/env";
    expect(load(block).opencode.projectDirectory).toBe("/from/env");
    expect(load(block, { opencode: { projectDirectory: "/from/flag" } }).opencode.projectDirectory).toBe("/from/flag");
  });

  it("can be the path of a file that several agents share", () => {
    write(conf, { "shared/workspace.json": JSON.stringify({ directory: "../project" }) });
    expect(load({ workspace: "./shared/workspace.json" }).opencode.projectDirectory).toBe(join(conf, "project"));
  });

  it("refuses a different project directory in the old setting, and the old block next to the new one", () => {
    expect(() => load({ workspace: { directory: "./a" }, opencode: { projectDirectory: "/other" } })).toThrow(/opencode\.projectDirectory/);
    expect(() => load({ workspace: {}, memory: {} })).toThrow(/"memory" is the old name/);
  });

  it("a config without the block is resolved as before", () => {
    const config = load({ opencode: { projectDirectory: "./as-written" } });
    expect(config.workspace).toBeUndefined();
    expect(config.opencode.projectDirectory).toBe("./as-written");
  });
});

describe("without the block", () => {
  for (const kind of ["v1", "v2"] as const) {
    it(`nothing is written, asked or sent (${kind})`, async () => {
      const store = new InMemoryRunStore();
      const backend = new Server({ kind, scripts: [reply("ok")] });
      const { server } = serve(ctx.config, backend, { runStore: store });
      await streamText(server, "hi", "ctx-w");
      await server.registry.drain();
      expect(readdirSync(ws)).toEqual([]);
      expect(backend.calls.filter((c) => /skill|instructions/.test(c))).toEqual([]);
      expect(backend.prompts[0]!.body).toEqual({ parts: [{ type: "text", text: "hi" }] });
      expect((await store.getBinding("ctx-w"))?.session.meta).toEqual({ api: kind });
    });
  }
});

describe("instructions", () => {
  beforeEach(() => {
    ctx.config.workspace = { instructions: "./base.md" };
    ctx.config.opencode.systemPrompt = "PROMPT";
  });

  it("1.x: with every prompt as `system`; the system prompt stays in front of the first message", async () => {
    const { server, backend } = serve(ctx.config, new Server({ scripts: [reply("one"), reply("two")] }));
    await streamText(server, "first", "ctx-1");
    await streamText(server, "second", "ctx-1");
    expect(backend.prompts.map((p) => p.body.system)).toEqual(["OUR TEXT\n", "OUR TEXT\n"]);
    expect(promptText(backend, 0)).toBe("PROMPT\n\n---\nUser request:\nfirst");
    expect(promptText(backend, 1)).toBe("second");
  });

  it("2.x: with the session, when it is created and when it is resumed, before the prompt", async () => {
    const backend = new Server({ kind: "v2", scripts: [reply("one"), reply("two")] });
    const { server } = serve(ctx.config, backend);
    await streamText(server, "first", "ctx-2");
    await streamText(server, "second", "ctx-2");
    expect(backend.instructions).toEqual(["OUR TEXT\n", "OUR TEXT\n"]);
    expect(backend.calls.filter((c) => /^(sessionCreate|sessionGet|instructions|prompt)/.test(c)))
      .toEqual(["sessionCreate", "instructions:ses_1", "prompt:ses_1", "sessionGet:ses_1", "instructions:ses_1", "prompt:ses_1"]);
    expect(promptText(backend, 0)).toBe("PROMPT\n\n---\nUser request:\nfirst");
    expect(backend.prompts[0]!.body).not.toHaveProperty("system");
  });

  it("2.x without that endpoint: in front of the first message, after the system prompt, once per session", async () => {
    const store = new InMemoryRunStore();
    const backend = new Server({ kind: "v2", scripts: [reply("one"), reply("two")] });
    backend.sessionInstructions = async () => false;
    const { server } = serve(ctx.config, backend, { runStore: store });
    await streamText(server, "first", "ctx-3");
    await streamText(server, "second", "ctx-3");
    expect(promptText(backend, 0)).toBe("PROMPT\n\nOUR TEXT\n\n\n---\nUser request:\nfirst");
    expect(promptText(backend, 1)).toBe("second");
    expect((await store.getBinding("ctx-3"))?.session.meta).toMatchObject({ systemPromptSent: true, instructionsSent: true });
  });

  it("2.x: a failure to give them fails the task, and the prompt is not sent without them", async () => {
    const backend = new Server({ kind: "v2", scripts: [reply("one")] });
    backend.sessionInstructions = async () => { throw new OpenCodeApiError("session.instructions: broken", 500); };
    const { server } = serve(ctx.config, backend);
    const { summary } = await streamText(server, "first", "ctx-4");
    expect(JSON.stringify(summary)).toContain("failed");
    expect(backend.prompts).toEqual([]);
  });

  it("a context build gets them too", async () => {
    ctx.config.opencode.systemPrompt = "";
    const v2 = new Server({ kind: "v2", scripts: [reply("built")] });
    await provider(v2).buildContext("look around");
    expect(v2.instructions).toEqual(["OUR TEXT\n"]);
    const v1 = new Server({ scripts: [reply("built")] });
    await provider(v1).buildContext("look around");
    expect(v1.prompts[0]!.body).toMatchObject({ system: "OUR TEXT\n", parts: [{ text: "look around" }] });
  });

  it("2.x: more than a session can keep stops the start", async () => {
    ctx.config.workspace = { instructions: { text: "x".repeat(256 * 1024) } };
    await expect(provider(new Server({ kind: "v2" })).initialize()).rejects.toThrow(/too long for an OpenCode session/);
    await provider(new Server({ kind: "v1" })).initialize();
  });

  it("no file is written for them, whatever the model is called", async () => {
    write(ws, { "CLAUDE.md": "the project's" });
    ctx.config.opencode.model = "anthropic/claude-sonnet-4";
    await provider(new Server()).initialize();
    expect(readdirSync(ws)).toEqual(["CLAUDE.md"]);
    expect(readFileSync(join(ws, "CLAUDE.md"), "utf8")).toBe("the project's");
  });
});

describe("the folder", () => {
  it("is used for the agent when the config was not made by resolveConfig", async () => {
    ctx.config.opencode.projectDirectory = "";
    ctx.config.workspace = { directory: ws };
    const { server, backend } = serve(ctx.config, new Server({ scripts: [reply("ok")] }));
    await streamText(server, "hi");
    expect(backend.sessions.get("ses_1")?.opts?.directory).toBe(ws);
  });

  it("may exist only where the OpenCode server runs, as long as no skill has to be put there", async () => {
    ctx.config.opencode.projectDirectory = join(ws, "elsewhere");
    ctx.config.workspace = { instructions: "./base.md" };
    await provider(new Server()).initialize();
    ctx.config.workspace = { skills: ["./skills/a"] };
    await expect(provider(new Server()).initialize()).rejects.toThrow(/does not exist on this machine.*see the same folder/);
  });

  it("stops the start when a 2.x server says it does not exist", async () => {
    const backend = new Server({ kind: "v2" });
    backend.projectCurrent = async () => { throw new OpenCodeApiError("location.get: Location not found", 404, { _tag: "LocationNotFoundError" }); };
    await provider(backend).initialize(); // as before: a warning
    ctx.config.workspace = { directory: ws };
    await expect(provider(backend).initialize()).rejects.toThrow(/does not exist where the OpenCode server runs/);
  });
});

describe("skills", () => {
  it("are in the project before anything connects, and go when the config no longer has them", async () => {
    write(ws, { ".agents/skills/own/SKILL.md": skillMd("own") });
    ctx.config.workspace = { skills: ["./skills"] };
    let seen: string[] = [];
    const p = new OpenCodeProvider(ctx.config, { backendFactory: async () => { seen = placedIn(ws); return new Server() as never; } });
    await p.initialize();
    expect(seen).toEqual(["a", "b", "own"]);
    expect(existsSync(join(ws, ".agents/skills/b/scripts/run.sh"))).toBe(true);
    ctx.config.workspace = {};
    await provider(new Server()).initialize();
    expect(placedIn(ws)).toEqual(["own"]);
  });

  it("a different project skill with the same name stops the start, wherever OpenCode would find it", async () => {
    ctx.config.workspace = { skills: ["./skills/a"] };
    for (const place of [".opencode/skill", ".opencode/skills", ".claude/skills", ".agents/skills"]) {
      ctx.config.opencode.projectDirectory = folder({ [`${place}/a/SKILL.md`]: skillMd("a", "another one") });
      const connect = vi.fn();
      const p = new OpenCodeProvider(ctx.config, { backendFactory: connect });
      await expect(p.initialize()).rejects.toThrow(/the project already has a different skill called "a"/);
      expect(connect).not.toHaveBeenCalled();
    }
  });

  it("the same skill in the project is fine, and OpenCode may use the project's copy", async () => {
    const file = join(write(ws, { ".opencode/skills/a/SKILL.md": skillMd("a") }), ".opencode/skills/a/SKILL.md");
    ctx.config.workspace = { skills: ["./skills/a"] };
    const backend = new Server();
    backend.skillList = async () => ({ skills: [{ name: "a", path: file }], complete: true });
    await provider(backend).initialize();
  });

  it("one that the server does not have stops the start", async () => {
    ctx.config.workspace = { skills: ["./skills"] };
    vi.useFakeTimers({ toFake: ["Date"] });
    const backend = new Server({ kind: "v2" });
    backend.skillList = async () => { vi.setSystemTime(Date.now() + 60_000); return { skills: [{ name: "a" }], complete: true }; };
    const p = provider(backend);
    await expect(p.initialize()).rejects.toThrow(/"b" was not loaded.*The OpenCode server has to see that same folder/);
    expect(p.backend).toBeNull();
  });

  it("the server starts when OpenCode cannot be asked", async () => {
    ctx.config.workspace = { skills: ["./skills"] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await provider(new FakeBackend()).initialize();
    const failing = new Server();
    failing.skillList = async () => { throw new Error("fetch failed"); };
    await provider(failing).initialize();
    const lines = warn.mock.calls.map(String).filter((line) => line.includes("could not check which skills"));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("fetch failed");
  });

  it("no skills: the server is not asked", async () => {
    ctx.config.workspace = { instructions: "./base.md", skills: [] };
    const backend = new Server();
    await provider(backend).initialize();
    expect(backend.calls).toEqual([]);
  });

  it("scripts that would be refused are named once, with the setting that allows them", async () => {
    ctx.config.workspace = { skills: ["./skills"] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lines = async (change: () => void) => {
      warn.mockClear();
      change();
      await provider(new Server()).initialize();
      return warn.mock.calls.map(String).filter((line) => line.includes("have scripts"));
    };
    expect(await lines(() => {})).toEqual([]);
    const refused = await lines(() => { ctx.config.features.autoApprovePermissions = false; });
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain("features.autoApprovePermissions");
    expect(refused[0]).toContain('{"skills":["b"]}');
    expect(await lines(() => { ctx.config.interactions = { mode: "ask" }; })).toEqual([]);
  });
});

describe("the check of the skills", () => {
  const place = async () => {
    const prepared = await prepareWorkspace({ configDir: conf, directory: ws, workspace: { skills: ["./skills/a"] } });
    return placeWorkspaceSkills(prepared!, ctx.config);
  };

  it("waits for a 2.x server that has not read the folder yet, or not seen the new skills in it", async () => {
    const answers: SkillAnswer[] = [
      { skills: [], complete: false },
      { skills: [{ name: "built-in" }], complete: true },
      { skills: [{ name: "built-in" }, { name: "a" }], complete: true },
    ];
    const skillList = vi.fn(async () => answers.shift()!);
    await confirmWorkspaceSkills({ kind: "v2", skillList } as never, await place(), ws);
    expect(skillList).toHaveBeenCalledTimes(3);
  });

  it("does not trust an incomplete list that has the skill: one that wins over it may still come", async () => {
    const placed = await place();
    const other = join(folder({ "a/SKILL.md": skillMd("a", "of the user") }), "a", "SKILL.md");
    const skillList = vi.fn(async (): Promise<SkillAnswer> => ({ skills: [{ name: "a", path: other }], complete: true }));
    skillList.mockResolvedValueOnce({ skills: [{ name: "a", path: join(ws, ".agents/skills/a/SKILL.md") }], complete: false });
    await expect(confirmWorkspaceSkills({ kind: "v2", skillList } as never, placed, ws, 300)).rejects.toThrow(/was loaded from/);
    // A server that never says it is done is judged by what it has at the end.
    const never = async (): Promise<SkillAnswer> => ({ skills: [{ name: "a" }], complete: false });
    await confirmWorkspaceSkills({ kind: "v2", skillList: never } as never, placed, ws, 0);
  });

  it("makes a 1.x server read the folder again, once and only when a skill is missing", async () => {
    let read = false;
    const skillReload = vi.fn(async () => { read = true; });
    const client = { kind: "v1", skillList: async () => ({ skills: read ? [{ name: "a" }] : [], complete: true }), skillReload } as never;
    const placed = await place();
    await confirmWorkspaceSkills(client, placed, ws);
    await confirmWorkspaceSkills(client, placed, ws);
    expect(skillReload).toHaveBeenCalledTimes(1);
    skillReload.mockImplementation(async () => {});
    read = false;
    await expect(confirmWorkspaceSkills(client, placed, ws, 500)).rejects.toThrow(/"a" was not loaded/);
    expect(skillReload).toHaveBeenCalledTimes(2);
  });

  it("happens before the MCP servers are registered, which that would drop", async () => {
    ctx.config.workspace = { skills: ["./skills/a"] };
    ctx.config.mcp = { files: { type: "local", command: ["x"] } };
    const backend = new Server();
    backend.mcpAdd = async () => void backend.calls.push("mcpAdd");
    backend.mcpStatus = async () => ({ files: { status: "connected" } });
    await provider(backend).initialize();
    expect(backend.calls.slice(0, 2)).toEqual(["skillList", "mcpAdd"]);
  });

  it("notices another skill of that name, and accepts a path that is not on this machine", async () => {
    const placed = await place();
    const other = join(folder({ "a/SKILL.md": skillMd("a", "of the user") }), "a", "SKILL.md");
    const client = (path: string) => ({ kind: "v2", skillList: async () => ({ skills: [{ name: "a", path }], complete: true }) }) as never;
    const error = await confirmWorkspaceSkills(client(other), placed, ws, 0).catch((e: Error) => e.message);
    expect(error).toContain(`"a" was loaded from ${other} instead of ${join(ws, ".agents", "skills", "a")}`);
    expect(error).not.toContain("has to see that same folder");
    await confirmWorkspaceSkills(client("/srv/other-machine/.agents/skills/a/SKILL.md"), placed, ws, 0);
  });
});

describe("the old memory block", () => {
  it("takes the same way: instructions through the API, skills into .agents/skills", async () => {
    ctx.config.memory = { instructions: "./base.md", skills: ["./skills/a"] };
    ctx.config.opencode.model = "openai/codex-mini";
    const { server, backend } = serve(ctx.config, new Server({ scripts: [reply("ok")] }));
    await streamText(server, "hi");
    expect(backend.prompts[0]!.body.system).toBe("OUR TEXT\n");
    expect(placedIn(ws)).toEqual(["a"]);
    expect(readdirSync(ws)).toEqual([".agents"]);
  });

  it("does not stop a start for what is missing, as before", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ctx.config.memory = { instructions: "./gone.md", skills: ["./gone", "./skills/a"] };
    ctx.config.opencode.projectDirectory = "";
    await provider(new Server()).initialize();
    expect(warn.mock.calls.map(String).join("\n")).toMatch(/the skills of "memory" are not used: skills need a workspace folder/);
  });
});
