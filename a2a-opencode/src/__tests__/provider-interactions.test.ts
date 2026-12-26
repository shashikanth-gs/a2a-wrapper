/**
 * Permission requests and questions through core's interactions.
 *
 * Default (`interactions.mode: "auto"`, no rules): nobody is asked and the wrapper answers as it always did (`always`, or reject
 * with `features.autoApprovePermissions: false`; the first option of every question, or reject). With rules or `ask` core decides:
 * rules answer what they match, and `ask` sends what no rule answers to the A2A client as `input-required`; the server's pending
 * request resumes on the reply. Only an explicit allow approves; everything else rejects, and the model is told.
 */

import { describe, expect, it } from "vitest";
import { ACTION_RISK, matchAutoAnswer, resolveInteractionPolicy, stateName, summarizeEvent, summarizeTask } from "@a2a-wrapper/core";
import { FakeBackend, assistant, idle, text, type Script } from "./helpers/fake-backend.js";
import { serve, sleep, until, useConfig } from "./helpers/harness.js";
import { ASK_PERMISSIONS, AUTO_ALLOW_PERMISSIONS, mcpPermissionPrefix, mcpServerOf, sessionPermissions } from "../opencode/sessions.js";
import { toV2Permissions } from "../opencode/client-v2.js";
import { ContextBuildRefusedError } from "../opencode/provider.js";
import {
  ALWAYS,
  ONCE,
  REJECT,
  UNAVAILABLE_MESSAGE,
  legacyPermissionReply,
  legacyQuestionAnswers,
  nobodyWasAsked,
  SUBAGENT_V1_WARNING,
  permissionInteraction,
  permissionReply,
  questionAnswers,
  questionInteraction,
} from "../opencode/interactions.js";
import { interactionPolicyOf } from "../server/index.js";
import type { InteractionsConfig } from "../config/types.js";

const ctx = useConfig();

const perm = (id = "per_1", over: Record<string, unknown> = {}) => ({
  type: "permission.asked",
  properties: { id, sessionID: "ses_1", permission: "bash", patterns: ["echo hi > perm.txt"], metadata: { command: "echo hi > perm.txt" }, always: ["echo *"], ...over },
});
const question = (id = "que_1") => ({
  type: "question.asked",
  properties: {
    id,
    sessionID: "ses_1",
    questions: [{ question: "Which fruit?", header: "Fruit", options: [{ label: "Apple", description: "crisp" }, { label: "Banana", description: "soft" }], multiple: false, custom: true }],
  },
});

/** A script that raises `ask` events, waits until the server was answered `n` times, then answers. */
const asking = (events: unknown[], n = 1, answer = "finished"): Script => async ({ emit, backend, sleep: nap, sessionId }) => {
  emit(assistant("m1", {}, sessionId));
  for (const e of events) emit(e);
  const t0 = Date.now();
  while (backend.replies.length < n && Date.now() - t0 < 4000) await nap(5);
  emit(text(answer, sessionId));
  emit(idle(sessionId));
};

function boot(opts: { interactions?: InteractionsConfig; script: Script; kind?: "v1" | "v2" }) {
  if (opts.interactions) ctx.config.interactions = opts.interactions;
  return serve(ctx.config, new FakeBackend({ kind: opts.kind ?? "v1", scripts: [opts.script] }));
}

/** The text and structured part of the input-required status a stream carries. */
function inputRequired(events: any[]) {
  const e = events.find((x: any) => x.payload.$case === "statusUpdate" && stateName(x.payload.value.status.state) === "input-required");
  if (!e) return undefined;
  const parts = e.payload.value.status.message.parts;
  const t = parts.map((p: any) => p.content?.value).find((v: any) => typeof v === "string") as string;
  const data = parts.map((p: any) => p.content?.value).find((v: any) => v && typeof v === "object")!;
  return { text: t, data, code: /`\d+ ([A-Z0-9]{4})`/.exec(t)?.[1] };
}
const dataReply = (value: unknown) => [{ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "application/json" }];
const taskIdOf = (events: any[]) => (events[0] as any).payload.value.id as string;

