/**
 * `interactions.mode: "allow-all"`: autoApprove / autoAnswer effectively on, the allow-all ruleset, nobody asked,
 * a contradicting setting refused at start-up.
 */

import { describe, expect, it } from "vitest";
import { stateName, summarizeEvent } from "@a2a-wrapper/core";
import { FakeBackend, assistant, idle, text, type Script } from "./helpers/fake-backend.js";
import { serve, useConfig } from "./helpers/harness.js";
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
