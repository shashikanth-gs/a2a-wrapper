import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createProviderTestServer, stateName } from "@a2a-wrapper/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AcpProvider } from "../provider.js";
import { AcpProcess } from "../connection.js";
import type { AcpAgentConfig } from "../config.js";

const fixture = fileURLToPath(new URL("./fixtures/agent.mjs", import.meta.url));
let cwd: string;
let provider: AcpProvider | undefined;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "acp-provider-test-")); });
afterEach(async () => {
  vi.restoreAllMocks();
  await provider?.shutdown();
  provider = undefined;
  await rm(cwd, { recursive: true, force: true, maxRetries: 10 });
});

function start(mode = "default", options: Partial<AcpAgentConfig> = {}, abortTimeoutMs = 2_500) {
  provider = new AcpProvider({
    agentCard: { name: "ACP fixture", description: "Test agent" },
    server: {},
    acp: { command: process.execPath, args: [fixture, mode, join(cwd, "pid")], workingDirectory: cwd },
    ...options,
  });
  return createProviderTestServer(provider, { registry: { interactionPolicy: { mode: "ask" }, abortTimeoutMs } });
}

function text(task: any): string {
  return task.artifacts?.filter((a: any) => a.name === "response")
    .flatMap((a: any) => a.parts.map((p: any) => p.content.value)).join("") ?? "";
}

it("streams text once, keeps context across tasks and isolates other contexts", async () => {
  const server = start();
  const stream = await server.stream({ text: "two chunks" });
  expect(stream.error).toBeUndefined();
  const id = stream.events.find((e) => e.payload.$case === "task").payload.value.id;
  expect(text(await server.getTask(id))).toBe("two chunks!");
  const [first, second] = await Promise.all([
    server.send({ contextId: "first", text: "remember cedar" }),
    server.send({ contextId: "second", text: "remember pine" }),
  ]);
  expect(first.id).not.toBe(second.id);
  expect(text(await server.send({ contextId: "first", text: "recall" }))).toBe("cedar");
  expect(text(await server.send({ contextId: "second", text: "recall" }))).toBe("pine");
});

it("classifies session authentication failures without starting the prompt", async () => {
  const task = await start("auth").send({ text: "who" });
  expect(stateName(task.status.state)).toBe("failed");
  expect(task.metadata?.code).toBe("auth");
  expect(task.status.message.parts[0].content.value).toContain("requires sign-in");
  expect(text(task)).toBe("");
});

it("rejects unsupported input parts before starting an agent", async () => {
  const task = await start().send({ parts: [{ content: { $case: "data", value: { input: "unsupported" } } }] });
  expect(stateName(task.status.state)).toBe("rejected");
});

it("reclaims idle capacity and recovers a context whose binding is stale", async () => {
  const server = start("default", { session: { maxContexts: 1 } });
  const first = text(await server.send({ contextId: "one", text: "who" }));
  expect(text(await server.send({ contextId: "two", text: "who" }))).not.toBe(first);
  const reopened = await server.send({ contextId: "one", text: "who" });
  expect(stateName(reopened.status.state)).toBe("completed");
  expect(text(reopened)).not.toBe(first);
});

it.each(["allow_once", "reject_once"])("responds to the same prompt with %s", async (kind) => {
  const server = start();
  const task = await server.send({ text: "permission" });
  expect(stateName(task.status.state)).toBe("input-required");
  const pending = task.status.message.parts.find((part: any) => part.content.$case === "data").content.value;
  const option = pending.interaction.options.find((value: any) => value.kind === kind);
  const resumed = await server.send({ taskId: task.id, parts: [
    { content: { $case: "data", value: { interactionId: pending.interactionId, optionId: option.id } } },
  ] });
  expect(resumed.id).toBe(task.id);
  expect(stateName(resumed.status.state)).toBe("completed");
  expect(text(resumed)).toBe(option.id);
});

