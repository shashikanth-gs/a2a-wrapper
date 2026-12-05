/**
 * @module runtime/task-store
 *
 * Storage for A2A tasks (status, history, artifacts): what `tasks/get` and `tasks/list` read. SDK-free: a task is a small
 * indexable header plus an opaque JSON object core produces and reads back, so a database stores it as one row and needs
 * only simple queries. Core adapts a {@link TaskStore} to the A2A SDK (see `a2a/task-store-adapter.ts`), which owns the
 * protocol semantics: page tokens, history length, artifact omission and serialization.
 *
 * Only the interface and {@link InMemoryTaskStore} ship. A persistent implementation is out of scope here
 * (issue #69); `src/__tests__/runtime/task-store-contract.ts` is the suite one must pass.
 *
 * @see docs/design/core-data-model.md section 3.22
 */

import type { JsonObject } from "../model/json.js";
import type { CoreTaskState } from "../model/primitives.js";

/** Who a task belongs to, and which one it is. Together the primary key: the same `id` under another scope is another task. */
export interface TaskKey {
  /** `""` when the call names no tenant. */
  tenant: string;
  /** The authenticated caller's name; `"unknown"` when there is none. */
  owner: string;
  id: string;
}

/** One stored task. Plain JSON: it survives `JSON.stringify` / `JSON.parse` unchanged. */
export interface TaskRecord extends TaskKey {
  contextId: string;
  /** The task's state, for filtering. */
  state: CoreTaskState;
  /**
   * The task's status timestamp (not the time of the save) as UTC ISO 8601 with milliseconds
   * (`2026-01-31T10:00:00.000Z`), or `""` when it has none. Compare and sort it as a plain string.
   */
  updatedAt: string;
  /** The whole task as core serialized it (binary file parts as base64). Opaque: store it and return it unchanged. */
  data: JsonObject;
}

/** Which records {@link TaskStore.list} returns. Every field present must match. */
export interface TaskQuery {
  tenant: string;
  owner: string;
  contextId?: string;
  state?: CoreTaskState;
  /** Only records with `updatedAt > updatedAfter` (string comparison; `""` never matches). */
  updatedAfter?: string;
  /** Keyset cursor: only records that come strictly after this position in the result order. */
  before?: { updatedAt: string; id: string };
  /** Return at most this many records (at least 1). */
  limit: number;
}

export interface TaskPage {
  /** Ordered by `updatedAt` descending, then `id` descending. */
  records: TaskRecord[];
  /** How many records match the query ignoring `before` and `limit`. */
  total: number;
}

/**
 * Storage for A2A tasks, passed as the `taskStore` server option.
 *
 * - Every method is scoped: never return a record whose `tenant` or `owner` differ from the ones asked for.
 * - `save` inserts or replaces the whole record under (`tenant`, `owner`, `id`): the last write wins. Core hands the saves
 *   of one task to the store one at a time, in order (within one server process).
 * - A method that cannot do its job rejects. The request that needed it fails; the client is told only that the task
 *   store is unavailable, and the cause is logged. A call with no answer after 30 seconds counts as failed.
 * - One server process per store: sharing it between instances is not supported yet.
 */
export interface TaskStore {
  save(record: TaskRecord): Promise<void>;
  /** The record under `key`, or `undefined`. */
  load(key: TaskKey): Promise<TaskRecord | undefined>;
  list(query: TaskQuery): Promise<TaskPage>;
}

const keyOf = (k: TaskKey): string => JSON.stringify([k.tenant, k.owner, k.id]);
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Result order: `updatedAt` descending, then `id` descending. */
const order = (a: { updatedAt: string; id: string }, b: { updatedAt: string; id: string }): number =>
  compare(b.updatedAt, a.updatedAt) || compare(b.id, a.id);

/**
 * In-memory {@link TaskStore}: lost with the process. Records are kept as JSON text, so a caller never shares an object
 * with the store. A server given no `taskStore` does not use this class but the SDK's own in-memory store.
 */
export class InMemoryTaskStore implements TaskStore {
  private readonly records = new Map<string, string>();

  async save(record: TaskRecord): Promise<void> {
    this.records.set(keyOf(record), JSON.stringify(record));
  }

  async load(key: TaskKey): Promise<TaskRecord | undefined> {
    const text = this.records.get(keyOf(key));
    return text === undefined ? undefined : (JSON.parse(text) as TaskRecord);
  }

  async list(query: TaskQuery): Promise<TaskPage> {
    const { tenant, owner, contextId, state, updatedAfter, before, limit } = query;
    const matching = [...this.records.values()]
      .map((text) => JSON.parse(text) as TaskRecord)
      .filter(
        (r) =>
          r.tenant === tenant &&
          r.owner === owner &&
          (contextId === undefined || r.contextId === contextId) &&
          (state === undefined || r.state === state) &&
          (updatedAfter === undefined || r.updatedAt > updatedAfter),
      )
      .sort(order);
    const rest = before ? matching.filter((r) => order(r, before) > 0) : matching;
    return { records: rest.slice(0, limit), total: matching.length };
  }
}
