/**
 * The `workspace` config block: how it gets from the file into the session options, how it adds to the project in the
 * folder, and what a skill Copilot did not load does to the start. That the real runtime passes all of it on to the model
 * is checked by scripts/check-workspace/copilot.test.mjs.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { InMemoryRunStore, createProviderTestServer, summarizeTask } from "@a2a-wrapper/core";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../config/defaults.js";
import { resolveConfig } from "../config/loader.js";
import { CopilotProvider } from "../copilot/provider.js";
import { buildSessionOptions } from "../copilot/session-options.js";
import { loadedSkills, refusesScripts } from "../copilot/workspace.js";
import { makeConfig } from "./helpers/config.js";
import { ManualClient, ManualSession } from "./helpers/manual-session.js";

const made: string[] = [];
function tempDir(files: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "a2a-copilot-workspace-")));
  made.push(dir);
  return write(dir, files);
}
function write(dir: string, files: Record<string, string>): string {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
  }
  return dir;
}
const skillMd = (name: string, body = "Do it.") => `---\nname: ${name}\ndescription: ${name} does things\n---\n\n${body}\n`;

const ENV = ["A2A_WRAPPER_HOME", "WORKSPACE_DIR"];
const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
beforeEach(() => {
  process.env["A2A_WRAPPER_HOME"] = tempDir();
  delete process.env["WORKSPACE_DIR"];
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

interface Listed { name: string; path?: string; enabled?: boolean }

/** Answers every prompt, and lists the skills of the folders its session was opened with, as the runtime does. */
class SkillClient extends ManualClient {
  readonly deleted: string[] = [];
  /** Replaces the answer to `skills.list`. */
  list?: (directories: string[]) => Promise<{ skills: Listed[] }>;

  constructor() {
    super([]);
  }

  async createSession(options: Record<string, unknown>): Promise<ManualSession> {
    this.createOptions.push(options);
    const session = new ManualSession(`s${this.createOptions.length}`);
    session.send.mockImplementation(async () => {
      queueMicrotask(() => {
        session.emit("assistant.message_delta", { deltaContent: "ok" });
        session.emit("session.idle");
      });
      return "m";
    });
    const directories = (options["skills"] as { directories?: string[] } | undefined)?.directories ?? [];
    const found = async () => ({ skills: directories.map((dir) => ({ name: path.basename(dir), path: path.join(dir, "SKILL.md"), enabled: true })) });
    Object.assign(session.rpc, { skills: { list: this.list ? () => this.list!(directories) : found } });
    this.known.set(session.sessionId, session);
    return session;
  }

  async deleteSession(id: string): Promise<void> {
    this.deleted.push(id);
    this.known.delete(id);
  }
}

/** A folder with a config's files, and a project with instruction files and a skill in each place Copilot knows. */
function fixture() {
  const operator = tempDir({ "base.md": "OURS\n", "skills/review/SKILL.md": skillMd("review"), "skills/review/more/notes.txt": "x" });
  const project = tempDir({
    "AGENTS.md": "PROJECT AGENTS\n",
    "CLAUDE.md": "PROJECT CLAUDE\n",
    ".github/copilot-instructions.md": "PROJECT COPILOT\n",
    ".github/skills/one/SKILL.md": skillMd("one"),
    ".agents/skills/two/SKILL.md": skillMd("two"),
    ".claude/skills/three/SKILL.md": skillMd("three"),
  });
  return { operator, project, workspace: { directory: project, instructions: path.join(operator, "base.md"), skills: [path.join(operator, "skills/review")] } };
}

function boot(config: Record<string, unknown>, copilot: Record<string, unknown> = {}, client: ManualClient = new SkillClient(), store = new InMemoryRunStore()) {
  const full = Object.assign(makeConfig({ copilot }), config);
  const provider = new CopilotProvider(full, { clientFactory: () => client as never });
  return { client: client as SkillClient, config: full, provider, server: createProviderTestServer(provider, { registry: { store } }) };
}

