#!/usr/bin/env node
/**
 * Try a2a-acp in under a minute, with no account and no coding agent installed.
 *
 *   node examples/acp/try-it/demo.mjs            # asks you to allow or reject
 *   node examples/acp/try-it/demo.mjs --allow    # answers "allow" for you
 *   node examples/acp/try-it/demo.mjs --reject   # answers "reject" for you
 *
 * It installs a2a-acp from npm into a temporary folder, serves the ACP agent in agent.mjs over A2A, sends it a task,
 * shows the permission request an A2A client receives, and replies to it. Everything is deleted at the end.
 */
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "a2a-acp-demo-")));
const workspace = join(dir, "workspace");
mkdirSync(workspace);
let server;

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function send(url, message) {
  const response = await fetch(`${url}/a2a/jsonrpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", role: "user", messageId: crypto.randomUUID(), ...message } } }),
  });
  const body = await response.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

async function choose(options) {
  if (process.argv.includes("--allow")) return options.find((o) => o.kind === "allow_once");
  if (process.argv.includes("--reject")) return options.find((o) => o.kind === "reject_once");
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question("\nAllow this? [y/N] ");
  input.close();
  return options.find((o) => o.kind === (/^y/i.test(answer.trim()) ? "allow_once" : "reject_once"));
}

try {
  console.log("1. Installing a2a-acp from npm...");
  writeFileSync(join(dir, "package.json"), "{}");
  execSync("npm install --no-audit --no-fund --loglevel=error a2a-acp", { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const config = {
    agentCard: { name: "Demo agent", description: "A tiny ACP agent served over A2A" },
    server: { port },
    acp: { command: process.execPath, args: [fileURLToPath(new URL("./agent.mjs", import.meta.url))], workingDirectory: workspace },
  };
  writeFileSync(join(dir, "agent.json"), JSON.stringify(config, null, 2));

  console.log(`2. Starting it as an A2A agent on ${url}`);
  server = spawn(process.execPath, [join(dir, "node_modules", "a2a-acp", "dist", "cli.js"), "--agent-json", join(dir, "agent.json")], { stdio: ["ignore", "ignore", "inherit"] });
  for (let attempt = 0; ; attempt++) {
    if (await fetch(`${url}/health`).then((r) => r.ok, () => false)) break;
    if (attempt > 50 || server.exitCode !== null) throw new Error("a2a-acp did not start.");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  console.log('3. Sending a task: "Create hello.txt"');
  let task = await send(url, { parts: [{ kind: "text", text: "Create hello.txt" }] });
  if (task.status.state !== "input-required") throw new Error(`Expected a permission request, got ${task.status.state}.`);

  const request = task.status.message.parts.find((part) => part.kind === "data").data;
  console.log(`\n4. The task is now "input-required". This is what the A2A client is asked:\n`);
  const text = task.status.message.parts.find((part) => part.kind === "text").text;
  console.log(text.replace(/^/gm, "   | "));
  console.log(`\n   hello.txt exists yet? ${existsSync(join(workspace, "hello.txt")) ? "yes" : "no"}`);

  const option = await choose(request.interaction.options);
  console.log(`\n5. Replying on the same task with "${option.label}"`);
  task = await send(url, {
    taskId: task.id,
    contextId: task.contextId,
    parts: [{ kind: "data", data: { interactionId: request.interactionId, optionId: option.id } }],
  });

  const answer = (task.artifacts ?? []).filter((a) => a.name === "response").flatMap((a) => a.parts).map((p) => p.text ?? "").join("");
  console.log(`\n6. Task ${task.status.state}. The agent said:\n`);
  console.log(answer.replace(/^/gm, "   | "));
  console.log(`\n   hello.txt exists now? ${existsSync(join(workspace, "hello.txt")) ? "yes" : "no"}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
