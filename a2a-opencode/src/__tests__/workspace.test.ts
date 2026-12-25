/**
 * The `workspace` block (and the old `memory`): its folder through `resolveConfig`, its instructions on each way a server takes
 * them, its skills in the project, and the check that the server has them. Without the block nothing of this happens.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRunStore, placeSkills, prepareWorkspace } from "@a2a-wrapper/core";
import { resolveConfig } from "../config/loader.js";
import type { AgentConfig } from "../config/types.js";
import { OpenCodeApiError, type ServerSkill } from "../opencode/backend.js";
import { OpenCodeClientWrapper } from "../opencode/client.js";
import { OpenCodeProvider } from "../opencode/provider.js";
import { confirmWorkspaceSkills, placeWorkspaceSkills } from "../opencode/workspace.js";
import { FakeBackend, reply, type FakeBackendOptions } from "./helpers/fake-backend.js";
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

type SkillAnswer = { skills: ServerSkill[]; complete: boolean };

/** The skills in a project's folders: 2.x names one after its folder, 1.x after what its file says, and has the texts too. */
function readSkills(dir: string, kind: "v1" | "v2"): ServerSkill[] {
  return [".claude/skills", ".agents/skills", ".opencode/skill", ".opencode/skills"].flatMap((place) =>
    (existsSync(join(dir, place)) ? readdirSync(join(dir, place)) : []).map((name) => {
      const path = join(dir, place, name, "SKILL.md");
      if (kind === "v2") return { name, path };
      const [, own, description, content] = /^---\nname: (.*)\ndescription: (.*)\n---\n([^]*)$/.exec(readFileSync(path, "utf8"))!;
      const plain = (value: string) => (value.startsWith('"') ? (JSON.parse(value) as string) : value);
      return { name: plain(own!), path, description: plain(description!), content };
    }));
}

/** A fake server that reads the skills in the project, as the real one does, and keeps session instructions. */
class Server extends FakeBackend {
  readonly instructions: string[] = [];
  async skillList(directory?: string): Promise<SkillAnswer> {
    this.calls.push("skillList");
    return { skills: readSkills(directory!, this.kind), complete: true };
  }
  async sessionInstructions(sessionID: string, text: string): Promise<boolean> {
    this.calls.push(`instructions:${sessionID}`);
    this.instructions.push(text);
    return true;
  }
}

/** A 1.x server that runs on while agents come and go: it reads the skills once, and starting over drops the MCP servers too. */
class Server1x extends Server {
  private skills: ServerSkill[] | undefined;
  private readonly mcp = new Set<string>();
  /** Before 1.16 the server does not list what was registered. */
  constructor(options: FakeBackendOptions = {}, private readonly listsMcp = true) { super({ ...options, kind: "v1" }); }
  override async skillList(directory?: string): Promise<SkillAnswer> {
    this.calls.push("skillList");
    this.skills ??= readSkills(directory!, "v1");
    return { skills: this.skills, complete: true };
  }
  async skillReload(): Promise<void> {
    if (this.busy.size > 0) throw new Error("a session is running");
    this.calls.push("skillReload");
    this.skills = undefined;
    this.mcp.clear();
  }
  override async mcpStatus() {
    this.calls.push("mcpStatus");
    return this.listsMcp ? this.connected() : {};
  }
  override async mcpAdd(name?: string) {
    this.calls.push(`mcpAdd:${name}`);
    this.mcp.add(name!);
    return this.connected() as never;
  }
  private connected() { return Object.fromEntries([...this.mcp].map((name) => [name, { status: "connected" }])); }
  count(call: string): number { return this.calls.filter((c) => c.startsWith(call)).length; }

