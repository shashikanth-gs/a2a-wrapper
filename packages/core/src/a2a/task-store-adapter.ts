/**
 * @module a2a/task-store-adapter
 *
 * A core {@link TaskStore} as the SDK's `TaskStore`. The SDK object becomes an opaque JSON `data` field (the SDK's own
 * `Task.toJSON` / `fromJSON`, so binary parts and metadata survive) plus the few columns a store filters and sorts on.
 * What the SDK's `InMemoryTaskStore` does beyond plain queries lives here, so an implementer does not repeat it: owner
 * scoping, page tokens, a page token whose task is gone or has moved yielding an empty page, and omitting artifacts.
 * (History length is applied by the SDK's request handler.)
 */

import { Task, TaskState } from "@a2a-js/sdk";
import { RequestMalformedError } from "@a2a-js/sdk/errors";
import type { ServerCallContext, TaskStore as SdkTaskStore } from "@a2a-js/sdk/server";
import type { JsonObject } from "../model/json.js";
import type { CoreTaskState } from "../model/primitives.js";
import type { TaskKey, TaskQuery, TaskRecord, TaskStore } from "../runtime/task-store.js";
import { callStore } from "../utils/store-guard.js";

type ListParams = Parameters<SdkTaskStore["list"]>[0];
type ListResult = Awaited<ReturnType<SdkTaskStore["list"]>>;

const DEFAULT_PAGE_SIZE = 50;
/** How long one store call may take. A save that never settled would otherwise hold back every later save of its task. */
export const TASK_STORE_TIMEOUT_MS = 30_000;
/** How many finished tasks the adapter remembers, to keep a late save from reopening one. */
const MAX_ENDED = 10_000;
const FINAL: readonly CoreTaskState[] = ["completed", "failed", "canceled", "rejected"];
/** All a client learns of a failing store. */
export const TASK_STORE_UNAVAILABLE = "task store unavailable";

/** `TASK_STATE_INPUT_REQUIRED` as `input-required`. */
const coreState = (state: TaskState | undefined): CoreTaskState =>
  (TaskState[state ?? TaskState.TASK_STATE_UNSPECIFIED] ?? "TASK_STATE_UNRECOGNIZED")
    .replace(/^TASK_STATE_/, "")
    .toLowerCase()
    .replace(/_/g, "-");

/** A timestamp as UTC ISO 8601, so that string order is time order; `""` when absent or unreadable. */
const normalizeTime = (timestamp: string | undefined): string => {
  const ms = timestamp ? Date.parse(timestamp) : NaN;
  return Number.isNaN(ms) ? "" : new Date(ms).toISOString();
};

/** The same scoping as the SDK's `InMemoryTaskStore`. */
const scopeOf = (context: ServerCallContext): { tenant: string; owner: string } => ({
  tenant: context.tenant ?? "",
  owner: context.user?.userName || "unknown",
});

const inScope = (r: TaskRecord, scope: { tenant: string; owner: string }): boolean =>
  r.tenant === scope.tenant && r.owner === scope.owner;

/** A fresh task object: the SDK mutates what it loads. */
const toTask = (record: TaskRecord): Task => Task.fromJSON(JSON.parse(JSON.stringify(record.data)));

const encodePageToken = (updatedAt: string, id: string): string => Buffer.from(`${updatedAt}|${id}`).toString("base64");

function decodePageToken(token: string): { updatedAt: string; id: string } {
  const [updatedAt, ...id] = Buffer.from(token, "base64").toString("utf-8").split("|");
  if (id.length === 0) throw new RequestMalformedError("Invalid page token format.");
  return { updatedAt: updatedAt!, id: id.join("|") };
}

class CoreTaskStoreAdapter implements SdkTaskStore {
  /** The last pending save per task, so that saves reach the store in the order they were made. */
  private readonly writes = new Map<string, Promise<void>>();
  /** Tasks this server has successfully saved as finished (bounded, oldest first). */
  private readonly ended = new Set<string>();

  constructor(
    private readonly store: TaskStore,
    private readonly timeoutMs: number,
  ) {}

  private call<T>(operation: string, run: () => Promise<T>): Promise<T> {
    return callStore(TASK_STORE_UNAVAILABLE, operation, run, this.timeoutMs);
  }

