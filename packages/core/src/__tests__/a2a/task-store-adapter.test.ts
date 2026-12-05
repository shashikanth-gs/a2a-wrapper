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

  it("gives up on a call the store never answers, so the next save of the task is not held back for ever", async () => {
    const inner = new InMemoryTaskStore();
    let hang = true;
    const store = toSdkTaskStore(
      {
        load: (k) => inner.load(k),
        list: (q) => inner.list(q),
        save: (r) => (hang ? ((hang = false), new Promise<void>(() => {})) : inner.save(r)),
      },
      { timeoutMs: 20 },
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = store.save(sdkTask("t1"), callContext());
    const second = store.save(sdkTask("t1", { timestamp: at(7) }), callContext());
    await expect(first).rejects.toThrow("task store unavailable");
    await second;
    expect((await store.load("t1", callContext()))!.status!.timestamp).toBe(at(7));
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
