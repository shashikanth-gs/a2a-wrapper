/**
 * Context binding: the SDK conversation id bound to the contextId (`run.bind`) and resumed from `request.session`, also after a
 * restart; a conversation the SDK does not have starts a fresh one; `session.ttl` is a hard maximum age; release, probe and
 * orphan handling.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryRunStore, summarizeEvent } from "@a2a-wrapper/core";
import { isConversationId } from "../antigravity/conversation.js";
import { registryOptionsOf } from "../server/index.js";
import { C1, C2, C3, FakeBridge, conversation, done, serve, sleep, states, streamText, text, turn, until, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();

describe("bind and resume", () => {
  it("binds the conversation id to the contextId, stamped with the provider's identity", async () => {
    const store = new InMemoryRunStore();
    const { server } = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(server, "hi", "ctx-a");
    await server.registry.drain();
    expect((await store.getBinding("ctx-a"))?.session).toMatchObject({ ref: C1, issuer: "antigravity@1" });
    expect(await store.getBinding("ctx-b")).toBeUndefined();
  });

  it("binds as soon as the bridge reports the conversation, before any output", async () => {
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, ["manual"], { runStore: store });
    const live = server.startStream({ text: "hi", contextId: "ctx-a" });
    await until(() => bridge.calls.length === 1);
    bridge.calls[0].live!.pushAll(conversation(C1));
    await until(async () => (await store.getBinding("ctx-a"))?.session.ref === C1);
    expect(live.events.some((e: any) => e.payload?.$case === "artifactUpdate")).toBe(false);
    bridge.calls[0].live!.pushAll(done("x"));
    await live.done;
  });

  it("another context gets its own session and conversation", async () => {
    const { server, bridge } = serve(ctx.config, [turn(C1, "a"), turn(C2, "b"), turn(C1, "a2")]);
    await streamText(server, "a", "ctx-a");
    await streamText(server, "b", "ctx-b");
    await streamText(server, "a again", "ctx-a");
    expect(bridge.opened).toHaveLength(2);
    expect(bridge.calls[2].sessionId).toBe(bridge.calls[0].sessionId);
  });

  it("a restart with a persistent store resumes the bound conversation on the SDK", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(first.server, "remember 7", "ctx-r");
    await first.server.registry.drain();
    await first.provider.shutdown();

    const second = serve(ctx.config, [turn(C1, "seven")], { runStore: store });
    const { summary } = await streamText(second.server, "what was it?", "ctx-r");

    expect(states(summary)).toContain("completed");
    expect(second.bridge.opened.map((o) => o.conversationId)).toEqual([C1]);
  });

  it("a bridge that died is replaced: the bound conversation is resumed on a new session", async () => {
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), turn(C1, "two")]);
    await streamText(server, "a", "ctx-d");
    bridge.open.clear(); // what the real client does when its process exits
    await streamText(server, "b", "ctx-d");
    expect(bridge.opened.map((o) => o.conversationId)).toEqual([undefined, C1]);
    expect(bridge.calls[1].sessionId).not.toBe(bridge.calls[0].sessionId);
  });

  it("session.reuseByContext false binds nothing, never resumes and closes each session", async () => {
    ctx.config.session.reuseByContext = false;
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), turn(C2, "two")], { runStore: store });
    await streamText(server, "a", "ctx-n");
    await streamText(server, "b", "ctx-n");
    await server.registry.drain();
    expect(await store.getBinding("ctx-n")).toBeUndefined();
    expect(bridge.opened.map((o) => o.conversationId)).toEqual([undefined, undefined]);
    expect(bridge.closed).toEqual(bridge.opened.map((o) => o.sessionId));
  });

  it("session.ttl <= 0 has always meant never reuse", async () => {
    ctx.config.session.ttl = 0;
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), turn(C2, "two")], { runStore: store });
    await streamText(server, "a", "ctx-n");
    await streamText(server, "b", "ctx-n");
    await server.registry.drain();
    expect(await store.getBinding("ctx-n")).toBeUndefined();
    expect(bridge.opened).toHaveLength(2);
  });

  it("a turn that fails before the SDK has a conversation leaves nothing open", async () => {
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [[{ kind: "failed", code: "AUTH_ERROR", message: "API key not valid" }]], { runStore: store });
    const { summary } = await streamText(server, "a", "ctx-f");
    expect(states(summary)).toContain("failed");
    expect(bridge.closed).toHaveLength(1);
    expect(await store.getBinding("ctx-f")).toBeUndefined();
  });

  it("a failed turn on a bound conversation keeps its session for the next message", async () => {
    const { server, bridge } = serve(ctx.config, [
      turn(C1, "one"),
      [{ kind: "failed", code: "RUNTIMEERROR", message: "boom" }],
      turn(C1, "three"),
    ]);
    await streamText(server, "a", "ctx-k");
    await streamText(server, "b", "ctx-k");
    await streamText(server, "c", "ctx-k");
    expect(bridge.opened).toHaveLength(1);
    expect(bridge.closed).toEqual([]);
  });
});

describe("a conversation the SDK does not have", () => {
  it("starts a fresh one once, with nothing published by the failed attempt", async () => {
    ctx.config.events = { enabled: true } as typeof ctx.config.events;
    const captured: any[] = [];
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(first.server, "first", "ctx-g");
    await first.server.registry.drain();

    const bridge = new FakeBridge([turn(C2, "fresh")]);
    bridge.missing.add(C1); // a new process, no saveDir: the SDK has no such conversation
    const second = serve(ctx.config, [], { runStore: store, bridge, eventTransport: async (e) => void captured.push(e) });
    const { summary } = await streamText(second.server, "second", "ctx-g");
    await second.server.registry.drain();

    expect(bridge.opened.map((o) => o.conversationId)).toEqual([C1, undefined]);
    // progress is not output, so the retry publishes its "Processing request..." again
    expect(states(summary)).toEqual(["submitted", "working", "working", "completed"]);
    expect((await store.getBinding("ctx-g"))?.session.ref).toBe(C2);
    expect(captured.map((e) => e.eventType)).toEqual(["agent_started", "agent_finished"]);
  });

  it("a ref that is not a conversation id is never handed to the SDK", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(first.server, "a", "ctx-x");
    await first.server.registry.drain();
    const b = (await store.getBinding("ctx-x"))!;
    await store.putBinding({ ...b, session: { ...b.session, ref: "../../etc/passwd" } } as never);

    const second = serve(ctx.config, [turn(C2, "fresh")], { runStore: store });
    const { summary } = await streamText(second.server, "b", "ctx-x");

    expect(states(summary)).toContain("completed");
    expect(second.bridge.opened.map((o) => o.conversationId)).toEqual([undefined]);
    expect((await store.getBinding("ctx-x"))?.session.ref).toBe(C2);
  });

  it("a resume that reports ANOTHER conversation is halted before it publishes anything and retried fresh", async () => {
    ctx.config.events = { enabled: true } as typeof ctx.config.events;
    const captured: any[] = [];
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), "manual", turn(C3, "fresh")], {
      runStore: store,
      eventTransport: async (e) => void captured.push(e),
    });
    await streamText(server, "first", "ctx-m");
    await server.registry.drain();
    captured.length = 0;
    bridge.open.clear(); // force a resume from disk

    const live = server.startStream({ text: "second", contextId: "ctx-m" });
    await until(() => bridge.calls.length === 2);
    bridge.calls[1].live!.pushAll(conversation(C2), text("someone else's"));
    const got = await live.done;
    await server.registry.drain();

    expect(JSON.stringify(got.events)).not.toContain("someone else's");
    expect(bridge.canceled).toContain(bridge.calls[1].taskId);
    expect(bridge.closed).toContain(bridge.calls[1].sessionId);
    expect(bridge.opened.map((o) => o.conversationId)).toEqual([undefined, C1, undefined]);
    expect((await store.getBinding("ctx-m"))?.session.ref).toBe(C3);
    expect(captured.map((e) => e.eventType)).toEqual(["agent_started", "agent_finished"]);
  });

  it("a bridge that lost the session answers the run with SESSION_NOT_FOUND: retried fresh", async () => {
    const { server, bridge } = serve(ctx.config, [
      turn(C1, "one"),
      [{ kind: "failed", code: "SESSION_NOT_FOUND", message: "Unknown Antigravity session" }],
      turn(C2, "fresh"),
    ]);
    await streamText(server, "a", "ctx-s");
    const { summary } = await streamText(server, "b", "ctx-s");
    expect(states(summary)).toContain("completed");
    expect(bridge.calls).toHaveLength(3);
  });
});

describe("session lifetime", () => {
  it("ttl is the hard maximum age (bindingMaxAgeMs), idleTtl the optional idle expiry", () => {
    expect(registryOptionsOf(ctx.config)).toEqual({ bindingMaxAgeMs: 3_600_000 });
    ctx.config.session.ttl = 60_000;
    ctx.config.session.idleTtl = 5_000;
    expect(registryOptionsOf(ctx.config)).toEqual({ bindingMaxAgeMs: 60_000, bindingTtlMs: 5_000 });
    ctx.config.session.ttl = 0;
    expect(registryOptionsOf(ctx.config)).toEqual({ bindingTtlMs: 5_000 });
    ctx.config.session.reuseByContext = false;
    ctx.config.session.idleTtl = undefined;
    ctx.config.session.ttl = 60_000;
    expect(registryOptionsOf(ctx.config)).toEqual({});
  });

  it("a conversation older than ttl is not resumed and its session is closed", async () => {
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "one"), turn(C2, "two")], { runStore: store });
    await streamText(server, "a", "ctx-t");
    await server.registry.drain();
    const b = (await store.getBinding("ctx-t"))!;
    await store.putBinding({ ...b, createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString() } as never);

    await streamText(server, "b", "ctx-t");

    expect(bridge.opened.map((o) => o.conversationId)).toEqual([undefined, undefined]);
    expect(bridge.closed).toEqual([bridge.opened[0].sessionId]);
  });

  it("the sweep closes the sessions of expired contexts", async () => {
    const store = new InMemoryRunStore();
    const { server, bridge } = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(server, "a", "ctx-w");
    await server.registry.drain();
    await sleep(20);
    await server.registry.sweepBindings({ olderThanMs: 1 });
    expect(bridge.closed).toEqual([bridge.opened[0].sessionId]);
    expect(await store.getBinding("ctx-w")).toBeUndefined();
  });
});

describe("a fixed conversation (antigravity.conversationId)", () => {
  it("binds nothing, so releasing it never closes another context's running session", async () => {
    ctx.config.antigravity.conversationId = C1;
    ctx.config.antigravity.saveDir = ctx.ws;
    const store = new InMemoryRunStore();
    const { server, bridge, provider } = serve(ctx.config, [turn(C1, "a"), turn(C1, "b1"), "manual"], { runStore: store });
    await streamText(server, "a", "ctx-a");
    await streamText(server, "b", "ctx-b");
    const live = server.startStream({ text: "b again", contextId: "ctx-b" });
    await until(() => bridge.calls.length === 3);
    bridge.calls[2].live!.pushAll(conversation(C1));

    await provider.release({ ref: C1 });

    expect(bridge.closed).not.toContain(bridge.calls[2].sessionId);
    bridge.calls[2].live!.pushAll(done("b2"));
    expect(states((await live.done).events.map(summarizeEvent))).toContain("completed");
    await server.registry.drain();
    expect(await store.getBinding("ctx-a")).toBeUndefined();
    expect(await store.getBinding("ctx-b")).toBeUndefined();
    expect(bridge.opened.map((o) => o.conversationId)).toEqual([undefined, undefined, undefined]);
    // every session is closed after its turn; nothing is held open for the shared conversation
    expect(bridge.closed).toEqual(bridge.opened.map((o) => o.sessionId));
    expect(await provider.probeSession({ ref: C1 })).toBe("unknown");
  });

  it("ignores a binding stored before the fixed conversation was configured", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, [turn(C2, "a")], { runStore: store });
    await streamText(first.server, "a", "ctx-a");
    await first.server.registry.drain();
    ctx.config.antigravity.conversationId = C1;
    const second = serve(ctx.config, [turn(C1, "b")], { runStore: store });
    const { summary } = await streamText(second.server, "b", "ctx-a");
    expect(states(summary)).toContain("completed");
    expect(second.bridge.opened.map((o) => o.conversationId)).toEqual([undefined]);
  });
});

describe("release never closes a session under a running turn", () => {
  it("defers the close to the end of the turn, and closes idle sessions of the same ref at once", async () => {
    // two contexts that ended up on one conversation
    const { server, bridge, provider } = serve(ctx.config, [turn(C1, "a"), turn(C1, "b"), "manual"]);
    await streamText(server, "a", "ctx-a");
    await streamText(server, "b", "ctx-b");
    const live = server.startStream({ text: "b again", contextId: "ctx-b" });
    await until(() => bridge.calls.length === 3);
    const [idle, running] = [bridge.calls[0].sessionId, bridge.calls[2].sessionId];

    await provider.release({ ref: C1 });

    expect(bridge.closed).toEqual([idle]);
    bridge.calls[2].live!.pushAll(conversation(C1), done("b2"));
    expect(states((await live.done).events.map(summarizeEvent))).toContain("completed");
    await until(() => bridge.closed.includes(running));
    expect(await provider.probeSession({ ref: C1 })).toBe("gone");
  });
});

describe("the conversation id of the open ack", () => {
  it("a resume the SDK opens as another conversation never gets the prompt", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, [turn(C1, "one")], { runStore: store });
    await streamText(first.server, "first", "ctx-o");
    await first.server.registry.drain();

    const bridge = new (class extends FakeBridge {
      override async openSession(sessionId: string, options: { conversationId?: string } = {}) {
        await super.openSession(sessionId, options);
        return options.conversationId ? { conversationId: C2 } : {};
      }
    })([turn(C3, "fresh")]);
    const second = serve(ctx.config, [], { runStore: store, bridge });
    const { summary } = await streamText(second.server, "second", "ctx-o");

    expect(states(summary)).toContain("completed");
    expect(bridge.opened.map((o) => o.conversationId)).toEqual([C1, undefined]);
    expect(bridge.calls.map((c) => c.sessionId)).toEqual([bridge.opened[1].sessionId]); // the prompt ran once
    expect(bridge.closed).toContain(bridge.opened[0].sessionId);
  });
});

describe("release, probe and orphans", () => {
  it("release closes the open session of a conversation and ignores unknown ones", async () => {
    const { server, bridge, provider } = serve(ctx.config, [turn(C1, "one")]);
    await streamText(server, "a", "ctx-a");
    await provider.release({ ref: C2 });
    expect(bridge.closed).toEqual([]);
    await provider.release({ ref: C1 });
    await provider.release({ ref: C1 });
    expect(bridge.closed).toEqual([bridge.opened[0].sessionId]);
  });

  it("probe: an open conversation is alive; without saveDir anything else is gone", async () => {
    const { server, provider } = serve(ctx.config, [turn(C1, "one")]);
    await streamText(server, "a", "ctx-a");
    expect(await provider.probeSession({ ref: C1 })).toBe("alive");
    expect(await provider.probeSession({ ref: C2 })).toBe("gone");
    expect(await provider.probeSession({ ref: "nope" })).toBe("gone");
  });

  it("probe: with saveDir, a conversation file is alive and a missing one unknown", async () => {
    const dir = mkdtempSync(join(tmpdir(), "a2a-ag-save-"));
    try {
      writeFileSync(join(dir, `${C1}.db`), "");
      ctx.config.antigravity.saveDir = dir;
      const { provider } = serve(ctx.config, []);
      expect(await provider.probeSession({ ref: C1 })).toBe("alive");
      expect(await provider.probeSession({ ref: C2 })).toBe("unknown");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("abortOrphan: nothing runs after a restart; the session is reusable only if the conversation is kept", async () => {
    const orphan = { runId: "r", turnId: "t", taskId: "k", contextId: "c", reason: "cancel", session: { ref: C1 } };
    const without = serve(ctx.config, []);
    await expect(without.provider.abortOrphan(orphan)).resolves.toEqual({ stopped: "confirmed", session: "discard" });
    ctx.config.antigravity.saveDir = ctx.ws;
    const withDir = serve(ctx.config, []);
    await expect(withDir.provider.abortOrphan(orphan)).resolves.toEqual({ stopped: "confirmed", session: "reusable" });
  });

  it("conversation ids have the shape the SDK accepts", () => {
    expect(isConversationId(C1)).toBe(true);
    expect(isConversationId("b625bb550666fbdc7ebf12f79a7a61d7")).toBe(true);
    expect(isConversationId("short")).toBe(false);
    expect(isConversationId("x".repeat(31) + "/")).toBe(false);
  });
});