const names = (options: Record<string, unknown> | undefined) => ((options?.["skills"] as { directories?: string[] } | undefined)?.directories ?? []).map((dir) => path.basename(dir));
const system = (options: Record<string, unknown> | undefined) => options?.["systemMessage"] as { mode: string; content: string } | undefined;
/** The texts appear, each after the one before it. */
function expectOrder(text: string, parts: string[]): void {
  const at = parts.map((part) => text.indexOf(part));
  expect(at.every((i) => i >= 0), `${parts.join(", ")} in: ${text}`).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
}

describe("the block in a config file", () => {
  const file = (config: unknown) => path.join(tempDir({ "config.json": JSON.stringify(config) }), "config.json");
  const agentCard = { name: "x", description: "x" };

  it("sets the agent's folder, relative to the file, and makes the other paths absolute", () => {
    const config = file({ agentCard, workspace: { directory: "./ws", instructions: "base.md", skills: ["skills/a", { git: "https://example.com/s", path: "a" }] } });
    const dir = path.dirname(config);
    const resolved = resolveConfig(config);
    expect(resolved.copilot.workspaceDirectory).toBe(path.join(dir, "ws"));
    expect(resolved.workspace).toEqual({
      directory: path.join(dir, "ws"),
      instructions: path.join(dir, "base.md"),
      skills: [path.join(dir, "skills", "a"), { git: "https://example.com/s", path: "a" }],
    });
  });

  it("is overridden by WORKSPACE_DIR, and that by --workspace", () => {
    const config = file({ agentCard, workspace: { directory: "./ws" } });
    process.env["WORKSPACE_DIR"] = "/from-env";
    expect(resolveConfig(config).copilot.workspaceDirectory).toBe("/from-env");
    expect(resolveConfig(config, { copilot: { workspaceDirectory: "/from-flag" } }).copilot.workspaceDirectory).toBe("/from-flag");
  });

  it("refuses a second, different folder in copilot.workspaceDirectory", () => {
    expect(() => resolveConfig(file({ agentCard, workspace: { directory: "./ws" }, copilot: { workspaceDirectory: "/other" } }))).toThrow(/workspace\.directory.*copilot\.workspaceDirectory/);
  });

  it("changes nothing in a config without it", () => {
    const resolved = resolveConfig(file({ agentCard }));
    expect(resolved.workspace).toBeUndefined();
    expect(resolved.copilot).toEqual(DEFAULTS.copilot);
  });
});

describe("session options", () => {
  const optionsFor = (copilot: Record<string, unknown>, workspace?: Parameters<typeof buildSessionOptions>[1]) => buildSessionOptions(makeConfig({ copilot }), workspace);

  it("are the same as ever without a block", () => {
    expect(optionsFor({ systemPrompt: " PROMPT " }).systemMessage).toEqual({ mode: "append", content: " PROMPT " });
    expect(system(optionsFor({ systemPrompt: " PROMPT ", systemPromptMode: "replace" }))).toMatchObject({ mode: "replace", content: expect.stringMatching(/INSTRUCTIONS:\n PROMPT $/) });
    expect(optionsFor({ systemPrompt: "" })).not.toHaveProperty("systemMessage");
    expect(optionsFor({})).not.toHaveProperty("skills");
  });

  it("append: the instructions come after the operator's prompt, or alone", () => {
    const workspace = { instructions: "OURS\n", projectInstructions: "PROJECT", skillDirectories: ["/s/a"] };
    expect(optionsFor({ systemPrompt: "PROMPT" }, workspace)).toMatchObject({ systemMessage: { mode: "append", content: "PROMPT\n\nOURS" }, skills: { directories: ["/s/a"] } });
    expect(optionsFor({ systemPrompt: "" }, workspace).systemMessage).toEqual({ mode: "append", content: "OURS" });
    // Without a prompt there is nothing to replace Copilot's own message with.
    expect(optionsFor({ systemPrompt: "", systemPromptMode: "replace" }, workspace).systemMessage).toEqual({ mode: "append", content: "OURS" });
  });

  it("replace: prompt, then the project's text, then the instructions, all inside the persona", () => {
    const message = system(optionsFor({ systemPrompt: "PROMPT", systemPromptMode: "replace" }, { instructions: "OURS", projectInstructions: "PROJECT", skillDirectories: [] }))!;
    expect(message.mode).toBe("replace");
    expect(message.content.endsWith("AGENT PERSONA AND INSTRUCTIONS:\nPROMPT\n\nPROJECT\n\nOURS")).toBe(true);
  });
});

