/**
 * The `workspace` config block: what an SDK session gets from it, next to the operator's settings and the project's own files.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRunStore, summarizeTask } from "@a2a-wrapper/core";
import { AntigravityProvider } from "../antigravity/provider.js";
import { commandsBlockedBy } from "../antigravity/workspace.js";
import { BridgeClient } from "../antigravity/bridge-client.js";
import { resolveConfig } from "../config/loader.js";
import { logger } from "../utils/logger.js";
import type { AgentConfig } from "../config/types.js";
import { C1, C2, FakeBridge, serve, streamText, turn, useWorkspace, type Config } from "./helpers/harness.js";

const ctx = useWorkspace("a2a-ag-project-");
const saved = { ...process.env };
let dir = "";

const write = (root: string, files: Record<string, string>): void => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
};
const skillMd = (name: string, description = `About ${name}`): string => `---\nname: ${name}\ndescription: ${description}\n---\n\nBody of ${name}.\n`;
const tree = (root: string): string[] => (readdirSync(root, { recursive: true }) as string[]).sort();

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "a2a-ag-config-")));
  process.env["A2A_WRAPPER_HOME"] = join(dir, "state");
  delete process.env["WORKSPACE_DIR"];
  write(dir, { "base.md": "OURS\n", "skills/ours/SKILL.md": skillMd("ours"), "skills/ours/notes/extra.md": "more\n" });
  ctx.config.configDir = dir;
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  rmSync(dir, { recursive: true, force: true });
});

/** Start a provider on this config, open a session with one message, and return what the bridge was given for it. */
async function given(config: Config = ctx.config) {
  const { server, bridge, provider } = serve(config, [turn(C1, "ok")]);
  await provider.initialize();
  await streamText(server, "hi", "ctx-1");
  return bridge.opened[0].settings;
}
const start = (config: Config = ctx.config): Promise<void> => new AntigravityProvider(config, { bridgeFactory: () => new FakeBridge() }).initialize();
const names = (skillsPaths: string[] | undefined): string[] => (skillsPaths ?? []).map((p) => path.basename(p));
const project = (): void => write(ctx.ws, {
  "AGENTS.md": "PROJECT AGENTS\n",
  "GEMINI.md": "PROJECT GEMINI\n",
  ".agents/skills/theirs/SKILL.md": skillMd("theirs"),
});

describe("a config without the block", () => {
  it("opens sessions as before, whatever the project has", async () => {
    project();
    ctx.config.antigravity.systemInstructions = "OPERATOR";
    ctx.config.antigravity.skillsPaths = ["./mine"];
    const { server, bridge } = serve(ctx.config, [turn(C1, "ok")]);
    await streamText(server, "hi", "ctx-1");
    expect(bridge.opened).toEqual([{ sessionId: bridge.calls[0].sessionId }]);
    expect(existsSync(join(dir, "state"))).toBe(false);
  });

  it("the bridge gets the configured values and nothing else", () => {
    ctx.config.antigravity.systemInstructions = "OPERATOR";
    const built = (new BridgeClient(ctx.config) as unknown as { buildBridgeConfig(): any }).buildBridgeConfig();
    expect(built.antigravity).toEqual(ctx.config.antigravity);
    expect(built).not.toHaveProperty("skillRoots");
  });
});

