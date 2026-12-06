/**
 * The bridge's permission requests and questions through core's interactions (scripted bridge).
 *
 * Only an explicit allow approves; a deny, a cancel, a timeout, a dead bridge or a request nobody can take all answer the
 * bridge with a denial. The prompt timeout does not run while a person decides.
 */

import { describe, expect, it } from "vitest";
import { ACTION_RISK, stateName } from "@a2a-wrapper/core";
import { toAnswer, toInteraction, type BridgeAsk } from "../antigravity/interactions.js";
import { resolveConfig } from "../config/loader.js";
import { sleep, serve, until, useWorkspace } from "./helpers/harness.js";
import type { InteractionsConfig } from "../config/types.js";

const ctx = useWorkspace();

const permission = (askId = "a1", extra: Record<string, unknown> = {}) => ({
  kind: "permission_request",
  askId,
  tool: "run_command",
  args: { command_line: "echo hi", token: "s3cret" },
  ...extra,
});

async function running(interactions?: InteractionsConfig) {
  if (interactions) ctx.config.interactions = interactions;
  const h = serve(ctx.config, ["manual"]);
  const live = h.server.startStream({ text: "do it", contextId: "ctx" });
  await until(() => h.bridge.calls.length === 1);
  await until(() => live.events.length >= 1);
  const taskId = (live.events[0] as any).payload.value.id as string;
  return { ...h, live, taskId, run: h.bridge.calls[0]!.live! };
}

function inputRequired(events: any[]) {
  const e = events.find((x: any) => x.payload.$case === "statusUpdate" && stateName(x.payload.value.status.state) === "input-required");
  if (!e) return undefined;
  const parts = e.payload.value.status.message.parts;
  const text = parts.map((p: any) => p.content?.value).find((v: any) => typeof v === "string") as string;
  const data = parts.map((p: any) => p.content?.value).find((v: any) => v && typeof v === "object")!;
  return { text, data, code: /`\d+ ([A-Z0-9]{4})`/.exec(text)?.[1] };
}

const finish = (run: { pushAll(...e: Array<Record<string, unknown>>): void }) => run.pushAll({ kind: "completed", text: "done" });
const dataReply = (value: unknown) => [{ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "application/json" }];

describe("ask mode", () => {
  const ask = { mode: "ask", timeoutMs: 60_000 } as const;

  it("parks the task as input-required, and only the allow reply approves", async () => {
    const h = await running(ask);
    h.run.pushAll(permission());
    const { events } = await h.live.done;
    const prompt = inputRequired(events)!;
    expect(prompt.data.interaction).toMatchObject({
      kind: "permission",
      title: "Use run_command",
      subject: { tool: "run_command", action: "execute", command: "echo hi", risk: "high" },
    });
    expect(prompt.data.interaction.options.map((o: any) => o.kind)).toEqual(["allow_once", "reject_once"]);
    expect(JSON.stringify(prompt.data)).not.toContain("s3cret");
    expect(h.bridge.answers).toEqual([]);

    const reply = h.server.send({ text: `1 ${prompt.code}`, contextId: "ctx", taskId: h.taskId });
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]).toEqual({ askId: "a1", answer: { approved: true } });
    finish(h.run);
    expect(stateName((await reply).status.state)).toBe("completed");
  });

  it("a deny reply denies", async () => {
    const h = await running(ask);
    h.run.pushAll(permission());
    await h.live.done;
    const reply = h.server.send({ text: "no", contextId: "ctx", taskId: h.taskId });
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]!.answer).toEqual({ approved: false });
    finish(h.run);
    await reply;
  });

  it("a cancel while waiting denies and the task is canceled", async () => {
    const h = await running(ask);
    h.run.pushAll(permission());
    await h.live.done;
    const canceled = await h.server.cancel(h.taskId);
    expect(stateName(canceled.status.state)).toBe("canceled");
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]!.answer).toEqual({ approved: false });
    expect(h.bridge.canceled).toContain(h.taskId);
  });

  it("onTimeout deny lets the run go on, denied", async () => {
    const h = await running({ mode: "ask", timeoutMs: 40, onTimeout: "deny" });
    h.run.pushAll(permission());
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]!.answer).toEqual({ approved: false });
    finish(h.run);
    await until(async () => stateName((await h.server.getTask(h.taskId)).status.state) === "completed");
  });

  it("onTimeout fail (default) denies and fails the task", async () => {
    const h = await running({ mode: "ask", timeoutMs: 40 });
    h.run.pushAll(permission());
    await until(async () => stateName((await h.server.getTask(h.taskId)).status.state) === "failed");
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]!.answer).toEqual({ approved: false });
  });

  it("the prompt timeout does not run while a person decides, and runs again afterwards", async () => {
    ctx.config.timeouts.prompt = 150;
    const h = await running(ask);
    h.run.pushAll(permission());
    await h.live.done;
    await sleep(350);
    expect(h.bridge.canceled).toEqual([]);
    const reply = h.server.send({ text: "no", contextId: "ctx", taskId: h.taskId });
    await until(() => h.bridge.canceled.length === 1);
    expect(stateName((await reply).status.state)).toBe("failed");
  });

  it("a bridge that dies while a request is open fails the task", async () => {
    const h = await running(ask);
    h.run.pushAll(permission());
    await h.live.done;
    h.run.die("Antigravity bridge exited (3, null)");
    await until(async () => stateName((await h.server.getTask(h.taskId)).status.state) === "failed");
  });

  it("a bridge that ends the turn with a request open leaves it unapproved", async () => {
    const h = await running(ask);
    h.run.pushAll(permission());
    await h.live.done;
    finish(h.run);
    await until(async () => stateName((await h.server.getTask(h.taskId)).status.state) === "completed");
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]!.answer).toEqual({ approved: false });
  });

  it("presents a model question and sends the answer back", async () => {
    const h = await running(ask);
    h.run.pushAll({
      kind: "question_request",
      askId: "q",
      questions: [{ question: "Which color?", options: [{ id: "1", text: "red" }, { id: "2", text: "blue" }] }],
    });
    const { events } = await h.live.done;
    const prompt = inputRequired(events)!;
    expect(prompt.data.interaction).toMatchObject({ kind: "question", title: "Which color?" });
    const reply = h.server.send({
      contextId: "ctx",
      taskId: h.taskId,
      parts: dataReply({ interactionId: prompt.data.interactionId, answers: { q0: { optionIds: ["2"] } } }),
    });
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]).toEqual({ askId: "q", answer: { answers: [{ optionIds: ["2"] }] } });
    finish(h.run);
    await reply;
  });
});

