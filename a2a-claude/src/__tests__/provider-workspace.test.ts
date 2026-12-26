/**
 * The `workspace` block: what Claude is given with every query, what is checked at start, and that nothing is written into the
 * project. That it reaches the model is shown with the real Claude Code in scripts/check-workspace/claude.test.mjs.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placeSkills, prepareWorkspace } from "@a2a-wrapper/core";
import { ClaudeProvider } from "../claude/provider.js";
import { buildQueryOptions, type QueryLike, type QueryOptionsLike, type SDKUserMessageLike } from "../claude/client-factory.js";
import { askForSkills, readRule, type ClaudeWorkspace } from "../claude/workspace.js";
import { resolveConfig } from "../config/loader.js";
import { FakeClaudeClient, happyTurn, type FakeTurnScript } from "./helpers/fake-client.js";
import { serve, sleep, streamText, until, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
/** The operator's folder: config file, instructions, skills. */
let own: string;
const savedHome = process.env["A2A_WRAPPER_HOME"];

beforeEach(() => {
  own = realpathSync(mkdtempSync(join(tmpdir(), "a2a-claude-own-")));
  process.env["A2A_WRAPPER_HOME"] = join(own, "state");
  ctx.config.configDir = own;
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedHome === undefined) delete process.env["A2A_WRAPPER_HOME"];
  else process.env["A2A_WRAPPER_HOME"] = savedHome;
  rmSync(own, { recursive: true, force: true });
});

function write(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
}
const skill = (name: string, description = `about ${name}`, more = "") => `---\nname: ${name}\ndescription: ${description}\n${more}---\n\nBody.\n`;
/** What the wrapper warned about from here on, as one text. */
function warnings(): () => string {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  return () => warn.mock.calls.flat().join("\n");
}
const filesIn = (dir: string) => readdirSync(dir, { recursive: true }).map(String).sort();
const pluginOf = (options: QueryOptionsLike) => options.plugins![0]!.path;
const skillsOf = (options: QueryOptionsLike) => readdirSync(join(pluginOf(options), "skills")).sort();

type Usage = Awaited<ReturnType<NonNullable<QueryLike["getContextUsage"]>>>;

/** A client that can be asked for its skills. By default it answers what a Claude would that loaded the whole plugin. */
class AskableClient extends FakeClaudeClient {
  constructor(
    scripts: FakeTurnScript[] = [happyTurn("s1", "ok")],
    private readonly answers: { usage?: (options: QueryOptionsLike) => Promise<Usage>; commands?: string[] } = {},
  ) {
    super(scripts);
  }
  override runQuery(prompt: string | AsyncIterable<SDKUserMessageLike>, options: QueryOptionsLike): QueryLike {
    const loaded = async (): Promise<Usage> => ({
      skills: { skillFrontmatter: skillsOf(options).map((name) => ({ name: `workspace:${name}`, path: join(pluginOf(options), "skills", name, "SKILL.md") })) },
    });
    return Object.assign(super.runQuery(prompt, options), {
      getContextUsage: () => (this.answers.usage ?? loaded)(options),
      supportedCommands: async () => (this.answers.commands ?? []).map((name) => ({ name })),
    });
  }
}

const start = (client: FakeClaudeClient) => new ClaudeProvider(ctx.config, { clientFactory: () => client }).initialize();

/** The options of the next turn. */
async function turnOptions(client: FakeClaudeClient = new AskableClient()): Promise<QueryOptionsLike> {
  const { server } = serve(ctx.config, [], { client });
  const { summary } = await streamText(server);
  expect(summary.at(-1)).toMatchObject({ state: "completed" });
  return client.calls.at(-1)!.options;
}

describe("without the block", () => {
  it("asks nothing at start, gives Claude the options it always got and writes nothing", async () => {
    write(ctx.ws, { "CLAUDE.md": "PROJECT", "AGENTS.md": "AGENTS", ".claude/skills/p/SKILL.md": skill("p") });
    const client = new AskableClient();
    const { server } = serve(ctx.config, [], { client });
    await streamText(server);

    expect(client.calls).toHaveLength(1);
    const { abortController, ...options } = client.calls[0]!.options;
    expect(abortController).toBeInstanceOf(AbortController);
    const { abortController: _none, ...before } = buildQueryOptions(ctx.config, {});
    expect(options).toEqual(before);
    for (const key of ["plugins", "pluginDelivery", "skills"]) expect(options).not.toHaveProperty(key);
    for (const key of ["env", "additionalDirectories", "allowedTools", "systemPrompt"] as const) expect(options[key]).toBeUndefined();
    expect(filesIn(own)).toEqual([]);
  });
});

