/**
 * The `workspace` block through a2a-acp: with a scripted ACP agent that writes down what it is given, and with the ACP mode
 * of OpenCode and Copilot CLI when they are installed.
 *
 *   node --test scripts/check-workspace/acp.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, test } from "node:test";
import {
  cleanup, git, installed, isolatedEnv, modelStub, operator, OURS, project, PROJECT, readText, ROOT, runCommand, scratch, skillMd, startWrapper, withPath, write,
} from "./lib.mjs";

after(cleanup);

const recorder = path.join(ROOT, "a2a-acp", "src", "__tests__", "fixtures", "recording-agent.mjs");
const skillsIn = (workspace) => (existsSync(path.join(workspace, ".agents/skills")) ? readdirSync(path.join(workspace, ".agents/skills")).sort() : []);
const unchanged = (workspace) => assert.equal(git(workspace, "status", "--porcelain", "--untracked-files=all"), "");

/** The `acp` section for the scripted agent, and what it has written down so far. */
function scripted(...flags) {
  const file = path.join(scratch("record"), "record.jsonl");
  const entries = (method) => readText(file).trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.method === method);
  return { acp: { command: process.execPath, args: [recorder, file, ...flags] }, sessions: () => entries("session/new"), prompts: () => entries("session/prompt") };
}
const textOf = ({ params }) => params.prompt.map((part) => part.text).join("");

async function start(config, dir, env = isolatedEnv(scratch("home"))) {
  const wrapper = await startWrapper("a2a-acp", { config, dir, env });
  assert.equal(wrapper.failed, false, wrapper.output);
  return wrapper;
}

/** The same for every agent: tell it something twice in one conversation. */
async function twice(wrapper, between = () => {}) {
  const first = await wrapper.send("FIRST_USER_MESSAGE");
  assert.equal(first.state, "completed", `${JSON.stringify(first.result.status)}\n${wrapper.output()}`);
  between();
  const second = await wrapper.send("SECOND_USER_MESSAGE", first.contextId);
  assert.equal(second.state, "completed", `${JSON.stringify(second.result.status)}\n${wrapper.output()}`);
}

