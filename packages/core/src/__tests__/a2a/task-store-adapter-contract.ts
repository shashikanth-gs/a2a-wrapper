/**
 * What an A2A client sees through a core `TaskStore`: the same as through the SDK's own `InMemoryTaskStore`. Reusable like
 * `taskStoreContractTests`; the factory must return an EMPTY store.
 */

import { Role, Task, TaskState } from "@a2a-js/sdk";
import { InMemoryTaskStore as SdkInMemoryTaskStore, ServerCallContext, type TaskStore as SdkTaskStore } from "@a2a-js/sdk/server";
import { beforeEach, describe, expect, it } from "vitest";
import { toSdkTaskStore } from "../../a2a/task-store-adapter.js";
import type { TaskStore } from "../../runtime/task-store.js";

export const callContext = (user?: string, tenant?: string): ServerCallContext =>
  new ServerCallContext({
    ...(user ? { user: { isAuthenticated: true, userName: user } } : {}),
    ...(tenant ? { tenant } : {}),
  });

const part = (content: unknown, over: Record<string, unknown> = {}): any => ({ content, metadata: undefined, filename: "", mediaType: "", ...over });

const message = (messageId: string, parts: any[], over: Record<string, unknown> = {}): any => ({
  messageId,
  contextId: "ctx-1",
  taskId: "t1",
  role: Role.ROLE_USER,
  parts,
  metadata: undefined,
  extensions: [],
  referenceTaskIds: [],
  ...over,
});

const at = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

export const sdkTask = (id: string, over: { contextId?: string; state?: TaskState; timestamp?: string | undefined } = {}): Task => ({
  id,
  contextId: over.contextId ?? "ctx-1",
  status: { state: over.state ?? TaskState.TASK_STATE_WORKING, message: undefined, timestamp: "timestamp" in over ? over.timestamp : at(1) },
  artifacts: [{ artifactId: `a-${id}`, name: "out", description: "", parts: [part({ $case: "text", value: id })], metadata: undefined, extensions: [] }],
  history: [message(`m1-${id}`, [part({ $case: "text", value: "one" })]), message(`m2-${id}`, [part({ $case: "text", value: "two" })])],
  metadata: undefined,
});

/** A task using every field of the data model. */
const everything = (): Task => ({
  id: "t1",
  contextId: "ctx-1",
  status: {
    state: TaskState.TASK_STATE_INPUT_REQUIRED,
    message: message("status", [part({ $case: "data", value: { interactionId: "i1", list: [1, 2] } }, { mediaType: "application/json" })], { role: Role.ROLE_AGENT }),
    timestamp: at(5),
  },
  history: [
    message(
      "m1",
      [
        part({ $case: "text", value: "" }, { mediaType: "text/plain" }),
        part({ $case: "raw", value: Buffer.from([0, 1, 2, 250, 255]) }, { filename: "bin.dat", mediaType: "application/octet-stream", metadata: { k: "v" } }),
        part({ $case: "url", value: "https://example.com/f.png" }, { filename: "f.png", mediaType: "image/png" }),
        part({ $case: "data", value: [false, 0, "x"] }),
      ],
      { metadata: { nested: { a: [null, 1] } }, extensions: ["urn:x"], referenceTaskIds: ["t0"] },
    ),
  ],
  artifacts: [
    {
      artifactId: "a1",
      name: "report",
      description: "d",
      parts: [part({ $case: "raw", value: Buffer.alloc(0) }), part({ $case: "raw", value: Buffer.from("héllo") })],
      metadata: { traceType: "x" },
      extensions: ["urn:y"],
    },
  ],
  metadata: { "x-usage": { inputTokens: 3 }, empty: {} },
});