describe("the block in a config file", () => {
  const load = (config: object, cli?: Parameters<typeof resolveConfig>[1]) => {
    write(own, { "config.json": JSON.stringify({ agentCard: { name: "a", description: "b" }, ...config }) });
    return resolveConfig(join(own, "config.json"), cli);
  };
  const savedDir = process.env["WORKSPACE_DIR"];
  beforeEach(() => void delete process.env["WORKSPACE_DIR"]);
  afterEach(() => void (savedDir === undefined ? delete process.env["WORKSPACE_DIR"] : (process.env["WORKSPACE_DIR"] = savedDir)));

  it("sets the working directory, with paths from the config file's folder", () => {
    const config = load({ workspace: { directory: "./repo", instructions: "./base.md", skills: ["./skills/a"] } });
    expect(config.claude.workingDirectory).toBe(join(own, "repo"));
    expect(config.workspace).toEqual({ directory: join(own, "repo"), instructions: join(own, "base.md"), skills: [join(own, "skills", "a")] });
  });

  it("is overridden by the environment variable and the flag", () => {
    process.env["WORKSPACE_DIR"] = "/from-env";
    expect(load({ workspace: { directory: "./repo" } }).claude.workingDirectory).toBe("/from-env");
    expect(load({ workspace: { directory: "./repo" } }, { claude: { workingDirectory: "/from-flag" } }).claude.workingDirectory).toBe("/from-flag");
  });

  it("must not name another folder than claude.workingDirectory", () => {
    expect(() => load({ workspace: { directory: "./repo" }, claude: { workingDirectory: join(own, "other") } })).toThrow(/different folders/);
  });

  it("leaves a config without it as it was", () => {
    const config = load({ claude: { workingDirectory: "/repo" }, memory: { instructions: "./x.md" } });
    expect(config.workspace).toBeUndefined();
    expect(config.claude.workingDirectory).toBe("/repo");
    expect(config.memory).toEqual({ instructions: "./x.md" });
  });
});

