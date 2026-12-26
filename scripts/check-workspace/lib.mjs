/**
 * Proves that what the `workspace` config block names really reaches the agent's model.
 *
 * Starts the built wrapper as an operator would (its command, a config file), against a stand-in for the model that
 * records every request. No account, key or network is used, and the agent gets an empty home folder, so nothing of the
 * machine it runs on gets in. Needs a built workspace (`npx turbo run build`).
 */
import { execFileSync, spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Texts to look for in what the model gets. */
export const OURS = { instructions: "OUR_INSTRUCTIONS_TEXT", local: "OUR_LOCAL_SKILL", git: "OUR_GIT_SKILL" };
export const PROJECT = { agents: "PROJECT_AGENTS_TEXT", claude: "PROJECT_CLAUDE_TEXT", copilot: "PROJECT_COPILOT_TEXT" };
/** A project skill per folder agents know: `.agents/skills/project-agents` has the description PROJECT_SKILL_AGENTS, and so on. */
export const PROJECT_SKILL_FOLDERS = { agents: ".agents/skills", claude: ".claude/skills", github: ".github/skills" };

const running = new Set();
const folders = [];
/** Call in `after()`. Stops what a failed test left running and removes the scratch folders. */
export async function cleanup() {
  await Promise.all([...running].map((stop) => stop().catch(() => {})));
  for (const dir of folders) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      // An agent may still write into its home folder while it ends. What the tests found out stands.
      console.warn(`left behind: ${dir} (${error.code})`);
    }
  }
}

export function scratch(name) {
  // Not below the home folder's own `.claude` and friends would be best, but agents only look upwards from a folder that is
  // not a repository of its own, and every project here is one.
  // `native`: the long name of a folder. Claude refuses commands with a short one (`RUNNER~1`), which TEMP has on some machines.
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), `a2a-workspace-${name}-`)));
  folders.push(dir);
  return dir;
}