describe("a session with the block", () => {
  it("gets the instructions and the configured skills, and the project's skills next to them", async () => {
    const { project, workspace } = fixture();
    const { client, config, server } = boot({ workspace }, { systemPrompt: "PROMPT" });
    await server.send({ text: "hi", contextId: "c" });
    const [check, session] = client.createOptions;
    expect(client.createOptions).toHaveLength(2);
    expect(config.copilot.workspaceDirectory).toBe(project);
    expect(session).toMatchObject({ workingDirectory: project, systemMessage: { mode: "append", content: "PROMPT\n\nOURS" }, hooks: { enableRepositoryHooks: false }, instructions: { refreshCustomInstructions: true } });
    expect(names(session)).toEqual(["review", "one", "two", "three"]);
    // The complete folder, and nothing of it in the project.
    expect(existsSync(path.join((session!["skills"] as { directories: string[] }).directories[0]!, "more", "notes.txt"))).toBe(true);
    expect(existsSync(path.join(project, ".github/skills/review"))).toBe(false);
    // The question at start used a session of its own, with the same skills and no hooks of the repository, and removed it.
    expect(names(check)).toEqual(names(session));
    expect(check).toMatchObject({ workingDirectory: project, hooks: { enableRepositoryHooks: false } });
    expect(client.deleted).toEqual(["s1"]);
  });

  it("gets them again when it is resumed after a restart", async () => {
    const { workspace } = fixture();
    const store = new InMemoryRunStore();
    const first = boot({ workspace }, {}, new SkillClient(), store);
    await first.server.send({ text: "hi", contextId: "c" });
    await first.provider.shutdown();
    await boot({ workspace }, {}, first.client, store).server.send({ text: "again", contextId: "c" });
    expect(first.client.resumed).toEqual(["s2"]);
    expect(system(first.client.createOptions.at(-1))?.content).toBe("OURS");
    // An option of a new session only.
    expect(first.client.createOptions.at(-1)).not.toHaveProperty("instructions");
    expect(names(first.client.createOptions.at(-1))).toEqual(["review", "one", "two", "three"]);
  });

  it("gets the project's instruction files too in replace mode, as they are when it is opened", async () => {
    const { project, workspace } = fixture();
    const { client, server } = boot({ workspace }, { systemPrompt: "PROMPT", systemPromptMode: "replace" });
    await server.send({ text: "hi", contextId: "a" });
    expectOrder(system(client.createOptions.at(-1))!.content, ["PROMPT", "PROJECT COPILOT", "PROJECT AGENTS", "PROJECT CLAUDE", "OURS"]);
    write(project, { "AGENTS.md": "CHANGED AGENTS\n" });
    await server.send({ text: "hi", contextId: "b" });
    expectOrder(system(client.createOptions.at(-1))!.content, ["PROMPT", "CHANGED AGENTS", "OURS"]);
  });

  it("gets the files of the folders above the workspace too in replace mode, from the root of the repository down", async () => {
    const { project, workspace } = fixture();
    write(project, { ".git/HEAD": "", "app/AGENTS.md": "APP AGENTS\n" });
    const { client, server } = boot({ workspace: { ...workspace, directory: path.join(project, "app") } }, { systemPrompt: "PROMPT", systemPromptMode: "replace" });
    await server.send({ text: "hi", contextId: "a" });
    expectOrder(system(client.createOptions.at(-1))!.content, ["From ../AGENTS.md:\n\nPROJECT AGENTS", "From AGENTS.md:\n\nAPP AGENTS", "OURS"]);
  });

  it("does not repeat the project's instruction files in append mode, where Copilot loads them", async () => {
    const { workspace } = fixture();
    const { client, server } = boot({ workspace }, { systemPrompt: "PROMPT" });
    await server.send({ text: "hi", contextId: "c" });
    expect(system(client.createOptions.at(-1))!.content).not.toContain("PROJECT");
  });

  it("a context build gets the instructions and the skills as well", async () => {
    const { workspace } = fixture();
    const { client, provider } = boot({ workspace }, { systemPrompt: "PROMPT", systemPromptMode: "replace" });
    const create = client.createSession.bind(client);
    client.createSession = async (options) => Object.assign(await create(options), { sendAndWait: async () => ({ data: { content: "context" } }) }) as never;
    await expect(provider.buildContext("describe")).resolves.toBe("context");
    // And the project's instruction files as they are now, as in every new conversation.
    expect(client.createOptions.at(-1)).toMatchObject({ instructions: { refreshCustomInstructions: true } });
    expect(system(client.createOptions.at(-1))).toEqual({ mode: "append", content: "OURS" });
    expect(names(client.createOptions.at(-1))).toEqual(["review", "one", "two", "three"]);
  });

  it("uses the folder of a block that did not come from a file", async () => {
    const { operator, project } = fixture();
    const { config, provider } = boot({ workspace: { directory: project }, configDir: operator });
    expect(config.copilot.workspaceDirectory).toBeFalsy();
    await provider.initialize();
    expect(config.copilot.workspaceDirectory).toBe(project);
  });
});

