import { TaskState } from "@a2a-js/sdk";
import { describe, expect, it, vi } from "vitest";
import { toSdkTaskStore } from "../../a2a/task-store-adapter.js";
import { InMemoryTaskStore, type TaskRecord, type TaskStore } from "../../runtime/task-store.js";
import { callContext, sdkTask, taskStoreAdapterTests } from "./task-store-adapter-contract.js";

taskStoreAdapterTests("InMemoryTaskStore", () => new InMemoryTaskStore());

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

describe("the task store adapter", () => {
  it("gives the store the saves of one task one at a time, in call order, however slow each is", async () => {
    const inner = new InMemoryTaskStore();
    let n = 0;
    let running = 0;
    let overlapped = false;
    const slowFirst: TaskStore = {
      load: (k) => inner.load(k),
      list: (q) => inner.list(q),
      async save(r) {
        overlapped ||= running++ > 0;
        // Without the adapter's queue the first write would land last.
        await new Promise((res) => setTimeout(res, 40 - 10 * n++));
        await inner.save(r);
        running--;
      },
    };
    const store = toSdkTaskStore(slowFirst);
    await Promise.all([1, 2, 3].map((s) => store.save(sdkTask("t1", { timestamp: at(s) }), callContext())));
    expect(overlapped).toBe(false);
    expect((await store.load("t1", callContext()))!.status!.timestamp).toBe(at(3));
  });

  it("serializes the task when save is called, not when the store gets to it", async () => {
    const store = toSdkTaskStore(new InMemoryTaskStore());
    const task = sdkTask("t1");
    const first = store.save(sdkTask("t1"), callContext());
    const second = store.save(task, callContext());
    task.contextId = "changed-after-save";
    await Promise.all([first, second]);
    expect((await store.load("t1", callContext()))!.contextId).toBe("ctx-1");
  });

  it("a failed save rejects its caller and does not block the next one", async () => {
    const inner = new InMemoryTaskStore();
    let fail = true;
    const store = toSdkTaskStore({
      load: (k) => inner.load(k),
      list: (q) => inner.list(q),
      save: async (r) => {
        if (fail) {
          fail = false;
          throw new Error("disk full");
        }
        await inner.save(r);
      },
    });
    const first = store.save(sdkTask("t1"), callContext());
    const second = store.save(sdkTask("t1", { timestamp: at(7) }), callContext());
    await expect(first).rejects.toThrow("task store unavailable");
    await second;
    expect((await store.load("t1", callContext()))!.status!.timestamp).toBe(at(7));
  });

  it("rejects the caller of a slow save, and still applies the next save after it", async () => {
    const inner = new InMemoryTaskStore();
    let slow = true;
    const store = toSdkTaskStore(
      {
        load: (k) => inner.load(k),
        list: (q) => inner.list(q),
        save: async (r) => {
          if (slow) {
            slow = false;
            await new Promise((res) => setTimeout(res, 150));
          }
          await inner.save(r);
        },
      },
      { timeoutMs: 30 },
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = store.save(sdkTask("t1"), callContext());
    await expect(first).rejects.toThrow("task store unavailable");
    // Queued behind the abandoned save: its caller does not wait for ever either.
    await expect(store.save(sdkTask("t1", { state: TaskState.TASK_STATE_COMPLETED, timestamp: at(7) }), callContext())).rejects.toThrow("task store unavailable");
    await new Promise((res) => setTimeout(res, 250));
    expect((await store.load("t1", callContext()))!.status!.state).toBe(TaskState.TASK_STATE_COMPLETED);
    errors.mockRestore();
  });

  it("a save the store never answers holds back only its own task", async () => {
    const inner = new InMemoryTaskStore();
    const store = toSdkTaskStore(
      { load: (k) => inner.load(k), list: (q) => inner.list(q), save: (r) => (r.id === "stuck" ? new Promise<void>(() => {}) : inner.save(r)) },
      { timeoutMs: 20 },
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(store.save(sdkTask("stuck"), callContext())).rejects.toThrow("task store unavailable");
    await store.save(sdkTask("other"), callContext());
    expect(await store.load("other", callContext())).toBeDefined();
    errors.mockRestore();
  });

  it("does not let a late unfinished save reopen a task it saved as finished", async () => {
    const store = toSdkTaskStore(new InMemoryTaskStore());
    await store.save(sdkTask("t1", { state: TaskState.TASK_STATE_FAILED }), callContext());
    await store.save(sdkTask("t1", { state: TaskState.TASK_STATE_INPUT_REQUIRED, timestamp: at(9) }), callContext());
    expect((await store.load("t1", callContext()))!.status!.state).toBe(TaskState.TASK_STATE_FAILED);
    // Another caller's task of the same id is another task.
    await store.save(sdkTask("t1"), callContext("bob"));
    expect((await store.load("t1", callContext("bob")))!.status!.state).toBe(TaskState.TASK_STATE_WORKING);
  });

  it("a finished save the store refused does not count", async () => {
    const inner = new InMemoryTaskStore();
    const store = toSdkTaskStore({
      load: (k) => inner.load(k),
      list: (q) => inner.list(q),
      save: async (r) => {
        if (r.state === "failed") throw new Error("down");
        await inner.save(r);
      },
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(store.save(sdkTask("t1", { state: TaskState.TASK_STATE_FAILED }), callContext())).rejects.toThrow();
    await store.save(sdkTask("t1"), callContext());
    expect(await store.load("t1", callContext())).toBeDefined();
    errors.mockRestore();
  });

  it("does not hand out a record of another scope, even if the store returns one", async () => {
    const theirs: TaskRecord = { tenant: "", owner: "bob", id: "t1", contextId: "c", state: "working", updatedAt: at(1), data: { id: "t1" } };
    const leaky = toSdkTaskStore({ save: async () => {}, load: async () => theirs, list: async () => ({ records: [theirs], total: 1 }) });
    expect(await leaky.load("t1", callContext("alice"))).toBeUndefined();
    expect((await leaky.list({ pageSize: 10, pageToken: "", contextId: "", status: 0 } as never, callContext("alice"))).tasks).toEqual([]);
    expect(await leaky.load("t1", callContext("bob"))).toBeDefined();
  });
});