  /** Every subscriber gets every event, so that two turns can run at once. */
  private readonly subscribers = new Set<(event: unknown) => void>();
  override emit(event: unknown): void { for (const push of this.subscribers) push(event); }
  override async subscribeEvents() {
    const queue: unknown[] = [];
    let open = true;
    let wake = () => {};
    const push = (event: unknown) => { queue.push(event); wake(); };
    this.subscribers.add(push);
    return {
      abort: () => { open = false; this.subscribers.delete(push); wake(); },
      stream: (async function* () {
        while (open) {
          if (queue.length === 0) await new Promise<void>((resolve) => { wake = resolve; });
          while (queue.length > 0) yield queue.shift();
        }
      })(),
    };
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

  it("2.x without that endpoint: again with the next message when the first did not arrive", async () => {
    ctx.config.opencode.systemPrompt = "";
    const store = new InMemoryRunStore();
    const backend = new Server({ kind: "v2", scripts: [reply("one"), reply("two")] });
    backend.sessionInstructions = async () => false;
    const send = backend.sessionPromptAsync.bind(backend);
    backend.sessionPromptAsync = async () => { throw new Error("fetch failed"); };
    const { server } = serve(ctx.config, backend, { runStore: store });
    await streamText(server, "lost", "ctx-5");
    await server.registry.drain();
    expect((await store.getBinding("ctx-5"))?.session).toEqual(expect.objectContaining({ ref: "ses_1", meta: { api: "v2" } }));
    backend.sessionPromptAsync = send;
    await streamText(server, "first", "ctx-5");
    await streamText(server, "second", "ctx-5");
    expect(backend.prompts.map((p) => p.sessionId)).toEqual(["ses_1", "ses_1"]);
    expect(promptText(backend, 0)).toBe("OUR TEXT\n\n\n---\nUser request:\nfirst");
    expect(promptText(backend, 1)).toBe("second");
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

  it("also when it is nested, in a folder above the workspace, has another folder name or differs only in a script", async () => {
    const other = skillMd("b", "another one");
    for (const [file, text] of [
      [".claude/skills/group/b/SKILL.md", other],
      ["../../.opencode/skills/b/SKILL.md", other],
      [".opencode/skills/b/SKILL.md", skillMd("something-else")],
      [".opencode/skills/something/SKILL.md", other],
      [".opencode/skills/b/SKILL.md", skillMd("b")],
    ] as const) {
      const root = folder({ ".git/HEAD": "", "packages/app/x.txt": "" });
      ctx.config.opencode.projectDirectory = write(join(root, "packages/app"), { [file]: text });
      ctx.config.workspace = { skills: ["./skills/b"] };
      await expect(provider(new Server()).initialize(), file).rejects.toThrow(/the project already has a different skill called "b"/);
      expect(placedIn(join(root, "packages/app"))).toEqual([]);
    }
  });

  it("the same skill in the project is used from there, also when its folder has another name", async () => {
    write(ws, { ".opencode/skills/a/SKILL.md": skillMd("a"), ".claude/skills/letter-b/SKILL.md": skillMd("b"), ".claude/skills/letter-b/scripts/run.sh": "echo\n" });
    ctx.config.workspace = { skills: ["./skills"] };
    for (const kind of ["v1", "v2"] as const) await provider(new Server({ kind })).initialize();
    expect(placedIn(ws)).toEqual([]);
  });

  it("one that the server does not have stops the start", async () => {
    ctx.config.workspace = { skills: ["./skills"] };
    vi.useFakeTimers({ toFake: ["Date"] });
    const backend = new Server({ kind: "v2" });
    backend.skillList = async () => { vi.setSystemTime(Date.now() + 60_000); return { skills: [{ name: "a" }], complete: true }; };
    const p = provider(backend);
    const error = await p.initialize().catch((e: Error) => e.message);
    expect(error).toMatch(/"b" was not loaded.*The OpenCode server has to see that same folder/);
    expect(error).toContain(`The files are in "${join(ws, ".agents", "skills", "b")}"`);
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
    await expect(confirmWorkspaceSkills({ kind: "v2", skillList } as never, placed, ws, { readyMs: 300 })).rejects.toThrow(/was loaded from/);
    // A server that never says it is done is judged by what it has at the end.
    const never = async (): Promise<SkillAnswer> => ({ skills: [{ name: "a" }], complete: false });
    await confirmWorkspaceSkills({ kind: "v2", skillList: never } as never, placed, ws, { readyMs: 0 });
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
    await expect(confirmWorkspaceSkills(client, placed, ws, { readyMs: 500 })).rejects.toThrow(/"a" was not loaded/);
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
    const error = await confirmWorkspaceSkills(client(other), placed, ws, { readyMs: 0 }).catch((e: Error) => e.message);
    expect(error).toContain(`"a" was loaded from ${other} instead of ${join(ws, ".agents", "skills", "a")}`);
    expect(error).not.toContain("has to see that same folder");
    await confirmWorkspaceSkills(client("/srv/other-machine/.agents/skills/a/SKILL.md"), placed, ws, { readyMs: 0 });
  });
});

describe("a 1.x server that runs on", () => {
  /** One agent: the same one again when it has the same name. */
  const agent = (name: string, change: Partial<AgentConfig>) => {
    const config = structuredClone(ctx.config);
    Object.assign(config, change);
    config.agentCard.name = name;
    return config;
  };
  const startOn = (backend: Server1x, name: string, change: Partial<AgentConfig>) =>
    new OpenCodeProvider(agent(name, change), { backendFactory: async () => backend as never }).initialize();
  const known = async (backend: Server1x) => (await backend.skillList(ws)).skills.map((s) => `${s.name}: ${s.description} ${s.content!.trim()}`);

  it("gets a skill that was changed, in its text or its description, and starts over only then", async () => {
    const backend = new Server1x();
    const skills = { workspace: { skills: ["./skills/a"] } };
    await startOn(backend, "one", skills);
    await startOn(backend, "one", skills);
    expect(backend.count("skillReload")).toBe(0);
    write(conf, { "skills/a/SKILL.md": skillMd("a", "new words") });
    await startOn(backend, "one", skills);
    expect(await known(backend)).toEqual(["a: new words Do it."]);
    write(conf, { "skills/a/SKILL.md": skillMd("a", "new words").replace("Do it.", "Do more.\n\n---\n\nAnd more.") });
    await startOn(backend, "one", skills);
    expect(await known(backend)).toEqual(["a: new words Do more.\n\n---\n\nAnd more."]);
    await startOn(backend, "one", skills);
    expect(backend.count("skillReload")).toBe(2);
  });

  it("forgets a skill that was taken out of the config, also with the whole block", async () => {
    const backend = new Server1x();
    await startOn(backend, "one", { workspace: { skills: ["./skills"] } });
    await startOn(backend, "one", { workspace: { skills: ["./skills/a"] } });
    expect(await known(backend)).toEqual(["a: a does things Do it."]);
    await startOn(backend, "one", {});
    expect(await known(backend)).toEqual([]);
    const asked = backend.count("skillList");
    await startOn(backend, "one", {});
    expect(backend.count("skillList")).toBe(asked);
  });

  it("while a session runs: a changed skill stops the start, a removed one is a warning and goes at a later start", async () => {
    const backend = new Server1x();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await startOn(backend, "one", { workspace: { skills: ["./skills"] } });
    backend.busy.add("ses_other");
    await startOn(backend, "one", { workspace: { skills: ["./skills/a"] } });
    expect(warn.mock.calls.map(String).join("\n")).toMatch(/goes on with the skills it read earlier: a session is running/);
    expect(await known(backend)).toHaveLength(2);
    backend.busy.clear();
    await startOn(backend, "one", { workspace: { skills: ["./skills/a"] } });
    expect(await known(backend)).toEqual(["a: a does things Do it."]);

    backend.busy.add("ses_other");
    write(conf, { "skills/a/SKILL.md": skillMd("a", "new words") });
    await expect(startOn(backend, "one", { workspace: { skills: ["./skills/a"] } })).rejects.toThrow("a session is running");
    await startOn(backend, "one", { memory: { skills: ["./skills/a"] } }); // never stops a start
  });

  it("in a container: a removed skill is known by its name, and nothing else counts as gone", async () => {
    const skillReload = vi.fn(async () => {});
    const list = [{ name: "a", path: "/ws/.agents/skills/a/SKILL.md" }, { name: "built-in", path: "<built-in>" }, { name: "of-the-user", path: "/root/.agents/skills/x/SKILL.md" }];
    const client = { kind: "v1", skillList: async () => ({ skills: list, complete: true }), skillReload } as never;
    await confirmWorkspaceSkills(client, { skills: [], removed: ["b"], strict: true }, ws);
    expect(skillReload).not.toHaveBeenCalled();
    await confirmWorkspaceSkills(client, { skills: [], removed: ["a"], strict: true }, ws);
    expect(skillReload).toHaveBeenCalledTimes(1);
  });

  const mcp = { tickets: { type: "local", command: ["x"] }, files: { type: "local", command: ["y"] } } as AgentConfig["mcp"];

  it("gets the MCP servers of an agent again when another one made it start over", async () => {
    const backend = new Server1x({ scripts: [reply("ok")] });
    const { server } = serve(agent("one", { mcp }) as typeof ctx.config, backend);
    await streamText(server, "first", "ctx-a");
    await backend.skillList(ws); // as the model's first message makes it do
    expect(backend.count("mcpAdd")).toBe(2);
    await startOn(backend, "two", { workspace: { skills: ["./skills/a"] } });
    expect(backend.count("skillReload")).toBe(1);

    backend.calls.length = 0;
    await Promise.all([streamText(server, "second", "ctx-a"), streamText(server, "third", "ctx-b")]);
    expect(backend.calls.filter((c) => c.startsWith("mcpAdd"))).toEqual(["mcpAdd:tickets", "mcpAdd:files"]);
    expect(backend.calls.findIndex((c) => c.startsWith("prompt"))).toBeGreaterThan(backend.calls.indexOf("mcpAdd:files"));

    backend.calls.length = 0;
    await streamText(server, "fourth", "ctx-a");
    expect([backend.count("mcpStatus"), backend.count("mcpAdd")]).toEqual([1, 0]);
  });

  it("is not asked about MCP servers when none are configured, or when it cannot tell", async () => {
    for (const [change, listsMcp] of [[{}, true], [{ mcp }, false]] as const) {
      const backend = new Server1x({ scripts: [reply("ok")] }, listsMcp);
      const { server } = serve(agent("one", change) as typeof ctx.config, backend);
      await streamText(server, "first", "ctx-a");
      backend.calls.length = 0;
      await streamText(server, "second", "ctx-a");
      expect(backend.calls.filter((c) => c.startsWith("mcp"))).toEqual([]);
    }
  });

  it("a turn runs also when the MCP servers cannot be looked up", async () => {
    const backend = new Server1x({ scripts: [reply("ok")] });
    const { server } = serve(agent("one", { mcp }) as typeof ctx.config, backend);
    await streamText(server, "first", "ctx-a");
    backend.mcpStatus = async () => { throw new Error("fetch failed"); };
    const { summary } = await streamText(server, "second", "ctx-a");
    expect(JSON.stringify(summary)).toContain("completed");
  });
});

describe("the old memory block", () => {
  it("creates the folder, as before", async () => {
    const dir = join(ws, "new", "project");
    ctx.config.opencode.projectDirectory = dir;
    ctx.config.memory = { instructions: "./base.md", skills: ["./skills/a"] };
    await provider(new Server()).initialize();
    expect(placedIn(dir)).toEqual(["a"]);
  });

  it("brings the copy an earlier release made up to date, wherever that put it", async () => {
    for (const [model, place] of [["", ".opencode/skills"], ["anthropic/claude-sonnet-4", ".claude/skills"], ["openai/codex-mini", ".agents/skills"]] as const) {
      const dir = folder({ [`${place}/b/SKILL.md`]: skillMd("b", "from before"), [`${place}/b/scripts/run.sh`]: "old\n" });
      write(conf, { "skills/b/EXTRA.md": "extra\n" });
      ctx.config.opencode.projectDirectory = dir;
      ctx.config.opencode.model = model;
      ctx.config.memory = { skills: ["./skills/b"] };
      const backend = new Server();
      await provider(backend).initialize();
      const read = (file: string) => readFileSync(join(dir, place, "b", file), "utf8");
      expect([read("SKILL.md"), read("scripts/run.sh"), read("EXTRA.md")]).toEqual([skillMd("b"), "echo\n", "extra\n"]);
      expect((await backend.skillList(dir)).skills).toHaveLength(1);
      // Only a script changes.
      write(conf, { "skills/b/scripts/run.sh": "echo 2\n" });
      await provider(new Server()).initialize();
      expect(read("scripts/run.sh")).toBe("echo 2\n");
      write(conf, { "skills/b/scripts/run.sh": "echo\n" });
    }
  });

  it("only warns when the server has another skill of that name, or none", async () => {
    write(ws, { ".claude/skills/a/SKILL.md": skillMd("a", "the project's") });
    ctx.config.memory = { skills: ["./skills"] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    const backend = new Server({ kind: "v2" });
    backend.skillList = async () => { vi.setSystemTime(Date.now() + 60_000); return { skills: [{ name: "a", path: join(ws, ".claude/skills/a/SKILL.md") }], complete: true }; };
    await provider(backend).initialize();
    const lines = warn.mock.calls.map(String).join("\n");
    expect(lines).toMatch(/the project has a different skill called \\?"a/);
    expect(lines).toMatch(/does not have every configured skill: .*a.* was loaded from .*; .*b.* was not loaded/);
  });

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

describe("the skills of other agents in the project (#180)", () => {
  const denied = (rules: unknown) => ((rules ?? []) as Array<{ permission: string; pattern: string; action: string }>).filter((r) => r.permission === "skill").map((r) => `${r.action} ${r.pattern}`);
  const createdWith = (backend: FakeBackend, id: string) => denied(backend.sessions.get(id)?.opts?.permission);
  const other = async (skills: Record<string, string>) => {
    const dir = folder(Object.fromEntries(Object.entries(skills).map(([name, text]) => [`${name}/SKILL.md`, skillMd(name, text)])));
    const prepared = await prepareWorkspace({ workspace: { directory: ws, skills: Object.keys(skills).map((name) => `./${name}`) }, configDir: dir });
    await placeSkills(prepared ?? { directory: ws, skills: [] }, { folder: ".agents/skills", agent: "other" });
  };
  /** A 2.x server, whose sessions can get other rules later. */
  class Server2x extends Server {
    readonly updates: string[][] = [];
    fail = false;
    constructor(options: FakeBackendOptions = {}) { super({ ...options, kind: "v2" }); }
    async sessionSkills(_sessionID: string, { all }: { all: unknown[] }): Promise<void> {
      if (this.fail) throw new Error("no");
      expect(all.length).toBeGreaterThan(denied(all).length); // the other rules are still there
      this.updates.push(denied(all));
    }
  }

  it("are denied in new sessions, on 1.x and 2.x, and the log does not count them as skills of this agent", async () => {
    await other({ a: "another a", theirs: "x" });
    ctx.config.workspace = { skills: ["./skills/a"] };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const backend of [new Server({ kind: "v1", scripts: [reply("ok")] }), new Server2x({ scripts: [reply("ok")] })]) {
      const { server, provider } = serve(ctx.config, backend);
      await streamText(server, "hi");
      expect(createdWith(backend, "ses_1")).toEqual(["deny a", "deny theirs"]);
      expect(placedIn(ws)).toEqual(["a", expect.stringMatching(/^a-[0-9a-f]{8}$/), "theirs"]);
      const line = log.mock.calls.flat().map(String).filter((text) => text.includes("skills loaded")).at(-1)!;
      expect(line).toMatch(/"configured":\["a"\]/);
      expect(line).not.toMatch(/theirs/);
      await provider.shutdown();
    }
  });

  it("on 2.x a session that goes on gets the change, once, also after a restart", async () => {
    const runStore = new InMemoryRunStore();
    const backend = new Server2x({ scripts: [reply("ok")] });
    const first = serve(ctx.config, backend, { runStore });
    await streamText(first.server, "one", "ctx-a");
    expect(createdWith(backend, "ses_1")).toEqual([]);
    await other({ theirs: "x" });
    await streamText(first.server, "two", "ctx-a");
    await streamText(first.server, "three", "ctx-a");
    await first.server.registry.drain();
    expect(backend.updates).toEqual([["deny theirs"]]);
    const second = serve(ctx.config, backend, { runStore });
    await streamText(second.server, "four", "ctx-a");
    expect(backend.updates).toHaveLength(1);
    await other({});
    await streamText(second.server, "five", "ctx-a");
    expect(backend.updates).toEqual([["deny theirs"], []]);
    expect(backend.calls.filter((call) => call === "sessionCreate")).toHaveLength(1);
  });

  it("on 1.x a session gets the difference, because the server adds to its rules", async () => {
    const sent: unknown[] = [];
    const sdk = { session: { update: async (args: unknown) => (sent.push(args), { data: {} }) } };
    const client = Object.assign(Object.create(OpenCodeClientWrapper.prototype) as OpenCodeClientWrapper, { sdk });
    await client.sessionSkills("ses_1", { hide: ["theirs"], show: ["mine"] }, ws);
    expect(sent).toEqual([{ sessionID: "ses_1", directory: ws, permission: [{ permission: "skill", pattern: "mine", action: "allow" }, { permission: "skill", pattern: "theirs", action: "deny" }] }]);

    const changes: Array<{ hide: string[]; show: string[] }> = [];
    const backend = Object.assign(new Server({ kind: "v1", scripts: [reply("ok")] }), { sessionSkills: async (_id: string, { hide, show }: { hide: string[]; show: string[] }) => void changes.push({ hide, show }) });
    const { server } = serve(ctx.config, backend);
    await other({ first: "x" });
    await streamText(server, "one", "ctx-a");
    await other({ second: "x" });
    await streamText(server, "two", "ctx-a");
    expect(changes).toEqual([{ hide: ["second"], show: ["first"] }]);
  });

  it("never hides the agent's own skill, also when another agent has it in a second folder", async () => {
    ctx.config.workspace = { skills: ["./skills/a"] };
    const backend = new Server2x({ scripts: [reply("ok")] });
    const { server, provider } = serve(ctx.config, backend);
    await streamText(server, "one", "ctx-a");
    const acp = await prepareWorkspace({ workspace: { directory: ws, skills: ["./skills/a", "./skills/b"] }, configDir: conf });
    await placeSkills(acp!, { folder: ".claude/skills", agent: "acp" });
    await streamText(server, "two", "ctx-b");
    expect(createdWith(backend, "ses_2")).toEqual(["deny b"]);
    await provider.shutdown();
    await serve(ctx.config, new Server2x({ scripts: [reply("ok")] })).provider.initialize();
  });

  it("a server that refuses the change does not stop the turn, and is asked again", async () => {
    const backend = new Server2x({ scripts: [reply("ok")] });
    const { server } = serve(ctx.config, backend);
    await streamText(server, "one", "ctx-a");
    await other({ theirs: "x" });
    backend.fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await streamText(server, "two", "ctx-a")).events.length).toBeGreaterThan(0);
    expect(warn.mock.calls.flat().join("\n")).toMatch(/Could not hide the skills of other agents/);
    backend.fail = false;
    await streamText(server, "three", "ctx-a");
    expect(backend.updates).toEqual([["deny theirs"]]);
  });
});