describe("instructions", () => {
  it("go after the operator's prompt setting, are rendered again in a resumed session, and leave CLAUDE.md to Claude", async () => {
    write(ctx.ws, { "CLAUDE.md": "PROJECT CLAUDE", "AGENTS.md": "PROJECT AGENTS" });
    write(own, { "base.md": "OURS\n" });
    ctx.config.claude.systemPromptAppend = "OPERATOR";
    ctx.config.claude.additionalDirectories = ["/elsewhere"];
    ctx.config.workspace = { instructions: "./base.md" };
    process.env["A2A_CLAUDE_WS_PROBE"] = "kept";
    try {
      const options = await turnOptions();
      expect(options.systemPrompt).toEqual({ type: "preset", preset: "claude_code", append: "OPERATOR\n\nOURS", snapshot: false });
      expect(options.additionalDirectories).toEqual(["/elsewhere", ctx.ws]);
      expect(options.env).toMatchObject({ CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1", A2A_CLAUDE_WS_PROBE: "kept" });
      expect(options.settingSources).toEqual([]);
    } finally {
      delete process.env["A2A_CLAUDE_WS_PROBE"];
    }
  });

  it("have the text of AGENTS.md before them when the project has no CLAUDE.md", async () => {
    write(ctx.ws, { "AGENTS.md": "PROJECT AGENTS" });
    ctx.config.claude.systemPromptAppend = "OPERATOR";
    ctx.config.workspace = { instructions: { text: "OURS" } };
    expect((await turnOptions()).systemPrompt).toMatchObject({ append: "OPERATOR\n\nPROJECT AGENTS\n\nOURS" });

    write(ctx.ws, { ".claude/CLAUDE.md": "PROJECT CLAUDE" });
    expect((await turnOptions()).systemPrompt).toMatchObject({ append: "OPERATOR\n\nOURS" });
  });

  it("have the files of the folders above the workspace before them, up to the root of the repository", async () => {
    write(ctx.ws, {
      ".git/HEAD": "", "CLAUDE.md": "ROOT CLAUDE\n", "AGENTS.md": "ROOT AGENTS", "packages/AGENTS.md": "PACKAGES AGENTS",
      "packages/app/.claude/CLAUDE.md": "OWN CLAUDE", "packages/app/AGENTS.md": "OWN AGENTS",
    });
    ctx.config.claude.workingDirectory = join(ctx.ws, "packages", "app");
    ctx.config.workspace = { instructions: { text: "OURS" } };
    const above = "From ../../CLAUDE.md:\n\nROOT CLAUDE\n\nFrom ../AGENTS.md:\n\nPACKAGES AGENTS";
    // The workspace's own CLAUDE.md is loaded by Claude.
    expect((await turnOptions()).systemPrompt).toMatchObject({ append: `${above}\n\nOURS` });

    rmSync(join(ctx.ws, "packages/app/.claude"), { recursive: true });
    expect((await turnOptions()).systemPrompt).toMatchObject({ append: `${above}\n\nOWN AGENTS\n\nOURS` });

    // Claude reads all of them itself then.
    ctx.config.claude.settingSources = ["project"];
    expect((await turnOptions()).systemPrompt).toMatchObject({ append: "OURS" });
  });

  it("are added to a custom system prompt", async () => {
    ctx.config.claude.customSystemPrompt = "CUSTOM";
    ctx.config.workspace = { instructions: { text: "OURS" } };
    expect((await turnOptions()).systemPrompt).toEqual({ type: "custom", prompt: "CUSTOM\n\nOURS", snapshot: false });
  });

  it("leave the prompt as it is when there is no text to add", async () => {
    ctx.config.claude.systemPromptAppend = "OPERATOR";
    ctx.config.workspace = {};
    expect((await turnOptions()).systemPrompt).toEqual({ type: "preset", preset: "claude_code", append: "OPERATOR" });
  });
});

describe("skills", () => {
  beforeEach(() => {
    write(own, { "skills/ours/SKILL.md": skill("ours"), "skills/ours/FORMS.md": "forms" });
    ctx.config.workspace = { skills: ["./skills/ours"] };
  });

  it("are one plugin outside the workspace, with the project's own, and Claude may read it", async () => {
    write(ctx.ws, { ".claude/skills/theirs/SKILL.md": skill("theirs", "x", "hooks: {}\n"), ".agents/skills/also/SKILL.md": skill("also") });
    ctx.config.claude.allowedTools = ["Bash(git *)"];
    const before = filesIn(ctx.ws);
    const options = await turnOptions();

    const plugin = pluginOf(options);
    expect(options).toMatchObject({ plugins: [{ type: "local", path: plugin }], pluginDelivery: "initialize", skills: "all" });
    expect(plugin.startsWith(join(own, "state"))).toBe(true);
    expect(JSON.parse(readFileSync(join(plugin, ".claude-plugin", "plugin.json"), "utf8"))).toMatchObject({ name: "workspace" });
    expect(skillsOf(options)).toEqual(["also", "ours", "theirs"]);
    expect(filesIn(join(plugin, "skills", "ours"))).toEqual(["FORMS.md", "SKILL.md"]);
    expect(readFileSync(join(plugin, "skills", "theirs", "SKILL.md"), "utf8")).not.toContain("hooks");
    expect(options.allowedTools).toEqual(["Bash(git *)", readRule(plugin)]);
    expect(filesIn(ctx.ws)).toEqual(before);
  });

  it("do not include what another agent in the same folder put there for itself", async () => {
    write(own, { "other/other-agents/SKILL.md": skill("other-agents") });
    const other = await prepareWorkspace({ workspace: { directory: ctx.ws, skills: ["./other"] }, configDir: own });
    await placeSkills(other!, { folder: ".agents/skills", agent: "another agent" });
    expect(skillsOf(await turnOptions())).toEqual(["ours"]);
  });

  it("reach another executable on the command line", async () => {
    ctx.config.claude.executablePathOverride = "/opt/claude";
    expect((await turnOptions()).pluginDelivery).toBe("argv");
  });

  it("are used once when the project has the same skill, and stop the start when it has a different one", async () => {
    write(ctx.ws, { ".agents/skills/ours/SKILL.md": skill("ours"), ".agents/skills/ours/FORMS.md": "forms" });
    expect(skillsOf(await turnOptions())).toEqual(["ours"]);

    write(ctx.ws, { ".agents/skills/ours/FORMS.md": "other forms" });
    await expect(start(new AskableClient())).rejects.toThrow(/project already has a different skill called "ours"/);
  });

  it("follow the project while the server runs; a clash that comes later keeps what worked", async () => {
    const client = new AskableClient();
    const { server } = serve(ctx.config, [], { client });
    const next = async () => {
      await streamText(server);
      return client.calls.at(-1)!.options;
    };
    expect(skillsOf(await next())).toEqual(["ours"]);

    write(ctx.ws, { ".claude/skills/later/SKILL.md": skill("later"), "AGENTS.md": "NEW TEXT" });
    const changed = await next();
    expect(skillsOf(changed)).toEqual(["later", "ours"]);
    expect(changed.systemPrompt).toMatchObject({ append: "NEW TEXT" });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    write(ctx.ws, { ".claude/skills/ours/SKILL.md": skill("ours", "something else") });
    expect(skillsOf(await next())).toEqual(["later", "ours"]);
    expect(warn.mock.calls.flat().join("\n")).toMatch(/different skill called "ours"/);
  });
});

it('with "project" in settingSources Claude loads the project itself: ours are added, and the skills it does not look for', async () => {
  write(ctx.ws, { "AGENTS.md": "PROJECT AGENTS", ".claude/skills/theirs/SKILL.md": skill("theirs"), ".agents/skills/standard/SKILL.md": skill("standard") });
  write(own, { "skills/ours/SKILL.md": skill("ours") });
  ctx.config.claude.settingSources = ["project"];
  ctx.config.workspace = { instructions: { text: "OURS" }, skills: ["./skills"] };
  const options = await turnOptions();
  expect(options.systemPrompt).toMatchObject({ append: "OURS" });
  expect(skillsOf(options)).toEqual(["ours", "standard"]);
  expect(options.additionalDirectories).toBeUndefined();
  expect(options.env).toBeUndefined();

  write(ctx.ws, { ".claude/skills/ours/SKILL.md": skill("ours", "something else") });
  await expect(start(new AskableClient())).rejects.toThrow(/different skill called "ours"/);
});

describe('the project\'s skills with "project" in settingSources', () => {
  beforeEach(() => {
    write(own, { "skills/ours/SKILL.md": skill("ours") });
    ctx.config.claude.settingSources = ["project"];
    ctx.config.workspace = { skills: ["./skills"] };
  });

  it("are Claude's business when they are in .claude/skills: nothing is said about leaving anything out", async () => {
    write(ctx.ws, {
      ".claude/skills/acts/SKILL.md": skill("acts", "x", "allowed-tools: Bash(*)\n"),
      ".claude/skills/broken/SKILL.md": "---\nname: [\n---\n",
      ".agents/skills/shared/SKILL.md": skill("shared", "x", "allowed-tools: Bash(*)\n"),
    });
    const said = warnings();
    expect(skillsOf(await turnOptions())).toEqual(["ours", "shared"]);
    expect(said()).not.toMatch(/acts|broken/);
    // This one Claude gets from the wrapper, without that line.
    expect(said()).toMatch(/skill "shared": allowed-tools .* left out/);

    ctx.config.claude.settingSources = [];
    expect(skillsOf(await turnOptions())).toEqual(["acts", "ours", "shared"]);
    expect(said()).toMatch(/skill "acts": allowed-tools .* left out/);
    expect(said()).toMatch(/cannot read the project's skill .*broken/);
  });

  it("are not added again when Claude has them from .claude/skills, there or closer to the workspace", async () => {
    write(ctx.ws, {
      ".git/HEAD": "", ".agents/skills/linked/SKILL.md": skill("linked"), ".agents/skills/closer/SKILL.md": skill("closer"),
      ".agents/skills/only-shared/SKILL.md": skill("only-shared"), "app/.claude/skills/closer/SKILL.md": skill("closer", "of the app"),
      "app/.agents/skills/of-app/SKILL.md": skill("of-app"), ".claude/skills/README.md": "",
    });
    symlinkSync(join(ctx.ws, ".agents/skills/linked"), join(ctx.ws, ".claude/skills/linked"), "junction");
    ctx.config.claude.workingDirectory = join(ctx.ws, "app");
    expect(skillsOf(await turnOptions())).toEqual(["of-app", "only-shared", "ours"]);
  });
});

it("the old memory block adds its instructions and skills, not the project's files, and leaves CLAUDE.md alone", async () => {
  write(ctx.ws, { "CLAUDE.md": "PROJECT", ".claude/skills/theirs/SKILL.md": skill("theirs") });
  write(own, { "base.md": "OURS", "skills/ours/SKILL.md": skill("ours") });
  ctx.config.memory = { instructions: "./base.md", skills: ["./skills/ours", "./skills/missing"] };
  const before = filesIn(ctx.ws);
  const options = await turnOptions();
  expect(options.systemPrompt).toMatchObject({ append: "OURS" });
  expect(skillsOf(options)).toEqual(["ours"]);
  expect(options.additionalDirectories).toBeUndefined();
  expect(options.env).toBeUndefined();
  expect(filesIn(ctx.ws)).toEqual(before);
  expect(readFileSync(join(ctx.ws, "CLAUDE.md"), "utf8")).toBe("PROJECT");
});

it("the old memory block does not stop a start that worked before", async () => {
  write(own, { "skills/ours/SKILL.md": skill("ours") });
  ctx.config.memory = { skills: ["./skills/ours"] };
  const said = warnings();
  await start(new AskableClient([], { usage: async () => ({}) }));
  expect(said()).toMatch(/"ours" was not loaded/);

  ctx.config.claude.disallowedTools = ["Skill"];
  ctx.config.claude.enabledPlugins = { "workspace@mk": true };
  await start(new AskableClient([{ messages: [{ type: "system", subtype: "init", plugins: [{ name: "workspace" }] }] } as FakeTurnScript]));
  expect(said()).toMatch(/claude\.disallowedTools has "Skill"/);
  expect(said()).toMatch(/the plugin "workspace@mk"/);
});

it("the old memory block does not make up for a workspace folder that is missing", async () => {
  const missing = join(own, "typo");
  ctx.config.claude.workingDirectory = missing;
  ctx.config.memory = { instructions: "./base.md" };
  await expect(start(new AskableClient())).rejects.toThrow(/workspace folder ".*typo" does not exist \(workspace\.directory or claude\.workingDirectory\)/);
  expect(existsSync(missing)).toBe(false);
});

it("without any folder, the start says which setting is missing", async () => {
  ctx.config.claude.workingDirectory = "";
  ctx.config.workspace = { instructions: { text: "OURS" } };
  await expect(start(new AskableClient())).rejects.toThrow("No workspace folder: set workspace.directory (or claude.workingDirectory)");
});

it("the folder of the block is used when claude.workingDirectory is empty (a config object without the loader)", async () => {
  write(own, { "repo/README.md": "x" });
  ctx.config.claude.workingDirectory = "";
  ctx.config.workspace = { directory: "./repo" };
  expect((await turnOptions()).cwd).toBe(join(own, "repo"));
});

it("/context/build gets the same", async () => {
  write(own, { "skills/ours/SKILL.md": skill("ours") });
  ctx.config.workspace = { instructions: { text: "OURS" }, skills: ["./skills/ours"] };
  const client = new AskableClient();
  await new ClaudeProvider(ctx.config, { clientFactory: () => client }).buildContext();
  const { options } = client.calls.at(-1)!;
  expect(options.permissionMode).toBe("plan");
  expect(options.systemPrompt).toMatchObject({ append: "OURS" });
  expect(skillsOf(options)).toEqual(["ours"]);
});

it("a task canceled while the project is read starts no query", async () => {
  ctx.config.workspace = {};
  const client = new AskableClient();
  const { server, provider } = serve(ctx.config, [], { client });
  await provider.initialize();
  let release!: () => void;
  const reading = new Promise<void>((resolve) => {
    const workspace = (provider as unknown as { workspace: ClaudeWorkspace }).workspace;
    vi.spyOn(workspace, "current").mockImplementation(() => {
      resolve();
      return new Promise((r) => (release = () => r({})));
    });
  });
  const live = server.startStream({ text: "hi", contextId: "c" });
  await reading;
  await until(() => live.events.length > 0);
  const canceled = server.cancel((live.events[0] as { payload: { value: { id: string } } }).payload.value.id);
  await sleep(10);
  release();
  await canceled;
  await live.done;
  expect(client.calls).toHaveLength(0);
});

describe("the check at start", () => {
  beforeEach(() => {
    write(own, { "skills/ours/SKILL.md": skill("ours") });
    ctx.config.workspace = { skills: ["./skills/ours"] };
  });

  it("asks Claude before there is a message, then ends that process", async () => {
    const client = new AskableClient();
    await start(client);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.inputMessages).toEqual([]);
    expect(client.calls[0]!.options.abortController!.signal.aborted).toBe(true);
  });

  it("does not run without configured skills, also when the project has some", async () => {
    write(ctx.ws, { ".claude/skills/theirs/SKILL.md": skill("theirs") });
    ctx.config.workspace = { instructions: { text: "OURS" } };
    const client = new AskableClient();
    await start(client);
    expect(client.calls).toHaveLength(0);
  });

  it("stops the start when Claude did not load a skill, or has one of that name from elsewhere", async () => {
    // Claude leaves `skills` out when there are none.
    await expect(start(new AskableClient([], { usage: async () => ({}) }))).rejects.toThrow(/"ours" was not loaded/);
    const elsewhere = async () => ({ skills: { skillFrontmatter: [{ name: "workspace:ours", path: join(own, "other", "SKILL.md") }] } });
    await expect(start(new AskableClient([], { usage: elsewhere }))).rejects.toThrow(/loaded from .*other/);
  });

  it("accepts a command only for a skill that the model is not told about on purpose", async () => {
    const commandsOnly = () => new AskableClient([], { usage: async () => ({}), commands: ["compact", "workspace:ours"] });
    await expect(start(commandsOnly())).rejects.toThrow(/"ours" was not loaded/);

    write(own, { "skills/ours/SKILL.md": skill("ours", "about ours", "disable-model-invocation: true\n") });
    await expect(start(commandsOnly())).resolves.toBeUndefined();
  });

  it('names claude.disallowedTools when "Skill" in it is the reason, before Claude is asked', async () => {
    ctx.config.claude.disallowedTools = ["Skill"];
    const client = new AskableClient();
    await expect(start(client)).rejects.toThrow('claude.disallowedTools has "Skill"');
    expect(client.calls).toHaveLength(0);

    // Without configured skills it is the operator's choice to have none.
    ctx.config.workspace = { instructions: { text: "OURS" } };
    await expect(start(client)).resolves.toBeUndefined();
  });

  it("does not stop the start when Claude cannot be asked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await start(new FakeClaudeClient([{ messages: [] }]));
    await start(new AskableClient([], { usage: async () => { throw new Error("process exited"); } }));
    const lines = warn.mock.calls.flat().filter((line) => String(line).includes("could not check which skills"));
    expect(lines).toEqual([expect.stringContaining("no call for it"), expect.stringContaining("process exited")]);
  });

  it("gives up after a while, and when the query cannot be opened", async () => {
    const silent = { getContextUsage: () => new Promise(() => {}), supportedCommands: async () => [] } as unknown as QueryLike;
    expect(await askForSkills(() => silent, [], 20)).toEqual({ unavailable: "no answer within 0.02 seconds" });
    expect(await askForSkills(() => { throw new Error("no executable"); }, [])).toEqual({ unavailable: "no executable" });
  });

  it("uses the same process for the marketplace plugins", async () => {
    ctx.config.claude.marketplaces = { mk: { source: { source: "github", repo: "o/r" } } };
    ctx.config.claude.enabledPlugins = { "p@mk": true };
    const init = (plugins: object[]) => [{ messages: [{ type: "system", subtype: "init", plugins }] }] as FakeTurnScript[];
    const client = new AskableClient(init([{ name: "p", source: "p@mk" }]));
    await start(client);
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]!.inputMessages.map((m) => m.message.content)).toEqual([""]);
    expect(client.calls[0]!.options.env).toMatchObject({ CLAUDE_CODE_SYNC_PLUGIN_INSTALL: "1", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" });

    await expect(start(new AskableClient(init([])))).rejects.toThrow(/did not load: p@mk/);
  });
});

describe("a marketplace plugin that is called workspace, like the wrapper's own", () => {
  const loaded = () => new AskableClient([{ messages: [{ type: "system", subtype: "init", plugins: [{ name: "workspace", source: "workspace@mk" }] }] } as FakeTurnScript, happyTurn("s1", "ok"), happyTurn("s1", "ok")]);
  beforeEach(() => {
    write(own, { "skills/ours/SKILL.md": skill("ours") });
    ctx.config.claude.marketplaces = { mk: { source: { source: "github", repo: "o/r" } } };
    ctx.config.claude.enabledPlugins = { "workspace@mk": true };
  });

  it("stops the start when there are skills, of the config or of the project", async () => {
    const reason = /the plugin "workspace@mk" in claude\.enabledPlugins cannot be used together with skills/;
    ctx.config.workspace = { skills: ["./skills/ours"] };
    await expect(start(loaded())).rejects.toThrow(reason);
    write(ctx.ws, { ".claude/skills/theirs/SKILL.md": skill("theirs") });
    ctx.config.workspace = {};
    await expect(start(loaded())).rejects.toThrow(reason);
  });

  it("is fine when it is turned off", async () => {
    ctx.config.claude.enabledPlugins = { "workspace@mk": false };
    ctx.config.workspace = { skills: ["./skills/ours"] };
    await expect(start(new AskableClient())).resolves.toBeUndefined();
  });

  it("stays when the project gets its first skill later", async () => {
    ctx.config.workspace = {};
    const client = loaded();
    const { server } = serve(ctx.config, [], { client });
    await streamText(server);
    const said = warnings();
    write(ctx.ws, { ".claude/skills/later/SKILL.md": skill("later") });
    await streamText(server);
    expect(client.calls.at(-1)!.options.plugins).toBeUndefined();
    expect(said()).toMatch(/used as they were before: the plugin "workspace@mk"/);
  });
});

describe("skills with scripts", () => {
  const warnings = async (claude: Partial<typeof ctx.config.claude>, interactions?: typeof ctx.config.interactions, more = "") => {
    write(own, { "skills/ours/SKILL.md": skill("ours", "about ours", more), "skills/ours/scripts/run.py": "print(1)" });
    ctx.config.workspace = { skills: ["./skills/ours"] };
    Object.assign(ctx.config.claude, claude);
    if (interactions) ctx.config.interactions = interactions;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await start(new AskableClient());
    return warn.mock.calls.flat().filter((line) => String(line).includes("refuses to run the scripts")) as string[];
  };

  it("are reported with the setting that allows them", async () => {
    const lines = await warnings({});
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/claude\.allowedTools.*"ours"/);
  });
  it("name the setting that is in the way", async () => {
    expect((await warnings({ permissionMode: "plan" }))[0]).toContain("claude.permissionMode");
  });
  it("name disallowedTools when Bash is in it", async () => {
    expect((await warnings({ disallowedTools: ["Bash"], allowedTools: ["Bash"] }))[0]).toContain("claude.disallowedTools");
  });
  it("are reported in dontAsk also when a person could answer, because nobody is asked", async () => {
    expect(await warnings({ permissionMode: "dontAsk" }, { mode: "ask" })).toHaveLength(1);
  });
  it.each(["Bash(python *)", "Read, Bash", "[Read, 'Bash(python *)']"])("are not reported when the skill allows them itself: %s", async (rule) => {
    expect(await warnings({}, undefined, `allowed-tools: ${rule}\n`)).toEqual([]);
  });
  it("are reported when what the skill allows is something else, or does not help", async () => {
    expect(await warnings({}, undefined, "allowed-tools: Read BashOutput\n")).toHaveLength(1);
    expect((await warnings({ permissionMode: "plan" }, undefined, "allowed-tools: Bash\n")).at(-1)).toContain("claude.permissionMode");
  });
  it.each([
    ["a Bash rule", { allowedTools: ["Bash(python *)"] }, undefined],
    ["bypassPermissions", { permissionMode: "bypassPermissions", dangerouslyAllowBypassPermissions: true }, undefined],
    ["a person to ask", {}, { mode: "ask" }],
    ["a sandbox that approves commands", { sandbox: { enabled: true, autoAllowBashIfSandboxed: true } }, undefined],
  ] as const)("are not reported with %s", async (_what, claude, interactions) => {
    expect(await warnings(claude as object, interactions as never)).toEqual([]);
  });
});

describe("readRule", () => {
  it.each([
    ["C:\\Users\\me (x)\\.a2a-wrapper\\sets\\1\\workspace", "Read(//c/Users/me (x)/.a2a-wrapper/sets/1/workspace/**)"],
    ["/home/me/.a2a-wrapper/sets/1/workspace", "Read(//home/me/.a2a-wrapper/sets/1/workspace/**)"],
    ["/srv/a[1]/workspace", "Read(//srv/a\\[1\\]/workspace/**)"],
  ])("%s", (dir, rule) => {
    expect(readRule(dir)).toBe(rule);
  });
});
