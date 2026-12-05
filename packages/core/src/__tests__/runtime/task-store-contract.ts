/**
 * The `TaskStore` contract, as a reusable test suite. A persistent implementation (#69) runs it unchanged:
 *
 * ```ts
 * import { taskStoreContractTests } from "./task-store-contract.js";
 * taskStoreContractTests("SqliteTaskStore", () => new SqliteTaskStore(":memory:"));
 * ```
 *
 * The factory must return an EMPTY store. This suite checks the store itself; run it together with
 * `taskStoreAdapterTests` (`../a2a/task-store-adapter-contract.ts`), which checks what an A2A client sees through it.
 */

import { beforeEach, describe, expect, it } from "vitest";
import type { TaskQuery, TaskRecord, TaskStore } from "../../runtime/task-store.js";

const T = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();

const record = (id: string, over: Partial<TaskRecord> = {}): TaskRecord => ({
  tenant: "",
  owner: "alice",
  id,
  contextId: "ctx-1",
  state: "working",
  updatedAt: T(1),
  data: { id, nested: { list: [1, "two", false, null, { deep: "é ✓ ' \" \\ %_" }] }, empty: {}, none: [], text: "" },
  ...over,
});

export function taskStoreContractTests(name: string, factory: () => TaskStore | Promise<TaskStore>): void {
  describe(`TaskStore contract: ${name}`, () => {
    let store: TaskStore;
    beforeEach(async () => {
      store = await factory();
    });

    const list = (q: Partial<TaskQuery> = {}) => store.list({ tenant: "", owner: "alice", limit: 100, ...q });
    const ids = async (q: Partial<TaskQuery> = {}) => (await list(q)).records.map((r) => r.id);
    const save = async (...records: TaskRecord[]) => {
      for (const r of records) await store.save(r);
    };

    it("an unknown task is undefined, and an empty store lists nothing", async () => {
      expect(await store.load({ tenant: "", owner: "alice", id: "nope" })).toBeUndefined();
      expect(await list()).toEqual({ records: [], total: 0 });
    });

    it("returns every field unchanged", async () => {
      const r = record("t1");
      await save(r);
      expect(await store.load({ tenant: "", owner: "alice", id: "t1" })).toEqual(r);
      expect((await list()).records).toEqual([r]);
    });

    it("keeps a large data object", async () => {
      const r = record("big", { data: { blob: "A".repeat(2_000_000) } });
      await save(r);
      expect(await store.load(r)).toEqual(r);
    });

    it("shares no object with the caller", async () => {
      const r = record("t1");
      await save(r);
      (r.data as { text: string }).text = "changed by the caller";
      const loaded = (await store.load(r))!;
      expect((loaded.data as { text: string }).text).toBe("");
      (loaded.data as { text: string }).text = "changed after load";
      expect(((await store.load(r))!.data as { text: string }).text).toBe("");
    });

    it("save replaces the whole record: the last write wins", async () => {
      const second = record("t1", { state: "completed", contextId: "ctx-2", updatedAt: T(2), data: { v: 2 } });
      await save(record("t1"), second);
      expect(await store.load(second)).toEqual(second);
      expect((await list()).total).toBe(1);
    });

    it("concurrent saves of one task leave one of them, whole", async () => {
      const versions = Array.from({ length: 20 }, (_, n) => record("t1", { updatedAt: T(n), data: { n } }));
      await Promise.all(versions.map((v) => store.save(v)));
      expect(versions).toContainEqual(await store.load(versions[0]!));
      expect((await list()).total).toBe(1);
    });

    it("isolates owners and tenants, even for the same task id", async () => {
      const scopes = [
        { tenant: "", owner: "alice" },
        { tenant: "", owner: "bob" },
        { tenant: "acme", owner: "alice" },
        { tenant: "acme", owner: "bob" },
      ];
      for (const s of scopes) await store.save(record("same", { ...s, data: { of: `${s.tenant}/${s.owner}` } }));
      await save(record("only-alice"));
      for (const s of scopes) {
        expect((await store.load({ ...s, id: "same" }))!.data).toEqual({ of: `${s.tenant}/${s.owner}` });
        const page = await store.list({ ...s, limit: 100 });
        expect(page.records.every((r) => r.tenant === s.tenant && r.owner === s.owner)).toBe(true);
        if (!(s.tenant === "" && s.owner === "alice")) {
          expect(page.total).toBe(1);
          expect(await store.load({ ...s, id: "only-alice" })).toBeUndefined();
        }
      }
      expect(await store.load({ tenant: "", owner: "mallory", id: "same" })).toBeUndefined();
    });

    it("does not confuse scopes whose parts concatenate to the same string", async () => {
      await save(record("x", { tenant: "a", owner: "b/c" }), record("x", { tenant: "a/b", owner: "c", data: { other: true } }));
      expect((await store.list({ tenant: "a", owner: "b/c", limit: 10 })).total).toBe(1);
      expect(await store.load({ tenant: "a/b", owner: "c", id: "x" })).toMatchObject({ data: { other: true } });
    });

    it("orders by updatedAt descending, then id descending; a task without a timestamp is last", async () => {
      await save(
        record("b", { updatedAt: T(1) }),
        record("none", { updatedAt: "" }),
        record("a", { updatedAt: T(1) }),
        record("new", { updatedAt: T(9) }),
        record("c", { updatedAt: T(1) }),
      );
      expect(await ids()).toEqual(["new", "c", "b", "a", "none"]);
    });

    it("filters by contextId, state and updatedAfter, together", async () => {
      await save(
        record("1", { contextId: "c1", state: "working", updatedAt: T(1) }),
        record("2", { contextId: "c1", state: "completed", updatedAt: T(2) }),
        record("3", { contextId: "c2", state: "completed", updatedAt: T(3) }),
        record("4", { contextId: "c1", state: "completed", updatedAt: T(4) }),
        record("5", { contextId: "c1", state: "completed", updatedAt: "" }),
      );
      expect(await ids({ contextId: "c1" })).toEqual(["4", "2", "1", "5"]);
      expect(await ids({ state: "completed" })).toEqual(["4", "3", "2", "5"]);
      expect(await ids({ updatedAfter: T(2) })).toEqual(["4", "3"]); // strictly after
      expect(await list({ contextId: "c1", state: "completed", updatedAfter: T(2) })).toMatchObject({ total: 1, records: [{ id: "4" }] });
      expect(await list({ contextId: "unknown" })).toEqual({ records: [], total: 0 });
    });

    it("pages with limit and the `before` keyset cursor; total ignores both", async () => {
      await save(
        record("a", { updatedAt: T(1) }),
        record("b", { updatedAt: T(2) }),
        record("c", { updatedAt: T(2) }),
        record("d", { updatedAt: T(3) }),
        record("e", { updatedAt: "" }),
      );
      const seen: string[] = [];
      let before: TaskQuery["before"];
      for (let n = 0; n < 10; n++) {
        const page = await list({ limit: 2, ...(before ? { before } : {}) });
        expect(page.total).toBe(5);
        if (page.records.length === 0) break;
        seen.push(...page.records.map((r) => r.id));
        const last = page.records[page.records.length - 1]!;
        before = { updatedAt: last.updatedAt, id: last.id };
      }
      expect(seen).toEqual(["d", "c", "b", "a", "e"]);
      // The cursor is a position, not a record that has to exist.
      expect(await ids({ before: { updatedAt: T(2), id: "bb" } })).toEqual(["b", "a", "e"]);
    });
  });
}