describe("default policy (auto): the headless behaviour is unchanged", () => {
  it("replies `always` to a permission request and nobody is asked", async () => {
    const h = boot({ script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(inputRequired(events)).toBeUndefined();
    expect(summarizeEvent(events.at(-1))).toMatchObject({ state: "completed" });
    expect(h.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "always" }]);
  });

  it("features.autoApprovePermissions false rejects", async () => {
    ctx.config.features.autoApprovePermissions = false;
    const h = boot({ script: asking([perm()]) });
    await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(h.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "reject" }]);
  });

  it("answers a question with the first option of every question; features.autoAnswerQuestions false rejects it", async () => {
    const a = boot({ script: asking([question()]) });
    await a.server.stream({ text: "do it", contextId: "ctx" });
    expect(a.backend.replies).toEqual([{ kind: "question", id: "que_1", answers: [["Apple"]] }]);

    ctx.config.features.autoAnswerQuestions = false;
    const b = boot({ script: asking([question()]) });
    await b.server.stream({ text: "do it", contextId: "ctx" });
    expect(b.backend.replies).toEqual([{ kind: "question", id: "que_1", rejected: true }]);
  });

  it("an explicit auto mode with no rules is the same", async () => {
    const h = boot({ interactions: { mode: "auto" }, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(inputRequired(events)).toBeUndefined();
    expect(h.backend.replies[0]).toMatchObject({ reply: "always" });
  });

  it("new sessions allow every tool up front (so nothing asks), as they always did; none when auto-approve is off", async () => {
    const a = boot({ script: asking([], 0) });
    await a.server.stream({ text: "x", contextId: "ctx" });
    expect(a.backend.sessions.get("ses_1")?.opts?.permission).toEqual(AUTO_ALLOW_PERMISSIONS);

    ctx.config.features.autoApprovePermissions = false;
    const b = boot({ script: asking([], 0) });
    await b.server.stream({ text: "x", contextId: "ctx" });
    expect(b.backend.sessions.get("ses_1")?.opts?.permission).toBeUndefined();
  });

  it("autoAnswer rules answer what they match even in auto mode; the rest keeps the wrapper's own answer", async () => {
    const h = boot({
      interactions: { mode: "auto", autoAnswer: [{ match: { tool: "bash", risk: "high" }, answer: { kind: "allow_once" } }, { match: { tool: "webfetch" }, answer: { decline: true } }] },
      script: asking([perm("p1"), perm("p2", { permission: "webfetch", patterns: ["https://x"], metadata: {} }), perm("p3", { permission: "read", patterns: ["a.txt"] })], 3),
    });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(inputRequired(events)).toBeUndefined();
    const by = Object.fromEntries(h.backend.replies.map((r) => [r.id, r.reply]));
    expect(by).toEqual({ p1: "once", p2: "reject", p3: "always" });
  });
});