it.each(["default", "ambiguous", "ignore-cancel"])("cancels and reuses only a confirmed session (%s)", async (mode) => {
  const server = start(mode, { timeouts: { cancelGraceMs: 150 } });
  const pid = text(await server.send({ text: "who" }));
  const live = server.startStream({ text: "wait" });
  await vi.waitFor(() => expect(live.events.some((event) => event.payload.$case === "artifactUpdate")).toBe(true));
  const id = live.events.find((e) => e.payload.$case === "task").payload.value.id;
  await server.cancel(id);
  await live.done;
  const next = await server.send({ text: "who" });
  expect(stateName((await server.getTask(id)).status.state)).toBe("canceled");
  expect(text(await server.getTask(id))).toBe("partial");
  if (mode === "default") expect(text(next)).toBe(pid);
  else expect(text(next)).not.toBe(pid);
});

it("cancels pending approvals without starting a second prompt", async () => {
  const server = start();
  const task = await server.send({ text: "permission" });
  expect(stateName(task.status.state)).toBe("input-required");
  await server.cancel(task.id);
  const next = await server.send({ text: "ready" });
  expect(stateName((await server.getTask(task.id)).status.state)).toBe("canceled");
  expect(text(next)).toBe("ready");
});

it("preserves timeout and partial output", async () => {
  const server = start("default", { timeouts: { promptTimeoutMs: 200 } });
  const task = await server.send({ text: "wait" });
  expect(stateName(task.status.state)).toBe("failed");
  expect(task.metadata?.code).toBe("timeout");
  expect(text(task)).toBe("partial");
});

it("keeps a retiring child reserved after core's abort and release deadlines", async () => {
  const server = start("ambiguous", {}, 100);
  const original = AcpProcess.prototype.close;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = resolve; });
  vi.spyOn(AcpProcess.prototype, "close").mockImplementation(async function (this: AcpProcess) {
    await wait;
    return original.call(this);
  });
  try {
    const previous = text(await server.send({ text: "who" }));
    const live = server.startStream({ text: "wait" });
    await vi.waitFor(() => expect(live.events.some((event) => event.payload.$case === "artifactUpdate")).toBe(true));
    await server.cancel(live.events.find((e) => e.payload.$case === "task").payload.value.id);
    await server.registry.drain();
    const blocked = await server.send({ text: "who" });
    expect(blocked.metadata?.code).toBe("unavailable");
    finish();
    await vi.waitFor(async () => {
      const next = await server.send({ text: "who" });
      expect(stateName(next.status.state)).toBe("completed");
      expect(text(next)).not.toBe(previous);
    });
  } finally {
    finish();
  }
});

it("frees a context once a failed child cleanup succeeds on retry", async () => {
  const server = start("ambiguous");
  const previous = text(await server.send({ text: "who" }));
  const original = AcpProcess.prototype.close;
  let calls = 0;
  vi.spyOn(AcpProcess.prototype, "close").mockImplementation(async function (this: AcpProcess) {
    if (++calls === 1) throw new Error("exit could not be confirmed");
    return original.call(this);
  });
  const live = server.startStream({ text: "wait" });
  await vi.waitFor(() => expect(live.events.some((event) => event.payload.$case === "artifactUpdate")).toBe(true));
  await server.cancel(live.events.find((e) => e.payload.$case === "task").payload.value.id);
  await live.done;
  await vi.waitFor(async () => {
    const next = await server.send({ text: "who" });
    expect(stateName(next.status.state)).toBe("completed");
    expect(text(next)).not.toBe(previous);
  }, { timeout: 4_000, interval: 100 });
});

it("does not count the time a person takes to approve against the prompt timeout", async () => {
  const server = start("default", { timeouts: { promptTimeoutMs: 800 } });
  await server.send({ text: "who" });
  const task = await server.send({ text: "permission" });
  expect(stateName(task.status.state)).toBe("input-required");
  await new Promise((resolve) => setTimeout(resolve, 1_600));
  expect(stateName((await server.getTask(task.id)).status.state)).toBe("input-required");
  const pending = task.status.message.parts.find((part: any) => part.content.$case === "data").content.value;
  const resumed = await server.send({ taskId: task.id, parts: [
    { content: { $case: "data", value: { interactionId: pending.interactionId, optionId: "yes" } } },
  ] });
  expect(stateName(resumed.status.state)).toBe("completed");
  expect(text(resumed)).toBe("yes");
});