describe("auto mode with rules: nobody is asked", () => {
  it("one MCP rule {action: mcp, mcpServer} matches by server (what it does not match is denied)", async () => {
    const h = await running({ autoAnswer: [{ match: { action: "mcp", mcpServer: "docs" }, answer: { kind: "allow_once" } }] });
    h.run.pushAll(permission("v", { tool: "get_secret", server: "vault", args: {} }), permission("d", { tool: "get_secret", server: "docs", args: {} }));
    await until(() => h.bridge.answers.length === 2);
    expect(Object.fromEntries(h.bridge.answers.map((a) => [a.askId, a.answer.approved]))).toEqual({ v: false, d: true });
    finish(h.run);
    await h.live.done;
  });

  it("a rule answers what it matches, the rest is denied", async () => {
    const h = await running({ autoAnswer: [{ match: { tool: "srv/echo", action: "mcp" }, answer: { kind: "allow_once" } }] });
    h.run.pushAll(permission("mcp", { tool: "echo", server: "srv", args: {} }), permission("sh"));
    await until(() => h.bridge.answers.length === 2);
    expect(Object.fromEntries(h.bridge.answers.map((a) => [a.askId, a.answer.approved]))).toEqual({ mcp: true, sh: false });
    finish(h.run);
    const { events } = await h.live.done;
    expect(inputRequired(events)).toBeUndefined();
  });
});

describe("mapping", () => {
  it("only the allow option approves", () => {
    const event = permission() as unknown as BridgeAsk;
    const by = { id: "x", kind: "user" } as const;
    expect(toAnswer(event, { outcome: "selected", optionId: "allow", by })).toEqual({ approved: true });
    for (const result of [
      { outcome: "selected", optionId: "reject", by },
      { outcome: "declined", by },
      { outcome: "expired" },
      { outcome: "canceled" },
      { outcome: "withdrawn" },
      { outcome: "unavailable", reason: "x" },
    ] as const) {
      expect(toAnswer(event, result)).toEqual({ approved: false });
    }
  });

  it("classifies file edits, sub-agents and unknown tools", () => {
    const of = (tool: string, args: Record<string, unknown> = {}) =>
      (toInteraction({ kind: "permission_request", taskId: "t", askId: "a", tool, args }) as any).subject;
    expect(of("create_file", { path: "/w/a.txt" })).toMatchObject({ action: "edit", risk: "high", resources: ["/w/a.txt"] });
    expect(of("invoke_subagent")).toMatchObject({ action: "subagent", risk: "high" });
    expect(of("something_new")).toMatchObject({ tool: "something_new", risk: "medium" });
  });

  it("an MCP request carries the server and the tool on their own, the same as on every provider", () => {
    const of = (tool: string, server?: string) =>
      (toInteraction({ kind: "permission_request", taskId: "t", askId: "a", tool, ...(server ? { server } : {}), args: {} }) as any).subject;
    expect(of("echo", "srv")).toMatchObject({ tool: "srv/echo", action: "mcp", mcpServer: "srv", mcpTool: "echo", risk: ACTION_RISK.mcp });
    expect(of("run_command").mcpServer).toBeUndefined();
  });

  it("risk labels follow the common table (ACTION_RISK): reads are low, like on every other provider", () => {
    const risk = (tool: string, server?: string) =>
      (toInteraction({ kind: "permission_request", taskId: "t", askId: "a", tool, ...(server ? { server } : {}), args: {} }) as any).subject.risk;
    for (const t of ["view_file", "list_directory", "search_directory", "find_file"]) expect(risk(t), t).toBe(ACTION_RISK.read);
    for (const t of ["search_web", "read_url_content"]) expect(risk(t), t).toBe(ACTION_RISK.fetch);
    for (const t of ["run_command", "run_workflow"]) expect(risk(t), t).toBe(ACTION_RISK.execute);
    for (const t of ["create_file", "edit_file"]) expect(risk(t), t).toBe(ACTION_RISK.edit);
    expect(risk("invoke_subagent")).toBe(ACTION_RISK.subagent);
    expect(risk("schedule")).toBe(ACTION_RISK.schedule);
    expect(risk("echo", "srv")).toBe(ACTION_RISK.mcp);
  });

  it("marks a cut description as truncated", () => {
    const of = (content: string) =>
      toInteraction({ kind: "permission_request", taskId: "t", askId: "a", tool: "create_file", args: { content } }).description!;
    expect(of("short")).not.toContain("truncated");
    expect(of("x".repeat(5000))).toMatch(/\[truncated: \d+ more characters not shown\]$/);
  });

  it("INTERACTIONS_MODE sets the mode", () => {
    process.env["INTERACTIONS_MODE"] = "ask";
    try {
      expect(resolveConfig().interactions).toEqual({ mode: "ask" });
    } finally {
      delete process.env["INTERACTIONS_MODE"];
    }
  });
});
