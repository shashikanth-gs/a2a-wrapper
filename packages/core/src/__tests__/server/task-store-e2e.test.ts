/**
 * The `taskStore` server option, end to end: HTTP, the SDK's real request handler, the run runtime. "Restart" is a new
 * server object over the same stores.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createProviderServer, type ProviderServerHandle, type ProviderServerOptions } from "../../server/factory.js";
import type { BaseAgentConfig } from "../../config/types.js";
import type { CoreInteractionRequest, CoreInteractionResult, ProviderExecutor } from "../../model/index.js";
import { InMemoryRunStore } from "../../runtime/run-store.js";
import { InMemoryTaskStore, type TaskRecord, type TaskStore } from "../../runtime/task-store.js";

// Below the ports a system gives to any connection (Linux: from 32768): one of those may be taken at any time.
let nextPort = 20800;
const makeConfig = (): Required<BaseAgentConfig> =>
  ({
    agentCard: {
      name: "task-store-test",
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

/** `hang` never finishes; `secret` asks a secret question and completes once answered; anything else is echoed. */
function makeProvider() {
  const answers: CoreInteractionResult[] = [];
  const hanging = vi.fn();
  const abortOrphan = vi.fn(async () => ({ stopped: true, session: "kept" as const }));
  const provider: ProviderExecutor = {
    info: () => ({ id: "fake", displayName: "Fake", inputModes: ["text/plain"], outputModes: ["text/plain"] }),
    initialize: async () => {},
    shutdown: async () => {},
    abortOrphan,
    async run(req, run) {
      const text = (req.input[0] as { text: string }).text;
      if (text === "hang") {
        hanging();
        return new Promise<void>(() => {});
      }
      if (text === "secret") answers.push(await run.ask(secretQuestion));
      run.event({ type: "text", text: `echo: ${text}` });
      run.complete({});
    },
  };
  return { provider, answers, abortOrphan, hanging };
}

/** The in-memory store, remembering every record written to it. */
class SpyStore extends InMemoryTaskStore {
  readonly saved: TaskRecord[] = [];
  get lastSaved(): TaskRecord | undefined {
    return this.saved[this.saved.length - 1];
  }
  override async save(record: TaskRecord): Promise<void> {
    this.saved.push(structuredClone(record));
    await super.save(record);
  }
}

const servers: ProviderServerHandle[] = [];
const stop = (h: ProviderServerHandle) =>
  new Promise<void>((r) => {
    h.server.closeAllConnections?.();
    h.server.close(() => r());
  });
afterEach(async () => {
  await Promise.all(servers.splice(0).map(stop));
});

let sent = 0;

async function boot(options: ProviderServerOptions) {
  const p = makeProvider();
  const handle = await createProviderServer(makeConfig(), p.provider, options);
  servers.push(handle);
  const rpc = async (method: string, params: unknown): Promise<any> =>
    (await request(handle.server).post("/a2a/jsonrpc").set("A2A-Version", "1.0").send({ jsonrpc: "2.0", id: 1, method, params })).body;
  const message = (text: string, extra: { taskId?: string; contextId?: string } = {}) => ({ messageId: `m-${++sent}`, role: "ROLE_USER", parts: [{ text }], ...extra });
  const send = (text: string, extra: { taskId?: string; contextId?: string; now?: boolean } = {}) => {
    const { now, ...ids } = extra;
    return rpc("SendMessage", { message: message(text, ids), ...(now ? { configuration: { returnImmediately: true } } : {}) });
  };
  const get = async (id: string) => (await rpc("GetTask", { id })).result;
  /** Start a task that never ends: returns once the provider is running it. */
  const startHanging = async () => {
    const task = (await send("hang", { now: true })).result.task;
    await vi.waitFor(() => expect(p.hanging).toHaveBeenCalled());
    expect(["TASK_STATE_SUBMITTED", "TASK_STATE_WORKING"]).toContain((await get(task.id)).status.state);
    return task.id as string;
  };
  return { handle, rpc, send, get, message, startHanging, ...p };
}

/** Both stores, to share between "processes". */
const persistent = (policy: Record<string, unknown> = {}) => {
  const taskStore = new SpyStore();
  const options: ProviderServerOptions = { taskStore, registry: { store: new InMemoryRunStore(), interactionPolicy: { mode: "ask", ...policy } } };
  return { taskStore, options };
};