it("tells the caller when a context continues on a new session", async () => {
  const server = start("default", { session: { maxContexts: 1 } });
  const first = await server.send({ contextId: "one", text: "who" });
  expect(JSON.stringify(first)).not.toContain("sessionReset");
  await server.send({ contextId: "two", text: "who" });
  const reopened = await server.send({ contextId: "one", text: "who" });
  expect(stateName(reopened.status.state)).toBe("completed");
  expect(reopened.metadata?.sessionReset).toBe(true);
  const after = await server.send({ contextId: "one", text: "who" });
  expect(after.metadata?.sessionReset).toBeUndefined();
});

it("never runs a turn in a live session that core did not hand over", async () => {
  const alice = start();
  expect(text(await alice.send({ contextId: "shared", text: "remember alice-secret" }))).toBe("remember alice-secret");
  const bob = createProviderTestServer(provider!, {
    user: "bob",
    registry: { interactionPolicy: { mode: "ask" }, store: alice.runStore },
  });
  vi.spyOn(alice.runStore, "getBinding").mockRejectedValue(new Error("store unavailable"));
  const task = await bob.send({ contextId: "shared", text: "recall" });
  expect(text(task)).not.toContain("alice-secret");
});

function interaction(task: any): { text: string; request: any } {
  const parts = task.status.message.parts;
  return {
    text: parts.find((part: any) => part.content.$case === "text").content.value,
    request: parts.find((part: any) => part.content.$case === "data").content.value.interaction,
  };
}

it("shows the approver the command and paths of a tool call announced earlier", async () => {
  const server = start();
  const task = await server.send({ text: "approve command" });
  const { text: shown, request } = interaction(task);
  expect(request.title).toBe("Run command");
  expect(request.subject).toMatchObject({ action: "execute", command: "rm -rf ./build", resources: ["/repo/build:3"], risk: "high" });
  expect(shown).toContain("Command: rm -rf ./build");
  await server.cancel(task.id);
});

it("shows the approver the change an edit would make", async () => {
  const server = start();
  const task = await server.send({ text: "approve edit" });
  const { text: shown } = interaction(task);
  expect(shown).toContain("/repo/config.ts");
  expect(shown).toContain("- port = 1");
  expect(shown).toContain("+ port = 2");
  await server.cancel(task.id);
});

it("makes invisible and direction-changing characters visible to the approver", async () => {
  const server = start();
  const task = await server.send({ text: "approve disguised" });
  const delivered = JSON.stringify(interaction(task));
  for (const raw of ["\u202E", "\u200B", "\\u001b"]) expect(delivered).not.toContain(raw);
  const { request } = interaction(task);
  expect(request.title).toBe("cat <U+202E>txt.exe<U+200B><U+001B>[2K");
  expect(request.subject.command).toBe("cat <U+202E>txt.exe");
  await server.cancel(task.id);
});

it("separates messages that ACP marks as different", async () => {
  expect(text(await start().send({ text: "two messages" }))).toBe("Let me run the tests.\n\nAll tests pass.");
});

it("evicts the least recently used session, not the oldest", async () => {
  const server = start("default", { session: { maxContexts: 2 } });
  const who = async (contextId: string) => text(await server.send({ contextId, text: "who" }));
  const a = await who("a");
  await who("b");
  expect(await who("a")).toBe(a);
  await who("c");
  expect(await who("a")).toBe(a);
});

it("reports a tool that was still running as canceled when the task is canceled", async () => {
  const server = start();
  const live = server.startStream({ text: "slow tool" });
  const tools = () => live.events.flatMap((event: any) =>
    (event.payload.value.status?.message?.parts ?? [])
      .filter((part: any) => part.content.$case === "data" && part.content.value.type === "tool")
      .map((part: any) => `${part.content.value.id}:${part.content.value.state}`));
  await vi.waitFor(() => expect(tools()).toContain("tool-6:running"));
  await server.cancel(live.events.find((e) => e.payload.$case === "task").payload.value.id);
  await live.done;
  expect(tools()).toEqual(["tool-5:completed", "tool-6:running", "tool-6:canceled"]);
});

async function events(text: string, options: Partial<AcpAgentConfig> = {}) {
  const stream = await start("default", options).stream({ text });
  expect(stream.error).toBeUndefined();
  return stream.events.map((event: any) => event.payload);
}

const dataEvents = (payloads: any[], type: string) => payloads
  .flatMap((payload) => payload.value.status?.message?.parts ?? [])
  .filter((part: any) => part.content.$case === "data" && part.content.value.type === type)
  .map((part: any) => part.content.value);

