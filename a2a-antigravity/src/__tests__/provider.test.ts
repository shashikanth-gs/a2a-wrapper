/**
 * The Antigravity provider through the real request handler (scripted bridge): cancel, queueing and interrupting a running task
 * (the provider has no `steer`: core says so), per-turn artifacts and usage, failures, timeouts and the start-up validation.
 */

import { describe, expect, it } from "vitest";
import { promptTimeoutFailure, summarizeEvent, summarizeTask } from "@a2a-wrapper/core";
import { AntigravityProvider } from "../antigravity/provider.js";
import { failureCode } from "../antigravity/turn.js";
import {
  C1,
  FakeBridge,
  artifacts,
  conversation,
  done,
  responses,
  serve,
  sleep,
  states,
  streamText,
  taskIdOf,
  terminals,
  text,
  turn,
  until,
  usage,
  useWorkspace,
} from "./helpers/harness.js";

const ctx = useWorkspace();

describe("cancel", () => {
  it("halts the turn once and publishes exactly one canceled", async () => {
    const { server, bridge } = serve(ctx.config, ["manual"]);
    const live = server.startStream({ text: "go", contextId: "ctx-1" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1), text("partial"));
    const taskId = taskIdOf(live.events);

    const canceled = await server.cancel(taskId);
    const got = await live.done;

    expect(summarizeTask(canceled).state).toBe("canceled");
    expect(bridge.canceled).toEqual([taskId]); // one halt request, however many paths ask for it
    expect(terminals(got.events.map(summarizeEvent))).toEqual(["canceled"]); // the bridge's `canceled` event is not published again
  });

  it("a turn queued behind the canceled one in the same context is never started (the old executor ran it)", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "never")]);
    const a = server.startStream({ text: "a", contextId: "ctx-q" });
    await until(() => bridge.calls.length === 1);
    const b = server.startStream({ text: "b", contextId: "ctx-q" });
    await until(() => b.events.length >= 1);
    await sleep(30);
    expect(bridge.calls).toHaveLength(1);

    await server.cancel(taskIdOf(b.events));
    await server.cancel(taskIdOf(a.events));
    const [ra, rb] = await Promise.all([a.done, b.done]);
    await sleep(30);

    expect(bridge.calls).toHaveLength(1);
    expect(terminals(ra.events.map(summarizeEvent))).toEqual(["canceled"]);
    expect(terminals(rb.events.map(summarizeEvent))).toEqual(["canceled"]);
  });

  it("a message queued at the task is flushed by its cancel", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "never")]);
    const live = server.startStream({ text: "first", contextId: "ctx-f" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    const taskId = taskIdOf(live.events);
    await server.send({ text: "also", contextId: "ctx-f", taskId, delivery: "queue" });

    await server.cancel(taskId);
    await live.done;
    await sleep(30);

    expect(bridge.calls).toHaveLength(1);
  });

  it("keeps the conversation usable: the next message runs on the same open session", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "after")]);
    const first = server.startStream({ text: "a", contextId: "ctx-u" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    await until(async () => (await server.runStore.getBinding("ctx-u")) !== undefined);
    await server.cancel(taskIdOf(first.events));
    await first.done;

    const { summary } = await streamText(server, "b", "ctx-u");

    expect(states(summary)).toContain("completed");
    expect(bridge.opened).toHaveLength(1);
    expect(bridge.calls[1].sessionId).toBe(bridge.calls[0].sessionId);
  });

  it("closes the lifecycle of a canceled turn with one agent_error", async () => {
    ctx.config.events = { enabled: true } as typeof ctx.config.events;
    const captured: any[] = [];
    const { server, bridge } = serve(ctx.config, ["manual"], { eventTransport: async (e) => void captured.push(e) });
    const live = server.startStream({ text: "go", contextId: "ctx-l" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    await until(() => captured.length >= 1);
    await server.cancel(taskIdOf(live.events));
    await live.done;
    await server.registry.drain();
    expect(captured.map((e) => e.eventType)).toEqual(["agent_started", "agent_error"]);
  });

  it("a cancel while the session is still opening does not start the turn", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const bridge = new (class extends FakeBridge {
      override async openSession(sessionId: string) {
        await gate;
        return super.openSession(sessionId);
      }
    })([turn(C1, "never")]);
    const { server } = serve(ctx.config, [], { bridge });
    const live = server.startStream({ text: "go", contextId: "ctx-o" });
    await until(() => live.events.length >= 1);
    const canceled = server.cancel(taskIdOf(live.events));
    await sleep(20);
    open();
    expect(summarizeTask(await canceled).state).toBe("canceled");
    await live.done;
    await until(() => bridge.closed.length === 1);
    expect(bridge.calls).toHaveLength(0);
  });

  it("abort() confirms when the turn ended and says the conversation is reusable", async () => {
    const { server, bridge, provider } = serve(ctx.config, ["manual"]);
    const live = server.startStream({ text: "go", contextId: "ctx-a" });
    await until(() => bridge.calls.length === 1);
    const taskId = taskIdOf(live.events);
    await expect(provider.abort({ runId: "r", turnId: "t", taskId, contextId: "ctx-a" }, "cancel")).resolves.toEqual({
      stopped: "confirmed",
      session: "reusable",
    });
    await live.done;
  });

  it("abort() of a turn the bridge does not stop is unconfirmed and discards the session", async () => {
    const { server, bridge, provider } = serve(ctx.config, ["manual"]);
    bridge.honourCancel = false;
    const live = server.startStream({ text: "go", contextId: "ctx-a" });
    await until(() => bridge.calls.length === 1);
    const out = await provider.abort({ runId: "r", turnId: "t", taskId: taskIdOf(live.events), contextId: "ctx-a" }, "cancel");
    expect(out).toEqual({ stopped: "unconfirmed", session: "discard" });
    bridge.calls[0].live!.pushAll({ kind: "canceled" });
    await live.done;
  }, 15_000);

  it("a bridge that ignores the halt request does not hold the context: the turn is abandoned and its session closed", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "next")]);
    bridge.honourCancel = false;
    const live = server.startStream({ text: "go", contextId: "ctx-h" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    await server.cancel(taskIdOf(live.events));
    await live.done;

    const { summary } = await streamText(server, "again", "ctx-h");

    expect(states(summary)).toContain("completed");
    await until(() => bridge.closed.includes(bridge.calls[0].sessionId), 10_000);
    expect(bridge.calls[1].sessionId).not.toBe(bridge.calls[0].sessionId);
  }, 20_000);

  it("abort() of a task with no live turn is confirmed", async () => {
    const { provider } = serve(ctx.config, []);
    await expect(provider.abort({ runId: "r", turnId: "t", taskId: "none", contextId: "c" }, "interrupt")).resolves.toEqual({
      stopped: "confirmed",
      session: "reusable",
    });
  });
});

