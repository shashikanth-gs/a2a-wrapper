/**
 * Tasks a persistent store kept from an earlier process, and store failures, end to end through `createProviderServer`.
 * "Restart" is a new server object over the same stores.
 */
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { DefaultExecutionEventBus, ServerCallContext } from "@a2a-js/sdk/server";
import { CoreExecutor } from "../../a2a/core-executor.js";
import { testMessage } from "../../a2a/test-server.js";
import { RunRegistry } from "../../runtime/run-registry.js";
import { createProviderServer, type ProviderServerHandle, type ProviderServerOptions } from "../../server/factory.js";
import type { BaseAgentConfig } from "../../config/types.js";
import type { CoreInteractionRequest, CoreInteractionResult, PendingInteraction, ProviderExecutor } from "../../model/index.js";
import { InMemoryRunStore, type RunStore } from "../../runtime/run-store.js";
import { InMemoryTaskStore, type TaskRecord, type TaskStore } from "../../runtime/task-store.js";

// Below the ports a system gives to any connection (Linux: from 32768): one of those may be taken at any time.
let nextPort = 20900;
const makeConfig = (): Required<BaseAgentConfig> =>
  ({
    agentCard: {
      name: "orphan-test",
      description: "test",
      protocolVersion: "0.3.0",
      version: "1.0.0",
      skills: [],
      defaultInputModes: ["text"],
      defaultOutputModes: ["text"],
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    server: { port: nextPort++, hostname: "127.0.0.1", advertiseHost: "localhost", advertiseProtocol: "http" as const },
    backend: {},
    session: { titlePrefix: "t", reuseByContext: true, ttl: 3600000, cleanupInterval: 300000 },
    features: { streamArtifactChunks: false },
    timeouts: { prompt: 600000 },
    logging: { level: "info" },
    mcp: {},
  }) as Required<BaseAgentConfig>;

const secretQuestion: CoreInteractionRequest = { kind: "question", title: "Token", questions: [{ id: "token", prompt: "Token?", secret: true }] };
const SECRET = "hunter2-hunter2";

/** `hang` never finishes; `secret` asks a secret question; `held` asks it with a provider handle; else echo. */
function makeProvider(reattach = false) {
  const answers: CoreInteractionResult[] = [];
  const inputs: string[] = [];
  const abortOrphan = vi.fn(async () => ({ stopped: "confirmed" as const, session: "reusable" as const }));
  const reattached = vi.fn();
  const provider: ProviderExecutor = {
    info: () => ({ id: "fake", displayName: "Fake", inputModes: ["text/plain"], outputModes: ["text/plain"] }),
    initialize: async () => {},
    shutdown: async () => {},
    abortOrphan,
    ...(reattach
      ? {
          reattach: async (pending: readonly PendingInteraction[], runs: Parameters<NonNullable<ProviderExecutor["reattach"]>>[1]) => {
            reattached();
            await new Promise((r) => setTimeout(r, 30));
            const view = runs.view(pending[0]!.taskId)!;
            void view.ask(secretQuestion, { handle: pending[0]!.handle! }).then((a) => {
              answers.push(a);
              view.complete({ text: "resumed" });
            });
          },
        }
      : {}),
    async run(req, run) {
      const text = (req.input[0] as { text?: string }).text ?? "";
      inputs.push(JSON.stringify(req.input));
      if (text === "hang") return new Promise<void>(() => {});
      if (text === "secret") answers.push(await run.ask(secretQuestion));
      if (text === "secret-then-work") {
        answers.push(await run.ask(secretQuestion));
        return new Promise<void>(() => {});
      }
      if (text === "held") answers.push(await run.ask(secretQuestion, { handle: "backend-1" }));
      run.complete({ text: `echo: ${text}` });
    },
  };
  return { provider, answers, inputs, abortOrphan, reattached };
}

class SpyStore extends InMemoryTaskStore {
  readonly saved: TaskRecord[] = [];
  override async save(record: TaskRecord): Promise<void> {
    this.saved.push(structuredClone(record));
    await super.save(record);
  }
}

const servers: ProviderServerHandle[] = [];
let output: string[] = [];
beforeEach(() => {
  output = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a) => void output.push(a.map(String).join(" ")));
});
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (h) =>
        new Promise<void>((r) => {
          h.server.closeAllConnections?.();
          h.server.close(() => r());
        }),
    ),
  );
  vi.restoreAllMocks();
});

