/**
 * a2a-opencode and the `workspace` block, against a real OpenCode server.
 *
 *   node --test scripts/check-workspace/opencode.test.mjs
 *
 * Needs `opencode` (2.x) on the PATH; without it the tests are skipped. Every project is a new folder, and the server gets an
 * empty home. OpenCode 2.x also reads skills from all folders above the project, so the failure messages here never print
 * what the model was sent: it can name skills of the person running this.
 */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  OPENCODE_PASSWORD, OURS, PROJECT, cleanup, git, installed, isolatedEnv, modelStub, openCodeServer, operator, project, readText, runCommand, scratch, skillMd, startWrapper, write,
} from "./lib.mjs";

const WRAPPER = "a2a-opencode";
const version = installed("opencode");
const major = /(\d+)\./.exec(version ?? "")?.[1];
const skip = version === undefined ? "opencode is not installed" : Number(major) < 2 ? `needs OpenCode 2.x, found ${version}` : false;

let model, server, home;
/** Tool calls the model makes before it answers. */
const toolCalls = [];

/** In front of the stand-in model: answers with the next planned tool call, or passes the request on. */
async function planner() {
  const front = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const next = body.includes('"tools"') ? toolCalls.shift() : undefined;
    if (!next) {
      const answer = await fetch(model.base + req.url, { method: req.method, headers: { "content-type": "application/json" }, ...(body ? { body } : {}) });
      res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "text/plain" });
      return res.end(await answer.text());
    }
    const chunk = (delta, finish_reason) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "stub", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call_${next.name}`, type: "function", function: { name: next.name, arguments: JSON.stringify(next.input) } }] }, null);
    chunk({}, "tool_calls");
    return res.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) => front.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${front.address().port}`, stop: () => { front.closeAllConnections(); front.close(); } };
}

let front;
before(async () => {
  if (skip) return;
  home = scratch("home");
  model = await modelStub();
  front = await planner();
  server = await openCodeServer(home, front.base);
});
after(async () => {
  await server?.stop();
  front?.stop();
  await cleanup();
});

/** Start the wrapper for a config folder made by `operator`. */
const start = ({ dir, workspace }, config = {}) => startWrapper(WRAPPER, {
  dir,
  env: isolatedEnv(scratch("wrapper-home"), { OPENCODE_SERVER_PASSWORD: OPENCODE_PASSWORD }),
  config: { opencode: { baseUrl: server.base }, ...(workspace ? { workspace } : {}), ...config },
});

const reached = (...texts) => { for (const text of texts) assert.ok(model.has(text), `${text} did not reach the model`); };
const missed = (...texts) => { for (const text of texts) assert.ok(!model.has(text), `${text} reached the model`); };
const send = async (wrapper, text, contextId) => {
  model.clear();
  const answer = await wrapper.send(text, contextId);
  assert.equal(answer.state, "completed", JSON.stringify(answer.result.status));
  return answer;
};
/** How OpenCode marks the text of the wrapper, as it looks inside a JSON request. */
const MARK = '<context key=\\"a2a-workspace\\">';
const changes = (dir) => git(dir, "status", "--porcelain", "--untracked-files=all");

test("the block and the project's own files reach the model, in every message", { skip }, async () => {
  const ws = project();
  const wrapper = await start(operator(ws));
  assert.equal(wrapper.failed, false, wrapper.output);
  const expected = [OURS.instructions, OURS.local, OURS.git, PROJECT.agents, "PROJECT_SKILL_AGENTS", "PROJECT_SKILL_CLAUDE", MARK];
  const { contextId } = await send(wrapper, "first");
  reached(...expected);
  await send(wrapper, "second", contextId);
  reached(...expected, "first");
  assert.equal(changes(ws), "");
  await wrapper.stop();
  assert.equal(changes(ws), "");
});

test("in ask mode the agent loads a configured skill and reads its files without a question", { skip }, async () => {
  const ws = project();
  const wrapper = await start(operator(ws), { interactions: { mode: "ask" } });
  assert.equal(wrapper.failed, false, wrapper.output);
  toolCalls.push(
    { name: "skill", input: { id: "local-skill" } },
    { name: "read", input: { path: path.join(ws, ".agents/skills/local-skill/EXTRA.md") } },
  );
  await send(wrapper, "use the skill");
  assert.equal(toolCalls.length, 0);
  const results = JSON.parse(model.requests.at(-1)).messages.filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content));
  assert.equal(results.length, 2);
  assert.match(results[0], /Body of local-skill/);
  assert.match(results[0], /EXTRA\.md/);
  assert.match(results[1], /extra/);
  await wrapper.stop();
});

test("two agents share a folder: each has its own instructions, and a skill both use is there once", { skip }, async () => {
  // Without an AGENTS.md, OpenCode reads the project's CLAUDE.md.
  const ws = project({ without: ["AGENTS.md"] });
  const one = operator(ws);
  const dir = write(scratch("config"), { "mine/SKILL.md": skillMd("other-skill", "OTHER_SKILL") });
  const two = { dir, workspace: { directory: ws, instructions: { text: "OTHER_INSTRUCTIONS" }, skills: [path.join(one.dir, "skills/local-skill"), "./mine"] } };
  const [a, b] = await Promise.all([start(one), start(two)]);
  assert.equal(a.failed, false, a.output);
  assert.equal(b.failed, false, b.output);
  assert.equal(Object.keys(JSON.parse(readText(ws, ".agents/skills/local-skill/.a2a-wrapper.json")).agents).length, 2);
  await send(a, "hello");
  reached(OURS.instructions, OURS.local, OURS.git, PROJECT.claude);
  missed("OTHER_INSTRUCTIONS");
  await send(b, "hello");
  reached("OTHER_INSTRUCTIONS", "OTHER_SKILL", OURS.local, PROJECT.claude);
  missed(OURS.instructions);
  // One that comes later, when the server already knows the folder.
  const late = write(scratch("config"), { "late/SKILL.md": skillMd("late-skill", "LATE_SKILL") });
  const c = await start({ dir: late, workspace: { directory: ws, skills: ["./late"] } });
  assert.equal(c.failed, false, c.output);
  await send(c, "hello");
  reached("LATE_SKILL");
  missed(MARK);
  assert.equal(changes(ws), "");
  await Promise.all([a.stop(), b.stop(), c.stop()]);
});