describe("ask mode: permission requests reach the client", () => {
  const ask = { mode: "ask", timeoutMs: 60_000 } as const;

  it("new sessions ask for what has side effects (reads stay allowed), instead of allowing everything", async () => {
    const h = boot({ interactions: ask, script: asking([], 0) });
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(ASK_PERMISSIONS);
    // Fails closed: everything asks first, then what is harmless is allowed (see the matcher test below for what that decides).
    expect(ASK_PERMISSIONS[0]).toEqual({ permission: "*", pattern: "*", action: "ask" });
    expect(ASK_PERMISSIONS.filter((r) => r.action === "allow" && r.pattern === "*").map((r) => r.permission)).toEqual(["read", "glob", "grep", "list", "todowrite", "todoread", "lsp", "skill", "question"]);
  });

  it("parks the task as input-required (stream ends), and an allow-once reply resumes the server request", async () => {
    const h = boot({ interactions: ask, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const taskId = taskIdOf(events);
    const prompt = inputRequired(events)!;
    expect(prompt.data.interaction).toMatchObject({ kind: "permission", title: "Allow bash?", subject: { tool: "bash", action: "execute", command: "echo hi > perm.txt", risk: "high" } });
    expect(prompt.data.interaction.options.map((o: any) => o.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    expect(prompt.text).toContain("echo *"); // what "always" would save
    expect(h.backend.replies).toEqual([]);

    const done = await h.server.send({ text: `1 ${prompt.code}`, contextId: "ctx", taskId });
    expect(stateName(done.status.state)).toBe("completed");
    expect(h.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "once" }]);
  });

  it("`always allow` is a reply the client must choose", async () => {
    const h = boot({ interactions: ask, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const prompt = inputRequired(events)!;
    await h.server.send({ text: `2 ${prompt.code}`, contextId: "ctx", taskId: taskIdOf(events) });
    expect(h.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "always" }]);
  });

  it("a text deny rejects with the fixed message; a structured deny carries the client's feedback to the model", async () => {
    const a = boot({ interactions: ask, script: asking([perm()]) });
    const first = await a.server.stream({ text: "do it", contextId: "ctx" });
    await a.server.send({ text: "no", contextId: "ctx", taskId: taskIdOf(first.events) });
    expect(a.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "reject", message: "The user denied this request." }]);

    const b = boot({ interactions: ask, script: asking([perm()]) });
    const second = await b.server.stream({ text: "do it", contextId: "ctx" });
    const p = inputRequired(second.events)!;
    await b.server.send({ parts: dataReply({ interactionId: p.data.interactionId, outcome: "selected", optionId: "reject", feedback: "use the staging server instead" }), contextId: "ctx", taskId: taskIdOf(second.events) } as never);
    expect(b.backend.replies).toEqual([{ kind: "permission", id: "per_1", reply: "reject", message: "use the staging server instead" }]);
  });

  it("an unanswered request expires (onTimeout deny): rejected, and the turn goes on", async () => {
    const h = boot({ interactions: { mode: "ask", timeoutMs: 80, onTimeout: "deny" }, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    // the stream ends at input-required; the expiry rejects the request on the server
    expect(inputRequired(events)).toBeDefined();
    await until(() => h.backend.replies.length === 1, 2000, "the expiry");
    expect(h.backend.replies[0]).toMatchObject({ reply: "reject", message: "Nobody answered this request in time, so it was denied." });
    await h.server.registry.drain();
  });

  it("the default `fail` timeout fails the task and rejects the server request", async () => {
    const h = boot({ interactions: { mode: "ask", timeoutMs: 80 }, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const taskId = taskIdOf(events);
    await until(() => h.backend.replies.length === 1, 2000, "the expiry");
    expect(h.backend.replies[0]).toMatchObject({ reply: "reject" });
    await sleep(50);
    expect(summarizeTask(await h.server.getTask(taskId)).state).toBe("failed");
  });

  it("a request answered elsewhere (a rejection cancels every pending request of the session) withdraws the ask: no second reply", async () => {
    const h = boot({ interactions: ask, script: asking([perm("p1"), perm("p2")], 1) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const taskId = taskIdOf(events);
    const prompt = inputRequired(events)!;
    // the server drops p2 when someone rejects it in the TUI: it says so with a `replied` event
    h.backend.emit({ type: "permission.replied", properties: { sessionID: "ses_1", requestID: "p2", reply: "reject" } });
    await sleep(30);
    await h.server.send({ text: `1 ${prompt.code}`, contextId: "ctx", taskId });
    await sleep(30);
    expect(h.backend.replies.map((r) => r.id)).toEqual(["p1"]); // p2 was withdrawn, never replied to by us
  });

  it("pending requests of another session are not ours to answer", async () => {
    const h = boot({ script: asking([], 0) });
    h.backend.pendingPermissions = [{ id: "other", sessionID: "ses_99", permission: "bash", patterns: [], metadata: {}, always: [] }, { id: "mine", sessionID: "ses_1", permission: "bash", patterns: [], metadata: {}, always: [] }];
    await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(h.backend.replies.map((r) => r.id)).toEqual(["mine"]);
  });

  it("the prompt timeout does not run while a person decides", async () => {
    ctx.config.timeouts.prompt = 120;
    const h = boot({ interactions: ask, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const prompt = inputRequired(events)!;
    await sleep(400); // longer than the prompt timeout
    const done = await h.server.send({ text: `1 ${prompt.code}`, contextId: "ctx", taskId: taskIdOf(events) });
    expect(stateName(done.status.state)).toBe("completed");
    expect(JSON.stringify(summarizeTask(done))).toContain("finished");
  });
});

describe("ask mode: questions reach the client", () => {
  const ask = { mode: "ask", timeoutMs: 60_000 } as const;

  it("a question becomes a question interaction; the picked option goes back as the answer", async () => {
    const h = boot({ interactions: ask, script: asking([question()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    const p = inputRequired(events)!;
    expect(p.data.interaction).toMatchObject({
      kind: "question",
      questions: [{ id: "q0", header: "Fruit", prompt: "Which fruit?", options: [{ id: "0", label: "Apple" }, { id: "1", label: "Banana" }], allowFreeform: true }],
    });
    const done = await h.server.send({
      parts: dataReply({ interactionId: p.data.interactionId, outcome: "answered", answers: { q0: { optionIds: ["1"] } } }),
      contextId: "ctx",
      taskId: taskIdOf(events),
    } as never);
    expect(stateName(done.status.state)).toBe("completed");
    expect(h.backend.replies).toEqual([{ kind: "question", id: "que_1", answers: [["Banana"]] }]);
  });

  it("free text wins over options; a declined question is rejected on the server", async () => {
    const a = boot({ interactions: ask, script: asking([question()]) });
    const first = await a.server.stream({ text: "do it", contextId: "ctx" });
    const p = inputRequired(first.events)!;
    await a.server.send({ parts: dataReply({ interactionId: p.data.interactionId, outcome: "answered", answers: { q0: { freeText: "Mango" } } }), contextId: "ctx", taskId: taskIdOf(first.events) } as never);
    expect(a.backend.replies).toEqual([{ kind: "question", id: "que_1", answers: [["Mango"]] }]);

    const b = boot({ interactions: ask, script: asking([question()]) });
    const second = await b.server.stream({ text: "do it", contextId: "ctx" });
    const q = inputRequired(second.events)!;
    await b.server.send({ parts: dataReply({ interactionId: q.data.interactionId, declined: true }), contextId: "ctx", taskId: taskIdOf(second.events) } as never);
    expect(b.backend.replies).toEqual([{ kind: "question", id: "que_1", rejected: true }]);
  });

  it("works the same against a 2.x server (the client turns a form into a question)", async () => {
    const h = boot({ kind: "v2", interactions: ask, script: asking([perm()]) });
    const { events } = await h.server.stream({ text: "do it", contextId: "ctx" });
    expect(inputRequired(events)).toBeDefined();
  });
});

/** The MCP server the wrapper registers, as a configured server and as the OpenCode server reports it. */
const vault = { type: "local", command: ["node", "vault.js"] } as never;
const mcpPerm = (id = "per_m", over: Record<string, unknown> = {}) =>
  perm(id, { permission: "vault_vault_code", patterns: ["*"], metadata: {}, always: ["*"], ...over });

function bootMcp(opts: { interactions?: InteractionsConfig; script: Script; kind?: "v1" | "v2"; servers?: Record<string, unknown>; reported?: string[] }) {
  ctx.config.mcp = (opts.servers ?? { vault }) as never;
  const h = boot(opts);
  h.backend.mcpStatus = async () => Object.fromEntries([...Object.keys(ctx.config.mcp ?? {}), ...(opts.reported ?? [])].map((n) => [n, { status: "connected" }]));
  return h;
}

describe("ask mode: MCP tools ask like every other tool", () => {
  const ask = { mode: "ask", timeoutMs: 60_000 } as const;
  const asked = (rules: Array<{ permission: string; action: string }> | undefined) => (rules ?? []).filter((r) => r.action === "ask").map((r) => r.permission);

  it("a new session gets the fail-closed ask ruleset, with no per-server rules (a server nobody listed asks too)", async () => {
    const h = bootMcp({ interactions: ask, script: asking([], 0), servers: { vault, "my.ware house": vault }, reported: ["from-opencode-config"] });
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(ASK_PERMISSIONS);
  });

  it("when the OpenCode server cannot list its MCP servers the session is created all the same, with the same rules", async () => {
    const h = bootMcp({ interactions: ask, script: asking([mcpPerm()]) });
    // registration (at start-up) still sees the server; the listing a new session asks for fails
    const status = h.backend.mcpStatus;
    const create = h.backend.sessionCreate.bind(h.backend);
    let failing = false;
    h.backend.mcpStatus = async () => { if (failing) throw new Error("mcp.list: HTTP 500"); return status.call(h.backend); };
    h.backend.sessionCreate = async (...a: Parameters<typeof create>) => { failing = true; return create(...a); };
    const { events } = await h.server.stream({ text: "x", contextId: "ctx" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(ASK_PERMISSIONS);
    // the configured server is still named; one only OpenCode knows is still asked, just as a plain tool
    expect(inputRequired(events)!.data.interaction.subject).toMatchObject({ action: "mcp", tool: "vault_vault_code" });
  });

  it("the server list is read when a session is created, not on every turn; only a 1.x server, which can lose its MCP servers, is asked once per turn", async () => {
    for (const [kind, perTurn] of [["v2", 0], ["v1", 1]] as const) {
      let listed = 0;
      const h = bootMcp({ kind, interactions: ask, script: asking([], 0) });
      const status = h.backend.mcpStatus;
      h.backend.mcpStatus = async () => { listed++; return status.call(h.backend); };
      await h.server.stream({ text: "x", contextId: "ctx" });
      const afterFirst = listed;
      await h.server.stream({ text: "y", contextId: "ctx" });
      expect(listed - afterFirst, kind).toBe(perTurn);
    }
  });

  it("the same against a 2.x backend", async () => {
    const h = bootMcp({ kind: "v2", interactions: ask, script: asking([], 0) });
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(asked(h.backend.sessions.get("ses_1")?.opts?.permission as never)).toContain("*");
  });

  it("auto mode is untouched: the same allow-everything ruleset, no per-server rules", async () => {
    const h = bootMcp({ script: asking([], 0) });
    await h.server.stream({ text: "x", contextId: "ctx" });
    expect(h.backend.sessions.get("ses_1")?.opts?.permission).toEqual(AUTO_ALLOW_PERMISSIONS);
  });

  it("an MCP tool request parks the task as an MCP interaction; allow once lets it run", async () => {
    const h = bootMcp({ interactions: ask, script: asking([mcpPerm()]) });
    const { events } = await h.server.stream({ text: "use the vault", contextId: "ctx" });
    const prompt = inputRequired(events)!;
    expect(prompt.data.interaction).toMatchObject({
      kind: "permission",
      title: "Allow vault_vault_code?",
      subject: { tool: "vault_vault_code", action: "mcp", mcpServer: "vault", mcpTool: "vault_code", risk: "medium", detail: { mcpServer: "vault", mcpTool: "vault_code" } },
    });
    expect(h.backend.replies).toEqual([]); // nothing is decided before the client answers
    const done = await h.server.send({ text: `1 ${prompt.code}`, contextId: "ctx", taskId: taskIdOf(events) });
    expect(stateName(done.status.state)).toBe("completed");
    expect(h.backend.replies).toEqual([{ kind: "permission", id: "per_m", reply: "once" }]);
  });

  it("deny, a timeout and a cancel reject the request (the model is told); nothing allows it", async () => {
    const a = bootMcp({ interactions: ask, script: asking([mcpPerm()]) });
    const first = await a.server.stream({ text: "use the vault", contextId: "ctx" });
    await a.server.send({ text: "no", contextId: "ctx", taskId: taskIdOf(first.events) });
    expect(a.backend.replies).toEqual([{ kind: "permission", id: "per_m", reply: "reject", message: "The user denied this request." }]);

    const b = bootMcp({ interactions: { mode: "ask", timeoutMs: 80, onTimeout: "deny" }, script: asking([mcpPerm()]) });
    await b.server.stream({ text: "use the vault", contextId: "ctx" });
    await until(() => b.backend.replies.length === 1, 2000, "the expiry");
    expect(b.backend.replies[0]).toMatchObject({ reply: "reject", message: "Nobody answered this request in time, so it was denied." });
    await b.server.registry.drain();

    const c = bootMcp({ interactions: ask, script: asking([mcpPerm()]) });
    const third = await c.server.stream({ text: "use the vault", contextId: "ctx" });
    await c.server.cancel(taskIdOf(third.events));
    await until(() => c.backend.replies.length === 1, 2000, "the cancel");
    expect(c.backend.replies[0]).toMatchObject({ reply: "reject", message: "The task was canceled." });
  });

  it("autoAnswer rules see MCP requests as `action: mcp`, and by their permission name as `tool`", async () => {
    const allow = bootMcp({ interactions: { ...ask, autoAnswer: [{ match: { action: "mcp" }, answer: { kind: "allow_once" } }] }, script: asking([mcpPerm()]) });
    expect(inputRequired((await allow.server.stream({ text: "x", contextId: "ctx" })).events)).toBeUndefined();
    expect(allow.backend.replies).toEqual([{ kind: "permission", id: "per_m", reply: "once" }]);

    const byTool = bootMcp({ interactions: { ...ask, autoAnswer: [{ match: { tool: "vault_vault_code" }, answer: { decline: true } }] }, script: asking([mcpPerm()]) });
    expect(inputRequired((await byTool.server.stream({ text: "x", contextId: "ctx" })).events)).toBeUndefined();
    expect(byTool.backend.replies[0]).toMatchObject({ reply: "reject" });

    // a rule for MCP does not answer other tools
    const other = bootMcp({ interactions: { ...ask, autoAnswer: [{ match: { action: "mcp" }, answer: { kind: "allow_once" } }] }, script: asking([perm()]) });
    expect(inputRequired((await other.server.stream({ text: "x", contextId: "ctx" })).events)).toBeDefined();
  });

  it("an mcpServer rule matches by server, also in auto mode (the servers label the request whatever the mode), and with a my.vault style name", async () => {
    const rule = { match: { action: "mcp", mcpServer: "vault" }, answer: { decline: true as const } };
    const inAsk = bootMcp({ interactions: { ...ask, autoAnswer: [rule] }, script: asking([mcpPerm()]) });
    expect(inputRequired((await inAsk.server.stream({ text: "x", contextId: "ctx" })).events)).toBeUndefined();
    expect(inAsk.backend.replies[0]).toMatchObject({ reply: "reject" });

    const inAuto = bootMcp({ interactions: { mode: "auto", autoAnswer: [rule] }, script: asking([mcpPerm()]) });
    expect(inputRequired((await inAuto.server.stream({ text: "x", contextId: "ctx" })).events)).toBeUndefined();
    expect(inAuto.backend.replies[0]).toMatchObject({ reply: "reject" });

    const dotted = bootMcp({
      interactions: { ...ask, autoAnswer: [{ match: { mcpServer: "my.vault", mcpTool: "vault code" }, answer: { decline: true } }] },
      servers: { "my.vault": vault },
      script: asking([mcpPerm("per_d", { permission: "my_vault_vault_code" })]),
    });
    expect(inputRequired((await dotted.server.stream({ text: "x", contextId: "ctx" })).events)).toBeUndefined();
    expect(dotted.backend.replies[0]).toMatchObject({ reply: "reject" });
  });

  it("a request from a sub-agent's session names the MCP tool too", async () => {
    const h = bootMcp({ interactions: ask, script: asking([mcpPerm("per_c", { sessionID: "ses_child" })]) });
    h.backend.sessions.set("ses_child", { id: "ses_child", title: "check (@general subagent)" });
    h.backend.parents.set("ses_child", "ses_1");
    const { events } = await h.server.stream({ text: "use the vault", contextId: "ctx" });
    expect(inputRequired(events)!.data.interaction).toMatchObject({ title: expect.stringContaining("Allow vault_vault_code? (sub-agent"), subject: { action: "mcp" } });
  });

  it("features.autoApprovePermissions only answers what nobody is asked; it does not turn the ask off", async () => {
    ctx.config.features.autoApprovePermissions = true;
    const h = bootMcp({ interactions: ask, script: asking([mcpPerm()]) });
    expect(inputRequired((await h.server.stream({ text: "x", contextId: "ctx" })).events)).toBeDefined();
    expect(h.backend.replies).toEqual([]);
  });
});

describe("MCP permission names", () => {
  it("OpenCode names an MCP tool `<server>_<tool>`, the server with anything but [A-Za-z0-9_-] as `_`", () => {
    expect(mcpPermissionPrefix("vault")).toBe("vault");
    expect(mcpPermissionPrefix("my.va ult-2")).toBe("my_va_ult-2");
  });

  it("mcpServerOf finds the server of a tool, the longest one when names overlap, and nothing for other tools", () => {
    expect(mcpServerOf("vault_vault_code", ["vault"])).toEqual({ server: "vault", tool: "vault_code" });
    expect(mcpServerOf("a_b_tool", ["a", "a_b"])).toEqual({ server: "a_b", tool: "tool" });
    expect(mcpServerOf("my_va_ult-2_x", ["my.va ult-2"])).toEqual({ server: "my.va ult-2", tool: "x" });
    expect(mcpServerOf("bash", ["vault"])).toBeUndefined();
    expect(mcpServerOf("vault_", ["vault"])).toBeUndefined();
    expect(mcpServerOf("vault_x", undefined)).toBeUndefined();
    // OpenCode's own names are never an MCP tool, whatever the servers are called
    expect(mcpServerOf("external_directory", ["external"])).toBeUndefined();
    expect(mcpServerOf("doom_loop", ["doom"])).toBeUndefined();
    expect(mcpServerOf("experimental_image_generate", ["experimental"])).toBeUndefined();
    expect(mcpServerOf("opencode_watch_mcp_event", ["opencode"])).toBeUndefined();
    expect(mcpServerOf("plan_enter", ["plan"])).toBeUndefined();
  });

  it("sessionPermissions: the ask ruleset under `ask`; the other policies are what they were", () => {
    expect(sessionPermissions({ ask: true, autoApprove: true })).toEqual(ASK_PERMISSIONS);
    expect(sessionPermissions({ ask: true, autoApprove: false })).toEqual(ASK_PERMISSIONS);
    expect(sessionPermissions({ ask: false, autoApprove: true })).toEqual(AUTO_ALLOW_PERMISSIONS);
    expect(sessionPermissions({ ask: false, autoApprove: false })).toBeUndefined();
  });

  it("risk labels follow the common table (ACTION_RISK); one MCP rule matches the subject", () => {
    const risk = (permission: string, servers: string[] = []) =>
      (permissionInteraction({ id: "p", sessionID: "s", permission, patterns: [], metadata: {}, always: [] } as never, undefined, servers) as any).subject.risk;
    expect(risk("read")).toBe(ACTION_RISK.read);
    expect(risk("webfetch")).toBe(ACTION_RISK.fetch);
    expect(risk("vault_x", ["vault"])).toBe(ACTION_RISK.mcp);
    expect(risk("bash")).toBe(ACTION_RISK.execute);
    expect(risk("edit")).toBe(ACTION_RISK.edit);
    const policy = resolveInteractionPolicy({ mode: "auto", autoAnswer: [{ match: { action: "mcp", mcpServer: "vault" }, answer: { decline: true } }] });
    const req = { id: "p", sessionID: "s", permission: "vault_vault_code", patterns: ["*"], metadata: {}, always: [] } as never;
    expect(matchAutoAnswer(policy, { ...permissionInteraction(req, undefined, ["vault"]), id: "i" } as never)).toMatchObject({ outcome: "selected", optionId: "reject" });
    expect(matchAutoAnswer(policy, { ...permissionInteraction(req, undefined, ["other"]), id: "i" } as never)).toBeUndefined();
  });

  it("an MCP request is only recognised for a known server (a name that is no server's stays a plain tool)", () => {
    const req = { id: "p", sessionID: "s", permission: "vault_vault_code", patterns: ["*"], metadata: {}, always: ["*"] } as never;
    expect((permissionInteraction(req, undefined, ["vault"]) as any).subject).toMatchObject({ action: "mcp", mcpServer: "vault", mcpTool: "vault_code", risk: "medium" });
    expect((permissionInteraction(req) as any).subject.mcpServer).toBeUndefined();
    expect((permissionInteraction(req) as any).subject.action).toBeUndefined();
    expect((permissionInteraction(req, undefined, ["other"]) as any).subject.action).toBeUndefined();
  });
});

/**
 * OpenCode's matcher as the 1.19.6 and 2.3.2 binaries have it: `*` matches anything, `?` one character, a trailing ` *` is optional,
 * case-insensitive, and the LAST matching rule decides (no match asks). The agent's own rules come first and start with `*: allow`.
 */
function decide(permission: string, pattern: string, ...rulesets: Array<ReadonlyArray<{ permission: string; pattern: string; action: string }>>): string {
  const match = (value: string, glob: string) => {
    let r = glob.replaceAll("\\", "/").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
    if (r.endsWith(" .*")) r = r.slice(0, -3) + "( .*)?";
    return new RegExp("^" + r + "$", "si").test(value.replaceAll("\\", "/"));
  };
  return rulesets.flat().findLast((r) => match(permission, r.permission) && match(pattern, r.pattern))?.action ?? "ask";
}
const AGENT_DEFAULTS = [
  { permission: "*", pattern: "*", action: "allow" },
  { permission: "doom_loop", pattern: "*", action: "ask" },
  { permission: "external_directory", pattern: "*", action: "ask" },
  { permission: "question", pattern: "*", action: "deny" },
  { permission: "read", pattern: "*", action: "allow" },
  { permission: "read", pattern: "*.env", action: "ask" },
  { permission: "read", pattern: "*.env.*", action: "ask" },
  { permission: "read", pattern: "*.env.example", action: "allow" },
  { permission: "question", pattern: "*", action: "allow" },
];

describe("the ask ruleset against OpenCode's matcher (the agent's `*: allow` default, last match wins)", () => {
  const verdict = (permission: string, pattern = "*") => decide(permission, pattern, AGENT_DEFAULTS, ASK_PERMISSIONS);

  it("asks for everything with a side effect, and for every name nobody listed (fail closed)", () => {
    for (const name of ["bash", "shell", "edit", "task", "subagent", "webfetch", "websearch", "codesearch", "vault_vault_code", "Vault_x", "github_create_issue",
      "external_directory", "doom_loop", "experimental_image_generate", "opencode_watch_mcp_event", "mycustomtool", "plan_enter"]) {
      expect(verdict(name), name).toBe("ask");
    }
  });

  it("allows reading and what has nothing to decide", () => {
    for (const name of ["read", "glob", "grep", "list", "todowrite", "todoread", "lsp", "skill", "question"]) expect(verdict(name, "src/a.ts"), name).toBe("allow");
  });

  it("keeps OpenCode's own protection of .env files, which the read allow would otherwise hide", () => {
    expect(verdict("read", "src/a.ts")).toBe("allow");
    expect(verdict("read", ".env")).toBe("ask");
    expect(verdict("read", "app/.env.local")).toBe("ask");
    expect(verdict("read", ".env.example")).toBe("allow");
  });

  it("the rules the wrapper sends 2.x give the same verdicts (`shell` and `subagent` included)", () => {
    const v2 = toV2Permissions(ASK_PERMISSIONS)!.map((r) => ({ permission: r.action, pattern: r.resource, action: r.effect }));
    expect(v2.filter((r) => r.permission === "shell" || r.permission === "subagent").map((r) => r.permission)).toEqual(["shell", "subagent"]);
    for (const [name, pattern] of [["shell", "*"], ["subagent", "general"], ["vault_vault_code", "*"], ["read", "a.ts"], ["read", ".env"], ["lsp", "*"], ["something_new", "*"]] as const) {
      expect(decide(name, pattern, AGENT_DEFAULTS, v2), name).toBe(decide(name, pattern, AGENT_DEFAULTS, ASK_PERMISSIONS));
    }
  });
});

describe("OpenCode 1.x: the sub-agent limit is said where the decision is made", () => {
  const req = { id: "p", sessionID: "s", permission: "task", patterns: ["general"], metadata: {}, always: ["*"] } as never;
  it("\"Allow task?\" on a 1.x server warns that the sub-agent's tools will not ask; on 2.x (which inherits the rules) it does not", () => {
    expect((permissionInteraction(req, undefined, [], "v1") as any).description).toContain(SUBAGENT_V1_WARNING);
    expect((permissionInteraction(req, undefined, [], "v2") as any).description).not.toContain("WITHOUT asking");
    expect((permissionInteraction({ ...(req as any), permission: "bash" } as never, undefined, [], "v1") as any).description).not.toContain("WITHOUT asking");
  });

  it("the turn passes the backend generation (a v1 fake: the question carries the warning)", async () => {
    const h = boot({ kind: "v1", interactions: { mode: "ask", timeoutMs: 60_000 }, script: asking([perm("p1", { permission: "task", patterns: ["general"], metadata: {} })]) });
    const { events } = await h.server.stream({ text: "x", contextId: "ctx" });
    expect(inputRequired(events)!.data.interaction.description).toContain("WITHOUT asking");
  });
});

describe("the mapping", () => {
  it("permissionInteraction describes the request: tool, resources, what `always` saves, and the three options", () => {
    const i = permissionInteraction({ id: "p", sessionID: "s", permission: "edit", patterns: ["src/a.ts"], metadata: {}, always: ["src/*"] } as never) as any;
    expect(i).toMatchObject({ kind: "permission", title: "Allow edit?", subject: { tool: "edit", action: "edit", risk: "high", resources: ["src/a.ts"] }, options: [ONCE, ALWAYS, REJECT] });
    expect(i.description).toContain("src/*");
    expect((permissionInteraction({ id: "p", sessionID: "s", permission: "read", patterns: [], metadata: {}, always: [] } as never) as any).subject).toMatchObject({ action: "read", risk: "low" });
    expect((permissionInteraction({ id: "p", sessionID: "s", permission: "mcp", patterns: [], metadata: {}, always: [] } as never) as any).subject).toMatchObject({ action: "mcp" });
  });

  it("only an explicit selection of an allow option approves; everything else rejects with a message", () => {
    expect(permissionReply({ outcome: "selected", optionId: "once", by: { id: "u", kind: "user" } })).toEqual({ reply: "once" });
    expect(permissionReply({ outcome: "selected", optionId: "always", by: { id: "u", kind: "user" } })).toEqual({ reply: "always" });
    expect(permissionReply({ outcome: "selected", optionId: "reject", feedback: "no", by: { id: "u", kind: "user" } })).toEqual({ reply: "reject", message: "no" });
    for (const outcome of ["declined", "dismissed", "canceled", "expired", "withdrawn"] as const) {
      expect(permissionReply({ outcome } as never).reply).toBe("reject");
    }
    expect(permissionReply({ outcome: "unavailable", reason: "x" })).toEqual({ reply: "reject", message: UNAVAILABLE_MESSAGE });
  });

  it("nobodyWasAsked reads the typed code, not the text", () => {
    expect(nobodyWasAsked({ outcome: "unavailable", reason: "whatever", code: "policy-auto" })).toBe(true);
    expect(nobodyWasAsked({ outcome: "unavailable", reason: "whatever", code: "interactions-disabled" })).toBe(true);
    expect(nobodyWasAsked({ outcome: "unavailable", reason: "malformed", code: "invalid-request" })).toBe(false);
    expect(nobodyWasAsked({ outcome: "unavailable", reason: "nobody is asked" })).toBe(false);
    expect(nobodyWasAsked({ outcome: "canceled" })).toBe(false);
  });

  it("the wrapper's own answers when nobody is asked", () => {
    expect(legacyPermissionReply(true)).toBe("always");
    expect(legacyPermissionReply(false)).toBe("reject");
    expect(legacyQuestionAnswers({ id: "q", sessionID: "s", questions: [{ question: "a", header: "h", options: [{ label: "x", description: "" }] }, { question: "b", header: "h", options: [] }] } as never)).toEqual([["x"], [""]]);
  });

  it("questionAnswers maps options to labels, several picks to several labels, nothing to undefined", () => {
    const req = { id: "q", sessionID: "s", questions: [{ question: "a", header: "h", options: [{ label: "x" }, { label: "y" }], multiple: true }] } as never;
    expect(questionAnswers({ outcome: "answered", answers: { q0: { optionIds: ["0", "1"] } }, by: { id: "u", kind: "user" } }, req)).toEqual([["x", "y"]]);
    expect(questionAnswers({ outcome: "answered", answers: {}, by: { id: "u", kind: "user" } }, req)).toEqual([[]]);
    expect(questionAnswers({ outcome: "declined", by: { id: "u", kind: "user" } }, req)).toBeUndefined();
    const i = questionInteraction({ id: "q", sessionID: "s", questions: [{ question: "a", header: "", options: [], custom: false }] } as never) as any;
    expect(i.questions[0]).toMatchObject({ allowFreeform: false });
  });

  it("interactionPolicyOf passes on only what the operator set", () => {
    ctx.config.interactions = { mode: "ask", timeoutMs: 5, onTimeout: "deny", autoAnswer: [{ match: { tool: "read" }, answer: { kind: "allow_once" } }] };
    expect(interactionPolicyOf(ctx.config)).toEqual({ mode: "ask", timeoutMs: 5, onTimeout: "deny", autoAnswer: [{ match: { tool: "read" }, answer: { kind: "allow_once" } }] });
    ctx.config.interactions = undefined as never;
    expect(interactionPolicyOf(ctx.config)).toEqual({});
  });
});

describe("POST /context/build under ask", () => {
  it("is refused (its session allows every tool and answers every request itself); in auto mode it is still allowed to run", async () => {
    const h = boot({ interactions: { mode: "ask", timeoutMs: 60_000 }, script: asking([], 0) });
    await expect(h.provider.buildContext("write the context")).rejects.toBeInstanceOf(ContextBuildRefusedError);
    expect(h.backend.calls).not.toContain("sessionCreate");
  });
});