let sent = 0;
const message = (text: string, extra: Record<string, unknown> = {}) => ({ messageId: `o-${++sent}`, role: "ROLE_USER", parts: [{ text }], ...extra });
const structured = (taskId: string, interactionId: string) => ({
  messageId: `o-${++sent}`,
  role: "ROLE_USER",
  taskId,
  parts: [{ data: { interactionId, answers: { token: { text: SECRET } } }, mediaType: "application/json" }],
});

async function boot(options: ProviderServerOptions, reattach = false) {
  const p = makeProvider(reattach);
  const handle = await createProviderServer(makeConfig(), p.provider, options);
  servers.push(handle);
  if (!handle.server.listening) await once(handle.server, "listening");
  const rpc = async (method: string, params: unknown): Promise<any> =>
    (await request(handle.server).post("/a2a/jsonrpc").set("A2A-Version", "1.0").send({ jsonrpc: "2.0", id: 1, method, params })).body;
  const send = (text: string, extra: Record<string, unknown> = {}, now = false) =>
    rpc("SendMessage", { message: message(text, extra), ...(now ? { configuration: { returnImmediately: true } } : {}) });
  const get = async (id: string) => (await rpc("GetTask", { id })).result;
  return { handle, rpc, send, get, ...p };
}

const stores = (policy: Record<string, unknown> = {}) => {
  const taskStore = new SpyStore();
  const runStore = new InMemoryRunStore();
  const volatile: ProviderServerOptions = { taskStore, registry: { interactionPolicy: { mode: "ask", ...policy } } };
  const durable: ProviderServerOptions = { taskStore, registry: { store: runStore, interactionPolicy: { mode: "ask", ...policy } } };
  return { taskStore, runStore, volatile, durable };
};