test("without the block nothing is added", { skip }, async () => {
  const ws = project();
  const wrapper = await start({ dir: scratch("config") }, { opencode: { baseUrl: server.base, projectDirectory: ws } });
  assert.equal(wrapper.failed, false, wrapper.output);
  await send(wrapper, "hello");
  reached(PROJECT.agents);
  missed(MARK);
  assert.deepEqual(readdirSync(path.join(ws, ".agents/skills")), ["project-agents"]);
  await wrapper.stop();
});

test("a skill that does not exist stops the start", { skip }, async () => {
  const setup = operator(project());
  setup.workspace.skills.push("./skills/nothing-here");
  const wrapper = await start(setup);
  assert.equal(wrapper.failed, true);
  assert.equal(wrapper.code, 1);
  assert.match(wrapper.output, /the skill folder .*nothing-here.* does not exist/);
});

test("a different project skill with the name of a configured one stops the start", { skip }, async () => {
  const file = ".opencode/skills/local-skill/SKILL.md";
  const text = skillMd("local-skill", "the project's own");
  const ws = project({ files: { [file]: text } });
  const wrapper = await start(operator(ws));
  assert.equal(wrapper.failed, true);
  assert.match(wrapper.output, /the project already has a different skill called \\?"local-skill/);
  assert.equal(readText(ws, file), text);
  assert.equal(changes(ws), "");
});

test("the same skill in the project is used from there, under the name OpenCode has for it", { skip }, async () => {
  const setup = operator("");
  const file = (name) => readText(setup.dir, "skills/local-skill", name);
  // OpenCode 2.x names a skill after its folder, not after what its SKILL.md says.
  const ws = project({ files: { ".claude/skills/renamed/SKILL.md": file("SKILL.md"), ".claude/skills/renamed/EXTRA.md": file("EXTRA.md") } });
  const wrapper = await start({ ...setup, workspace: { ...setup.workspace, directory: ws } });
  assert.equal(wrapper.failed, false, wrapper.output);
  await send(wrapper, "hello");
  reached(OURS.local, OURS.git);
  assert.deepEqual(readdirSync(path.join(ws, ".agents/skills")).sort(), ["git-skill", "project-agents"]);
  await wrapper.stop();
});

test("the old memory block goes on with the copy an earlier release made, and brings it up to date", { skip }, async () => {
  const old = ".opencode/skills/local-skill";
  const ws = project({ files: { [`${old}/SKILL.md`]: skillMd("local-skill", "TEXT_FROM_BEFORE") } });
  const { dir } = operator(ws);
  const wrapper = await start({ dir }, { opencode: { baseUrl: server.base, projectDirectory: ws }, memory: { instructions: "./base.md", skills: ["./skills/local-skill"] } });
  assert.equal(wrapper.failed, false, wrapper.output);
  await send(wrapper, "hello");
  reached(OURS.instructions, OURS.local);
  missed("TEXT_FROM_BEFORE");
  assert.equal(readText(ws, old, "EXTRA.md"), "extra\n");
  await wrapper.stop();
});

test("a skill that the server takes from somewhere else stops the start", { skip }, async () => {
  // OpenCode prefers the skills of the user running the server to those in `.agents/skills`.
  write(home, { ".config/opencode/skills/personal-skill/SKILL.md": skillMd("personal-skill", "of the user") });
  const dir = write(scratch("config"), { "personal-skill/SKILL.md": skillMd("personal-skill", "of the operator") });
  const wrapper = await start({ dir, workspace: { directory: project(), skills: ["./personal-skill"] } });
  assert.equal(wrapper.failed, true);
  assert.match(wrapper.output, /personal-skill\\?" was loaded from .*opencode.* instead of/);
});

test("--fetch-skills prints what it fetched, and needs neither OpenCode nor the folder", async () => {
  const { dir, workspace, skillsRepository } = operator("./not-mounted-yet");
  const env = isolatedEnv(scratch("wrapper-home"));
  write(dir, { "config.json": JSON.stringify({ agentCard: { name: "x", description: "x" }, workspace }) });
  const good = await runCommand(WRAPPER, ["--config", path.join(dir, "config.json"), "--fetch-skills"], { env });
  assert.equal(good.code, 0, good.output);
  assert.match(good.output, /local-skill/);
  assert.ok(good.output.includes(git(skillsRepository, "rev-parse", "HEAD")));

  write(dir, { "config.json": JSON.stringify({ agentCard: { name: "x", description: "x" }, workspace: { skills: ["./missing"] } }) });
  const bad = await runCommand(WRAPPER, ["--config", path.join(dir, "config.json"), "--fetch-skills"], { env });
  assert.equal(bad.code, 1);
  assert.match(bad.output, /missing.* does not exist/);
});