describe("a message for a running task (no native steer)", () => {
  it("the provider offers no steer handler and never asks anyone", () => {
    const { provider } = serve(ctx.config, []);
    expect((provider as any).steer).toBeUndefined();
  });

  it("steer is queued honestly (steer-unsupported) and runs as the next turn on the same session, with its own artifact", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "second answer")]);
    const live = server.startStream({ text: "first", contextId: "ctx-s" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    const taskId = taskIdOf(live.events);

    const ack = await server.send({ text: "also this", contextId: "ctx-s", taskId, delivery: "steer" });
    expect(JSON.stringify(ack)).toMatch(/steer-unsupported/);
    expect(bridge.calls).toHaveLength(1);

    bridge.calls[0].live!.pushAll(text("first answer"), usage(10), done("first answer"));
    const got = await live.done;

    expect(bridge.calls.map((c) => c.prompt)).toEqual(["first", "also this"]);
    expect(bridge.calls[1].sessionId).toBe(bridge.calls[0].sessionId);
    const stored = summarizeTask(await server.getTask(taskId));
    expect(stored.state).toBe("completed");
    expect(stored.artifacts.filter((a) => a.name === "response").map((a) => a.text)).toEqual(["first answer", "second answer"]);
    expect(terminals(got.events.map(summarizeEvent))).toEqual(["completed"]);
  });

  it("interrupt halts the turn and runs the message next on the same session", async () => {
    const { server, bridge } = serve(ctx.config, ["manual", turn(C1, "new direction")]);
    const live = server.startStream({ text: "first", contextId: "ctx-i" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    const taskId = taskIdOf(live.events);

    await server.send({ text: "stop, do this", contextId: "ctx-i", taskId, delivery: "interrupt" });
    const got = await live.done;

    expect(bridge.canceled).toContain(taskId);
    expect(bridge.calls.map((c) => c.prompt)).toEqual(["first", "stop, do this"]);
    expect(bridge.calls[1].sessionId).toBe(bridge.calls[0].sessionId);
    expect(terminals(got.events.map(summarizeEvent))).toEqual(["completed"]);
  });
});