/** A server with a task parked on a secret question. */
async function park(options: ProviderServerOptions, text = "secret", reattach = false) {
  const a = await boot(options, reattach);
  const task = (await a.send(text)).result.task;
  expect(task.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
  await a.handle.registry.drain();
  const interactionId = task.status.message.parts.find((p: any) => p.data)?.data.interactionId as string;
  expect(interactionId).toBeTruthy();
  return { a, taskId: task.id as string, interactionId };
}

describe("a late reply to a task an earlier process parked on a secret question", () => {
  const rows = [
    { name: "(a) task store only, text reply", runStore: false, sweep: true, kind: "text" },
    { name: "(b) task store only, structured reply", runStore: false, sweep: true, kind: "structured" },
    { name: "(c) both stores, no start-up sweep, text reply", runStore: true, sweep: false, kind: "text" },
    { name: "(c) both stores, no start-up sweep, structured reply", runStore: true, sweep: false, kind: "structured" },
    { name: "(d) both stores, start-up sweep", runStore: true, sweep: true, kind: "text" },
  ] as const;

  it.each(rows)("$name: rejected, stored nowhere, never given to the provider", async (row) => {
    const s = stores();
    const options = row.runStore ? s.durable : s.volatile;
    const { taskId, interactionId } = await park(options);
    const b = await boot({ ...options, sweepOnStart: row.sweep });
    const reply =
      row.kind === "text" ? await b.send(SECRET, { taskId }) : await b.rpc("SendMessage", { message: structured(taskId, interactionId) });
    expect(reply.error?.message).toMatch(/terminal state/);
    expect((await b.get(taskId)).status.state).toBe("TASK_STATE_FAILED");
    expect(b.inputs).toEqual([]);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
    expect(JSON.stringify(await b.get(taskId))).not.toContain(SECRET);
    if (row.runStore) expect(JSON.stringify(await s.runStore.listPending(taskId))).not.toContain(SECRET);
  });

  it("streaming reply: rejected the same way", async () => {
    const s = stores();
    const { taskId } = await park(s.volatile);
    const b = await boot(s.volatile);
    const res = await request(b.handle.server)
      .post("/a2a/jsonrpc")
      .set("A2A-Version", "1.0")
      .send({ jsonrpc: "2.0", id: 1, method: "SendStreamingMessage", params: { message: message(SECRET, { taskId }) } });
    expect(res.text).toMatch(/terminal state/);
    expect(b.inputs).toEqual([]);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });

  it("a store that was down during the start-up sweep: the task is ended when a client next names it", async () => {
    const s = stores();
    const { taskId } = await park(s.durable);
    let down = true;
    const flaky: TaskStore = {
      save: async (r) => {
        if (down) throw new Error("down");
        await s.taskStore.save(r);
      },
      load: (k) => s.taskStore.load(k),
      list: (q) => s.taskStore.list(q),
    };
    const b = await boot({ ...s.durable, taskStore: flaky });
    // Still unfinished and the store still down: the reply is refused, not run.
    expect((await b.send(SECRET, { taskId })).error?.message).toBe("task store unavailable");
    down = false;
    expect((await b.send(SECRET, { taskId })).error?.message).toMatch(/terminal state/);
    expect(b.inputs).toEqual([]);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });

  it("a redaction check that fails rejects the save instead of storing the answer", async () => {
    const s = stores();
    const inner = s.runStore;
    let broken = false;
    const getPending = inner.getPending.bind(inner);
    inner.getPending = async (t, i) => {
      if (broken) throw new Error("run db down");
      return getPending(t, i);
    };
    const { a, taskId, interactionId } = await park(s.durable);
    broken = true;
    const reply = await a.rpc("SendMessage", { message: structured(taskId, interactionId) });
    expect(reply.error?.message).toBe("the task could not be saved");
    expect(a.answers).toEqual([]);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });
});

describe("a text reply that the expiry of its secret question overtakes", () => {
  /**
   * The reply passes the check while the run is live; the SDK's own load of the task returns only once the question has
   * expired and the run is gone. `terminal` says what the store does with the `failed` write of the expiry.
   */
  async function overtaken(terminal: "slow" | "lost") {
    const inner = new SpyStore();
    let armed = false;
    let loads = 0;
    let server!: ProviderServerHandle;
    const taskStore: TaskStore = {
      save: async (r) => {
        if (r.state === "failed") {
          await new Promise((res) => setTimeout(res, 300));
          if (terminal === "lost") throw new Error("down");
        }
        await inner.save(r);
      },
      list: (q) => inner.list(q),
      load: async (k) => {
        const found = await inner.load(k);
        // 1 is the check before the request, 2 is the SDK's.
        if (armed && ++loads === 2) await vi.waitFor(() => expect(server.registry.isLive(k.id)).toBe(false), { timeout: 3000 });
        return found;
      },
    };
    const { a, taskId } = await park({ taskStore, registry: { interactionPolicy: { mode: "ask", timeoutMs: 400 } } });
    server = a.handle;
    armed = true;
    await a.send(SECRET, { taskId });
    await a.handle.registry.drain();
    await new Promise((res) => setTimeout(res, 400));
    return { a, taskId, inner };
  }

  it("neither stores the answer nor reopens the finished task", async () => {
    const { a, taskId, inner } = await overtaken("slow");
    expect(JSON.stringify(inner.saved)).not.toContain(SECRET);
    expect((await a.get(taskId)).status.state).toBe("TASK_STATE_FAILED");
    expect(a.inputs).toHaveLength(1);
  });

  it("does not store the answer even when the terminal write was lost, so the late save lands", async () => {
    const { a, inner } = await overtaken("lost");
    expect(JSON.stringify(inner.saved)).toContain("answer to a secret question removed");
    expect(JSON.stringify(inner.saved)).not.toContain(SECRET);
    expect(a.inputs).toHaveLength(1);
  });

  it("a reply after the question expired and the run went on is stored redacted", async () => {
    const s = stores({ timeoutMs: 100, onTimeout: "deny" });
    const a = await boot(s.durable);
    const parked = (await a.send("secret-then-work")).result.task;
    expect(parked.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
    await vi.waitFor(() => expect(a.answers).toMatchObject([{ outcome: "expired" }]));
    await a.handle.registry.drain();
    expect(a.handle.registry.isLive(parked.id)).toBe(true);
    await a.send(SECRET, { taskId: parked.id });
    expect(JSON.stringify(s.taskStore.saved)).toContain("answer to a secret question removed");
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });

  it("fails closed when the records cannot be read", async () => {
    const s = stores({ timeoutMs: 100, onTimeout: "deny" });
    let broken = false;
    const listPending = s.runStore.listPending.bind(s.runStore);
    s.runStore.listPending = async (t) => {
      if (broken) throw new Error("run db down");
      return listPending(t);
    };
    const a = await boot(s.durable);
    const parked = (await a.send("secret-then-work")).result.task;
    await vi.waitFor(() => expect(a.answers).toHaveLength(1));
    await a.handle.registry.drain();
    broken = true;
    expect((await a.send(SECRET, { taskId: parked.id })).error?.message).toBe("the task could not be saved");
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });
});

describe("the reason an orphan is failed with", () => {
  const reasonOf = async (b: Awaited<ReturnType<typeof boot>>, taskId: string) => (await b.get(taskId)).status.message.parts[0].text;

  it("says the final state was not saved when the run record is finished", async () => {
    const s = stores();
    const { taskId } = await park(s.durable);
    const record = (await s.runStore.getRun(taskId))!;
    await s.runStore.putRun({ ...record, state: "completed" });
    expect(await reasonOf(await boot(s.durable), taskId)).toBe("the run ended (completed) but the task's final state was not saved");
  });

  it("does not claim a restart when there is no run record", async () => {
    const s = stores();
    const { taskId } = await park(s.volatile);
    expect(await reasonOf(await boot(s.volatile), taskId)).toBe("the task was interrupted: nothing is running it");
  });
});

describe("tasks that are not orphans are left alone", () => {
  it("a running task, and a task waiting behind it in the context's lane", async () => {
    const s = stores();
    const a = await boot(s.durable);
    const first = (await a.send("hang", { contextId: "c1" }, true)).result.task;
    const second = (await a.send("next", { contextId: "c1" }, true)).result.task;
    for (const t of [first, second]) expect((await a.get(t.id)).status.state).not.toBe("TASK_STATE_FAILED");
    const more = await a.send("and more", { taskId: first.id });
    expect(more.error).toBeUndefined();
    expect((await a.get(first.id)).status.state).not.toBe("TASK_STATE_FAILED");
    expect(a.abortOrphan).not.toHaveBeenCalled();
  });

  it("a parked task with a live run is read and answered as before", async () => {
    const s = stores();
    const { a, taskId } = await park(s.volatile);
    expect((await a.get(taskId)).status.state).toBe("TASK_STATE_INPUT_REQUIRED");
    expect((await a.send(SECRET, { taskId })).result.task.status.state).toBe("TASK_STATE_COMPLETED");
    expect(a.answers).toMatchObject([{ outcome: "answered" }]);
  });

  it("a run that ended while the store is still behind is not overwritten, and takes no more messages", async () => {
    const inner = new InMemoryTaskStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const taskStore: TaskStore = {
      load: (k) => inner.load(k),
      list: (q) => inner.list(q),
      save: async (r) => {
        if (r.state === "completed") await gate;
        await inner.save(r);
      },
    };
    const a = await boot({ taskStore });
    const task = (await a.send("hi", {}, true)).result.task;
    await vi.waitFor(() => expect(a.handle.registry.isLive(task.id)).toBe(false));
    await a.handle.registry.drain(); // the run record is terminal and its tombstone gone; only the task store is behind
    expect((await a.get(task.id)).status.state).not.toBe("TASK_STATE_FAILED");
    expect((await a.send("late", { taskId: task.id })).error?.message).toMatch(/has ended/);
    release();
    await vi.waitFor(async () => expect((await a.get(task.id)).status.state).toBe("TASK_STATE_COMPLETED"));
    expect(a.inputs).toHaveLength(1);
  });

  it.each([true, false])("a task reattach can restore stays open (start-up sweep: %s), and is reattached once", async (sweepOnStart) => {
    const s = stores();
    const { taskId } = await park(s.durable, "held", true);
    const b = await boot({ ...s.durable, sweepOnStart }, true);
    const reads = await Promise.all([b.get(taskId), b.get(taskId), b.get(taskId)]);
    expect(reads.map((t) => t.status.state)).toEqual(Array(3).fill("TASK_STATE_INPUT_REQUIRED"));
    expect(b.reattached).toHaveBeenCalledTimes(1);
    const done = (await b.send(SECRET, { taskId })).result.task;
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect(b.answers).toMatchObject([{ outcome: "answered", answers: { token: { text: SECRET } } }]);
    expect(b.inputs).toEqual([]);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain(SECRET);
  });

  it("a reply racing the lazy reattach waits for it", async () => {
    const s = stores();
    const { taskId } = await park(s.durable, "held", true);
    const b = await boot({ ...s.durable, sweepOnStart: false }, true);
    const [, reply] = await Promise.all([b.get(taskId), b.send(SECRET, { taskId })]);
    expect(reply.result.task.status.state).toBe("TASK_STATE_COMPLETED");
    expect(b.reattached).toHaveBeenCalledTimes(1);
    expect(b.inputs).toEqual([]);
  });
});

describe("a message that overtakes the end of a run", () => {
  it("is not run as a new turn by the executor", async () => {
    const p = makeProvider();
    const registry = new RunRegistry({ provider: p.provider });
    const executor = new CoreExecutor(registry);
    const ctx = (task?: unknown) =>
      ({ taskId: "t1", contextId: "c1", task, userMessage: testMessage({ text: SECRET }), context: new ServerCallContext() }) as never;
    await executor.execute(ctx(), new DefaultExecutionEventBus());
    expect(p.inputs).toHaveLength(1);
    await registry.drain();
    const published: any[] = [];
    const bus = new DefaultExecutionEventBus();
    bus.on("event", (e) => published.push(e));
    await executor.execute(ctx({ id: "t1", contextId: "c1", status: { state: 6 }, history: [], artifacts: [] }), bus);
    expect(p.inputs).toHaveLength(1);
    expect(published.map((e) => e.kind)).toEqual(["message"]);
  });
});

describe("reading an orphan", () => {
  it("concurrent requests end it once and abort its backend once; it reads as failed", async () => {
    const s = stores();
    const a = await boot(s.durable);
    const task = (await a.send("hang", {}, true)).result.task;
    await vi.waitFor(() => expect(a.inputs).toHaveLength(1));
    // Slow enough that the three requests overlap.
    const slow = <T>(ms: number, v: () => Promise<T>): Promise<T> => new Promise<void>((r) => setTimeout(r, ms)).then(v);
    const taskStore: TaskStore = {
      save: (r) => slow(300, () => s.taskStore.save(r)),
      load: (k) => slow(50, () => s.taskStore.load(k)),
      list: (q) => s.taskStore.list(q),
    };
    const b = await boot({ ...s.durable, taskStore, sweepOnStart: false });
    const before = s.taskStore.saved.length;
    const [x, y, z] = await Promise.all([b.get(task.id), b.get(task.id), b.send("late", { taskId: task.id })]);
    expect([x.status.state, y.status.state]).toEqual(["TASK_STATE_FAILED", "TASK_STATE_FAILED"]);
    expect(z.error?.message).toMatch(/terminal state/);
    expect(s.taskStore.saved.slice(before).map((r) => r.state)).toEqual(["failed"]);
    expect(b.abortOrphan).toHaveBeenCalledTimes(1);
    expect(b.inputs).toEqual([]);
  });

  it("resubscribing to it is refused as to any finished task", async () => {
    const s = stores();
    const { taskId } = await park(s.volatile);
    const b = await boot(s.volatile);
    const res = await request(b.handle.server)
      .post("/a2a/jsonrpc")
      .set("A2A-Version", "1.0")
      .send({ jsonrpc: "2.0", id: 1, method: "SubscribeToTask", params: { id: taskId } });
    expect(res.text).toMatch(/terminal state/);
  });
});

describe("the warning about the run store", () => {
  const warned = () => output.some((l) => /taskStore is set without a persistent run store/.test(l));

  it.each([
    ["no run store", {}, true],
    ["an explicit InMemoryRunStore", { store: new InMemoryRunStore() }, true],
    ["another run store", { store: new (class {
      private readonly inner = new InMemoryRunStore();
      constructor() {
        return new Proxy(this, { get: (_t, k) => (this.inner as any)[k]?.bind(this.inner) });
      }
    })() as unknown as RunStore }, false],
  ])("with %s", async (_name, registry, expected) => {
    await boot({ taskStore: new InMemoryTaskStore(), registry: registry as never });
    expect(warned()).toBe(expected);
  });

  it("not without a task store", async () => {
    await boot({});
    expect(warned()).toBe(false);
  });
});

describe("store errors do not reach clients", () => {
  const LEAK = "connect postgres://admin:S3CR3T@db.internal:5432/tasks ECONNREFUSED password=S3CR3T";
  const fail = async (): Promise<never> => {
    throw new Error(LEAK);
  };
  const clean = (text: string) => expect(text).not.toMatch(/S3CR3T|db\.internal|ECONNREFUSED|admin/);

  async function everyTransport(server: ProviderServerHandle["server"], taskId: string): Promise<string[]> {
    const rpc = (version: string, method: string, params: unknown) =>
      request(server).post("/a2a/jsonrpc").set("A2A-Version", version).send({ jsonrpc: "2.0", id: 1, method, params });
    const legacy = (extra: Record<string, unknown> = {}) => ({ kind: "message", messageId: `l-${++sent}`, role: "user", parts: [{ kind: "text", text: "hi" }], ...extra });
    const calls = [
      rpc("1.0", "SendMessage", { message: message("hi") }),
      rpc("1.0", "SendMessage", { message: message("hi", { taskId }) }),
      rpc("1.0", "SendMessage", { message: message("hi"), configuration: { returnImmediately: true } }),
      rpc("1.0", "GetTask", { id: taskId }),
      rpc("1.0", "ListTasks", {}),
      rpc("1.0", "CancelTask", { id: taskId }),
      rpc("1.0", "SendStreamingMessage", { message: message("hi") }),
      rpc("1.0", "SubscribeToTask", { id: taskId }),
      rpc("0.3", "message/send", { message: legacy() }),
      rpc("0.3", "message/stream", { message: legacy() }),
      rpc("0.3", "tasks/get", { id: taskId }),
      rpc("0.3", "tasks/cancel", { id: taskId }),
      request(server).post("/a2a/rest/message:send").set("A2A-Version", "1.0").send({ message: message("hi") }),
      request(server).post("/a2a/rest/message:stream").set("A2A-Version", "1.0").send({ message: message("hi") }),
      request(server).get(`/a2a/rest/tasks/${taskId}`).set("A2A-Version", "1.0"),
      request(server).get("/a2a/rest/tasks").set("A2A-Version", "1.0"),
      request(server).get(`/a2a/rest/v1/tasks/${taskId}`),
      request(server).post("/a2a/rest/v1/message:send").send({ message: { messageId: `r-${++sent}`, role: "ROLE_USER", content: [{ text: "hi" }] } }),
    ];
    const out: string[] = [];
    for (const call of calls) out.push((await call).text);
    return out;
  }

  it("a failing task store, on every transport; the log has the cause with credentials masked", async () => {
    const a = await boot({ taskStore: { save: fail, load: fail, list: fail } });
    const responses = await everyTransport(a.handle.server, "t-1");
    responses.forEach(clean);
    expect(responses.filter((r) => r.includes("task store unavailable")).length).toBeGreaterThanOrEqual(14);
    const logged = output.filter((l) => l.includes("task store unavailable"));
    expect(logged.some((l) => l.includes("db.internal") && l.includes("postgres://***@"))).toBe(true);
    expect(output.join("\n")).not.toContain("S3CR3T");
  });

  it("a failing run store", async () => {
    const s = stores();
    const { taskId } = await park(s.durable);
    const runStore = new Proxy({} as RunStore, { get: () => fail });
    const b = await boot({ taskStore: s.taskStore, sweepOnStart: false, registry: { store: runStore, interactionPolicy: { mode: "ask" } } });
    const responses = await everyTransport(b.handle.server, taskId);
    responses.push(JSON.stringify(await b.send("secret")));
    const hanging = (await b.send("hang", {}, true)).result?.task;
    if (hanging) {
      for (const delivery of ["queue", "steer", "interrupt"]) {
        responses.push(JSON.stringify(await b.send("x", { taskId: hanging.id, metadata: { "urn:a2a-wrapper:delivery": delivery } })));
      }
      responses.push(JSON.stringify(await b.get(hanging.id)));
    }
    responses.forEach(clean);
    expect(responses.some((r) => r.includes("run store unavailable"))).toBe(true);
    expect(JSON.stringify(s.taskStore.saved)).not.toContain("S3CR3T");
  });

  it("a failing sweep at start-up rejects with a message that carries no detail", async () => {
    const runStore = new Proxy({} as RunStore, { get: (_t, k) => (k === "then" ? undefined : fail) });
    await expect(createProviderServer(makeConfig(), makeProvider().provider, { registry: { store: runStore } })).rejects.toThrow(/^run store unavailable$/);
  });
});