describe("what a session gets", () => {
  it("the operator's text, the project's, then the block's; every skill by its own absolute path", async () => {
    project();
    ctx.config.antigravity.systemInstructions = "OPERATOR";
    ctx.config.antigravity.skillsPaths = ["./mine"];
    ctx.config.workspace = { instructions: "./base.md", skills: ["./skills/ours"] };
    const settings = (await given())!;
    expect(settings.antigravity.systemInstructions).toBe("OPERATOR\n\nPROJECT AGENTS\n\nPROJECT GEMINI\n\nOURS");
    const [mine, ...rest] = settings.antigravity.skillsPaths!;
    expect(mine).toBe("./mine");
    expect(names(rest)).toEqual(["ours", "theirs"]);
    expect(rest.every((p) => path.isAbsolute(p))).toBe(true);
    expect(settings.skillRoots).toEqual(rest);
    expect(tree(rest[0])).toEqual(["SKILL.md", "notes", join("notes", "extra.md")]);
    expect(settings.antigravity.workspaces).toEqual([path.resolve(ctx.ws)]);
  });

  it("writes nothing into the workspace and overwrites nothing", async () => {
    project();
    const before = tree(ctx.ws);
    ctx.config.workspace = { instructions: "./base.md", skills: ["./skills"] };
    await given();
    expect(tree(ctx.ws)).toEqual(before);
    expect(readFileSync(join(ctx.ws, "AGENTS.md"), "utf8")).toBe("PROJECT AGENTS\n");
  });

  it("the project's files count too when the block only names the folder", async () => {
    project();
    ctx.config.antigravity.workingDirectory = undefined;
    ctx.config.workspace = { directory: ctx.ws };
    const settings = (await given())!;
    expect(ctx.config.antigravity.workingDirectory).toBe(path.resolve(ctx.ws));
    expect(settings.antigravity.systemInstructions).toBe("PROJECT AGENTS\n\nPROJECT GEMINI");
    expect(names(settings.antigravity.skillsPaths)).toEqual(["theirs"]);
  });

  it("the folder of the block comes before those in antigravity.workspaces", async () => {
    ctx.config.antigravity.workspaces = [dir, ctx.ws];
    ctx.config.workspace = { directory: ctx.ws };
    expect((await given())!.antigravity.workspaces).toEqual([path.resolve(ctx.ws), dir]);
  });

  it("without any workspace folder the skills and instructions are still handed over", async () => {
    ctx.config.antigravity.workingDirectory = undefined;
    ctx.config.workspace = { instructions: { text: "INLINE" }, skills: ["./skills/ours"] };
    const settings = (await given())!;
    expect(settings.antigravity).not.toHaveProperty("workspaces");
    expect(settings.antigravity.systemInstructions).toBe("INLINE");
    expect(names(settings.antigravity.skillsPaths)).toEqual(["ours"]);
  });

  it("project skills that antigravity.skillsPaths already names are not handed over twice", async () => {
    project();
    ctx.config.workspace = { skills: ["./skills/ours"] };
    ctx.config.antigravity.skillsPaths = [join(ctx.ws, ".agents", "skills")];
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["skills", "ours"]);
    ctx.config.antigravity.skillsPaths = [join(ctx.ws, ".agents", "skills", "theirs")];
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["theirs", "ours"]);
  });

  it("in a folder of a repository also the files above it, those of the root first", async () => {
    const app = join(ctx.ws, "packages", "app");
    write(ctx.ws, {
      ".git/HEAD": "ref: refs/heads/main\n", "AGENTS.md": "ROOT AGENTS\n", "GEMINI.md": "ROOT GEMINI\n",
      ".agents/skills/root/SKILL.md": skillMd("root"), "packages/AGENTS.md": "MIDDLE AGENTS\n",
      "packages/app/AGENTS.md": "APP AGENTS\n", "packages/app/.agents/skills/app/SKILL.md": skillMd("app"),
    });
    ctx.config.antigravity.workingDirectory = app;
    ctx.config.workspace = { instructions: "./base.md" };
    const spy = vi.spyOn(Object.getPrototypeOf(logger) as typeof logger, "info").mockImplementation(() => undefined);
    const settings = (await given())!;
    expect(settings.antigravity.systemInstructions).toBe("ROOT AGENTS\n\nROOT GEMINI\n\nMIDDLE AGENTS\n\nAPP AGENTS\n\nOURS");
    expect(names(settings.antigravity.skillsPaths)).toEqual(["app", "root"]);
    expect(settings.antigravity.workspaces).toEqual([app]);
    expect(spy.mock.calls.filter(([message]) => message.includes("Handed to the SDK")).map(([, details]) => details)).toEqual([
      { instructions: ["../../AGENTS.md", "../../GEMINI.md", "../AGENTS.md", "AGENTS.md", "workspace.instructions"], skills: [], projectSkills: ["app", "root"] },
    ]);
  });

  it("a project skill with the name of one in antigravity.skillsPaths is left out, with one warning when it is a different one", async () => {
    project();
    write(ctx.ws, { ".agents/skills/same/SKILL.md": skillMd("same") });
    write(dir, { "mine/theirs/SKILL.md": skillMd("theirs", "The operator's"), "mine/same/SKILL.md": skillMd("same") });
    ctx.config.antigravity.skillsPaths = [join(dir, "mine")];
    ctx.config.workspace = { skills: ["./skills/ours"] };
    const spy = vi.spyOn(Object.getPrototypeOf(logger) as typeof logger, "warn").mockImplementation(() => undefined);
    const { server, bridge, provider } = serve(ctx.config, [turn(C1, "1"), turn(C2, "2")]);
    await provider.initialize();
    await streamText(server, "a", "ctx-1");
    await streamText(server, "b", "ctx-2");
    expect(bridge.opened.map(({ settings }) => names(settings!.antigravity.skillsPaths))).toEqual([["mine", "ours"], ["mine", "ours"]]);
    const said = spy.mock.calls.map(([message]) => message).filter((message) => message.includes("left out"));
    expect(said).toEqual([expect.stringMatching(/project's skill "theirs" \(.*theirs\) is left out: antigravity\.skillsPaths has a different one.*mine.theirs/)]);
  });

  it("the old memory block hands over its instructions and skills, and not the project's", async () => {
    project();
    ctx.config.memory = { instructions: "./base.md", skills: ["./skills/ours"] };
    const settings = (await given())!;
    expect(settings.antigravity.systemInstructions).toBe("OURS");
    expect(names(settings.antigravity.skillsPaths)).toEqual(["ours"]);
    expect(settings.antigravity).not.toHaveProperty("workspaces");
    expect(tree(ctx.ws)).not.toContain(".antigravity");
  });

  it("reaches the bridge as the config of that session", () => {
    const build = (settings?: object) => (new BridgeClient(ctx.config) as unknown as { buildBridgeConfig(s?: object): any }).buildBridgeConfig(settings);
    ctx.config.antigravity.model = "m";
    const built = build({ antigravity: { systemInstructions: "S", skillsPaths: ["/a"] }, skillRoots: ["/a"] });
    expect(built.antigravity).toMatchObject({ model: "m", systemInstructions: "S", skillsPaths: ["/a"] });
    expect(built.skillRoots).toEqual(["/a"]);
    expect(ctx.config.antigravity.systemInstructions).toBeUndefined();
  });
});

describe("a project that changes while the server runs", () => {
  it("new and resumed conversations get its files as they are then; an open one keeps what it has", async () => {
    project();
    ctx.config.workspace = { instructions: "./base.md" };
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "1"), turn(C1, "2"), turn(C2, "3"), turn(C1, "4")], { runStore: store });
    await streamText(server, "a", "ctx-a");
    write(ctx.ws, { "AGENTS.md": "CHANGED\n", ".agents/skills/new/SKILL.md": skillMd("new") });
    await streamText(server, "b", "ctx-a");
    expect(bridge.opened).toHaveLength(1);
    await streamText(server, "c", "ctx-b");
    bridge.open.clear(); // the bridge was restarted
    await streamText(server, "d", "ctx-a");
    const [first, fresh, resumed] = bridge.opened;
    expect(first.settings!.antigravity.systemInstructions).toBe("PROJECT AGENTS\n\nPROJECT GEMINI\n\nOURS");
    expect(resumed.conversationId).toBe(C1);
    for (const { settings } of [fresh, resumed]) {
      expect(settings!.antigravity.systemInstructions).toBe("CHANGED\n\nPROJECT GEMINI\n\nOURS");
      expect(names(settings!.antigravity.skillsPaths)).toEqual(["new", "theirs"]);
    }
  });

  it("a name clash that appears later is a warning, and the last good project skills stay", async () => {
    project();
    ctx.config.workspace = { skills: ["./skills/ours"] };
    const { server, bridge, provider } = serve(ctx.config, [turn(C1, "1"), turn(C2, "2")]);
    await provider.initialize();
    write(ctx.ws, { ".agents/skills/ours/SKILL.md": skillMd("ours", "Another one"), ".agents/skills/late/SKILL.md": skillMd("late") });
    const task = summarizeTask(await server.send({ text: "hi", contextId: "ctx-1" }));
    expect(task.state).toBe("completed");
    expect(names(bridge.opened[0].settings!.antigravity.skillsPaths)).toEqual(["ours", "theirs"]);
  });
});