describe("without the block", () => {
  it("a session is opened as before, and nothing is asked at start", async () => {
    const { project } = fixture();
    const { client, config, server } = boot({}, { workspaceDirectory: project, systemPrompt: "PROMPT", systemPromptMode: "replace" });
    await server.send({ text: "hi", contextId: "c" });
    expect(client.createOptions).toHaveLength(1);
    expect(client.createOptions[0]).not.toHaveProperty("skills");
    expect(client.createOptions[0]).not.toHaveProperty("instructions");
    expect(system(client.createOptions[0])).toEqual(buildSessionOptions(config)["systemMessage"]);
    expect(client.deleted).toEqual([]);
  });
});

describe("memory, the old name", () => {
  it("hands over its instructions and skills, creates the folder as before, and adds nothing of the project", async () => {
    const { operator, project } = fixture();
    const memory = { instructions: "./base.md", skills: ["./skills/review", "./skills/missing"] };
    const { client, server } = boot({ memory, configDir: operator }, { workspaceDirectory: project, systemPrompt: "PROMPT", systemPromptMode: "replace" });
    await server.send({ text: "hi", contextId: "c" });
    const session = client.createOptions.at(-1);
    expect(names(session)).toEqual(["review"]);
    expect(system(session)!.content.endsWith("PROMPT\n\nOURS")).toBe(true);
    expect(existsSync(path.join(project, ".github/skills/review"))).toBe(false);

    const fresh = path.join(tempDir(), "new");
    await boot({ memory: { instructions: "./base.md" }, configDir: operator }, { workspaceDirectory: fresh }).provider.initialize();
    expect(existsSync(fresh)).toBe(true);
  });
});

