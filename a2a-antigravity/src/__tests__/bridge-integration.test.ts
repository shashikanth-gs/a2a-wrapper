/**
 * The whole path with a REAL bridge subprocess: provider, `BridgeClient`, the JSONL protocol, `bridge.py` and the real SDK
 * request handler. Only the `google-antigravity` SDK is fake (`helpers/fake-sdk`, put on PYTHONPATH), so no key, network or
 * model is needed. Skipped when there is no Python 3.10+ on the PATH.
 */

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { InMemoryRunStore, createProviderTestServer, summarizeEvent, summarizeTask, type RunStore } from "@a2a-wrapper/core";
import { AntigravityProvider } from "../antigravity/provider.js";
import { resolveBridgePath } from "../antigravity/backend-paths.js";
import { registryOptionsOf } from "../server/index.js";
import { responses, states, streamText, taskIdOf, terminals, until, useWorkspace } from "./helpers/harness.js";

const python = ["python3", "python"].find(
  (cmd) => spawnSync(cmd, ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"]).status === 0,
);
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

describe.skipIf(!python)("real bridge subprocess, fake SDK", { timeout: 30_000 }, () => {
  const ctx = useWorkspace();
  const saved = { ...process.env };
  const providers: AntigravityProvider[] = [];
  let log = "";
  let dir = "";

  beforeAll(() => {
    process.env["PYTHONPATH"] = here("./helpers/fake-sdk");
    process.env["A2A_ANTIGRAVITY_EXPLICIT_PYTHON"] = "1";
    process.env["PYTHONDONTWRITEBYTECODE"] = "1";
  });
  afterAll(() => {
    process.env = saved;
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "a2a-ag-int-"));
    log = join(dir, "sdk.log");
    process.env["FAKE_SDK_LOG"] = log;
    ctx.config.antigravity.pythonPath = python!;
  });
  afterEach(async () => {
    await Promise.all(providers.splice(0).map((p) => p.shutdown()));
    rmSync(dir, { recursive: true, force: true });
  });

  const sdkLog = (): string[] => {
    try {
      return readFileSync(log, "utf-8").split(/\r?\n/).filter(Boolean);
    } catch {
      return [];
    }
  };

  function serve(runStore?: RunStore) {
    const provider = new AntigravityProvider(ctx.config);
    providers.push(provider);
    return { provider, server: createProviderTestServer(provider, { registry: registryOptionsOf(ctx.config, runStore) }) };
  }

  const answer = async (server: ReturnType<typeof serve>["server"], message: string, contextId: string): Promise<string> => {
    const task = summarizeTask(await server.send({ text: message, contextId }));
    expect(task.state).toBe("completed");
    return task.artifacts.find((a) => a.name === "response")!.text;
  };

  it("runs a turn, streams its chunks, reports its usage and binds the conversation", async () => {
    ctx.config.features.streamArtifactChunks = true;
    const store = new InMemoryRunStore();
    const { server } = serve(store);
    const { summary } = await streamText(server, "echo hello", "ctx-1");
    expect(terminals(summary)).toEqual(["completed"]);
    expect(responses(summary).map((r) => r.parts[0].text)).toEqual(["turn 1: ", "echo hello", "turn 1: echo hello"]);
    const completed = summary.find((e) => e.k === "status" && e.state === "completed") as any;
    expect(completed.usage).toMatchObject({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 4, reasoningTokens: 1 });
    await server.registry.drain();
    expect((await store.getBinding("ctx-1"))?.session.ref).toMatch(/^[0-9a-f]{32}$/);
  });

  it("keeps the conversation across messages of a context on one SDK agent", async () => {
    const { server } = serve();
    expect(await answer(server, "echo a", "ctx-1")).toBe("turn 1: echo a");
    expect(await answer(server, "echo b", "ctx-1")).toBe("turn 2: echo b");
    expect(await answer(server, "echo c", "ctx-2")).toBe("turn 1: echo c");
    expect(sdkLog().filter((l) => l === "open")).toHaveLength(2);
  });

  it("carries thoughts and sanitized tool calls", async () => {
    ctx.config.events = { enabled: true, transport: "a2a" } as typeof ctx.config.events;
    const { server } = serve();
    const { summary } = await streamText(server, "think", "ctx-1");
    const dump = JSON.stringify(summary);
    expect(dump).toContain("pondering");
    expect(dump).toContain("view_file");
    expect(dump).not.toContain("sk-live");
  });

  it("cancel sends the SDK's halt request, publishes one canceled and the conversation goes on", async () => {
    const { server } = serve();
    expect(await answer(server, "echo first", "ctx-c")).toBe("turn 1: echo first");
    const live = server.startStream({ text: "slow", contextId: "ctx-c" });
    await until(() => live.events.some((e: any) => e.payload?.$case === "artifactUpdate") || sdkLog().length > 0);
    await new Promise((r) => setTimeout(r, 200));

    const canceled = await server.cancel(taskIdOf(live.events));
    const got = await live.done;

    expect(summarizeTask(canceled).state).toBe("canceled");
    expect(terminals(got.events.map(summarizeEvent))).toEqual(["canceled"]);
    await until(() => sdkLog().includes("halt slow"));
    expect(await answer(server, "echo again", "ctx-c")).toBe("turn 2: echo again");
  });

  it("a cancel while chat() is still sending halts the conversation", async () => {
    const { server } = serve();
    const live = server.startStream({ text: "slowsend", contextId: "ctx-s" });
    await until(() => sdkLog().includes("sending"));
    await server.cancel(taskIdOf(live.events));
    await live.done;
    await until(() => sdkLog().includes("conversation-halt"));
  });

  it("resumes the conversation by id after a restart (saveDir + persistent store)", async () => {
    ctx.config.antigravity.saveDir = dir;
    const store = new InMemoryRunStore();
    const first = serve(store);
    expect(await answer(first.server, "echo one", "ctx-r")).toBe("turn 1: echo one");
    await first.server.registry.drain();
    const ref = (await store.getBinding("ctx-r"))!.session.ref;
    await first.provider.shutdown();

    const second = serve(store);
    expect(await answer(second.server, "echo two", "ctx-r")).toBe("turn 2: echo two");
    expect(sdkLog()).toContain(`resume ${ref} mode=resume`);
    expect(await second.provider.probeSession({ ref })).toBe("alive");
  });

  it("starts a fresh conversation when the SDK cannot resume the bound one (no saveDir)", async () => {
    const store = new InMemoryRunStore();
    const first = serve(store);
    await answer(first.server, "echo one", "ctx-n");
    await first.server.registry.drain();
    const ref = (await store.getBinding("ctx-n"))!.session.ref;
    await first.provider.shutdown();

    const second = serve(store);
    expect(await answer(second.server, "echo two", "ctx-n")).toBe("turn 1: echo two");
    await second.server.registry.drain();
    expect((await store.getBinding("ctx-n"))!.session.ref).not.toBe(ref);
  });

  it("a bridge process that dies fails the turn; the next one starts a new process and resumes", async () => {
    ctx.config.antigravity.saveDir = dir;
    const { server } = serve();
    await answer(server, "echo one", "ctx-x");
    const dead = summarizeTask(await server.send({ text: "die", contextId: "ctx-x" }));
    expect(dead.state).toBe("failed");
    expect(dead.text).toContain("Antigravity bridge exited (3");

    expect(await answer(server, "echo two", "ctx-x")).toBe("turn 2: echo two");
  });

  it("an SDK that prints to stdout does not corrupt the protocol", async () => {
    const { server } = serve();
    expect(await answer(server, "noise", "ctx-1")).toBe("turn 1: noise");
  });

  it("an auth error fails the task with code auth and never echoes the configured key", async () => {
    ctx.config.antigravity.provider = { authMode: "apiKey", apiKey: "SENTINEL-KEY-123" };
    const { server } = serve();
    const { events, summary } = await streamText(server, "auth", "ctx-a");
    expect(states(summary)).toContain("failed");
    expect(JSON.stringify(events)).toContain("API key not valid");
    expect(JSON.stringify(events)).toContain('"code":"auth"');
    expect(JSON.stringify(events)).not.toContain("SENTINEL-KEY-123");
  });

  it("skips stdout lines that are not protocol (damaged, foreign, for no run)", async () => {
    ctx.config.antigravity.bridgePath = here("./helpers/noisy_bridge.py");
    const { server } = serve();
    expect(await answer(server, "anything", "ctx-1")).toBe("survived");
  });

  it("a cancel read right behind its run still ends the run with `canceled`", async () => {
    const proc = spawn(python!, [resolveBridgePath()], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
    const lines: any[] = [];
    createInterface({ input: proc.stdout }).on("line", (l) => lines.push(JSON.parse(l)));
    const request = (id: string, command: string, extra: object = {}) => `${JSON.stringify({ protocolVersion: 2, id, command, ...extra })}
`;
    try {
      proc.stdin.write(request("o", "open_session", { sessionId: "s", config: {} }));
      await until(() => lines.some((l) => l.requestId === "o"), 10_000);
      proc.stdin.write(request("r", "run", { taskId: "t", sessionId: "s", prompt: "slow" }) + request("c", "cancel", { taskId: "t" }));
      await until(() => lines.some((l) => l.kind === "canceled" && l.taskId === "t"), 10_000);
    } finally {
      proc.stdin.end();
    }
    await new Promise((r) => proc.once("close", r));
  });

  it("writes to file descriptor 1 (native code, child processes) go to stderr, not into the protocol", async () => {
    const proc = spawn(python!, [resolveBridgePath()], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
    const lines: string[] = [];
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    createInterface({ input: proc.stdout }).on("line", (l) => lines.push(l));
    const request = (id: string, command: string, extra: object = {}) => `${JSON.stringify({ protocolVersion: 2, id, command, ...extra })}\n`;
    try {
      proc.stdin.write(request("o", "open_session", { sessionId: "s", config: {} }));
      await until(() => lines.some((l) => l.includes('"requestId":"o"')), 10_000);
      proc.stdin.write(request("r", "run", { taskId: "t", sessionId: "s", prompt: "native" }));
      await until(() => lines.some((l) => l.includes('"completed"')), 15_000);
    } finally {
      proc.stdin.end();
    }
    await new Promise((r) => proc.once("close", r));
    expect(lines.filter((l) => l.includes("junk"))).toEqual([]);
    for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
    expect(stderr).toContain("native-junk");
    expect(stderr).toContain("child-junk");
  });

  it("bridge.py answers malformed input and a wrong protocol version, and keeps serving", async () => {
    const proc = spawn(python!, [resolveBridgePath()], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
    const lines: any[] = [];
    createInterface({ input: proc.stdout }).on("line", (l) => lines.push(JSON.parse(l)));
    const send = (line: string) => proc.stdin.write(`${line}\n`);
    try {
      send("not json");
      send("");
      send("[1,2]");
      send(JSON.stringify({ protocolVersion: 1, id: "old", command: "initialize", config: {} }));
      send(JSON.stringify({ protocolVersion: 2, id: "bad", command: "run" })); // no taskId
      send(JSON.stringify({ protocolVersion: 2, id: "x", command: "nope" }));
      send(JSON.stringify({ protocolVersion: 2, id: "c", command: "cancel", taskId: "unknown" }));
      send(JSON.stringify({ protocolVersion: 2, id: "ok", command: "initialize", config: {} }));
      await until(() => lines.some((l) => l.requestId === "ok"), 10_000);
    } finally {
      proc.stdin.end();
    }
    const by = (id: string) => lines.find((l) => l.requestId === id);
    expect(lines.filter((l) => l.kind === "failed")).toHaveLength(2);
    expect(by("old")).toMatchObject({ ok: false, code: "BRIDGE_PROTOCOL_ERROR" });
    expect(by("bad")).toMatchObject({ ok: false });
    expect(by("x")).toMatchObject({ ok: false, code: "BRIDGE_PROTOCOL_ERROR" });
    expect(by("c")).toMatchObject({ ok: true });
    expect(by("ok")).toMatchObject({ ok: true });
    await new Promise((r) => proc.once("close", r));
  });
});