  save(task: Task, context: ServerCallContext): Promise<void> {
    let record: TaskRecord;
    try {
      // Serialized now: the caller may go on mutating the task.
      record = {
        ...scopeOf(context),
        id: task.id,
        contextId: task.contextId,
        state: coreState(task.status?.state),
        updatedAt: normalizeTime(task.status?.timestamp),
        data: JSON.parse(JSON.stringify(Task.toJSON(task))) as JsonObject,
      };
    } catch (e) {
      return this.call("serializing a task", () => Promise.reject(e));
    }
    const key = JSON.stringify([record.tenant, record.owner, record.id]);
    // The queue follows the store's own promise: a save the caller has given up on still has to settle before the next
    // one starts, or it could land after it. A save the store never settles holds back the later saves of that task only.
    const write = (this.writes.get(key) ?? Promise.resolve()).then(() => this.write(key, record));
    // A failed save is the caller's to see; it must not fail the next one.
    const settled: Promise<void> = write.then(
      () => this.release(key, settled),
      () => this.release(key, settled),
    );
    this.writes.set(key, settled);
    // The caller waits a bounded time, its turn in the queue included.
    return this.call("save", () => write);
  }

  private async write(key: string, record: TaskRecord): Promise<void> {
    const final = FINAL.includes(record.state);
    // A finished task never changes state again: this is a write that was overtaken (a reply saved as the run ended).
    if (!final && this.ended.has(key)) return;
    await this.store.save(record);
    if (!final) return;
    this.ended.add(key);
    if (this.ended.size > MAX_ENDED) this.ended.delete(this.ended.values().next().value!);
  }

  private release(key: string, write: Promise<void>): void {
    if (this.writes.get(key) === write) this.writes.delete(key);
  }

  async load(taskId: string, context: ServerCallContext): Promise<Task | undefined> {
    const scope = scopeOf(context);
    return this.call("load", async () => {
      const record = await this.store.load({ ...scope, id: taskId });
      return record && record.id === taskId && inScope(record, scope) ? toTask(record) : undefined;
    });
  }

  async list(params: ListParams, context: ServerCallContext): Promise<ListResult> {
    const { contextId, status, pageToken, statusTimestampAfter, includeArtifacts = false } = params;
    const pageSize = params.pageSize ?? DEFAULT_PAGE_SIZE;
    const scope = scopeOf(context);
    const empty = (totalSize: number): ListResult => ({ tasks: [], nextPageToken: "", pageSize, totalSize });

    const query: TaskQuery = { ...scope, limit: pageSize + 1 };
    if (contextId) query.contextId = contextId;
    if (status !== undefined && status !== TaskState.TASK_STATE_UNSPECIFIED) query.state = coreState(status);
    if (statusTimestampAfter) {
      const after = normalizeTime(statusTimestampAfter);
      if (!after) return empty(0);
      query.updatedAfter = after;
    }

    if (pageToken) {
      const cursor = decodePageToken(pageToken);
      // As the SDK does: when the cursor's task no longer sits where the token says, the page is empty.
      if (!(await this.holds({ ...scope, id: cursor.id }, cursor.updatedAt, query))) {
        return empty((await this.call("list", () => this.store.list({ ...query, limit: 1 }))).total);
      }
      query.before = cursor;
    }

    const { records, total, page, tasks } = await this.call("list", async () => {
      const found = await this.store.list(query);
      const mine = found.records.filter((r) => inScope(r, scope)).slice(0, pageSize);
      return { ...found, page: mine, tasks: mine.map(toTask) };
    });
    if (!includeArtifacts) for (const task of tasks) task.artifacts = [];
    const last = page[page.length - 1];
    return {
      tasks,
      nextPageToken: last && records.length > page.length ? encodePageToken(last.updatedAt, last.id) : "",
      pageSize,
      totalSize: total,
    };
  }

  /** Whether the record under `key` is still at `updatedAt` and still matches the query's filters. */
  private async holds(key: TaskKey, updatedAt: string, query: TaskQuery): Promise<boolean> {
    const r = await this.call("load", () => this.store.load(key));
    return (
      !!r &&
      inScope(r, key) &&
      r.updatedAt === updatedAt &&
      (query.contextId === undefined || r.contextId === query.contextId) &&
      (query.state === undefined || r.state === query.state) &&
      (query.updatedAfter === undefined || r.updatedAt > query.updatedAfter)
    );
  }
}

/** The SDK `TaskStore` over a core {@link TaskStore}. Create one per store and server. */
export function toSdkTaskStore(store: TaskStore, options: { timeoutMs?: number } = {}): SdkTaskStore {
  return new CoreTaskStoreAdapter(store, options.timeoutMs ?? TASK_STORE_TIMEOUT_MS);
}