describe("what stops the start", () => {
  it.each([
    ["a skill folder that does not exist", { skills: ["./skills/none"] }, /none" does not exist/],
    ["instructions that do not exist", { instructions: "./none.md" }, /none\.md" does not exist/],
    ["a skill without a description", { skills: ["./broken"] }, /no description/],
  ])("%s", async (_name, workspace, message) => {
    write(dir, { "broken/SKILL.md": "---\nname: broken\n---\n" });
    ctx.config.workspace = workspace;
    await expect(start()).rejects.toThrow(message);
  });

  it("a different project skill with the name of a configured one; the same skill in both is used once", async () => {
    write(ctx.ws, { ".agents/skills/ours/SKILL.md": skillMd("ours", "Another one") });
    ctx.config.workspace = { skills: ["./skills/ours"] };
    await expect(start()).rejects.toThrow(/already has a different skill called "ours"/);

    write(ctx.ws, { ".agents/skills/ours/SKILL.md": skillMd("ours"), ".agents/skills/ours/notes/extra.md": "more\n" });
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["ours"]);
  });

  it.each([
    ["a folder of skills", "./mine", "mine/ours"],
    ["one skill", "./mine/ours", "mine/ours"],
    ["a skill with another folder name", "./other", "other/renamed"],
  ])("a different skill with the name of a configured one in antigravity.skillsPaths: %s", async (_name, configured, folder) => {
    write(dir, { "mine/ours/SKILL.md": skillMd("ours", "Another one"), "other/renamed/SKILL.md": skillMd("ours", "Another one") });
    ctx.config.antigravity.skillsPaths = [join(dir, configured)];
    ctx.config.workspace = { skills: ["./skills/ours"] };
    await expect(start()).rejects.toThrow(`two different skills are called "ours": ${join(dir, folder)} (antigravity.skillsPaths) and ${join(dir, "skills", "ours")}`);
  });

  it("but not the same skill there, another one, or a folder that is not there", async () => {
    write(dir, { "mine/ours/SKILL.md": skillMd("ours"), "mine/ours/notes/extra.md": "more\n", "mine/else/SKILL.md": skillMd("else"), "mine/README.md": "x" });
    ctx.config.antigravity.skillsPaths = [join(dir, "mine"), join(dir, "none")];
    ctx.config.workspace = { skills: ["./skills/ours"] };
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["mine", "none", "ours"]);
  });

  it("the old memory block still only warns about two skills with one name", async () => {
    write(dir, { "mine/ours/SKILL.md": skillMd("ours", "Another one") });
    ctx.config.antigravity.skillsPaths = [join(dir, "mine")];
    ctx.config.memory = { skills: ["./skills/ours"] };
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["mine", "ours"]);
  });

  it("a workspace folder that does not exist, also with the old memory block, and it is not created", async () => {
    const missing = join(dir, "later");
    ctx.config.antigravity.workingDirectory = missing;
    ctx.config.memory = { instructions: "./base.md" };
    await expect(start()).rejects.toThrow(`does not exist: "${missing}"`);
    expect(existsSync(missing)).toBe(false);
  });

  it("the old memory block still only warns about a skill it cannot use", async () => {
    ctx.config.memory = { skills: ["./skills/none", "./skills/ours"] };
    expect(names((await given())!.antigravity.skillsPaths)).toEqual(["ours"]);
  });
});

