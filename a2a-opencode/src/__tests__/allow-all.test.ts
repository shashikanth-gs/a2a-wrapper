/**
 * `interactions.mode: "allow-all"`: autoApprove / autoAnswer effectively on, the allow-all ruleset, nobody asked,
 * a contradicting setting refused at start-up.
 */

import { describe, expect, it } from "vitest";
import { InMemoryRunStore, stateName, summarizeEvent } from "@a2a-wrapper/core";
import { FakeBackend, assistant, idle, reply, text, type Script } from "./helpers/fake-backend.js";
import { serve, streamText, useConfig } from "./helpers/harness.js";
import { OpenCodeProvider } from "../opencode/provider.js";
import { ASK_PERMISSIONS, AUTO_ALLOW_PERMISSIONS } from "../opencode/sessions.js";
import { nobodyWasAsked } from "../opencode/interactions.js";

const ctx = useConfig();

const perm = (id: string, over: Record<string, unknown> = {}) => ({
  type: "permission.asked",
  properties: { id, sessionID: "ses_1", permission: "bash", patterns: ["echo hi"], metadata: {}, always: [], ...over },
});
const question = (id = "que_1") => ({
  type: "question.asked",
  properties: { id, sessionID: "ses_1", questions: [{ question: "Which?", header: "H", options: [{ label: "A", description: "a" }, { label: "B", description: "b" }], multiple: false, custom: true }] },
});
const asking = (events: unknown[], n: number): Script => async ({ emit, backend, sleep: nap, sessionId }) => {
  emit(assistant("m1", {}, sessionId));
  for (const e of events) emit(e);
  const t0 = Date.now();
  while (backend.replies.length < n && Date.now() - t0 < 4000) await nap(5);
  emit(text("finished", sessionId));
  emit(idle(sessionId));
};
const boot = (script: Script) => serve(ctx.config, new FakeBackend({ kind: "v1", scripts: [script] }));

describe("allow-all", () => {
  it("creates sessions with the allow-all ruleset and accepts permissions and questions without asking", async () => {
    ctx.config.interactions = { mode: "allow-all" };
    const h = boot(asking([perm("p1"), question()], 2));
    const { events } = await h.server.stream({ text: "x", contextId: "ctx" });
    expect(summarizeEvent(events.at(-1))).toMatchObject({ state: "completed" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(AUTO_ALLOW_PERMISSIONS);
    const by = Object.fromEntries(h.backend.replies.map((r: any) => [r.id, r]));
    expect(by.p1.reply).toBe("once");
    expect(by.que_1.answers).toEqual([["A"]]);
    expect(events.some((e: any) => e.payload.$case === "statusUpdate" && stateName(e.payload.value.status.state) === "input-required")).toBe(false);
  });

  it("with autoAnswer rules the sessions use the ask ruleset and a decline rule denies, the rest is accepted", async () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "webfetch" }, answer: { decline: true } }] };
    const h = boot(asking([perm("p1"), perm("p2", { permission: "webfetch", patterns: ["https://x"] })], 2));
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(ASK_PERMISSIONS);
    const by = Object.fromEntries(h.backend.replies.map((r: any) => [r.id, r.reply]));
    expect(by).toEqual({ p1: "once", p2: "reject" });
  });

  it("allow-all with rules does not resume a session bound under auto (its ruleset allows what a rule must see): a fresh one, stamped", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, { scripts: [reply("one")] }, { runStore: store }); // auto: the allow-all ruleset
    await streamText(first.server, "hi", "ctx-aa");
    await first.server.registry.drain();
    expect((await store.getBinding("ctx-aa"))?.session.meta).not.toHaveProperty("permissions");

    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "bash" }, answer: { decline: true } }] };
    const second = serve(ctx.config, { scripts: [reply("two"), reply("three")], existingSessions: ["ses_1"] }, { runStore: store });
    await streamText(second.server, "again", "ctx-aa");
    await second.server.registry.drain();
    expect(second.backend.calls.filter((c) => c === "sessionCreate")).toHaveLength(1);
    expect(second.backend.calls).not.toContain("sessionGet:ses_1");
    expect((await store.getBinding("ctx-aa"))?.session.meta).toMatchObject({ permissions: "2" });

    await streamText(second.server, "and again", "ctx-aa");
    expect(second.backend.calls.filter((c) => c === "sessionCreate")).toHaveLength(1); // now resumed
  });

  it("allow-all without rules resumes a session bound under auto (nothing to see)", async () => {
    const store = new InMemoryRunStore();
    const first = serve(ctx.config, { scripts: [reply("one")] }, { runStore: store });
    await streamText(first.server, "hi", "ctx-bb");
    await first.server.registry.drain();
    ctx.config.interactions = { mode: "allow-all" };
    const second = serve(ctx.config, { scripts: [reply("two")], existingSessions: ["ses_1"] }, { runStore: store });
    await streamText(second.server, "again", "ctx-bb");
    expect(second.backend.calls.filter((c) => c === "sessionCreate")).toHaveLength(0);
  });

  it("an MCP decline rule matches under allow-all (the MCP servers are known to the turn) and the server list is refreshed", async () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { action: "mcp" }, answer: { decline: true } }] };
    ctx.config.mcp = { vault: { type: "local", command: ["node", "vault.js"] } } as never;
    const h = boot(asking([perm("m1", { permission: "vault_vault_code", patterns: ["*"], always: ["*"] }), perm("p1")], 2));
    let listed = 0;
    h.backend.mcpStatus = async () => { listed++; return { vault: { status: "connected" } }; };
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(listed).toBeGreaterThan(0);
    const by = Object.fromEntries(h.backend.replies.map((r: any) => [r.id, r.reply]));
    expect(by).toEqual({ m1: "reject", p1: "once" });
  });

  it("policy-allow-all counts as nobody asked", () => {
    expect(nobodyWasAsked({ outcome: "unavailable", reason: "x", code: "policy-allow-all" })).toBe(true);
  });

  it("the default mode keeps its defaults (auto-approve on, nothing translated)", () => {
    const p = new OpenCodeProvider(ctx.config);
    expect((p as any).config).toBe(ctx.config);
  });

  it.each([
    ["autoApprovePermissions", "features.autoApprovePermissions is false, allow-all needs true"],
    ["autoAnswerQuestions", "features.autoAnswerQuestions is false, allow-all needs true"],
  ] as const)("an explicit %s: false is refused naming both settings", (key, message) => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.features[key] = false;
    expect(() => new OpenCodeProvider(ctx.config)).toThrow('interactions.mode "allow-all" contradicts');
    expect(() => new OpenCodeProvider(ctx.config)).toThrow(message);
  });
});
