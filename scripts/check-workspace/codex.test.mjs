/**
 * a2a-codex: what the `workspace` block names reaches the model, through the wrapper's own command and the Codex CLI that its
 * SDK brings along. See `lib.mjs`.
 *
 *   node --test scripts/check-workspace/codex.test.mjs
 */
import assert from "node:assert/strict";
import { copyFileSync, existsSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { OURS, PROJECT, cleanup, git, isolatedEnv, modelStub, operator, project, readText, runCommand, scratch, skillMd, startWrapper, withPath, write } from "./lib.mjs";

const OPERATOR = "OPERATOR_DEVELOPER_TEXT";
const PLACED = ".agents/skills";

const codex = await import("@openai/codex-sdk").then(({ Codex }) => new Codex(), () => undefined).catch(() => undefined);
const skip = codex ? false : "the Codex CLI of @openai/codex-sdk is not installed for this platform";

/**
 * An agent's environment: an empty home and a Codex home of its own, so no login and nothing of this machine's Codex. Skill
 * descriptions are hidden from the model there, as they are by default from Codex 0.176: the wrapper has to turn them on.
 */
function agentEnv() {
  const home = scratch("home");
  write(home, { ".codex/config.toml": "[features]\nomit_skill_descriptions = true\n" });
  return isolatedEnv(home, { CODEX_HOME: path.join(home, ".codex") });
}

/** The wrapper's config for a stub model. `settings` go into the `codex` section, `overrides` into `codex.configOverrides`. */
const configFor = (stub, block, { settings, overrides, ...more } = {}) => ({
  ...block,
  codex: {
    model: "stub",
    ...settings,
    configOverrides: {
      model_provider: "stub",
      model_providers: { stub: { name: "stub", base_url: `${stub.base}/v1`, wire_api: "responses", requires_openai_auth: false } },
      // Codex would fetch its list of plugins from the network.
      features: { plugins: false },
      ...overrides,
    },
  },
  ...more,
});

const start = (dir, config) => startWrapper("a2a-codex", { config, dir, env: agentEnv() });
const changes = (dir) => git(dir, "status", "--porcelain", "--untracked-files=all");
/** The texts of the developer messages of the last request: Codex's own, ours, the list of skills. */
const developerTexts = (stub) => JSON.parse(stub.requests.at(-1)).input.filter((item) => item.role === "developer").flatMap((item) => item.content.map((part) => part.text));

/** One message, and what the model got for it. */
async function ask(agent, stub, text, contextId) {
  stub.clear();
  const reply = await agent.send(text, contextId);
  assert.equal(reply.state, "completed", agent.output());
  assert.ok(stub.requests.length > 0);
  return reply;
}

describe("a2a-codex: the workspace block", { skip, concurrency: true }, () => {
  after(cleanup);

  describe("one agent", () => {
    let stub, agent, workspace, config;
    before(async () => {
      stub = await modelStub();
      workspace = project({ files: { ".codex/skills/project-codex/SKILL.md": skillMd("project-codex", "PROJECT_SKILL_CODEX") } });
      config = operator(workspace);
      write(config.dir, { "skills/local-skill/scripts/run.js": "console.log(1)\n" });
      agent = await start(config.dir, configFor(stub, { workspace: config.workspace }, { settings: { developerInstructions: OPERATOR } }));
      assert.ok(!agent.failed, agent.output?.());
    });

    const reachesTheModel = () => {
      for (const text of [...Object.values(OURS), PROJECT.agents, "PROJECT_SKILL_AGENTS", "PROJECT_SKILL_CODEX"]) assert.ok(stub.has(text), `${text} is missing`);
      assert.ok(developerTexts(stub).includes(`${OPERATOR}\n\n${OURS.instructions}`), "the operator's text comes first, then the block's");
    };

    it("gives the model our instructions and skills next to the project's, in every message of a conversation", async () => {
      const { contextId } = await ask(agent, stub, "first");
      reachesTheModel();
      await ask(agent, stub, "second", contextId);
      assert.ok(stub.has("first"), "the second message continues the conversation");
      reachesTheModel();
    });

    it("says at start which skills Codex loaded, and places whole folders", () => {
      assert.match(agent.output(), /skills loaded .*"configured":\["local-skill","git-skill"\]/);
      assert.doesNotMatch(agent.output(), /could not check/);
      assert.ok(existsSync(path.join(workspace, PLACED, "local-skill/EXTRA.md")));
      // From a repository: a line that approves tools is not taken over.
      assert.doesNotMatch(readText(workspace, PLACED, "git-skill/SKILL.md"), /allowed-tools/);
    });

    it("says when Codex will refuse the scripts of a skill", () => {
      // Only Windows needs a sandbox to be set up first, and here it is not.
      assert.equal(/refuse to run the scripts .*"skills":\["local-skill"\]/.test(agent.output()), process.platform === "win32");
    });

    it("leaves the project as it was", () => {
      assert.equal(changes(workspace), "");
      assert.equal(readText(workspace, "AGENTS.md").trim(), PROJECT.agents);
    });
  });

  it("two agents share the folder: each has its own instructions, and a skill stays while one of them needs it", async () => {
    const [stub, workspace] = [await modelStub(), project()];
    const dir = write(scratch("config"), Object.fromEntries(["common", "only-a", "only-b"].map((name) => [`skills/${name}/SKILL.md`, skillMd(name, `SKILL_${name}`)])));
    const agentOf = (name, skills) => start(dir, configFor(stub, {
      agentCard: { name, description: "x", version: "1.0.0" },
      workspace: { directory: workspace, instructions: { text: `INSTRUCTIONS_${name}` }, skills: skills.map((skill) => `./skills/${skill}`) },
    }));
    const has = (skill) => existsSync(path.join(workspace, PLACED, skill, "SKILL.md"));

    const [a, b] = await Promise.all([agentOf("a", ["common", "only-a"]), agentOf("b", ["common", "only-b"])]);
    assert.ok(!a.failed && !b.failed, `${a.failed && a.output}\n${b.failed && b.output}`);
    await Promise.all([a.send("x"), b.send("x")]);
    for (const body of stub.requests) assert.notEqual(body.includes("INSTRUCTIONS_a"), body.includes("INSTRUCTIONS_b"));
    assert.ok(stub.has("INSTRUCTIONS_a") && stub.has("INSTRUCTIONS_b"));
    assert.deepEqual(["common", "only-a", "only-b"].map(has), [true, true, true]);

    // The same agent again (its name, port and config folder say who it is), now without skills.
    await a.stop();
    const file = path.join(dir, `config-${a.port}.json`);
    const changed = JSON.parse(readText(file));
    changed.workspace.skills = [];
    writeFileSync(file, JSON.stringify(changed));
    const again = runCommand("a2a-codex", ["--agent-json", file], { env: agentEnv(), timeoutMs: 12_000 });
    for (const deadline = Date.now() + 10_000; has("only-a") && Date.now() < deadline;) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(["common", "only-a", "only-b"].map(has), [true, false, true]);
    await ask(b, stub, "still there?");
    assert.ok(stub.has("SKILL_common") && stub.has("SKILL_only-b") && !stub.has("SKILL_only-a"));
    assert.equal(changes(workspace), "");
    await again;
  });

  it("finds the skills in a workspace that is named through a link", async () => {
    const [stub, workspace] = [await modelStub(), project()];
    const link = path.join(scratch("link"), "workspace");
    symlinkSync(workspace, link, "junction");
    const { dir, workspace: block } = operator(link);
    const agent = await start(dir, configFor(stub, { workspace: block }));
    assert.ok(!agent.failed, agent.output);
    assert.match(agent.output(), /skills loaded/);
    await ask(agent, stub, "x");
    assert.ok(stub.has(OURS.local) && stub.has(OURS.git));
  });

  it("takes the old memory block the same way, and leaves AGENTS.md alone", async () => {
    const [stub, workspace] = [await modelStub(), project()];
    const { dir } = operator(workspace);
    const agent = await start(dir, configFor(stub, { memory: { instructions: "./base.md", skills: ["./skills/local-skill"] } }, { settings: { workingDirectory: workspace } }));
    assert.ok(!agent.failed, agent.output);
    await ask(agent, stub, "x");
    for (const text of [OURS.instructions, OURS.local, PROJECT.agents]) assert.ok(stub.has(text), `${text} is missing`);
    assert.equal(changes(workspace), "");
  });

  it("asks no `codex` of the project for its models", { skip: process.platform !== "win32" && "only Windows would start it" }, async () => {
    const [stub, workspace] = [await modelStub(), project()];
    // The server is started in the project, and the model is left to Codex.
    write(workspace, { "codex.cmd": "@echo off\r\necho x> it-ran.txt\r\n" });
    const env = withPath(agentEnv(), path.join(process.env.SystemRoot, "System32"), path.dirname(process.execPath));
    const agent = await startWrapper("a2a-codex", { config: configFor(stub, {}, { settings: { model: "auto", workingDirectory: workspace } }), dir: scratch("config"), env, cwd: workspace });
    assert.ok(!agent.failed, agent.output);
    await ask(agent, stub, "x");
    assert.ok(!existsSync(path.join(workspace, "it-ran.txt")));
  });

  it("runs no `codex` of the project when the config names one without a path", { skip: process.platform !== "win32" && "only Windows would start it" }, async () => {
    const [stub, workspace] = [await modelStub(), project()];
    // It is not a Codex, so neither the check of the skills nor a turn would work with it.
    copyFileSync(process.execPath, path.join(workspace, "codex.exe"));
    const { dir, workspace: block } = operator(workspace);
    const env = withPath(agentEnv(), path.dirname(codex.exec.executablePath), path.join(process.env.SystemRoot, "System32"), path.dirname(process.execPath), ...process.env.PATH.split(path.delimiter).filter((folder) => /\\git\\/i.test(folder)));
    const agent = await startWrapper("a2a-codex", { config: configFor(stub, { workspace: block }, { settings: { codexPathOverride: "codex" } }), dir, env, cwd: workspace });
    assert.ok(!agent.failed, agent.output);
    assert.match(agent.output(), /skills loaded/);
    await ask(agent, stub, "x");
    assert.ok(stub.has(OURS.local));
  });

  it("changes nothing without a block", async () => {
    const [stub, workspace] = [await modelStub(), project()];
    const agent = await start(scratch("config"), configFor(stub, {}, { settings: { workingDirectory: workspace, developerInstructions: OPERATOR } }));
    assert.ok(!agent.failed, agent.output);
    await ask(agent, stub, "x");
    assert.ok(developerTexts(stub).includes(OPERATOR));
    assert.ok(stub.has(PROJECT.agents) && stub.has("project-agents"));
    assert.ok(!stub.has("PROJECT_SKILL_AGENTS"), "Codex's own setting for skill descriptions is not touched");
    assert.equal(changes(workspace), "");
    assert.doesNotMatch(agent.output(), /workspace\]/);
  });

  it("passes instructions that nearly fill the command line, and does not start with longer ones", async () => {
    const [stub, workspace] = [await modelStub(), project()];
    const most = process.platform === "win32" ? 29_000 : 130_000;
    const block = (length) => ({ workspace: { directory: workspace, instructions: { text: `${"x".repeat(length)} END_OF_TEXT` } } });
    const agent = await start(scratch("config"), configFor(stub, block(most)));
    assert.ok(!agent.failed, agent.output);
    const { contextId } = await ask(agent, stub, "x");
    await ask(agent, stub, "y", contextId);
    assert.ok(stub.has("END_OF_TEXT"));
    const refused = await start(scratch("config"), configFor(stub, block(most + 2_000)));
    assert.ok(refused.failed);
    assert.match(refused.output, /the instructions are too long for Codex/);
  });

  describe("does not start", () => {
    /** Starts with a changed block and expects an exit with this message, and an untouched project. */
    const refuses = async (message, { block = {}, files, overrides } = {}) => {
      const [stub, workspace] = [await modelStub(), project({ files })];
      const config = operator(workspace);
      const agent = await start(config.dir, configFor(stub, { workspace: { ...config.workspace, ...block } }, { overrides }));
      assert.ok(agent.failed, "it started");
      assert.notEqual(agent.code, 0);
      // The log line is JSON, with its quotes escaped.
      assert.match(agent.output.replaceAll('\\"', '"'), message);
      assert.equal(changes(workspace), "");
      return workspace;
    };

    it("with a skill path that does not exist", () => refuses(/skill folder ".*nowhere" does not exist/, { block: { skills: ["./skills/nowhere"] } }));

    for (const folder of [PLACED, ".codex/skills"]) {
      it(`with a skill of a name the project uses for another one in ${folder}`, async () => {
        const theirs = skillMd("local-skill", "THEIRS");
        const workspace = await refuses(/already has a different skill called "local-skill"/, { files: { [`${folder}/local-skill/SKILL.md`]: theirs } });
        assert.equal(readText(workspace, folder, "local-skill/SKILL.md"), theirs);
      });
    }

    it("when Codex did not load a configured skill", () =>
      refuses(/does not have every configured skill: "git-skill" was not loaded/, { overrides: { skills: { config: [{ name: "git-skill", enabled: false }] } } }));
  });

  it("--fetch-skills prints what the block names and starts nothing", async () => {
    // The folder is not there yet when an image is built.
    const { dir, workspace } = operator("./not-mounted-yet");
    const env = agentEnv();
    const run = (config) => {
      writeFileSync(path.join(dir, "fetch.json"), JSON.stringify({ agentCard: { name: "x", description: "x" }, ...config }));
      return runCommand("a2a-codex", ["--config", path.join(dir, "fetch.json"), "--fetch-skills"], { env });
    };
    const good = await run({ workspace });
    assert.equal(good.code, 0, good.output);
    assert.match(good.output, /Instructions: ok[\s\S]*local-skill {2}[\s\S]*git-skill {2}file:.* at [0-9a-f]{40}/);
    const bad = await run({ workspace: { skills: ["./nowhere"] } });
    assert.equal(bad.code, 1);
    assert.match(bad.output, /skill folder ".*nowhere" does not exist/);
  });
});
