/**
 * The `workspace` block in a2a-antigravity, from its command to the config the SDK gets.
 *
 * The harness of `google-antigravity` is a closed program that needs a Google account, so the package's stand-in for the SDK
 * takes its place. For every message it writes down the config of the agent that got it. Everything before it is real: the
 * command, the config file, the Python bridge.
 *
 *   node --test scripts/check-workspace/antigravity.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { OURS, PROJECT, ROOT, cleanup, git, isolatedEnv, operator, project, readText, runCommand, scratch, skillMd, startWrapper, write } from "./lib.mjs";

const WRAPPER = "a2a-antigravity";
const FAKE_SDK = path.join(ROOT, WRAPPER, "src", "__tests__", "helpers", "fake-sdk");
const python = ["python3", "python"].find(
  (command) => spawnSync(command, ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"], { env: isolatedEnv(scratch("version")) }).status === 0,
);
const skip = python ? false : "needs Python 3.10 or newer";

after(cleanup);

/** An environment of its own for one server, and what its SDK was given: one entry per message. */
function machine() {
  const home = scratch("home");
  const file = path.join(home, "sdk-config.jsonl");
  return {
    env: isolatedEnv(home, { ANTIGRAVITY_PYTHON: python, PYTHONPATH: FAKE_SDK, PYTHONDONTWRITEBYTECODE: "1", FAKE_SDK_CONFIG: file }),
    given: () => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}
const start = (config, dir, env, args) => startWrapper(WRAPPER, { config, dir, env, args });
/** The skills of a config by name: what the SDK finds in each folder of `skills_paths`. */
const skillsOf = (config) => Object.fromEntries((config.skills_paths ?? []).map((dir) => [path.basename(dir), readText(dir, "SKILL.md")]));
const untouched = (workspace) => assert.equal(git(workspace, "status", "--porcelain", "--untracked-files=all"), "");
const inOrder = (text, parts) => {
  const at = parts.map((part) => text.indexOf(part));
  assert.ok(at.every((index) => index >= 0), `missing: ${parts.filter((_, i) => at[i] < 0)}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "order of the texts");
};

test("instructions and skills of the config and of the project reach the SDK", { skip }, async (t) => {
  const workspace = project({ files: { "GEMINI.md": "PROJECT_GEMINI_TEXT\n" } });
  const { dir, workspace: block } = operator(workspace);
  const { env, given } = machine();
  const server = await start({ workspace: block, antigravity: { systemInstructions: "OPERATOR_TEXT" } }, dir, env);
  assert.equal(server.failed, false, server.output);

  const first = await server.send("one");
  assert.equal(first.state, "completed", server.output());

  await t.test("the first message", () => {
    const { config } = given()[0];
    inOrder(config.system_instructions, ["OPERATOR_TEXT", PROJECT.agents, "PROJECT_GEMINI_TEXT", OURS.instructions]);
    const skills = skillsOf(config);
    assert.deepEqual(Object.keys(skills).sort(), ["git-skill", "local-skill", "project-agents"]);
    assert.match(skills["local-skill"], new RegExp(OURS.local));
    assert.match(skills["git-skill"], new RegExp(OURS.git));
    assert.doesNotMatch(skills["git-skill"], /allowed-tools/);
    assert.match(skills["project-agents"], /PROJECT_SKILL_AGENTS/);
    assert.ok(config.skills_paths.every((folder) => path.isAbsolute(folder) && path.relative(workspace, folder).startsWith("..")));
    assert.ok(existsSync(path.join(config.skills_paths.find((folder) => folder.endsWith("local-skill")), "EXTRA.md")));
    assert.deepEqual(config.workspaces, [workspace]);
  });

  await t.test("a second message in the same context", async () => {
    const second = await server.send("two", first.contextId);
    assert.match(second.text, /turn 2/);
    assert.equal(given()[1].prompt, "two");
    assert.deepEqual(given()[1].config, given()[0].config);
  });

  await t.test("the log names what was handed over", () => {
    assert.match(server.output(), /Handed to the SDK.*AGENTS\.md.*workspace\.instructions.*local-skill.*git-skill.*project-agents/);
  });

  await t.test("nothing was written into the workspace", () => untouched(workspace));

  await t.test("a new context gets the project's files as they are now", async () => {
    writeFileSync(path.join(workspace, "AGENTS.md"), "PROJECT_AGENTS_CHANGED\n");
    await server.send("three");
    const { config } = given()[2];
    inOrder(config.system_instructions, ["OPERATOR_TEXT", "PROJECT_AGENTS_CHANGED", OURS.instructions]);
    assert.ok(!config.system_instructions.includes(PROJECT.agents));
  });
  await server.stop();
});

test("two agents share the folder, each with its own instructions and skills", { skip }, async () => {
  const workspace = project();
  const agents = ["a", "b"].map((name) => ({
    name,
    dir: write(scratch(name), { "skills/helper/SKILL.md": skillMd("helper", `HELPER_OF_${name}`) }),
    ...machine(),
  }));
  const servers = await Promise.all(agents.map(({ name, dir, env }) =>
    start({ workspace: { directory: workspace, instructions: { text: `INSTRUCTIONS_OF_${name}` }, skills: ["./skills/helper"] } }, dir, env)));
  await Promise.all(servers.map((server) => server.send("hello")));
  for (const { name, given } of agents) {
    const { config } = given()[0];
    inOrder(config.system_instructions, [PROJECT.agents, `INSTRUCTIONS_OF_${name}`]);
    assert.doesNotMatch(config.system_instructions, new RegExp(`INSTRUCTIONS_OF_${name === "a" ? "b" : "a"}`));
    assert.match(skillsOf(config).helper, new RegExp(`HELPER_OF_${name}`));
    assert.ok("project-agents" in skillsOf(config));
  }
  untouched(workspace);
  await Promise.all(servers.map((server) => server.stop()));
});

test("the flag for the folder overrides the block", { skip }, async () => {
  const [named, flag] = [project(), project({ files: { "AGENTS.md": "OTHER_PROJECT\n" } })];
  const { env, given } = machine();
  const server = await start({ workspace: { directory: named } }, scratch("config"), env, ["--workspace", flag]);
  await server.send("hello");
  assert.deepEqual(given()[0].config.workspaces, [flag]);
  assert.match(given()[0].config.system_instructions, /OTHER_PROJECT/);
  await server.stop();
});

test("the start stops for a skill that is not usable", { skip }, async (t) => {
  await t.test("a path that does not exist", async () => {
    const { env } = machine();
    const server = await start({ workspace: { directory: project(), skills: ["./skills/none"] } }, scratch("config"), env);
    assert.equal(server.failed, true);
    assert.equal(server.code, 1);
    assert.match(server.output, /none.*does not exist/);
  });

  await t.test("a name the project uses for another skill", async () => {
    const { env } = machine();
    const workspace = project();
    const dir = write(scratch("config"), { "skills/project-agents/SKILL.md": skillMd("project-agents", "a different one") });
    const server = await start({ workspace: { directory: workspace, skills: ["./skills/project-agents"] } }, dir, env);
    assert.equal(server.failed, true);
    assert.match(server.output, /already has a different skill called/);
    untouched(workspace);
  });
});

test("the old memory block hands over its own instructions and skills only", { skip }, async () => {
  const workspace = project();
  const { dir } = operator(workspace);
  const { env, given } = machine();
  const server = await start({ memory: { instructions: "./base.md", skills: ["./skills/local-skill"] }, antigravity: { workingDirectory: workspace } }, dir, env);
  await server.send("hello");
  const { config } = given()[0];
  assert.equal(config.system_instructions, OURS.instructions);
  assert.deepEqual(Object.keys(skillsOf(config)), ["local-skill"]);
  untouched(workspace);
  await server.stop();
});

test("the old memory block: two agents in one folder, with a skill of the same name (#180)", { skip }, async () => {
  const workspace = project();
  for (const who of ["one", "two", "one"]) {
    const dir = write(scratch(who), { "base.md": `INSTRUCTIONS_OF_${who}`, "skills/review/SKILL.md": skillMd("review", `SKILL_OF_${who}`) });
    const { env, given } = machine();
    const server = await start({ memory: { instructions: "./base.md", skills: ["./skills/review"] }, antigravity: { workingDirectory: workspace } }, dir, env);
    await server.send("hello");
    const { config } = given()[0];
    assert.equal(config.system_instructions, `INSTRUCTIONS_OF_${who}`);
    assert.match(skillsOf(config).review, new RegExp(`SKILL_OF_${who}`));
    untouched(workspace);
    await server.stop();
  }
});

test("a config without the block gives the SDK nothing of this", { skip }, async () => {
  const workspace = project();
  const { env, given } = machine();
  const server = await start({ antigravity: { workingDirectory: workspace } }, scratch("config"), env);
  await server.send("hello");
  assert.deepEqual(given()[0].config, { workspaces: [workspace] });
  await server.stop();
});

test("--fetch-skills", async (t) => {
  const { dir, workspace } = operator("./not-there-yet");
  const env = isolatedEnv(scratch("home"));
  const run = (config) => {
    writeFileSync(path.join(dir, "fetch.json"), JSON.stringify({ agentCard: { name: "x", description: "x" }, ...config }));
    return runCommand(WRAPPER, ["--agent-json", path.join(dir, "fetch.json"), "--fetch-skills"], { env });
  };
  await t.test("prints the skills and their commit, and exits", async () => {
    const { code, output } = await run({ workspace });
    assert.equal(code, 0, output);
    assert.match(output, /Instructions: ok/);
    assert.match(output, /local-skill/);
    assert.match(output, /git-skill .* at [0-9a-f]{40}/);
  });
  await t.test("fails for a skill that is not there", async () => {
    const { code, output } = await run({ workspace: { skills: ["./none"] } });
    assert.equal(code, 1);
    assert.match(output, /none.*does not exist/);
  });
});