describe("the config file", () => {
  const load = (config: object, overrides?: Partial<AgentConfig>) => {
    write(dir, { "config.json": JSON.stringify({ agentCard: { name: "n", description: "d" }, ...config }) });
    return resolveConfig(join(dir, "config.json"), overrides);
  };

  it("the block's folder is the working directory; paths start from the config file", () => {
    const config = load({ workspace: { directory: "./project", instructions: "./base.md", skills: ["./skills/ours"] } });
    expect(config.antigravity.workingDirectory).toBe(join(dir, "project"));
    expect(config.workspace).toEqual({ directory: join(dir, "project"), instructions: join(dir, "base.md"), skills: [join(dir, "skills", "ours")] });
  });

  it("the environment variable and the flag still override the folder", async () => {
    process.env["WORKSPACE_DIR"] = ctx.ws;
    const config = load({ workspace: { directory: "./project" } });
    expect(config.antigravity.workingDirectory).toBe(ctx.ws);
    config.logging = { level: "error" };
    expect((await given(config))!.antigravity.workspaces).toEqual([path.resolve(ctx.ws)]);
    expect(load({ workspace: { directory: "./project" } }, { antigravity: { workingDirectory: dir } }).antigravity.workingDirectory).toBe(dir);
  });

  it("one file can hold the block for several agents", () => {
    write(dir, { "shared/workspace.json": JSON.stringify({ directory: "../project" }) });
    expect(load({ workspace: "./shared/workspace.json" }).antigravity.workingDirectory).toBe(join(dir, "project"));
  });

  it("refuses two different folders, an unknown setting, and both block names", () => {
    expect(() => load({ workspace: { directory: "./a" }, antigravity: { workingDirectory: join(dir, "b") } })).toThrow(/name different folders/);
    expect(() => load({ workspace: { skill: [] } })).toThrow(/unknown setting "skill"/);
    expect(() => load({ workspace: {}, memory: {} })).toThrow(/both "workspace" and "memory"/);
  });

  it("without the block nothing changes", () => {
    const config = load({ antigravity: { workingDirectory: "relative" } });
    expect(config.workspace).toBeUndefined();
    expect(config.antigravity.workingDirectory).toBe("relative");
  });
});

