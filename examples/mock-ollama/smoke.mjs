#!/usr/bin/env node
/**
 * Generic mock-ollama cookout — no OTel / Phoenix required.
 *
 * Starts the stub, boots a2a-copilot + a2a-claude against it, and for each one fetches the agent
 * card, sends a blocking task (message/send) and a streamed task (message/stream). It fails unless
 * every task completes with the stub's reply text and the stub saw the LLM traffic.
 *
 *   node examples/mock-ollama/smoke.mjs
 *   node examples/mock-ollama/smoke.mjs --also "node scripts/interop/js-client.mjs"
 *
 * Each --also command is run once per agent while that agent is up, with the agent's base URL added
 * as the last argument, and must exit with 0. scripts/interop uses this to run other A2A clients.
 *
 * CI runs this on Linux, macOS and Windows (job "e2e-os" in .github/workflows/compat.yml).
 *
 * Reuse this pattern for any feature you want to exercise with real CLIs
 * without cloud credentials.
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkAgent, DEFAULT_REPLY } from "./check-agent.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "../..");

const MOCK_PORT = Number(process.env.MOCK_OLLAMA_PORT || 19134);
const COPILOT_PORT = Number(process.env.MOCK_SMOKE_COPILOT_PORT || 3101);
const CLAUDE_PORT = Number(process.env.MOCK_SMOKE_CLAUDE_PORT || 3102);
const MODEL = process.env.MOCK_OLLAMA_MODEL || "mock-ollama";
// One scratch directory per run, in the OS temp directory (a fixed /tmp path does not exist on Windows).
const scratch = mkdtempSync(join(tmpdir(), "a2a-mock-ollama-"));

const alsoCommands = process.argv.flatMap((arg, i, all) => (arg === "--also" && all[i + 1] ? [all[i + 1]] : []));

const children = [];
const agentChildren = [];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function spawnLogged(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
  const label = opts.label || cmd;
  child.stdout.on("data", (d) => process.stdout.write(`[${label}] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[${label}] ${d}`));
  children.push(child);
  if (opts.agent) agentChildren.push(child);
  return child;
}

async function waitHttp(url, { timeoutMs = 30_000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 500) return;
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${url}`);
}

async function killAgentsAndWait(timeoutMs = 15_000) {
  await Promise.all(
    agentChildren.map(
      (c) =>
        new Promise((resolve) => {
          if (c.exitCode !== null || c.signalCode) {
            resolve(undefined);
            return;
          }
          const timer = setTimeout(() => {
            try {
              c.kill("SIGKILL");
            } catch {
              /* ignore */
            }
            resolve(undefined);
          }, timeoutMs);
          c.once("exit", () => {
            clearTimeout(timer);
            resolve(undefined);
          });
          try {
            c.kill("SIGTERM");
          } catch {
            clearTimeout(timer);
            resolve(undefined);
          }
        }),
    ),
  );
  agentChildren.length = 0;
}

function writePatchedConfig(agentFile, port, mockBase) {
  const src = JSON.parse(readFileSync(join(__dirname, "agents", agentFile), "utf8"));
  src.server.port = port;
  if (src.copilot?.provider) {
    src.copilot.provider.baseUrl = `${mockBase}/v1`;
    src.copilot.model = MODEL;
    src.copilot.workspaceDirectory = join(scratch, "copilot-ws");
    mkdirSync(src.copilot.workspaceDirectory, { recursive: true });
  }
  if (src.claude) {
    src.claude.model = MODEL;
    src.claude.workingDirectory = join(scratch, "claude-ws");
    mkdirSync(src.claude.workingDirectory, { recursive: true });
  }
  const out = join(scratch, agentFile);
  writeFileSync(out, JSON.stringify(src, null, 2));
  return out;
}

/** Card, blocking task and streamed task against one agent. Returns the error, or null when all passed. */
async function runCheck(label, port) {
  console.log(`Checking ${label} over A2A…`);
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await checkAgent(baseUrl);
    for (const command of alsoCommands) {
      console.log(`Running against ${label}: ${command}`);
      const code = await new Promise((resolve) => {
        const child = spawn(`${command} ${baseUrl}`, { shell: true, stdio: "inherit", cwd: root });
        child.once("error", () => resolve(1));
        child.once("exit", (exitCode) => resolve(exitCode ?? 1));
      });
      if (code !== 0) throw new Error(`"${command}" exited with ${code}`);
    }
    return null;
  } catch (err) {
    return err;
  }
}