describe("createProviderServer with a taskStore", () => {
  it("tasks/get and tasks/list still see a task after the server is recreated over the same store", async () => {
    const { options, taskStore } = persistent();
    const a = await boot(options);
    const done = (await a.send("hi", { contextId: "ctx-a" })).result.task;
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect(taskStore.saved.length).toBeGreaterThan(0);

    const b = await boot(options);
    const task = await b.get(done.id);
    expect(task.status.state).toBe("TASK_STATE_COMPLETED");
    expect(task.artifacts[0].parts[0].text).toBe("echo: hi");
    expect(task.history[0].parts[0].text).toBe("hi");
    const listed = (await b.rpc("ListTasks", { contextId: "ctx-a", includeArtifacts: true })).result;
    expect(listed.totalSize).toBe(1);
    expect(listed.tasks[0]).toMatchObject({ id: done.id, artifacts: [{ parts: [{ text: "echo: hi" }] }] });
    expect((await b.rpc("ListTasks", { contextId: "other" })).result.totalSize).toBe(0);
    expect((await b.rpc("GetTask", { id: done.id, historyLength: 0 })).result.history ?? []).toEqual([]);
    expect((await b.rpc("GetTask", { id: "unknown" })).error.code).toBe(-32001);
  });

  it("without the option nothing is shared between servers", async () => {
    const a = await boot({});
    const done = (await a.send("hi")).result.task;
    expect((await a.get(done.id)).status.state).toBe("TASK_STATE_COMPLETED");
    const b = await boot({});
    expect(await b.get(done.id)).toBeUndefined();
  });

  it("never writes a secret answer to the injected store", async () => {
    const { options, taskStore } = persistent();
    const a = await boot(options);
    const parked = (await a.send("secret")).result.task;
    expect(parked.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
    const secret = "hunter2-hunter2";
    const done = (await a.send(secret, { taskId: parked.id })).result.task;
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect(a.answers).toMatchObject([{ outcome: "answered", answers: { token: { text: secret } } }]);
    expect(taskStore.saved.length).toBeGreaterThan(1);
    expect(JSON.stringify(taskStore.saved)).not.toContain(secret);
    expect(JSON.stringify(await a.get(parked.id))).not.toContain(secret);
  });

  it("an interaction that expires while no client is attached is written to the injected store", async () => {
    const { options, taskStore } = persistent({ timeoutMs: 200 });
    const a = await boot(options);
    const parked = (await a.send("secret")).result.task;
    expect(parked.status.state).toBe("TASK_STATE_INPUT_REQUIRED");
    await vi.waitFor(() => expect(taskStore.lastSaved!.state).toBe("failed"), { timeout: 3000 });
    expect((await a.get(parked.id)).status.state).toBe("TASK_STATE_FAILED");
  });

  it("the startup sweep fails an interrupted task in the injected store", async () => {
    const { options, taskStore } = persistent();
    const a = await boot(options);
    const taskId = await a.startHanging();

    const b = await boot(options);
    expect((await b.get(taskId)).status.state).toBe("TASK_STATE_FAILED");
    expect(taskStore.lastSaved).toMatchObject({ id: taskId, state: "failed" });
    expect(b.abortOrphan).toHaveBeenCalled();
  });

  it("tasks/cancel of a task with no live run goes through the injected store and reaches abortOrphan", async () => {
    const { options, taskStore } = persistent();
    const a = await boot(options);
    const taskId = await a.startHanging();

    const b = await boot({ ...options, sweepOnStart: false });
    const canceled = (await b.rpc("CancelTask", { id: taskId })).result;
    expect(canceled.status.state).toBe("TASK_STATE_CANCELED");
    expect(taskStore.lastSaved).toMatchObject({ id: taskId, state: "canceled" });
    await vi.waitFor(() => expect(b.abortOrphan).toHaveBeenCalled());
  });

  it("a store that throws fails the requests, not the server", async () => {
    const inner = new InMemoryTaskStore();
    let down = false;
    const check = () => {
      if (down) throw new Error("store is down");
    };
    const taskStore: TaskStore = {
      save: async (r) => (check(), inner.save(r)),
      load: async (k) => (check(), inner.load(k)),
      list: async (q) => (check(), inner.list(q)),
    };
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const a = await boot({ taskStore });
      down = true;
      expect((await a.send("hi")).error).toBeDefined();
      expect((await a.send("hi", { now: true })).error).toBeDefined();
      expect((await a.rpc("GetTask", { id: "x" })).error).toBeDefined();
      expect((await a.rpc("ListTasks", {})).error).toBeDefined();
      const stream = await request(a.handle.server)
        .post("/a2a/jsonrpc")
        .set("A2A-Version", "1.0")
        .send({ jsonrpc: "2.0", id: 9, method: "SendStreamingMessage", params: { message: a.message("hi") } });
      expect(stream.text).toContain("error");
      await new Promise((r) => setTimeout(r, 50));
      down = false;
      expect((await a.send("again")).result.task.status.state).toBe("TASK_STATE_COMPLETED");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      errors.mockRestore();
    }
  });

  it("a store that starts failing in the middle of a run does not crash the server either", async () => {
    const inner = new InMemoryTaskStore();
    let writes = 0;
    let allowed = 1;
    const taskStore: TaskStore = {
      load: (k) => inner.load(k),
      list: (q) => inner.list(q),
      save: async (r) => {
        if (++writes > allowed) throw new Error("store is down");
        await inner.save(r);
      },
    };
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const a = await boot({ taskStore });
      await a.send("hi");
      await a.send("hi", { now: true });
      await new Promise((r) => setTimeout(r, 50));
      allowed = Infinity;
      expect((await a.send("again")).result.task.status.state).toBe("TASK_STATE_COMPLETED");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
      errors.mockRestore();
    }
  });

  it("works over a store that answers slowly", async () => {
    const inner = new InMemoryTaskStore();
    const slow = <T>(v: () => Promise<T>): Promise<T> => new Promise<void>((r) => setTimeout(r, 5)).then(v);
    const taskStore: TaskStore = { save: (r) => slow(() => inner.save(r)), load: (k) => slow(() => inner.load(k)), list: (q) => slow(() => inner.list(q)) };
    const a = await boot({ taskStore, registry: { interactionPolicy: { mode: "ask" } } });
    const parked = (await a.send("secret")).result.task;
    const done = (await a.send("pw", { taskId: parked.id })).result.task;
    expect(done.status.state).toBe("TASK_STATE_COMPLETED");
    expect((await a.get(parked.id)).artifacts[0].parts[0].text).toBe("echo: secret");
  });
});
