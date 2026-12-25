/**
 * The `workspace` config block: how it gets into the config, what Codex is started with, where the skills go, and what
 * happens when Codex does not have them. Codex itself is a small script here; `scripts/check-workspace/codex.test.mjs` does
 * the same with the real one.
 */

import childProcess from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProviderTestServer, placeSkills, prepareWorkspace, type PreparedSkill, type PreparedWorkspace } from "@a2a-wrapper/core";
import { buildCodexSdkConfig, createCodexClient, type CodexClientLike } from "../codex/client-factory.js";
import { CodexProvider } from "../codex/provider.js";
import { assertInstructionsFit, configValues, confirmWorkspaceSkills, hideSkills, windowsLength, withWorkspace } from "../codex/workspace.js";
import { resolveConfig } from "../config/loader.js";
import { FakeCodex, T1, T2, streamText, turn, useWorkspace, type Config } from "./helpers/harness.js";

const ctx = useWorkspace("codex-block-");
let dir: string;
const env = { ...process.env };

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "codex-block-config-")));
  process.env["A2A_WRAPPER_HOME"] = join(dir, "state");
  delete process.env["WORKSPACE_DIR"];
  ctx.config.configDir = dir;
});
afterEach(() => {
  for (const key of ["A2A_WRAPPER_HOME", "WORKSPACE_DIR"]) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const write = (root: string, files: Record<string, string>): void => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
};
const skillMd = (name: string, description = "x") => `---\nname: ${name}\ndescription: ${description}\n---\n\nBody\n`;

/** Everything the wrapper wrote to the console at a level. */
const logged = (level: "log" | "warn"): (() => string) => {
  const spy = vi.spyOn(console, level).mockImplementation(() => {});
  return () => spy.mock.calls.flat().join("\n");
};

/** Start a provider with a client that cannot be asked for its skills, and return the config the client was made from. */
async function startWith(config: Config, client: CodexClientLike = new FakeCodex([])): Promise<Config> {
  let given: Config | undefined;
  const provider = new CodexProvider(config, { clientFactory: (c) => ((given = c), client) });
  await provider.initialize();
  await provider.shutdown();
  return given!;
}

const APP_SERVER = "app-server.js";
/**
 * A client whose Codex program is `node`: run with the first argument `app-server` in the workspace, it finds this script
 * there. It has the skills placed in `.agents/skills`, without those in `not`, and `more`. It writes down what it was asked.
 */
function codexProgram(options: { not?: string[]; more?: object[]; sandbox?: string; script?: string } = {}): CodexClientLike & { asked: () => string[]; args: () => string[] } {
  write(ctx.ws, {
    [APP_SERVER]: options.script ?? `
      const fs = require("node:fs"), path = require("node:path");
      const skillsIn = (cwd) => {
        const root = path.join(cwd, ".agents", "skills");
        const names = fs.readdirSync(root).filter((name) => !name.startsWith(".") && !${JSON.stringify(options.not ?? [])}.includes(name));
        return names.map((name) => ({ name, path: path.join(root, name, "SKILL.md"), enabled: true }));
      };
      const answers = {
        "initialize": () => ({}),
        "skills/list": ({ cwds: [cwd] }) => ({ data: [{ cwd, errors: [], skills: skillsIn(cwd).concat(${JSON.stringify(options.more ?? [])}) }] }),
        "windowsSandbox/readiness": () => ({ status: ${JSON.stringify(options.sandbox ?? "ready")} }),
      };
      fs.writeFileSync("args.json", JSON.stringify(process.argv.slice(2)));
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        fs.appendFileSync("asked.txt", method + "\\n");
        if (id !== undefined) console.log(JSON.stringify({ id, result: answers[method](params) }));
      });`,
  });
  return Object.assign(new FakeCodex([]), {
    exec: { executablePath: process.execPath },
    asked: () => (existsSync(join(ctx.ws, "asked.txt")) ? readFileSync(join(ctx.ws, "asked.txt"), "utf8").trim().split("\n") : []),
    args: () => JSON.parse(readFileSync(join(ctx.ws, "args.json"), "utf8")) as string[],
  });
}

describe("the block in a config file", () => {
  const resolved = (config: object, ...rest: [Parameters<typeof resolveConfig>[1]?]) => {
    writeFileSync(join(dir, "config.json"), JSON.stringify({ agentCard: { name: "x", description: "x" }, ...config }));
    return resolveConfig(join(dir, "config.json"), ...rest);
  };

  it("resolves paths from the folder of the config file, and names the folder Codex works in", () => {
    const config = resolved({ workspace: { directory: "./ws", instructions: "./base.md", skills: ["./skills/a"] } });
    expect(config.codex.workingDirectory).toBe(join(dir, "ws"));
    expect(config.workspace).toEqual({ directory: join(dir, "ws"), instructions: join(dir, "base.md"), skills: [join(dir, "skills", "a")] });
  });

  it("can be in a file of its own", () => {
    write(dir, { "shared/workspace.json": JSON.stringify({ directory: "../ws" }) });
    expect(resolved({ workspace: "./shared/workspace.json" }).codex.workingDirectory).toBe(join(dir, "ws"));
  });

  it("WORKSPACE_DIR and the flag still override the folder", () => {
    process.env["WORKSPACE_DIR"] = "/from/env";
    expect(resolved({ workspace: { directory: "./ws" } }).codex.workingDirectory).toBe("/from/env");
    expect(resolved({ workspace: { directory: "./ws" } }, { codex: { workingDirectory: "/from/flag" } }).codex.workingDirectory).toBe("/from/flag");
  });

  it("refuses two different folders, a setting it does not know, and the old name next to the new one", () => {
    expect(() => resolved({ workspace: { directory: "./ws" }, codex: { workingDirectory: "/other" } })).toThrow(/codex\.workingDirectory.*different folders/);
    expect(() => resolved({ workspace: { skill: [] } })).toThrow(/unknown setting "skill"/);
    expect(() => resolved({ workspace: {}, memory: {} })).toThrow(/both "workspace" and "memory"/);
  });

  it("a config without it is what it was", () => {
    const config = resolved({ codex: { workingDirectory: "relative" } });
    expect(config.workspace).toBeUndefined();
    expect(config.codex.workingDirectory).toBe("relative");
  });
});

describe("what Codex is started with", () => {
  const prepared = (more: Partial<PreparedWorkspace>): PreparedWorkspace => ({ skills: [], includeProject: true, stateDir: "", ...more });
  const oneSkill = [{ name: "a" } as PreparedSkill];

  it("the same config object without a block", () => {
    expect(withWorkspace(ctx.config, undefined)).toBe(ctx.config);
  });

  it("the operator's instructions first, then the block's, wherever the operator wrote them", () => {
    const given = prepared({ instructions: "OURS\n" });
    expect(buildCodexSdkConfig(withWorkspace(ctx.config, given))).toMatchObject({ developer_instructions: "OURS" });
    ctx.config.codex.developerInstructions = "THEIRS";
    expect(buildCodexSdkConfig(withWorkspace(ctx.config, given))).toMatchObject({ developer_instructions: "THEIRS\n\nOURS" });
    ctx.config.codex.configOverrides = { developer_instructions: "WINS" };
    expect(buildCodexSdkConfig(withWorkspace(ctx.config, given))).toMatchObject({ developer_instructions: "WINS\n\nOURS" });
    // The operator's config itself is not changed, so a second start does not add the text twice.
    expect(ctx.config.codex).toMatchObject({ developerInstructions: "THEIRS", configOverrides: { developer_instructions: "WINS" } });
  });

  it("skill descriptions are shown to the model, unless the operator decided about it", () => {
    const values = (overrides?: Record<string, unknown>, skills = oneSkill) => {
      ctx.config.codex.configOverrides = overrides;
      return configValues(buildCodexSdkConfig(withWorkspace(ctx.config, prepared({ skills }))));
    };
    expect(values()).toEqual(["features.omit_skill_descriptions=false"]);
    expect(values({ features: { plugins: false } })).toEqual(["features.omit_skill_descriptions=false", "features.plugins=false"]);
    expect(values({ features: { omit_skill_descriptions: true } })).toEqual(["features.omit_skill_descriptions=true"]);
    expect(values({ "features.omit_skill_descriptions": true })).toEqual(["features.omit_skill_descriptions=true"]);
    expect(values(undefined, [])).toEqual([]);
  });

  it("configValues gives the arguments the SDK passes", async () => {
    ctx.config.codex.codexPathOverride = "not-started";
    ctx.config.codex.configOverrides = {
      text: 'a "quoted" \\ line\nand another', number: 1.5, flag: true, empty: {}, left_out: undefined,
      nested: { table: { list: [1, "two", { "odd key": false, plain: { deep: "x" }, no: undefined }] } }, "dotted.key": "x",
    };
    let passed: string[] = [];
    const spawn = childProcess.spawn;
    childProcess.spawn = ((_program: string, args: string[]) => {
      passed = args;
      throw new Error("not started");
    }) as unknown as typeof spawn;
    syncBuiltinESMExports();
    try {
      const { events } = await createCodexClient(ctx.config).startThread({}).runStreamed("x");
      await expect((async () => { for await (const _ of events) void _; })()).rejects.toThrow("not started");
    } finally {
      childProcess.spawn = spawn;
      syncBuiltinESMExports();
    }
    const expected = configValues(buildCodexSdkConfig(ctx.config));
    expect(expected.length).toBeGreaterThan(5);
    expect(passed.filter((_, i) => passed[i - 1] === "--config")).toEqual(expected);
  });
});

describe("the length of the instructions", () => {
  const withText = (text: string): Config => ({ ...ctx.config, codex: { ...ctx.config.codex, developerInstructions: text } });

  it("counts what an argument takes on a Windows command line", () => {
    expect(windowsLength("plain")).toBe(5);
    expect(windowsLength("")).toBe(2); //            ""
    expect(windowsLength("a b")).toBe(5); //         "a b"
    expect(windowsLength('a"b')).toBe(6); //         "a\"b"
    expect(windowsLength('a\\"b')).toBe(8); //       "a\\\"b"
    expect(windowsLength("a b\\")).toBe(7); //       "a b\\"
    expect(windowsLength("a\\b c")).toBe(7); //      "a\b c"
  });

  it("refuses on Windows what does not fit into the command line, quotes included", () => {
    expect(() => assertInstructionsFit(withText("x".repeat(29_900)), "win32")).not.toThrow();
    expect(() => assertInstructionsFit(withText("x".repeat(30_000)), "win32")).toThrow(/too long for Codex.*30000 characters/);
    expect(() => assertInstructionsFit(withText('"'.repeat(7_600)), "win32")).toThrow(/too long/);
    // Other settings share the room.
    const config = withText("x".repeat(20_000));
    config.codex.additionalDirectories = ["d".repeat(10_000)];
    expect(() => assertInstructionsFit(config, "win32")).toThrow(/too long/);
  });

  it("refuses elsewhere what does not fit into one argument, in bytes", () => {
    expect(() => assertInstructionsFit(withText("x".repeat(131_000)), "linux")).not.toThrow();
    expect(() => assertInstructionsFit(withText("x".repeat(131_072)), "linux")).toThrow(/131071 bytes/);
    expect(() => assertInstructionsFit(withText("é".repeat(70_000)), "linux")).toThrow(/too long/);
  });

  it("stops the start, and then nothing was put into the workspace", async () => {
    write(dir, { "skills/a/SKILL.md": skillMd("a") });
    ctx.config.workspace = { instructions: { text: "x".repeat(140_000) }, skills: ["./skills/a"] };
    await expect(startWith(ctx.config)).rejects.toThrow(/too long for Codex/);
    expect(readdirSync(ctx.ws)).toEqual([]);
  });

  it("with the old memory block they go into AGENTS.md instead, as in earlier versions", async () => {
    const text = `${"x".repeat(140_000)} END\n`;
    write(ctx.ws, { "AGENTS.md": "PROJECT" });
    write(dir, { "base.md": text });
    ctx.config.codex.developerInstructions = "THEIRS";
    ctx.config.memory = { instructions: "./base.md" };
    const warnings = logged("warn");
    // Codex gets them once.
    expect((await startWith(ctx.config)).codex.developerInstructions).toBe("THEIRS");
    expect(readFileSync(join(ctx.ws, "AGENTS.md"), "utf8")).toBe(text);
    expect(warnings()).toMatch(/too long for Codex.*AGENTS\.md in the workspace/);
  });
});

describe("start", () => {
  it("without a block nothing is asked, written or changed", async () => {
    const program = codexProgram();
    expect(await startWith(ctx.config, program)).toBe(ctx.config);
    expect(program.asked()).toEqual([]);
    expect(readdirSync(ctx.ws)).toEqual([APP_SERVER]);
  });

  it("puts the whole skill next to the project's, passes the text, and asks Codex once", async () => {
    write(ctx.ws, { "AGENTS.md": "PROJECT", ".agents/skills/theirs/SKILL.md": skillMd("theirs") });
    write(dir, { "base.md": "OURS", "skills/a/SKILL.md": skillMd("a"), "skills/a/templates/t.txt": "t" });
    ctx.config.workspace = { instructions: "./base.md", skills: ["./skills/a"] };
    ctx.config.mcp = { files: { type: "stdio", command: "files-server" } };
    const program = codexProgram();
    const output = logged("log");

    const given = await startWith(ctx.config, program);

    expect(given.codex.developerInstructions).toBe("OURS");
    expect(readFileSync(join(ctx.ws, ".agents/skills/a/templates/t.txt"), "utf8")).toBe("t");
    expect(readFileSync(join(ctx.ws, "AGENTS.md"), "utf8")).toBe("PROJECT");
    expect(readFileSync(join(ctx.ws, ".agents/skills/theirs/SKILL.md"), "utf8")).toBe(skillMd("theirs"));
    expect(program.asked()).toEqual(["initialize", "initialized", "skills/list"]);
    // The settings of the turns, but no MCP server is started for the question.
    expect(program.args()).toContain("features.omit_skill_descriptions=false");
    expect(program.args().join(" ")).not.toContain("mcp_servers");
    expect(output()).toMatch(/skills loaded .*"configured":\["a"\].*theirs/);
  });

  it("uses the folder of the block when the wrapper's own setting has none", async () => {
    ctx.config.codex.workingDirectory = "";
    ctx.config.workspace = { directory: ctx.ws };
    expect((await startWith(ctx.config)).codex.workingDirectory).toBe(ctx.ws);
  });

  it("takes away a skill the config no longer has, also when none is left", async () => {
    write(dir, { "skills/a/SKILL.md": skillMd("a") });
    ctx.config.workspace = { skills: ["./skills/a"] };
    await startWith(ctx.config);
    expect(existsSync(join(ctx.ws, ".agents/skills/a"))).toBe(true);
    ctx.config.workspace = { skills: [] };
    await startWith(ctx.config);
    expect(existsSync(join(ctx.ws, ".agents/skills/a"))).toBe(false);
  });

  it("takes the old memory block the same way and does not write AGENTS.md", async () => {
    write(ctx.ws, { "AGENTS.md": "PROJECT" });
    write(dir, { "base.md": "OURS", "skills/a/SKILL.md": skillMd("a") });
    ctx.config.memory = { instructions: "./base.md", skills: ["./skills/a", "./skills/missing"] };
    const warnings = logged("warn");
    expect((await startWith(ctx.config)).codex.developerInstructions).toBe("OURS");
    expect(readFileSync(join(ctx.ws, "AGENTS.md"), "utf8")).toBe("PROJECT");
    expect(existsSync(join(ctx.ws, ".agents/skills/a/SKILL.md"))).toBe(true);
    expect(warnings()).toMatch(/"memory" is the old name[\s\S]*missing/);
  });

  it("the old memory block brings the copy of an earlier version up to date", async () => {
    // That version left no note, so the folder looks like one of the project.
    const placed = ".agents/skills/a";
    write(ctx.ws, { [`${placed}/SKILL.md`]: skillMd("a"), [`${placed}/scripts/run.js`]: "ONE" });
    write(dir, { "skills/a/SKILL.md": skillMd("a"), "skills/a/scripts/run.js": "TWO", "skills/a/EXTRA.md": "extra" });
    ctx.config.memory = { skills: ["./skills/a"] };
    await startWith(ctx.config, codexProgram());
    expect(readFileSync(join(ctx.ws, placed, "scripts/run.js"), "utf8")).toBe("TWO");
    expect(readFileSync(join(ctx.ws, placed, "EXTRA.md"), "utf8")).toBe("extra");

    write(dir, { "skills/a/SKILL.md": skillMd("a", "changed") });
    await startWith(ctx.config, codexProgram());
    expect(readFileSync(join(ctx.ws, placed, "SKILL.md"), "utf8")).toBe(skillMd("a", "changed"));
  });

  it("two agents with the old memory block and a skill of one name both have their own (#180)", async () => {
    write(dir, { "one/SKILL.md": skillMd("a", "ONE"), "two/SKILL.md": skillMd("a", "TWO") });
    const agent = (name: string): Config => ({ ...ctx.config, agentCard: { ...ctx.config.agentCard, name }, memory: { skills: [`./${name}`] } });
    await startWith(agent("one"));
    await startWith(agent("two"));
    expect(readFileSync(join(ctx.ws, ".agents/skills/a/SKILL.md"), "utf8")).toBe(skillMd("a", "ONE"));
    const [other] = readdirSync(join(ctx.ws, ".agents/skills")).filter((name) => /^a-[0-9a-f]{8}$/.test(name));
    expect(readFileSync(join(ctx.ws, ".agents/skills", other!, "SKILL.md"), "utf8")).toContain("TWO");
  });

  it("with the workspace block, an incomplete copy of an earlier version stops the start, and the message says to delete it", async () => {
    write(ctx.ws, { ".agents/skills/a/SKILL.md": skillMd("a") });
    write(dir, { "skills/a/SKILL.md": skillMd("a"), "skills/a/EXTRA.md": "extra" });
    ctx.config.workspace = { skills: ["./skills/a"] };
    await expect(startWith(ctx.config)).rejects.toThrow(/different skill called "a" .*old "memory" block\), delete it/);
  });

  it("the old memory block starts with a skill that Codex does not have, or that the project has in .codex/skills too", async () => {
    write(ctx.ws, { ".codex/skills/a/SKILL.md": skillMd("a", "THEIRS") });
    write(dir, { "skills/a/SKILL.md": skillMd("a") });
    ctx.config.memory = { skills: ["./skills/a"] };
    const warnings = logged("warn");
    await startWith(ctx.config, codexProgram({ not: ["a"] }));
    expect(warnings()).toMatch(/the project has a different skill called "a"/);
    expect(warnings()).toMatch(/"a" was not loaded/);
    expect(readFileSync(join(ctx.ws, ".codex/skills/a/SKILL.md"), "utf8")).toBe(skillMd("a", "THEIRS"));
  });

  it("the old memory block does not make up for a workspace folder that is missing", async () => {
    const missing = join(dir, "typo");
    ctx.config.codex.workingDirectory = missing;
    ctx.config.memory = { instructions: "./base.md" };
    await expect(startWith(ctx.config)).rejects.toThrow(/workspace folder ".*typo" does not exist/);
    expect(existsSync(missing)).toBe(false);
  });

  it("uses the project's own copy of a skill, with all its files the same, from .codex/skills too", async () => {
    write(ctx.ws, { ".codex/skills/a/SKILL.md": skillMd("a"), ".codex/skills/a/run.js": "1" });
    write(dir, { "skills/a/SKILL.md": skillMd("a"), "skills/a/run.js": "1" });
    ctx.config.workspace = { skills: ["./skills/a"] };
    const theirs = { name: "a", path: join(realpathSync(ctx.ws), ".codex", "skills", "a", "SKILL.md"), enabled: true };
    const output = logged("log");
    await startWith(ctx.config, codexProgram({ more: [theirs] }));
    expect(existsSync(join(ctx.ws, ".agents/skills/a"))).toBe(false);
    expect(output()).toMatch(/skills loaded .*"configured":\["a"\]/);

    write(ctx.ws, { ".codex/skills/a/run.js": "2" });
    await expect(startWith(ctx.config)).rejects.toThrow(/already has a different skill called "a"/);
  });

  for (const folder of [".agents/skills", ".codex/skills"]) {
    it(`stops when the project has a different skill of that name in ${folder}`, async () => {
      write(ctx.ws, { [`${folder}/a/SKILL.md`]: skillMd("a", "THEIRS") });
      write(dir, { "skills/a/SKILL.md": skillMd("a") });
      ctx.config.workspace = { skills: ["./skills/a"] };
      await expect(startWith(ctx.config)).rejects.toThrow(/already has a different skill called "a"/);
      expect(readFileSync(join(ctx.ws, folder, "a/SKILL.md"), "utf8")).toBe(skillMd("a", "THEIRS"));
    });
  }
});