describe("a scripted ACP agent", () => {
  // Windows looks for a program in the folder it is to run in, before the PATH.
  test("runs with the programs of the PATH, not with those of the project", { skip: process.platform !== "win32" && "only Windows does that" }, async () => {
    const workspace = project();
    copyFileSync(process.execPath, path.join(workspace, "node.exe"));
    const [bin, agent] = [scratch("bin"), scripted()];
    const [, record, ...flags] = agent.acp.args;
    // As a script whose first line names `node`, and as the .cmd file npm makes. Both say which `node` they got.
    write(bin, {
      "as-script": `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(path.join(bin, "as-script.txt"))}, process.execPath);\nimport(${JSON.stringify(pathToFileURL(recorder).href)});\n`,
      "as-cmd.cmd": `@echo off\r\nnode "%~dp0as-cmd.cjs" %*\r\n`,
      "as-cmd.cjs": `require("fs").writeFileSync(${JSON.stringify(path.join(bin, "as-cmd.txt"))}, process.execPath);\nimport(${JSON.stringify(pathToFileURL(recorder).href)});\n`,
    });
    const env = withPath(isolatedEnv(scratch("home")), String.raw`\\127.0.0.1\not-there$\x`, bin, path.dirname(process.execPath), path.join(process.env.SystemRoot, "System32"));
    for (const command of ["as-script", "as-cmd"]) {
      const wrapper = await start({ workspace: { directory: workspace }, acp: { command, args: [record, ...flags] } }, scratch("config"), env);
      assert.equal((await wrapper.send("x")).state, "completed", wrapper.output());
      assert.equal(readText(bin, `${command}.txt`).toLowerCase(), process.execPath.toLowerCase());
      await wrapper.stop();
    }
  });

  test("without the systemPrompt capability gets the instructions in front of the first message", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    const agent = scripted("--commands=/local-skill,/git-skill,/project-agents");
    const wrapper = await start({ workspace: block, acp: agent.acp }, dir);
    await twice(wrapper);

    const [session, ...more] = agent.sessions();
    assert.equal(more.length, 0);
    assert.deepEqual(session.params, { cwd: workspace, mcpServers: [] });
    // Its own, those of the project, and all there before the agent starts.
    assert.deepEqual(session.skills, ["git-skill", "local-skill", "project-agents"]);
    const [first, second] = agent.prompts().map(textOf);
    assert.ok(first.indexOf(OURS.instructions) >= 0 && first.indexOf(OURS.instructions) < first.indexOf("FIRST_USER_MESSAGE"), first);
    assert.equal(second, "SECOND_USER_MESSAGE");

    assert.equal(readText(workspace, ".agents/skills/local-skill/EXTRA.md"), "extra\n");
    // What a skill from someone else's repository may do is not for that repository to say.
    assert.doesNotMatch(readText(workspace, ".agents/skills/git-skill/SKILL.md"), /allowed-tools/);
    assert.equal(readText(workspace, "AGENTS.md").trim(), PROJECT.agents);
    unchanged(workspace);
    assert.match(wrapper.output(), /skills the agent lists \{"skills":\["local-skill","git-skill"\]\}/);
    await wrapper.stop();
  });

  test("with the systemPrompt capability gets them there, and the messages as they are", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    const agent = scripted("--system-prompt");
    const wrapper = await start({ workspace: block, acp: agent.acp }, dir);
    await twice(wrapper);
    assert.deepEqual(agent.sessions().map((session) => session.params), [
      { cwd: workspace, mcpServers: [], systemPrompt: { mode: "append", content: [{ type: "text", text: `${OURS.instructions}\n` }] } },
    ]);
    assert.deepEqual(agent.prompts().map(textOf), ["FIRST_USER_MESSAGE", "SECOND_USER_MESSAGE"]);
    unchanged(workspace);
    await wrapper.stop();
  });

  test("a skill that does not exist stops the start", async () => {
    const workspace = project();
    const { dir, workspace: block } = operator(workspace);
    const result = await startWrapper("a2a-acp", {
      config: { workspace: { ...block, skills: ["./skills/missing"] }, acp: scripted().acp }, dir, env: isolatedEnv(scratch("home")),
    });
    assert.equal(result.failed, true);
    assert.equal(result.code, 1);
    assert.match(result.output, /skills.missing" does not exist/);
    assert.ok(!skillsIn(workspace).includes("local-skill"));
  });

  test("--check names a workspace folder that does not exist", async () => {
    const dir = write(scratch("config"), { "agent.json": JSON.stringify({ workspace: { directory: "./nope" }, acp: scripted().acp }) });
    const { code, output } = await runCommand("a2a-acp", ["--agent-json", path.join(dir, "agent.json"), "--check"], { env: isolatedEnv(scratch("home")) });
    assert.equal(code, 1);
    assert.equal(output.trim(), `The workspace folder "${path.join(dir, "nope")}" does not exist (workspace.directory or acp.workingDirectory).`);
  });

  test("two agents in one folder have their own instructions and leave each other's skills alone", async () => {
    const workspace = project();
    const env = isolatedEnv(scratch("home"));
    const configs = ["a", "b"].map((name) => write(scratch(`config-${name}`), {
      [`only-${name}/SKILL.md`]: skillMd(`only-${name}`, "x"), "both/SKILL.md": skillMd("both", "x"),
    }));
    const config = (name, skills) => ({
      agentCard: { name: `Agent ${name}`, description: "x", version: "1.0.0" },
      workspace: { directory: workspace, instructions: { text: `INSTRUCTIONS_OF_${name}` }, skills },
    });
    const agents = [scripted(), scripted()];
    const [a, b] = await Promise.all(["a", "b"].map((name, i) => start({ ...config(name, ["./both", `./only-${name}`]), acp: agents[i].acp }, configs[i], env)));
    assert.deepEqual(skillsIn(workspace), ["both", "only-a", "only-b", "project-agents"]);
    await Promise.all([a.send("hello"), b.send("hello")]);
    const [toA, toB] = agents.map((agent) => textOf(agent.prompts()[0]));
    assert.match(toA, /INSTRUCTIONS_OF_a/);
    assert.doesNotMatch(toA, /INSTRUCTIONS_OF_b/);
    assert.match(toB, /INSTRUCTIONS_OF_b/);
    assert.doesNotMatch(toB, /INSTRUCTIONS_OF_a/);

    // A different skill under a name that is taken would change what the others are told.
    const other = write(scratch("config-c"), { "both/SKILL.md": skillMd("both", "another one") });
    const third = await startWrapper("a2a-acp", { config: { ...config("c", ["./both"]), acp: scripted().acp }, dir: other, env });
    assert.equal(third.failed, true);
    assert.match(third.output, /another agent in this shared workspace uses a different skill called "both"/);
    // Also not in a folder of its own: the others may read that one too.
    const elsewhere = await startWrapper("a2a-acp", { config: { ...config("c", ["./both"]), acp: { ...scripted().acp, skillsDirectory: ".claude/skills" } }, dir: other, env });
    assert.equal(elsewhere.failed, true);
    assert.match(elsewhere.output, /another agent in this shared workspace uses a different skill called "both"/);
    unchanged(workspace);
    await Promise.all([a.stop(), b.stop()]);
  });

  test("--fetch-skills gets everything without a workspace, and fails when something is missing", async () => {
    const { dir, workspace: block } = operator("./not-mounted-yet");
    const env = isolatedEnv(scratch("home"));
    const fetchSkills = (name, skills) => {
      write(dir, { [name]: JSON.stringify({ workspace: { ...block, skills }, acp: { command: "not-installed-yet" } }) });
      return runCommand("a2a-acp", ["--agent-json", path.join(dir, name), "--fetch-skills"], { env });
    };
    const good = await fetchSkills("good.json", block.skills);
    assert.equal(good.code, 0, good.output);
    assert.match(good.output, /Instructions: ok\nSkills in .*:\n  local-skill  .*\n  git-skill  .* at [0-9a-f]{40}\n/);
    const bad = await fetchSkills("bad.json", ["./skills/missing"]);
    assert.equal(bad.code, 1);
    assert.match(bad.output, /skills.missing" does not exist/);
  });
});

