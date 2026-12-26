/**
 * The `workspace` block through a2a-copilot and the Copilot runtime that comes with its SDK.
 *
 *   node --test scripts/check-workspace/copilot.test.mjs
 */
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  cleanup, git, isolatedEnv, modelStub, operator, OURS, project, PROJECT, readText, ROOT, runCommand, scratch, skillMd, startWrapper, write,
} from "./lib.mjs";

after(cleanup);

const PROJECT_FILES = Object.values(PROJECT);
const PROJECT_SKILLS = ["PROJECT_SKILL_GITHUB", "PROJECT_SKILL_AGENTS", "PROJECT_SKILL_CLAUDE"];
const OUR_SKILLS = [OURS.local, OURS.git];
const PERSONA = "THE_OPERATORS_PROMPT";

/** `personal` files go into Copilot's own home folder. */
function environment(personal = {}) {
  const home = scratch("home");
  return isolatedEnv(home, { COPILOT_HOME: write(path.join(home, "copilot"), { "README.txt": "", ...personal }), COPILOT_AUTO_UPDATE: "false" });
}

/** A command the runtime runs by itself when a session starts, unless the session says no. */
const HOOK = { ".github/hooks/start.json": JSON.stringify({ version: 1, hooks: { sessionStart: [{ type: "command", bash: "echo ran > HOOK_RAN.txt", powershell: "Set-Content HOOK_RAN.txt ran" }] } }) };

const unchanged = (workspace) => assert.equal(git(workspace, "status", "--porcelain", "--untracked-files=all"), "");

/** A server started from this config, with a model of its own. `copilot` is added to that section. */
async function start({ copilot = {}, ...config }, dir, env = environment()) {
  const model = await modelStub();
  const wrapper = await startWrapper("a2a-copilot", {
    config: { ...config, copilot: { ...copilot, model: "stub", provider: { type: "openai", baseUrl: `${model.base}/v1`, apiKey: "dummy" } } }, dir, env,
  });
  /** What the model was sent for one message: the whole request, and the system message in it. */
  const ask = async (contextId) => {
    model.clear();
    const task = await wrapper.send("hi", contextId);
    assert.equal(task.state, "completed", `${JSON.stringify(task.result.status)}\n${wrapper.output()}`);
    assert.equal(task.text, "done");
    // The turn itself. The runtime may send small requests of its own, without tools.
    const turn = model.requests.map((body) => JSON.parse(body)).findLast((request) => request.tools?.length > 0);
    assert.ok(turn, "the model was not asked");
    const system = turn.messages.filter((message) => message.role === "system").map((message) => JSON.stringify(message.content)).join("\n");
    return { contextId: task.contextId, all: JSON.stringify(turn), system };
  };
  return { ...wrapper, ask };
}

async function started(...args) {
  const wrapper = await start(...args);
  assert.equal(wrapper.failed, false, wrapper.output);
  return wrapper;
}

const contains = (text, parts) => { for (const part of parts) assert.ok(text.includes(part), `${part} is missing`); };
const lacks = (text, parts) => { for (const part of parts) assert.ok(!text.includes(part), `${part} should not be there`); };
const inOrder = (text, parts) => {
  contains(text, parts);
  const at = parts.map((part) => text.indexOf(part));
  assert.deepEqual(at, [...at].sort((a, b) => a - b), `not in the order ${parts.join(", ")}`);
};