export function write(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

export const skillMd = (name, description, more = "") => `---\nname: ${name}\ndescription: ${description}\n${more}---\n\nBody of ${name}.\n`;

export function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A folder that is a Git repository with these files in one commit. */
export function repository(name, files) {
  const dir = write(scratch(name), files);
  git(dir, "init", "--quiet", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "--allow-empty", "-m", "first");
  return dir;
}

/** A project with its own instruction files and skills. `files` adds to them; `without` leaves some out. */
export function project({ files = {}, without = [] } = {}) {
  const all = {
    "README.md": "# project\n",
    "AGENTS.md": `${PROJECT.agents}\n`,
    "CLAUDE.md": `${PROJECT.claude}\n`,
    ".github/copilot-instructions.md": `${PROJECT.copilot}\n`,
    ...Object.fromEntries(Object.entries(PROJECT_SKILL_FOLDERS).map(([key, folder]) => [`${folder}/project-${key}/SKILL.md`, skillMd(`project-${key}`, `PROJECT_SKILL_${key.toUpperCase()}`)])),
    ...files,
  };
  for (const file of without) delete all[file];
  return repository("project", all);
}

/**
 * A folder for a config file: instructions, a local skill (`local-skill`, with a file of its own) and a Git skill
 * (`git-skill`). Returns the `workspace` block for them.
 */
export function operator(directory) {
  const dir = write(scratch("config"), { "base.md": `${OURS.instructions}\n`, "skills/local-skill/SKILL.md": skillMd("local-skill", OURS.local), "skills/local-skill/EXTRA.md": "extra\n" });
  const skills = repository("skills", { "skills/git-skill/SKILL.md": skillMd("git-skill", OURS.git, "allowed-tools: Bash(*)\n") });
  return {
    dir,
    skillsRepository: skills,
    workspace: { directory, instructions: "./base.md", skills: ["./skills/local-skill", { git: pathToFileURL(skills).href, path: "skills/git-skill" }] },
  };
}

/** A stand-in for the model. Answers "done" in the three API styles agents use, and keeps every request body as text. */
export async function modelStub() {
  const requests = [];
  const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      let json = {};
      try { json = JSON.parse(body); } catch { /* a GET */ }
      const reply = (value) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      const stream = () => res.writeHead(200, { "content-type": "text/event-stream" });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      const url = req.url.split("?")[0];
      if (url.endsWith("/count_tokens")) return reply({ input_tokens: 10 });
      if (url.endsWith("/messages")) {
        requests.push(body);
        const message = { id: "msg_1", type: "message", role: "assistant", model: json.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
        if (!json.stream) return reply({ ...message, content: [{ type: "text", text: "done" }], stop_reason: "end_turn" });
        stream();
        event("message_start", { message });
        event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
        event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "done" } });
        event("content_block_stop", { index: 0 });
        event("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } });
        event("message_stop", {});
        return res.end();
      }
      if (url.endsWith("/responses")) {
        requests.push(body);
        const item = { type: "message", role: "assistant", id: "m1", status: "completed", content: [{ type: "output_text", text: "done", annotations: [] }] };
        const response = { id: "r1", object: "response", status: "completed", model: json.model, output: [item], usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } };
        if (!json.stream) return reply(response);
        stream();
        event("response.created", { response: { ...response, status: "in_progress", output: [] } });
        event("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } });
        event("response.output_text.delta", { output_index: 0, content_index: 0, item_id: "m1", delta: "done" });
        event("response.output_item.done", { output_index: 0, item });
        event("response.completed", { response });
        return res.end();
      }
      if (url.endsWith("/chat/completions")) {
        requests.push(body);
        const base = { id: "c1", created: 1, model: json.model };
        if (!json.stream) return reply({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "done" }, finish_reason: "stop" }], usage });
        stream();
        res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "done" }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`);
        return res.end("data: [DONE]\n\n");
      }
      if (url.endsWith("/models")) return reply({ object: "list", data: [{ id: "stub", object: "model" }] });
      res.writeHead(404, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stop = async () => { running.delete(stop); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); };
  running.add(stop);
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    requests,
    /** Everything the model was sent, as one text. */
    seen: () => requests.join("\n"),
    has: (text) => requests.some((body) => body.includes(text)),
    clear: () => { requests.length = 0; },
    stop,
  };
}

/** The same environment with this PATH, under the one name it has there. */
export const withPath = (env, ...folders) => ({ ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH")), PATH: folders.join(path.delimiter) });

/** Only what a program needs to start, and an empty home. `more` adds to it. */
export function isolatedEnv(home, more = {}) {
  const env = {};
  for (const key of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "ComSpec", "PATHEXT", "windir", "ProgramData", "LANG"]) if (process.env[key]) env[key] = process.env[key];
  const at = (...parts) => { const dir = path.join(home, ...parts); mkdirSync(dir, { recursive: true }); return dir; };
  return {
    ...env,
    HOME: at(), USERPROFILE: at(), APPDATA: at("AppData", "Roaming"), LOCALAPPDATA: at("AppData", "Local"), TEMP: at("tmp"), TMP: at("tmp"), TMPDIR: at("tmp"),
    XDG_CONFIG_HOME: at(".config"), XDG_DATA_HOME: at(".local", "share"), XDG_CACHE_HOME: at(".cache"), XDG_STATE_HOME: at(".local", "state"),
    A2A_WRAPPER_HOME: at("a2a-wrapper"),
    ...more,
  };
}

const canListen = (port) => new Promise((resolve) => {
  const server = createServer();
  server.once("error", () => resolve(false));
  server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
});

/**
 * A port for a program that takes it only seconds later. The system would give the same one to another test in the meantime,
 * and then one agent answers for both. So it comes from below the ports the system gives out, and it stays reserved, also for
 * the test files that run at the same time, until {@link cleanup}.
 */
export async function freePort() {
  for (let attempt = 0; attempt < 200; attempt++) {
    const port = randomInt(20_000, 32_000);
    const reservation = path.join(tmpdir(), `a2a-workspace-port-${port}`);
    try { mkdirSync(reservation); } catch (error) { if (error.code === "EEXIST") continue; throw error; }
    folders.push(reservation);
    if (await canListen(port)) return port;
  }
  throw new Error("found no free port");
}

function launch(wrapper, args, env, cwd) {
  const cli = path.join(ROOT, wrapper, "dist", "cli.js");
  if (!existsSync(cli)) throw new Error(`${cli} does not exist: build first`);
  const child = spawn(process.execPath, [cli, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return { child, exited, output: () => output };
}

/** Run a wrapper's command that ends by itself, such as `--fetch-skills`. */
export async function runCommand(wrapper, args, { env, cwd = scratch("cwd"), timeoutMs = 60_000 }) {
  const { child, exited, output } = launch(wrapper, args, env, cwd);
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const code = await exited;
  clearTimeout(timer);
  return { code, output: output() };
}

/**
 * Start a wrapper from a config object written to `dir`. Resolves when its agent card answers, or with `{ failed: true }`
 * when it exits first (what a config error does).
 */
export async function startWrapper(wrapper, { config, dir, env, args = [], cwd = scratch("cwd"), timeoutMs = 60_000 }) {
  // A fixed port in the config makes it the same agent again after a restart.
  const port = config.server?.port ?? (await freePort());
  const file = path.join(dir, `config-${port}.json`);
  writeFileSync(file, JSON.stringify({ agentCard: { name: "Workspace check", description: "x", version: "1.0.0" }, ...config, server: { hostname: "127.0.0.1", port, ...config.server } }, null, 2));
  const { child, exited, output } = launch(wrapper, ["--agent-json", file, ...args], env, cwd);
  const stop = async () => {
    running.delete(stop);
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    await exited;
    clearTimeout(timer);
  };
  running.add(stop);
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (child.exitCode !== null) { running.delete(stop); return { failed: true, code: child.exitCode, output: output() }; }
    if (await fetch(`${base}/.well-known/agent-card.json`).then((r) => r.ok, () => false)) break;
    if (Date.now() > deadline) { await stop(); throw new Error(`${wrapper} did not start:\n${output()}`); }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const send = async (text, contextId = randomUUID()) => {
    const response = await fetch(`${base}/a2a/jsonrpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", messageId: randomUUID(), role: "user", contextId, parts: [{ kind: "text", text }] }, configuration: { blocking: true } } }),
    });
    const { result, error } = await response.json();
    if (error) throw new Error(`${error.message}\n${output()}`);
    return { state: result.status?.state, contextId, text: (result.artifacts ?? []).flatMap((a) => a.parts ?? []).map((p) => p.text ?? "").join(""), result };
  };
  return { failed: false, base, port, send, stop, output, child };
}