it("forwards tool input, output and locations, with secrets redacted", async () => {
  const tools = dataEvents(await events("tool details"), "tool").filter((event) => event.id === "tool-7");
  expect(tools.at(-1)).toMatchObject({
    name: "Run tests", kind: "execute", state: "completed",
    input: { command: "npm test", api_key: "<redacted>", env: "TOKEN=<redacted>" },
    output: "42 passed",
    locations: [{ path: "/repo/a.ts", line: 3 }],
  });
  expect(JSON.stringify(tools)).not.toMatch(/hunter2|abc123/);
});

it("names the file a diff touches and keeps its contents out by default", async () => {
  const payloads = await events("tool details");
  expect(dataEvents(payloads, "tool").find((event) => event.id === "tool-8").locations).toEqual([{ path: "/repo/config.ts" }]);
  expect(dataEvents(payloads, "diff")).toEqual([]);
  expect(JSON.stringify(payloads)).not.toContain("port = 2");
});

it("forwards diff contents when the operator opts in", async () => {
  expect(dataEvents(await events("tool details", { features: { emitFileContents: true } }), "diff"))
    .toEqual([{ type: "diff", path: "/repo/config.ts", oldText: "port = 1", newText: "port = 2" }]);
});

it("forwards thinking as a thought, outside the answer", async () => {
  const server = start();
  const stream = await server.stream({ text: "thinking" });
  const thought = stream.events.map((e: any) => e.payload).filter((p: any) => p.$case === "artifactUpdate" && p.value.artifact.artifactId.startsWith("thought:"));
  expect(JSON.stringify(thought)).toContain("I should run the tests");
  const id = stream.events.find((e: any) => e.payload.$case === "task")!.payload.value.id;
  expect(text(await server.getTask(id))).toBe("done");
});

it("forwards context usage", async () => {
  expect(JSON.stringify(await events("usage"))).toContain("200000");
});

it("tells the caller when the agent switches its own mode", async () => {
  expect(dataEvents(await events("mode switch"), "log")).toEqual([
    { type: "log", level: "warn", message: 'The agent switched to mode "bypassPermissions".' },
  ]);
});

it("returns an image answer as a file", async () => {
  const task = await start().send({ text: "image answer" });
  const part = task.artifacts.flatMap((a: any) => a.parts).find((p: any) => p.content.$case === "raw");
  expect(part.mediaType).toBe("image/png");
  expect(Buffer.from(part.content.value).toString("base64")).toBe("iVBORw0KGgo=");
});

it("returns a linked file as a file part", async () => {
  const task = await start().send({ text: "link answer" });
  const part = task.artifacts.flatMap((a: any) => a.parts).find((p: any) => p.content.$case === "url");
  expect(part).toMatchObject({ content: { value: "file:///repo/report.html" }, filename: "report.html", mediaType: "text/html" });
});

it("passes an https link from the caller to the agent as a resource_link", async () => {
  const task = await start().send({ parts: [
    { content: { $case: "text", value: "read " } },
    { content: { $case: "url", value: "https://example.com/spec.md" }, filename: "spec.md", mediaType: "text/markdown" },
  ] });
  expect(text(task)).toBe("read <spec.md|https://example.com/spec.md|text/markdown>");
});

it("does not pass a local file link from the caller", async () => {
  const task = await start().send({ parts: [{ content: { $case: "url", value: "file:///etc/passwd" }, filename: "passwd" }] });
  expect(stateName(task.status.state)).toBe("rejected");
});

it("calls authenticate with the configured method before opening a session", async () => {
  const task = await start("needs-authenticate", { acp: {
    command: process.execPath, args: [fixture, "needs-authenticate", join(cwd, "pid")], workingDirectory: cwd, authMethod: "fixture-login",
  } }).send({ text: "hello" });
  expect(text(task)).toBe("hello");
});

it("says so when the configured authentication method is not one the agent offers", async () => {
  const task = await start("default", { acp: {
    command: process.execPath, args: [fixture, "default", join(cwd, "pid")], workingDirectory: cwd, authMethod: "nope",
  } }).send({ text: "hello" });
  expect(task.metadata?.code).toBe("auth");
  expect(task.status.message.parts[0].content.value).toContain("fixture-login");
});