export function taskStoreAdapterTests(name: string, factory: () => TaskStore | Promise<TaskStore>): void {
  describe(`TaskStore through the A2A adapter: ${name}`, () => {
    let store: SdkTaskStore;
    let reference: SdkTaskStore;
    beforeEach(async () => {
      store = toSdkTaskStore(await factory());
      reference = new SdkInMemoryTaskStore();
    });

    const save = async (task: Task, ctx = callContext()) => {
      await reference.save(task, ctx);
      await store.save(task, ctx);
    };
    const params = (over: Record<string, unknown> = {}): any => ({ tenant: "", contextId: "", status: 0, pageSize: 50, pageToken: "", statusTimestampAfter: undefined, ...over });
    /** The same query on both stores must give the same answer (page tokens aside, which are each store's own). */
    const same = async (over: Record<string, unknown> = {}, ctx = callContext()) => {
      const a = await store.list(params(over), ctx);
      const b = await reference.list(params(over), ctx);
      expect(a.tasks.map((t) => t.id)).toEqual(b.tasks.map((t) => t.id));
      expect(a.tasks.map((t) => Task.toJSON(t))).toEqual(b.tasks.map((t) => Task.toJSON(t)));
      expect({ total: a.totalSize, size: a.pageSize, more: !!a.nextPageToken }).toEqual({ total: b.totalSize, size: b.pageSize, more: !!b.nextPageToken });
      return a;
    };

    it("round trips every field, binary parts and metadata included", async () => {
      await save(everything());
      const loaded = (await store.load("t1", callContext()))!;
      expect(loaded).toEqual(everything());
      expect(Task.toJSON(loaded)).toEqual(Task.toJSON((await reference.load("t1", callContext()))!));
      expect([...(loaded.history[0]!.parts[1]!.content as { value: Buffer }).value]).toEqual([0, 1, 2, 250, 255]);
    });

    it("hands out a copy each time", async () => {
      const task = everything();
      await save(task);
      task.history.push(message("late", []));
      const first = (await store.load("t1", callContext()))!;
      first.history.push(message("mutated", []));
      first.metadata!["x-usage"].inputTokens = 99;
      expect(await store.load("t1", callContext())).toEqual(everything());
    });

    it("an unknown task is undefined", async () => {
      expect(await store.load("nope", callContext())).toBeUndefined();
    });

    it("one caller never loads or lists another's task (owner and tenant)", async () => {
      const callers = [callContext(), callContext("alice"), callContext("bob"), callContext("alice", "acme")];
      await save(sdkTask("anon"), callers[0]);
      await save(sdkTask("alices"), callers[1]);
      await save(sdkTask("acmes"), callers[3]);
      for (const ctx of callers) {
        for (const id of ["anon", "alices", "acmes"]) {
          expect(!!(await store.load(id, ctx))).toBe(!!(await reference.load(id, ctx)));
        }
        await same({}, ctx);
      }
      expect((await store.list(params(), callers[2]!)).tasks).toEqual([]);
    });

    describe("list", () => {
      beforeEach(async () => {
        await save(sdkTask("a", { timestamp: at(1), state: TaskState.TASK_STATE_COMPLETED }));
        await save(sdkTask("b", { timestamp: at(2), contextId: "ctx-2" }));
        await save(sdkTask("c", { timestamp: at(2), state: TaskState.TASK_STATE_INPUT_REQUIRED }));
        await save(sdkTask("d", { timestamp: at(3), state: TaskState.TASK_STATE_COMPLETED }));
        await save(sdkTask("e", { timestamp: undefined }));
      });

      it("filters like the SDK's store", async () => {
        await same();
        await same({ contextId: "ctx-2" });
        await same({ status: TaskState.TASK_STATE_COMPLETED });
        await same({ status: TaskState.TASK_STATE_INPUT_REQUIRED, contextId: "ctx-1" });
        await same({ statusTimestampAfter: at(2) });
        await same({ statusTimestampAfter: "2026-01-01T01:00:01+01:00" }); // another offset, the same instant as at(1)
        await same({ contextId: "none" });
      });

      it("omits artifacts unless asked", async () => {
        expect((await same()).tasks.every((t) => t.artifacts.length === 0)).toBe(true);
        expect((await same({ includeArtifacts: true })).tasks.every((t) => t.artifacts.length === 1)).toBe(true);
      });

      it("pages through every task once, in the same order", async () => {
        for (const pageSize of [1, 2, 4, 5, 6]) {
          const walk = async (s: SdkTaskStore) => {
            const pages: string[][] = [];
            let pageToken = "";
            do {
              const r = await s.list(params({ pageSize, pageToken }), callContext());
              expect(r.totalSize).toBe(5);
              pages.push(r.tasks.map((t) => t.id));
              pageToken = r.nextPageToken;
            } while (pageToken && pages.length < 10);
            return pages;
          };
          expect(await walk(store)).toEqual(await walk(reference));
        }
      });

      it("a cursor whose task has moved gives an empty page, as in the SDK", async () => {
        const first = await store.list(params({ pageSize: 2 }), callContext());
        const expected = await reference.list(params({ pageSize: 2 }), callContext());
        // Another caller's page token gives nothing.
        expect((await store.list(params({ pageToken: first.nextPageToken }), callContext("bob"))).tasks).toEqual([]);
        await save(sdkTask("c", { timestamp: at(9) }));
        const next = await store.list(params({ pageSize: 2, pageToken: first.nextPageToken }), callContext());
        const nextExpected = await reference.list(params({ pageSize: 2, pageToken: expected.nextPageToken }), callContext());
        expect(nextExpected.tasks).toEqual([]);
        expect(next).toMatchObject({ tasks: [], nextPageToken: "", totalSize: nextExpected.totalSize });
      });

      it("rejects a malformed page token", async () => {
        const pageToken = Buffer.from("garbage").toString("base64");
        await expect(store.list(params({ pageToken }), callContext())).rejects.toThrow(/page token/i);
        await expect(reference.list(params({ pageToken }), callContext())).rejects.toThrow(/page token/i);
      });
    });

    it("concurrent saves of one task: the last call wins", async () => {
      await Promise.all(Array.from({ length: 10 }, (_, n) => save(sdkTask("t1", { timestamp: at(n) }))));
      expect((await store.load("t1", callContext()))!.status!.timestamp).toBe(at(9));
    });
  });
}