function cleanup() {
  for (const c of children) {
    try {
      c.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* a child may still hold a file on Windows: the OS temp directory is cleaned up later */
  }
}

process.on("exit", cleanup);
process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});

async function main() {
  const mockBase = `http://127.0.0.1:${MOCK_PORT}`;
  console.log("Starting mock-ollama on", MOCK_PORT);
  spawnLogged(process.execPath, [join(__dirname, "server.mjs")], {
    label: "mock-ollama",
    env: {
      ...process.env,
      MOCK_OLLAMA_PORT: String(MOCK_PORT),
      MOCK_OLLAMA_MODEL: MODEL,
      MOCK_OLLAMA_REPLY: DEFAULT_REPLY,
    },
  });
  await waitHttp(`${mockBase}/health`);

  const copilotCfg = writePatchedConfig("copilot.json", COPILOT_PORT, mockBase);
  const claudeCfg = writePatchedConfig("claude.json", CLAUDE_PORT, mockBase);

  console.log("Starting a2a-copilot…");
  spawnLogged(process.execPath, [join(root, "a2a-copilot/dist/cli.js"), "--config", copilotCfg], {
    label: "a2a-copilot",
    agent: true,
    env: {
      ...process.env,
      COPILOT_PROVIDER_BASE_URL: `${mockBase}/v1`,
      COPILOT_PROVIDER_API_KEY: "ollama",
      COPILOT_PROVIDER_WIRE_API: "responses",
      COPILOT_MODEL: MODEL,
      COPILOT_ALLOW_ALL: "1",
    },
    cwd: root,
  });
  await waitHttp(`http://127.0.0.1:${COPILOT_PORT}/health`, { timeoutMs: 60_000 });

  const results = {};
  results.copilot = await runCheck("a2a-copilot", COPILOT_PORT);
  await sleep(500);
  await killAgentsAndWait();

  console.log("Starting a2a-claude…");
  spawnLogged(process.execPath, [join(root, "a2a-claude/dist/cli.js"), "--config", claudeCfg], {
    label: "a2a-claude",
    agent: true,
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: mockBase,
      ANTHROPIC_API_KEY: "ollama",
      ANTHROPIC_AUTH_TOKEN: "ollama",
      WORKSPACE_DIR: join(scratch, "claude-ws"),
      CLAUDE_MODEL: MODEL,
    },
    cwd: root,
  });
  await waitHttp(`http://127.0.0.1:${CLAUDE_PORT}/health`, { timeoutMs: 60_000 });

  results.claude = await runCheck("a2a-claude", CLAUDE_PORT);
  await sleep(500);
  await killAgentsAndWait();

  const mockReqs = await fetch(`${mockBase}/__mock__/requests`).then((r) => r.json());
  const paths = mockReqs.requests?.map((r) => `${r.method} ${r.path}`) ?? [];
  console.log("\nMock Ollama request paths:", paths);

  const sawCopilot = paths.some((p) => p.includes("/v1/responses") || p.includes("/chat/completions"));
  const sawClaude = paths.some((p) => p.includes("/v1/messages"));
  let failed = false;
  for (const [name, error] of Object.entries(results)) {
    if (error) {
      console.error(`\nFAILED: a2a-${name}: ${error.message}`);
      if (error.detail !== undefined) console.error(JSON.stringify(error.detail, null, 2).slice(0, 4000));
      failed = true;
    }
  }
  if (!sawCopilot || !sawClaude) {
    console.error("\nFAILED: expected mock LLM traffic for both Copilot and Claude");
    failed = true;
  }
  if (failed) process.exitCode = 2;
  else {
    console.log(
      `\nOK — ${process.platform}/${process.arch}, Node ${process.version}: a2a-copilot and a2a-claude each served the agent card, ` +
        "completed a blocking task and completed a streamed task against mock-ollama" +
        (alsoCommands.length ? `, and passed: ${alsoCommands.join("; ")}` : ""),
    );
  }

  cleanup();
  await sleep(400);
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