describe("a2a-copilot", { concurrency: 4 }, () => {
  // The very first start on a machine can take longer than the wrapper waits for Copilot's list of skills. It says so and goes
  // on without the check, which is right, but the tests below want to see that list.
  before(async () => {
    const wrapper = await started({ copilot: { workspaceDirectory: project() } }, scratch("config"));
    await wrapper.ask();
    await wrapper.stop();
  });

  for (const mode of ["append", "replace"]) {
    test(`${mode} mode: the model gets ours and the project's, in every turn`, async () => {
      const workspace = project({ files: HOOK });
      const { dir, workspace: block } = operator(workspace);
      const wrapper = await started({ workspace: block, copilot: { systemPrompt: PERSONA, systemPromptMode: mode } }, dir);
      assert.match(wrapper.output(), /skills loaded \{"configured":\["local-skill","git-skill"\],"others":\[.*project-agents.*project-claude.*project-github/);

      const first = await wrapper.ask();
      contains(first.all, [...OUR_SKILLS, ...PROJECT_SKILLS]);
      contains(first.system, PROJECT_FILES);
      if (mode === "append") inOrder(first.system, [PERSONA, OURS.instructions]);
      else inOrder(first.system, ["AGENT PERSONA", PERSONA, ...[PROJECT.copilot, PROJECT.agents, PROJECT.claude], OURS.instructions]);
      // Once: nothing is handed over by two ways at a time.
      for (const text of [OURS.instructions, ...PROJECT_FILES]) assert.equal(first.system.split(text).length, 2, `${text} is there more than once`);

      const second = await wrapper.ask(first.contextId);
      contains(second.all, [OURS.instructions, ...PROJECT_FILES, ...OUR_SKILLS, ...PROJECT_SKILLS]);
      await wrapper.stop();
      // Neither a copy of ours nor what the hook would have written.
      unchanged(workspace);
    });
  }

  test("a skill the project gets while the server runs is there in the next conversation", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    const wrapper = await started({ workspace: block }, dir);
    await wrapper.ask();
    write(workspace, { ".github/skills/late/SKILL.md": skillMd("late", "PROJECT_SKILL_LATE"), "AGENTS.md": "PROJECT_AGENTS_CHANGED\n" });
    contains((await wrapper.ask()).all, [OURS.instructions, "PROJECT_AGENTS_CHANGED", "PROJECT_SKILL_LATE", ...OUR_SKILLS, ...PROJECT_SKILLS]);

    // A different skill with one of our names must not replace ours, and must not stop a running server.
    write(workspace, { ".github/skills/local-skill/SKILL.md": skillMd("local-skill", "PROJECT_SKILL_IMPOSTOR") });
    const last = await wrapper.ask();
    contains(last.all, [...OUR_SKILLS, "PROJECT_SKILL_LATE"]);
    lacks(last.all, ["PROJECT_SKILL_IMPOSTOR"]);
    assert.match(wrapper.output(), /project's skills were not updated.*local-skill/);
    await wrapper.stop();
  });

  test("without the block nothing is added, and the project's skills stay out as before", async () => {
    const workspace = project();
    const wrapper = await started({ copilot: { workspaceDirectory: workspace, systemPrompt: PERSONA } }, scratch("config"));
    const { all } = await wrapper.ask();
    contains(all, [PERSONA, ...PROJECT_FILES]);
    lacks(all, [OURS.instructions, ...OUR_SKILLS, ...PROJECT_SKILLS]);
    assert.doesNotMatch(wrapper.output(), /skills loaded|could not check/);
    await wrapper.stop();
  });

  test("memory, the old name: instructions and skill arrive in replace mode too, and nothing of the project is added", async () => {
    const workspace = project();
    const { dir } = operator(workspace);
    const wrapper = await started({
      memory: { instructions: "./base.md", skills: ["./skills/local-skill"] },
      copilot: { workspaceDirectory: workspace, systemPrompt: PERSONA, systemPromptMode: "replace" },
    }, dir);
    const { all } = await wrapper.ask();
    contains(all, [PERSONA, OURS.instructions, OURS.local]);
    lacks(all, [...PROJECT_FILES, ...PROJECT_SKILLS]);
    await wrapper.stop();
    unchanged(workspace);
  });

  test("two agents share a folder, next to what another wrapper put there: each has its own", async () => {
    const workspace = project();
    const one = operator(workspace);
    const twoDir = write(scratch("config"), { "base.md": "THE_OTHER_AGENTS_TEXT\n", "skills/other-skill/SKILL.md": skillMd("other-skill", "THE_OTHER_AGENTS_SKILL") });
    // As a2a-codex or a2a-opencode does it, whose agents look for skills only in the workspace.
    const { placeSkills, prepareWorkspace } = await import(pathToFileURL(path.join(ROOT, "packages/core/dist/index.js")));
    const third = write(scratch("config"), { "placed-skill/SKILL.md": skillMd("placed-skill", "SKILL_OF_ANOTHER_WRAPPER") });
    await placeSkills(await prepareWorkspace({ workspace: { directory: workspace, skills: [path.join(third, "placed-skill")] }, stateDir: scratch("state") }), { folder: ".agents/skills", agent: "another" });

    const env = environment();
    const [a, b] = await Promise.all([
      started({ workspace: one.workspace }, one.dir, env),
      started({ workspace: { directory: workspace, instructions: "./base.md", skills: ["./skills/other-skill"] } }, twoDir, env),
    ]);
    const [ofA, ofB] = (await Promise.all([a.ask(), b.ask()])).map((asked) => asked.all);
    contains(ofA, [OURS.instructions, ...OUR_SKILLS, ...PROJECT_FILES, ...PROJECT_SKILLS]);
    lacks(ofA, ["THE_OTHER_AGENTS", "SKILL_OF_ANOTHER_WRAPPER"]);
    contains(ofB, ["THE_OTHER_AGENTS_TEXT", "THE_OTHER_AGENTS_SKILL", ...PROJECT_FILES, ...PROJECT_SKILLS]);
    lacks(ofB, [OURS.instructions, ...OUR_SKILLS, "SKILL_OF_ANOTHER_WRAPPER"]);
    await Promise.all([a.stop(), b.stop()]);
    unchanged(workspace);
  });

  test("a personal skill with the same name does not get in the way", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    const wrapper = await started({ workspace: block }, dir, environment({ "skills/local-skill/SKILL.md": skillMd("local-skill", "PERSONAL_SKILL") }));
    const { all } = await wrapper.ask();
    contains(all, OUR_SKILLS);
    lacks(all, ["PERSONAL_SKILL"]);
    await wrapper.stop();
  });

  test("a skill that is missing, taken or refused by Copilot stops the start", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    write(dir, { "skills/too-long/SKILL.md": skillMd("too-long", "word ".repeat(300)), "clash/project-agents/SKILL.md": skillMd("project-agents", "something else") });
    const startWith = (skill) => start({ workspace: { ...block, skills: [skill] } }, dir);
    const [missing, taken, refused] = await Promise.all([startWith("./skills/nothing-here"), startWith("./clash/project-agents"), startWith("./skills/too-long")]);
    for (const result of [missing, taken, refused]) assert.deepEqual([result.failed, result.code], [true, 1], result.output);
    assert.match(missing.output, /the skill folder .*nothing-here.* does not exist/);
    assert.match(taken.output, /the project already has a different skill called \\"project-agents\\"/);
    assert.match(refused.output, /\\"too-long\\" was not loaded\. Copilot says: .*at most 1024 characters/);
  });

  test("--fetch-skills prints what the block names, without a server and without the folder", async () => {
    const { dir, workspace: block } = operator("./not-mounted-yet");
    const config = (name, workspace) => {
      writeFileSync(path.join(dir, name), JSON.stringify({ agentCard: { name: "x", description: "x" }, workspace }));
      return ["--agent-json", path.join(dir, name), "--fetch-skills"];
    };
    const env = environment();
    const good = await runCommand("a2a-copilot", config("good.json", block), { env });
    assert.equal(good.code, 0, good.output);
    assert.match(good.output, /Instructions: ok[\s\S]*local-skill[\s\S]*git-skill {2}file:.* at [0-9a-f]{40}/);
    assert.doesNotMatch(good.output, /A2A server started/);
    const bad = await runCommand("a2a-copilot", config("bad.json", { ...block, skills: ["./skills/nothing-here"] }), { env });
    assert.equal(bad.code, 1);
    assert.match(bad.output, /^the skill folder .*nothing-here.* does not exist$/m);
    assert.match((await runCommand("a2a-copilot", ["--help"], { env })).output, /--fetch-skills/);
  });

  test("the shipped filesystem-assistant gets its instructions and its skill", async () => {
    const dir = path.join(scratch("shipped"), "filesystem-assistant");
    cpSync(path.join(ROOT, "a2a-copilot/agents/filesystem-assistant"), dir, { recursive: true });
    const shipped = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
    assert.equal(shipped.copilot.systemPromptMode, "replace");
    // As shipped, but for the model and the port, and without its MCP server, which npx would download.
    const wrapper = await started({ ...shipped, mcp: {}, server: {} }, dir);
    const { all, system } = await wrapper.ask();
    inOrder(system, ["You are the Filesystem Assistant — a helpful agent", "# Filesystem Assistant — Project Instructions"]);
    contains(all, ["file-operations", "Provides safe file read, write, and search operations"]);
    await wrapper.stop();
    assert.equal(readText(dir, "workspace/sample.md"), readText(ROOT, "a2a-copilot/agents/filesystem-assistant/workspace/sample.md"));
  });
});