describe("asking Codex for its skills", () => {
  beforeEach(() => {
    write(dir, { "skills/a/SKILL.md": skillMd("a"), "skills/b/SKILL.md": skillMd("b") });
    ctx.config.workspace = { skills: ["./skills"] };
  });

  it("a configured skill that Codex does not have stops the start", async () => {
    await expect(startWith(ctx.config, codexProgram({ not: ["b"] }))).rejects.toThrow('"b" was not loaded');
  });

  it("works with a folder that is relative to where the wrapper runs", async () => {
    ctx.config.codex.workingDirectory = relative(process.cwd(), ctx.ws);
    const output = logged("log");
    await startWith(ctx.config, codexProgram());
    expect(output()).toMatch(/skills loaded .*"configured":\["a","b"\]/);
  });

  it("a skill that is switched off in Codex's settings counts as missing", async () => {
    const off = { name: "b", path: "/elsewhere/b/SKILL.md", enabled: false };
    await expect(startWith(ctx.config, codexProgram({ not: ["b"], more: [off] }))).rejects.toThrow('"b" was not loaded');
  });

  it("a skill of that name from another place does not count, and is named when both are there", async () => {
    const other = { name: "b", path: join(dir, "home", "b", "SKILL.md"), enabled: true };
    const warnings = logged("warn");
    await startWith(ctx.config, codexProgram({ more: [other] }));
    expect(warnings()).toMatch(/more than one skill called "b"/);
    await expect(startWith(ctx.config, codexProgram({ not: ["b"], more: [other] }))).rejects.toThrow(/"b" was loaded from .* instead of/);
  });

  it("the server starts when Codex cannot be asked", async () => {
    const warnings = logged("warn");
    await startWith(ctx.config); // a client that is not the SDK's
    await startWith(ctx.config, Object.assign(new FakeCodex([]), { exec: { executablePath: join(dir, "no-such-program") } }));
    await startWith(ctx.config, codexProgram({ script: 'console.error("bad config"); process.exit(3);' }));
    await startWith(ctx.config, codexProgram({
      script: 'process.stdin.on("data", (d) => String(d).trim().split("\\n").forEach((l) => console.log(JSON.stringify({ id: JSON.parse(l).id, error: { message: "unknown method" } }))));',
    }));
    const reasons = warnings().split("\n").filter((line) => line.includes("could not check which skills"));
    expect(reasons).toHaveLength(4);
    expect(reasons[1]).toMatch(/ENOENT/);
    expect(reasons[2]).toMatch(/ended with code 3: bad config/);
    expect(reasons[3]).toMatch(/unknown method/);
  });

  it("does not wait for an answer for ever", async () => {
    const warnings = logged("warn");
    const client = codexProgram({ script: "setInterval(() => {}, 1000);" });
    const skill = { name: "a", hash: "0".repeat(64), dir, hasScripts: false } as PreparedSkill;
    const prepared: PreparedWorkspace = { directory: ctx.ws, skills: [skill], includeProject: true, stateDir: "" };
    await confirmWorkspaceSkills(client, ctx.config, prepared, new Map([["a", dir]]), 500);
    expect(warnings()).toMatch(/Codex did not answer within 0.5 s/);
  });

  it.runIf(process.platform === "win32")("on Windows, says when Codex will refuse a skill's scripts", async () => {
    write(dir, { "skills/a/scripts/run.js": "1" });
    const warnings = logged("warn");
    await startWith(ctx.config, codexProgram({ sandbox: "ready" }));
    ctx.config.codex.sandboxMode = "danger-full-access";
    await startWith(ctx.config, codexProgram({ sandbox: "notConfigured" }));
    expect(warnings()).not.toMatch(/refuse to run the scripts/);
    ctx.config.codex.sandboxMode = "workspace-write";
    await startWith(ctx.config, codexProgram({ sandbox: "notConfigured" }));
    expect(warnings()).toMatch(/refuse to run the scripts.*"skills":\["a"\]/);
  });
});