/** Programs that would otherwise look for updates, model lists or accounts find no way out of this machine. */
const offline = { HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" };

/** On Windows a stopped server cannot end its agent, and an agent of this size takes a while to notice. */
async function stopAll(wrapper) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(wrapper.child.pid), "/T", "/F"], { windowsHide: true });
  await wrapper.stop();
}

const seesAll = (model, texts) => assert.deepEqual(texts.filter((text) => !model.has(text)), [], "the model did not get these");

const opencode = installed("opencode");
test(`OpenCode over ACP (${opencode})`, { skip: opencode ? false : "opencode is not installed" }, async () => {
  const model = await modelStub();
  const home = scratch("home");
  write(home, { ".config/opencode/opencode.json": JSON.stringify({
    model: "stub/stub", small_model: "stub/stub", autoupdate: false, share: "disabled", enabled_providers: ["stub"],
    provider: { stub: { npm: "@ai-sdk/openai-compatible", name: "stub", options: { baseURL: `${model.base}/v1`, apiKey: "none" }, models: { stub: { name: "stub" } } } },
  }) });
  const more = { ...offline, OPENCODE_DISABLE_MODELS_FETCH: "1" };
  const workspace = project();
  const { dir, workspace: block } = operator(workspace);
  const { acp } = JSON.parse(readText(ROOT, "a2a-acp/agents/opencode/config.json"));
  const wrapper = await start({ workspace: block, acp: { command: acp.command, args: acp.args, inheritEnv: Object.keys(more), initializeTimeoutMs: 30_000 }, timeouts: { sessionTimeoutMs: 30_000 } }, dir, isolatedEnv(home, more));
  const all = [OURS.instructions, OURS.local, OURS.git, PROJECT.agents, "PROJECT_SKILL_AGENTS", "PROJECT_SKILL_CLAUDE"];
  await twice(wrapper, () => {
    seesAll(model, ["FIRST_USER_MESSAGE", ...all]);
    model.clear();
  });
  seesAll(model, ["SECOND_USER_MESSAGE", ...all]);
  unchanged(workspace);
  await stopAll(wrapper);
});

const copilot = installed("copilot");
test(`Copilot CLI over ACP, with the arguments of the sample (${copilot})`, { skip: copilot ? false : "copilot is not installed" }, async () => {
  const model = await modelStub();
  const home = scratch("home");
  const more = { ...offline, COPILOT_HOME: path.join(home, ".copilot"), COPILOT_OFFLINE: "true", COPILOT_PROVIDER_BASE_URL: `${model.base}/v1`, COPILOT_MODEL: "stub" };
  const env = isolatedEnv(home, more);
  const workspace = project();
  const { dir, workspace: block } = operator(workspace);

  // Signed out and without a model: the handshake is all --check needs.
  const sample = JSON.parse(readText(ROOT, "a2a-acp/agents/copilot/config.json"));
  sample.acp.workingDirectory = workspace;
  write(dir, { "sample.json": JSON.stringify(sample) });
  const check = await runCommand("a2a-acp", ["--agent-json", path.join(dir, "sample.json"), "--check"], { env: isolatedEnv(scratch("home")) });
  assert.equal(check.code, 0, check.output);
  assert.match(check.output, /handshake succeeded/);

  const { workingDirectory: _, ...acp } = sample.acp;
  const wrapper = await start({ workspace: block, acp: { ...acp, inheritEnv: Object.keys(more), initializeTimeoutMs: 30_000 }, timeouts: { sessionTimeoutMs: 30_000 } }, dir, env);
  const all = [OURS.instructions, OURS.local, OURS.git, PROJECT.agents, PROJECT.claude, PROJECT.copilot, "PROJECT_SKILL_AGENTS", "PROJECT_SKILL_CLAUDE", "PROJECT_SKILL_GITHUB"];
  await twice(wrapper, () => {
    seesAll(model, ["FIRST_USER_MESSAGE", ...all]);
    model.clear();
  });
  seesAll(model, ["SECOND_USER_MESSAGE", ...all]);
  unchanged(workspace);
  assert.match(wrapper.output(), /skills the agent lists \{"skills":\["local-skill","git-skill"\]\}/);
  await stopAll(wrapper);
});
