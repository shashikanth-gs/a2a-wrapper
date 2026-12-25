/**
 * One workspace folder, used by agents of different wrappers at the same time.
 *
 *   node --test scripts/check-workspace/shared.test.mjs
 *
 * a2a-opencode takes part when `opencode` is installed, a2a-codex when its SDK has a program for this platform.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import {
  OPENCODE_PASSWORD, OURS, PROJECT, ROOT, cleanup, git, installed, isolatedEnv, modelStub, openCodeServer, operator, project, readText, scratch, skillMd, startWrapper, write,
} from "./lib.mjs";

after(cleanup);

const hasCodex = await import("@openai/codex-sdk").then(({ Codex }) => !!new Codex(), () => false).catch(() => false);
const hasOpenCode = Number(/(\d+)\./.exec(installed("opencode") ?? "")?.[1]) >= 2;

/** How to run each wrapper against a stand-in for the model of its own. */
const AGENTS = {
  claude: (model, home) => ({
    env: { CLAUDE_CONFIG_DIR: path.join(home, ".claude"), ANTHROPIC_BASE_URL: model.base, ANTHROPIC_API_KEY: "stand-in", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
    config: {},
  }),
  copilot: (model, home) => ({
    env: { COPILOT_HOME: path.join(home, "copilot"), COPILOT_AUTO_UPDATE: "false" },
    config: { copilot: { model: "stub", provider: { type: "openai", baseUrl: `${model.base}/v1`, apiKey: "dummy" } } },
  }),
  ...(hasCodex ? {
    codex: (model, home) => ({
      env: { CODEX_HOME: path.dirname(path.join(write(home, { ".codex/config.toml": "" }), ".codex", "config.toml")) },
      config: { codex: { model: "stub", configOverrides: { model_provider: "stub", model_providers: { stub: { name: "stub", base_url: `${model.base}/v1`, wire_api: "responses", requires_openai_auth: false } }, features: { plugins: false } } } },
    }),
  } : {}),
  ...(hasOpenCode ? {
    opencode: async (model, home) => ({
      env: { OPENCODE_SERVER_PASSWORD: OPENCODE_PASSWORD },
      config: { opencode: { baseUrl: (await openCodeServer(home, model.base)).base } },
    }),
  } : {}),
  acp: () => {
    const file = path.join(scratch("record"), "record.jsonl");
    return {
      env: {},
      config: { acp: { command: process.execPath, args: [path.join(ROOT, "a2a-acp/src/__tests__/fixtures/recording-agent.mjs"), file] } },
      // Not a model but a scripted agent: what it was sent, and which skills were in the folder then.
      has: (text) => existsSync(file) && readText(file).includes(text),
    };
  },
};
/** These look for skills in the workspace, so theirs are put there. The others get them in another way. */
const PLACED = ["codex", "opencode", "acp"].filter((name) => name in AGENTS);

/** The wrappers' own setting for the folder, from before there was a block. */
const FOLDER_SETTING = { claude: "workingDirectory", copilot: "workspaceDirectory", codex: "workingDirectory", opencode: "projectDirectory", acp: "workingDirectory" };

/** With `folder` instead of a block, the agent only works there. */
async function start(name, workspace, { dir, port, folder, memory }) {
  const model = await modelStub();
  const home = scratch("home");
  const { env, config, has = model.has } = await AGENTS[name](model, home);
  if (folder) config[name] = { ...config[name], [FOLDER_SETTING[name]]: folder };
  const wrapper = await startWrapper(`a2a-${name}`, {
    dir, env: isolatedEnv(home, env),
    config: { agentCard: { name: `Agent ${name}`, description: "x", version: "1.0.0" }, ...config, workspace, ...(memory ? { memory } : {}), ...(port ? { server: { port } } : {}) },
  });
  assert.equal(wrapper.failed, false, `${name}: ${wrapper.output}`);
  const ask = async (contextId) => {
    const reply = await wrapper.send("hi", contextId);
    assert.equal(reply.state, "completed", `${name}: ${wrapper.output()}`);
    return reply;
  };
  return { name, ...wrapper, ask, has };
}
const startAll = (workspaceOf) => Promise.all(Object.keys(AGENTS).map((name) => start(name, ...workspaceOf(name))));
const placedIn = (folder) => (existsSync(path.join(folder, ".agents/skills")) ? readdirSync(path.join(folder, ".agents/skills")).sort() : []);
const changes = (folder) => git(folder, "status", "--porcelain", "--untracked-files=all");

test(`one block for ${Object.keys(AGENTS).join(", ")}: the same file, the same folder, started together`, async () => {
  const folder = project();
  const own = operator(folder);
  write(own.dir, { "workspace.json": JSON.stringify(own.workspace) });
  const agents = await startAll(() => ["./workspace.json", { dir: own.dir }]);
  await Promise.all(agents.map((agent) => agent.ask()));

  for (const agent of agents) {
    assert.ok(agent.has(OURS.instructions), `${agent.name} did not get the instructions`);
    // The scripted agent reads no files; it notes which skills are there.
    for (const text of agent.name === "acp" ? ["local-skill", "git-skill"] : [OURS.local, OURS.git, "PROJECT_SKILL_AGENTS"]) assert.ok(agent.has(text), `${agent.name} did not get ${text}`);
  }
  for (const { name, has } of agents) if (name !== "acp") assert.ok(has(PROJECT.agents) || has(PROJECT.claude), `${name} did not get the project's own instructions`);

  assert.deepEqual(placedIn(folder), PLACED.length > 0 ? ["git-skill", "local-skill", "project-agents"] : ["project-agents"]);
  const note = JSON.parse(readText(folder, ".agents/skills/local-skill/.a2a-wrapper.json"));
  assert.equal(Object.keys(note.agents).length, PLACED.length, `one entry for each agent: ${Object.keys(note.agents)}`);
  assert.equal(changes(folder), "");
  await Promise.all(agents.map((agent) => agent.stop()));
  assert.equal(changes(folder), "");
});

for (const block of ["memory", "workspace"]) {
  test(`${block}: two agents of one wrapper, with different instructions and a skill of the same name (#180)`, async (t) => {
    await Promise.all(Object.keys(AGENTS).filter((name) => name !== "acp").map((name) => t.test(name, async () => {
      const folder = project();
      const begin = async (who) => {
        const dir = write(scratch(name), { "base.md": `INSTRUCTIONS_OF_${who}_END`, "skills/review/SKILL.md": skillMd("review", `SKILL_OF_${who}_END`) });
        const what = { instructions: "./base.md", skills: ["./skills/review"] };
        return start(name, block === "workspace" ? { directory: folder, ...what } : undefined, { dir, ...(block === "memory" ? { folder, memory: what } : {}) });
      };
      const check = (agent, who, others) => {
        for (const kind of ["INSTRUCTIONS", "SKILL"]) {
          assert.ok(agent.has(`${kind}_OF_${who}_END`), `${who} did not get its own ${kind}\n${agent.output()}`);
          for (const other of others) assert.ok(!agent.has(`${kind}_OF_${other}_END`), `${who} got the ${kind} of ${other}`);
        }
      };
      // The first one is in the middle of a conversation when the second one comes.
      const one = await begin("one");
      const { contextId } = await one.ask();
      const two = await begin("two");
      await Promise.all([one.ask(contextId), one.ask(), two.ask()]);
      check(one, "one", ["two"]);
      check(two, "two", ["one"]);
      // One that is killed leaves its skill behind. It stops nobody and is shown to nobody.
      two.child.kill("SIGKILL");
      const three = await begin("three");
      await Promise.all([one.ask(contextId), three.ask()]);
      check(one, "one", ["two", "three"]);
      check(three, "three", ["one", "two"]);
      assert.equal(changes(folder), "", "the project's files were changed");
      await Promise.all([one.stop(), three.stop()]);
    })));
  });
}

test("each agent with instructions and a skill of its own", async () => {
  const folder = project();
  const dirs = Object.fromEntries(Object.keys(AGENTS).map((name) => [name, write(scratch(name), { "base.md": `INSTRUCTIONS_OF_${name}_END`, [`skills/for-${name}/SKILL.md`]: skillMd(`for-${name}`, `SKILL_OF_${name}_END`) })]));
  const agents = await startAll((name) => [{ directory: folder, instructions: "base.md", skills: ["skills"] }, { dir: dirs[name] }]);
  await Promise.all(agents.map((agent) => agent.ask()));

  for (const agent of agents) {
    assert.ok(agent.has(`INSTRUCTIONS_OF_${agent.name}_END`), `${agent.name} did not get its instructions`);
    assert.ok(agent.has(agent.name === "acp" ? "for-acp" : `SKILL_OF_${agent.name}_END`), `${agent.name} did not get its skill`);
    for (const other of agents) if (other !== agent) assert.ok(!agent.has(`INSTRUCTIONS_OF_${other.name}_END`), `${agent.name} got the instructions of ${other.name}`);
  }
  // Nobody takes over what is in the folder for another agent. (An ACP agent is not known, so it cannot be kept from it.)
  for (const agent of agents.filter(({ name }) => name !== "acp")) for (const other of agents) if (other !== agent) assert.ok(!agent.has(`SKILL_OF_${other.name}_END`), `${agent.name} got the skill of ${other.name}`);

  const all = [...PLACED.map((name) => `for-${name}`), "project-agents"].sort();
  assert.deepEqual(placedIn(folder), all);
  assert.equal(changes(folder), "");

  // Each agent comes back without its block, one after the other. Only its own skill goes, and the others work on.
  for (const name of PLACED) {
    const agent = agents.find((other) => other.name === name);
    await agent.stop();
    const again = await start(name, undefined, { dir: dirs[name], port: agent.port, folder });
    all.splice(all.indexOf(`for-${name}`), 1);
    assert.deepEqual(placedIn(folder), all);
    await again.ask();
    assert.ok(!again.has(`INSTRUCTIONS_OF_${name}_END`));
  }
  await Promise.all(agents.filter(({ name }) => !PLACED.includes(name)).map((agent) => agent.ask()));
  assert.equal(changes(folder), "");
});