describe("turns", () => {
  it("multi-turn by contextId: one SDK session, one conversation", async () => {
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), turn(C1, "two")]);
    await streamText(server, "remember 7", "ctx-m");
    const { summary } = await streamText(server, "what was it?", "ctx-m");
    expect(bridge.opened).toEqual([{ sessionId: bridge.calls[0].sessionId }]);
    expect(bridge.calls[1].sessionId).toBe(bridge.calls[0].sessionId);
    expect(JSON.stringify(summary)).toContain("two");
    expect(bridge.closed).toEqual([]);
  });

  it("each task reports the usage of its own turn (the SDK reports per turn)", async () => {
    const { server } = serve(ctx.config, [
      [conversation(C1), usage(10), done("a")],
      [conversation(C1), usage(30), done("b")],
    ]);
    const usageOf = async (message: string) => {
      const { summary } = await streamText(server, message, "ctx-usage");
      const completed = summary.find((e) => e.k === "status" && e.state === "completed") as any;
      return completed.usage.inputTokens;
    };
    expect(await usageOf("a")).toBe(10);
    expect(await usageOf("b")).toBe(30);
  });

  it("only text parts reach the prompt, joined by newlines", async () => {
    const { server, bridge } = serve(ctx.config, [turn(C1, "ok")]);
    const part = (value: string) => ({ content: { $case: "text", value }, metadata: undefined, filename: "", mediaType: "text/plain" });
    await server.stream({ parts: [part("one"), part("two")], contextId: "ctx-p" });
    expect(bridge.calls[0].prompt).toBe("one\ntwo");
  });

  it("streamed chunks go to one artifact closed with the full text", async () => {
    ctx.config.features.streamArtifactChunks = true;
    const { server } = serve(ctx.config, [[conversation(C1), text("a"), text("b"), done("ab")]]);
    const { summary } = await streamText(server);
    expect(responses(summary).map((r) => [r.append, r.lastChunk, r.parts[0].text])).toEqual([
      [true, false, "a"],
      [true, false, "b"],
      [true, true, "ab"],
    ]);
  });

  it("publishes thought and tool trace artifacts", async () => {
    ctx.config.events = { enabled: true, transport: "a2a" } as typeof ctx.config.events;
    const { server } = serve(ctx.config, [
      [conversation(C1), { kind: "thought_delta", text: "hm" }, { kind: "tool_call_start", toolName: "view_file", toolId: "t", args: {} }, done("x")],
    ]);
    const { summary } = await streamText(server);
    expect(artifacts(summary).map((a) => a.name)).toEqual(["trace.lifecycle", "trace.thinking", "trace.mcp.start", "trace.lifecycle", "response"]);
  });
});