describe("the skills of other agents in the workspace (#180)", () => {
  const rulesOf = (config: Config): unknown => (buildCodexSdkConfig(config).skills as { config?: unknown } | undefined)?.config;
  const off = (name: string) => ({ path: join(ctx.ws, ".agents/skills", name, "SKILL.md"), enabled: false });
  const other = async (skills: string[]) => {
    for (const name of skills) write(dir, { [`other/${name}/SKILL.md`]: skillMd(name) });
    const workspace = { directory: ctx.ws, skills: skills.map((name) => `./other/${name}`) };
    await placeSkills((await prepareWorkspace({ workspace, configDir: dir })) ?? { directory: ctx.ws, skills: [] }, { folder: ".agents/skills", agent: "other" });
  };

  it("are switched off for each turn, also those that come while the server runs, and the client is only made again for a change", async () => {
    write(ctx.ws, { ".agents/skills/projects-own/SKILL.md": skillMd("projects-own") });
    const client = new FakeCodex([turn(T1, "one"), turn(T1, "two"), turn(T1, "three"), turn(T2, "four")]);
    const given: Config[] = [];
    const provider = new CodexProvider(ctx.config, { clientFactory: (c) => (given.push(c), client) });
    const server = createProviderTestServer(provider);
    await streamText(server, "one", "ctx-a");
    expect(given.map(rulesOf)).toEqual([undefined]);
    await other(["x", "y"]);
    await streamText(server, "two", "ctx-a");
    await streamText(server, "three", "ctx-a");
    expect(given.map(rulesOf)).toEqual([undefined, [off("x"), off("y")]]);
    expect(client.opened.map(({ how }) => how)).toEqual(["start", "resume", "resume"]);
    await other([]);
    await streamText(server, "four", "ctx-b");
    expect(given.map(rulesOf).at(-1)).toBeUndefined();
    await provider.shutdown();
  });

  it("are switched off with the skills inside them, and again when the client could not be made", async () => {
    write(dir, { "other/x/examples/deep/SKILL.md": skillMd("deep") });
    let broken = false;
    const given: Config[] = [];
    const client = new FakeCodex([turn(T1, "one"), turn(T1, "three")]);
    const provider = new CodexProvider(ctx.config, { clientFactory: (c) => { if (broken) throw new Error("no program"); given.push(c); return client; } });
    const server = createProviderTestServer(provider);
    await streamText(server, "one", "ctx-a");
    await other(["x"]);
    broken = true;
    await streamText(server, "two", "ctx-a");
    broken = false;
    await streamText(server, "three", "ctx-a");
    expect(given.map(rulesOf)).toEqual([undefined, [off("x"), { path: join(ctx.ws, ".agents/skills/x/examples/deep/SKILL.md"), enabled: false }]]);
    expect(client.calls).toHaveLength(2);
    await provider.shutdown();
  });

  it("are there at the start already: Codex is asked for the skills without them", async () => {
    write(dir, { "skills/x/SKILL.md": skillMd("x", "MINE") });
    await other(["x"]);
    ctx.config.workspace = { skills: ["./skills/x"] };
    const client = codexProgram();
    const given = await startWith(ctx.config, client);
    expect(rulesOf(given)).toEqual([off("x")]);
    expect(client.args().some((arg) => arg.startsWith("skills.config=") && arg.includes("enabled = false"))).toBe(true);
  });

  it("go next to the operator's own rules, in both ways to write them", () => {
    const mine = { name: "theirs", enabled: false };
    const [hidden] = [join(ctx.ws, ".agents/skills/x")];
    ctx.config.codex.configOverrides = { skills: { include_instructions: true, config: [mine] } };
    expect(buildCodexSdkConfig(hideSkills(ctx.config, [hidden])).skills).toEqual({ include_instructions: true, config: [mine, off("x")] });
    ctx.config.codex.configOverrides = { "skills.config": [mine] };
    expect(buildCodexSdkConfig(hideSkills(ctx.config, [hidden]))["skills.config"]).toEqual([mine, off("x")]);
    expect(ctx.config.codex.configOverrides).toEqual({ "skills.config": [mine] });
    expect(hideSkills(ctx.config, [])).toBe(ctx.config);
  });

  it("stay visible when the command line has no room, and the log names them", () => {
    const warnings = logged("warn");
    ctx.config.codex.developerInstructions = "x".repeat(29_000);
    const dirs = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map((name) => join(ctx.ws, ".agents/skills", name));
    const some = rulesOf(hideSkills(ctx.config, dirs, "win32")) as unknown[];
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(dirs.length);
    expect(() => assertInstructionsFit(hideSkills(ctx.config, dirs, "win32"), "win32")).not.toThrow();
    expect(warnings()).toMatch(/also sees skills of other agents/);
    ctx.config.codex.developerInstructions = "x".repeat(29_890);
    expect(hideSkills(ctx.config, dirs, "win32")).toBe(ctx.config);
  });
});