describe("a project skill with the name of a configured one", () => {
  it("is used once when it is the same skill", async () => {
    const { project, workspace } = fixture();
    write(project, { ".agents/skills/review/SKILL.md": skillMd("review"), ".agents/skills/review/more/notes.txt": "x" });
    const { client, provider } = boot({ workspace });
    await provider.initialize();
    expect(names(client.createOptions[0])).toEqual(["review", "one", "two", "three"]);

    write(project, { ".agents/skills/review/more/notes.txt": "other notes" });
    await expect(boot({ workspace }).provider.initialize()).rejects.toThrow(/already has a different skill called "review"/);
  });

  it("stops the start when it is a different one, before Copilot is started", async () => {
    const { project, workspace } = fixture();
    write(project, { ".claude/skills/review/SKILL.md": skillMd("review", "Something else.") });
    const { client, provider } = boot({ workspace });
    await expect(provider.initialize()).rejects.toThrow(/already has a different skill called "review"/);
    expect(client.start).not.toHaveBeenCalled();
  });

  it("is a warning when it comes up later: the agent goes on with the skills it had", async () => {
    const { project, workspace } = fixture();
    const { client, provider, server } = boot({ workspace });
    await provider.initialize();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    write(project, { ".github/skills/late/SKILL.md": skillMd("late") });
    await server.send({ text: "hi", contextId: "a" });
    expect(names(client.createOptions.at(-1))).toEqual(["review", "late", "one", "two", "three"]);
    expect(warn).not.toHaveBeenCalled();
    write(project, { ".github/skills/review/SKILL.md": skillMd("review", "Something else.") });
    expect(summarizeTask(await server.send({ text: "hi", contextId: "b" })).state).toBe("completed");
    expect(names(client.createOptions.at(-1))).toEqual(["review", "late", "one", "two", "three"]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/project's skills were not updated.*"review/));
  });
});

describe("the check that Copilot loaded the skills", () => {
  async function start(list: SkillClient["list"], copilot: Record<string, unknown> = {}) {
    const { workspace } = fixture();
    const client = new SkillClient();
    client.list = list;
    const booted = boot({ workspace }, copilot, client);
    const error = await booted.provider.initialize().then(() => undefined, (e: Error) => e);
    return { ...booted, error };
  }

  it("stops the start and Copilot when one is missing", async () => {
    const { client, error } = await start(async () => ({ skills: [{ name: "one" }] }));
    expect(error?.message).toMatch(/does not have every configured skill: "review" was not loaded$/);
    expect(client.deleted).toEqual(["s1"]);
    expect(client.stop).toHaveBeenCalledTimes(1);
  });

  it("passes on why Copilot refused a skill, and only warns about one of the project", async () => {
    const { workspace } = fixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refusing = (refused: string) => {
      const client = new SkillClient();
      const create = client.createSession.bind(client);
      client.createSession = async (options) => {
        const dirs = (options["skills"] as { directories: string[] }).directories;
        const session = await create(options);
        const list = async () => ({ skills: dirs.filter((dir) => path.basename(dir) !== refused).map((dir) => ({ name: path.basename(dir), path: path.join(dir, "SKILL.md") })) });
        const reload = async () => ({ warnings: [], errors: dirs.filter((dir) => path.basename(dir) === refused).map((dir) => `${path.join(dir, "SKILL.md")}: too long`) });
        return Object.assign(session, { rpc: { ...session.rpc, skills: { list, reload } } });
      };
      return client;
    };
    await expect(boot({ workspace }, {}, refusing("review")).provider.initialize()).rejects.toThrow(/"review" was not loaded\. Copilot says: .*review.*SKILL\.md: too long$/);
    await expect(boot({ workspace }, {}, refusing("two")).provider.initialize()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/does not accept some of the project's skills.*two.*too long/));
  });

  it("only warns with the old memory block, with Copilot's reason", async () => {
    const { operator, project } = fixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new SkillClient();
    const create = client.createSession.bind(client);
    client.createSession = async (options) => Object.assign(await create(options), { rpc: { skills: { list: async () => ({ skills: [] }), reload: async () => ({ warnings: [], errors: ["review/SKILL.md: too long"] }) } } });
    await expect(boot({ memory: { skills: ["./skills/review"] }, configDir: operator }, { workspaceDirectory: project }, client).provider.initialize()).resolves.toBeUndefined();
    const said = warn.mock.calls.flat().join("\n");
    expect(said).toMatch(/"review\\?" was not loaded/);
    expect(said).toMatch(/does not accept some of the configured skills.*too long/);
    expect(client.stop).not.toHaveBeenCalled();
  });

  it("does not take a switched-off skill, or one from another folder, for the configured one", async () => {
    expect((await start(async ([dir]) => ({ skills: [{ name: "review", path: path.join(dir!, "SKILL.md"), enabled: false }] }))).error?.message).toMatch(/"review" was not loaded/);
    expect((await start(async () => ({ skills: [{ name: "review", path: path.resolve("/elsewhere/review/SKILL.md") }] }))).error?.message).toMatch(/was loaded from .*elsewhere/);
  });

  it("says what a Copilot server behind cliUrl has to see", async () => {
    const { error } = await start(async () => ({ skills: [] }), { cliUrl: "agents.example:4321" });
    expect(error?.message).toContain("The Copilot server at agents.example:4321");
    expect(error?.message).toContain(process.env["A2A_WRAPPER_HOME"]!);
  });

  it("lets the server start when Copilot cannot be asked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await start(async () => { throw new Error("Unhandled method"); })).error).toBeUndefined();
    const { workspace } = fixture();
    const bare = new ManualClient([new ManualSession()]);
    await expect(boot({ workspace }, {}, bare).provider.initialize()).resolves.toBeUndefined();
    const refusing = new ManualClient([]);
    refusing.failCreate = new Error("not signed in");
    await expect(boot({ workspace }, {}, refusing).provider.initialize()).resolves.toBeUndefined();
    const lines = warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("could not check"));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("Unhandled method");
    expect(lines[2]).toContain("not signed in");
  });

  it("does not wait for an answer that never comes, and removes a session that is opened late", async () => {
    const client = new SkillClient();
    const create = client.createSession.bind(client);
    let open = () => {};
    client.createSession = async (options) => {
      await new Promise<void>((resolve) => (open = resolve));
      return create(options);
    };
    await expect(loadedSkills(client as never, ["/s/a"], undefined, 20)).resolves.toEqual({ report: { unavailable: "no answer from Copilot within 20 ms" }, problems: [] });
    open();
    await vi.waitFor(() => expect(client.deleted).toEqual(["s1"]));
  });

  it("is left out when no skills are configured", async () => {
    const { project } = fixture();
    const { client, provider } = boot({ workspace: { directory: project } });
    await provider.initialize();
    expect(client.createOptions).toHaveLength(0);
  });
});