describe("failures and timeouts", () => {
  it("a prompt timeout halts the turn and fails with code timeout", async () => {
    ctx.config.timeouts.prompt = 40;
    const { server, bridge } = serve(ctx.config, ["manual"]);
    const { events } = await server.stream({ text: "slow", contextId: "ctx-t" });
    const failed = events.map((e: any) => e.payload).find((p: any) => p.$case === "statusUpdate" && p.value.metadata?.code);
    expect(failed.value.metadata.code).toBe("timeout");
    expect(bridge.canceled).toHaveLength(1);
    // the wording every wrapper uses (core's `promptTimeoutFailure`)
    expect(JSON.stringify(events.map(summarizeEvent))).toContain(promptTimeoutFailure(40).message);
    expect(promptTimeoutFailure(40).message).toBe("Prompt timed out after 40ms.");
  });

  it("a prompt timeout is not held hostage by a bridge that ignores the halt request", async () => {
    ctx.config.timeouts.prompt = 40;
    const { server, bridge } = serve(ctx.config, ["manual"]);
    bridge.honourCancel = false;
    const { events } = await server.stream({ text: "stuck", contextId: "ctx-t2" });
    expect(terminals(events.map(summarizeEvent))).toEqual(["failed"]);
  }, 15_000);

  it("a bridge that cannot start fails the task and the next task tries again", async () => {
    const bridge = new FakeBridge([turn(C1, "recovered")]);
    bridge.startError = new Error("Python runtime \"python3\" cannot import google-antigravity (exit 1) token=abc");
    const { server } = serve(ctx.config, [], { bridge });
    const failed = summarizeTask(await server.send({ text: "a", contextId: "ctx-b" }));
    expect(failed.state).toBe("failed");
    expect(failed.text).toContain("cannot import google-antigravity");
    expect(failed.text).not.toContain("abc");

    bridge.startError = undefined;
    expect(summarizeTask(await server.send({ text: "b", contextId: "ctx-b2" })).state).toBe("completed");
  });

  it("a session that cannot be opened fails the task", async () => {
    const bridge = new FakeBridge();
    const { server } = serve(ctx.config, [], { bridge });
    const { BridgeRequestFailed } = await import("../antigravity/bridge-client.js");
    bridge.openError = new BridgeRequestFailed("CONFIG_VALIDATION_ERROR", "bad config");
    const task = summarizeTask(await server.send({ text: "a", contextId: "ctx-c" }));
    expect(task).toMatchObject({ state: "failed" });
    expect(task.text).toContain("bad config");
  });

  it("maps bridge codes and messages to error codes", () => {
    expect(failureCode("AUTH_ERROR", "x")).toBe("auth");
    expect(failureCode("SDK_NOT_INSTALLED", "x")).toBe("unavailable");
    expect(failureCode("CONFIG_VALIDATION_ERROR", "x")).toBe("invalid_request");
    expect(failureCode("RUNTIMEERROR", "429 resource_exhausted")).toBe("rate_limit");
    expect(failureCode(undefined, "Antigravity bridge exited (1, null)")).toBe("unavailable");
    expect(failureCode("RUNTIMEERROR", "boom")).toBe("backend");
  });
});

describe("initialize and shutdown", () => {
  it.each([
    ["a missing workspace", (c: any) => (c.antigravity.workingDirectory = "/definitely/not/there"), "does not exist"],
    ["adc without project", (c: any) => (c.antigravity.provider = { authMode: "adc" }), "requires provider.project"],
    ["both tool lists", (c: any) => (c.antigravity.capabilities = { enabledTools: ["a"], disabledTools: ["b"] }), "both enabledTools and disabledTools"],
    ["custom policy without rules", (c: any) => (c.antigravity.policies = { mode: "custom" }), "at least one rule"],
    ["a reserved MCP key", (c: any) => (c.mcp = { "a2a-subagents": { type: "stdio", command: "x" } }), "reserved"],
    ["an SSE MCP server", (c: any) => (c.mcp = { s: { type: "sse", url: "http://x" } }), "unsupported transport"],
  ])("rejects %s", async (_name, change, message) => {
    change(ctx.config);
    const provider = new AntigravityProvider(ctx.config, { bridgeFactory: () => new FakeBridge() });
    await expect(provider.initialize()).rejects.toThrow(message);
  });

  it("starts the bridge once and shuts it down", async () => {
    const bridge = new FakeBridge();
    const provider = new AntigravityProvider(ctx.config, { bridgeFactory: () => bridge });
    await Promise.all([provider.initialize(), provider.initialize()]);
    expect(bridge.started).toBe(1);
    await provider.shutdown();
    expect(bridge.shutdowns).toBe(1);
  });

  it("describes itself", () => {
    expect(new AntigravityProvider(ctx.config).info()).toMatchObject({ id: "antigravity", sessionFormat: "1" });
  });
});