describe("the log", () => {
  const messages = (level: "info" | "warn") => {
    const spy = vi.spyOn(Object.getPrototypeOf(logger) as typeof logger, level).mockImplementation(() => undefined);
    return () => spy.mock.calls.map((call) => JSON.stringify(call));
  };

  it("says at start which instructions and skills go to the SDK", async () => {
    project();
    ctx.config.antigravity.systemInstructions = "OPERATOR";
    ctx.config.workspace = { instructions: "./base.md", skills: ["./skills/ours"] };
    const logged = messages("info");
    await start();
    const line = logged().filter((m) => m.includes("Handed to the SDK"));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain('"instructions":["antigravity.systemInstructions","AGENTS.md","GEMINI.md","workspace.instructions"],"skills":["ours"],"projectSkills":["theirs"]');
  });

  it("warns once when a skill has scripts the agent may not run", async () => {
    write(dir, { "skills/ours/scripts/run.sh": "echo\n" });
    ctx.config.workspace = { skills: ["./skills/ours"] };
    const logged = messages("warn");
    await start();
    expect(logged().filter((m) => m.includes("cannot run the scripts"))).toHaveLength(1);
    ctx.config.antigravity.policies = { mode: "allowAll" };
    await start();
    expect(logged().filter((m) => m.includes("cannot run the scripts"))).toHaveLength(1);
  });
});

describe("whether the agent may run commands", () => {
  const allow = { decision: "allow", tool: "run_command" } as const;
  const deny = { decision: "deny", tool: "run_command" } as const;
  const denyRest = { decision: "deny", tool: "*" } as const;
  it.each<[string, Partial<AgentConfig>, RegExp | undefined]>([
    ["the SDK's default", {}, /policies.*or interactions\.mode/],
    ["the default when a person is asked", { interactions: { mode: "ask" } }, undefined],
    ["the default when rules decide", { interactions: { autoAnswer: [{ match: {}, answer: { decline: true } }] } }, undefined],
    ["allowAll", { antigravity: { policies: { mode: "allowAll" } } }, undefined],
    ["denyAll, also when a person is asked", { antigravity: { policies: { mode: "denyAll" } }, interactions: { mode: "ask" } }, /policies/],
    ["an allow rule", { antigravity: { policies: { mode: "custom", rules: [denyRest, allow] } } }, undefined],
    ["a deny rule", { antigravity: { policies: { mode: "custom", rules: [allow, deny] } } }, /remove the "deny" rule/],
    ["only a rule for everything", { antigravity: { policies: { mode: "custom", rules: [denyRest] } } }, /add an "allow" rule/],
    ["rules about other tools", { antigravity: { policies: { mode: "custom", rules: [{ decision: "deny", tool: "create_file" }] } } }, undefined],
    ["a tool list without it", { antigravity: { policies: { mode: "allowAll" }, capabilities: { enabledTools: ["view_file"] } } }, /enabledTools/],
    ["a list that hides it", { antigravity: { policies: { mode: "allowAll" }, capabilities: { disabledTools: ["run_command"] } } }, /disabledTools/],
  ])("%s", (_name, config, expected) => {
    if (expected) expect(commandsBlockedBy(config)).toMatch(expected);
    else expect(commandsBlockedBy(config)).toBeUndefined();
  });
});

describe("--fetch-skills", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const cli = (config: object): { code: number; stdout: string; stderr: string } => {
    write(dir, { "config.json": JSON.stringify({ agentCard: { name: "n", description: "d" }, ...config }) });
    try {
      const stdout = execFileSync(process.execPath, ["--import", "tsx", join(root, "src", "cli.ts"), "--config", join(dir, "config.json"), "--fetch-skills"], { cwd: root, encoding: "utf8", stdio: "pipe" });
      return { code: 0, stdout, stderr: "" };
    } catch (error) {
      const failed = error as { status: number; stdout: string; stderr: string };
      return { code: failed.status, stdout: failed.stdout, stderr: failed.stderr };
    }
  };

  it("prints the skills and exits, also when the workspace is not there yet", () => {
    const got = cli({ workspace: { directory: "./later", skills: ["./skills/ours"] } });
    expect(got).toMatchObject({ code: 0 });
    expect(got.stdout).toContain(join(dir, "skills", "ours"));
  }, 30_000);

  it("prints what is wrong and exits with 1", () => {
    const got = cli({ workspace: { skills: ["./none"] } });
    expect(got.code).toBe(1);
    expect(got.stderr).toMatch(/none" does not exist/);
  }, 30_000);
});