describe("a skill with scripts", () => {
  const decline = (match: Record<string, string>) => [{ match, answer: { decline: true as const } }];

  it("knows which rules refuse them", () => {
    expect(refusesScripts(undefined)).toBe(false);
    expect(refusesScripts({ mode: "ask" })).toBe(false);
    expect(refusesScripts({ mode: "auto", autoAnswer: decline({ kind: "permission", tool: "write" }) as never })).toBe(false);
    expect(refusesScripts({ mode: "auto", autoAnswer: decline({ kind: "permission", tool: "shell" }) as never })).toBe(true);
    expect(refusesScripts({ mode: "allow-all", autoAnswer: decline({ kind: "permission", action: "execute" }) as never })).toBe(true);
  });

  it("is reported once at start when the settings refuse shell commands", async () => {
    const { operator, workspace } = fixture();
    write(operator, { "skills/review/scripts/run.sh": "echo hi\n" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const about = () => warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("scripts"));
    await boot({ workspace }).provider.initialize();
    expect(about()).toEqual([]);
    await boot({ workspace, interactions: { mode: "auto", autoAnswer: decline({ tool: "shell" }) } }).provider.initialize();
    expect(about()).toHaveLength(1);
    expect(about()[0]).toMatch(/interactions\.autoAnswer.*"review"/);
  });
});

describe("--fetch-skills", () => {
  const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
  const run = (config: string) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, ["--import", "tsx", cli, "--agent-json", config, "--fetch-skills"], { cwd: path.dirname(cli), env: process.env }, (error, out, err) => resolve({ code: error ? Number(error.code) : 0, out, err }));
  });

  it("prints what the block names without the workspace folder being there, or the error", async () => {
    const dir = tempDir({ "base.md": "OURS\n", "skills/review/SKILL.md": skillMd("review") });
    write(dir, {
      "good.json": JSON.stringify({ agentCard: { name: "x", description: "x" }, workspace: { directory: "./later", instructions: "base.md", skills: ["skills/review"] } }),
      "bad.json": JSON.stringify({ agentCard: { name: "x", description: "x" }, workspace: { skills: ["skills/missing"] } }),
    });
    const [good, bad] = await Promise.all([run(path.join(dir, "good.json")), run(path.join(dir, "bad.json"))]);
    expect(good).toMatchObject({ code: 0, out: expect.stringMatching(/Instructions: ok[\s\S]*review {2}/) });
    expect(bad.code).toBe(1);
    expect(bad.err.trim()).toMatch(/^the skill folder ".*missing" does not exist$/);
  }, 30_000);
});