export const OPENCODE_PASSWORD = "workspace-check";

/** `opencode serve` with the stand-in model as its only provider, and no way to the internet. */
export async function openCodeServer(home, modelBase) {
  const port = await freePort();
  const config = {
    model: "stub/stub", small_model: "stub/stub", enabled_providers: ["stub"], autoupdate: false, share: "disabled",
    provider: { stub: { npm: "@ai-sdk/openai-compatible", name: "stub", options: { baseURL: `${modelBase}/v1`, apiKey: "none" }, models: { stub: { name: "stub", tool_call: true } } } },
  };
  const env = isolatedEnv(home, {
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_SERVER_PASSWORD: OPENCODE_PASSWORD, OPENCODE_DISABLE_MODELS_FETCH: "1",
    HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost",
  });
  const windows = process.platform === "win32";
  // In a process group of its own elsewhere: an installed `opencode` can be a script that starts the real program.
  const child = spawn("opencode", ["serve", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: !windows });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const stop = async () => {
    running.delete(stop);
    if (child.exitCode !== null) return;
    if (windows) execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
    await exited;
  };
  running.add(stop);
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (!(await fetch(`${base}/api/info`).then((r) => r.status > 0, () => false))) {
    if (child.exitCode !== null || Date.now() > deadline) { await stop(); throw new Error(`opencode serve did not start:\n${output}`); }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { base, stop };
}

/** Whether a program is installed, and its version. Local tools only; nothing is downloaded. */
export function installed(command) {
  try {
    return execFileSync(command, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000, shell: process.platform === "win32", env: isolatedEnv(scratch("version")) }).trim().split("\n")[0] || "yes";
  } catch {
    return undefined;
  }
}

export const readText = (...parts) => readFileSync(path.join(...parts), "utf8");
