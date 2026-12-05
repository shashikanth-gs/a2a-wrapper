/**
 * @module a2a/orphan-task-store
 *
 * `TaskStore` wrapper that closes the SDK 1.3 cancel hole. With no event bus for a
 * task, `DefaultRequestHandler.cancelTask` writes `CANCELED` straight to the store
 * and never calls the executor: a run that core still lists as active but has no
 * live handle for (the process restarted) would be canceled on paper while its
 * backend keeps working. This wrapper notices that save and hands the task to
 * {@link RunRegistry.handleStoreCancel}, which calls `abortOrphan`.
 */

import { TaskState } from "@a2a-js/sdk";
import { ServerCallContext } from "@a2a-js/sdk/server";
import type { TaskStore } from "@a2a-js/sdk/server";
import { v4 as uuidv4 } from "uuid";
import { Role } from "@a2a-js/sdk";
import type { RunRegistry, SweepOptions } from "../runtime/run-registry.js";
import type { CorePart } from "../model/index.js";
import { fromA2APart, toA2APart } from "./adapter.js";
import { createLogger } from "../utils/logger.js";
import { sanitizedMessage } from "../utils/store-guard.js";

const log = createLogger("orphan-task-store");

type SdkTask = Parameters<TaskStore["save"]>[0];

const FINAL_STATES: readonly (TaskState | undefined)[] = [
  TaskState.TASK_STATE_COMPLETED,
  TaskState.TASK_STATE_FAILED,
  TaskState.TASK_STATE_CANCELED,
  TaskState.TASK_STATE_REJECTED,
];

export class OrphanGuardTaskStore implements TaskStore {
  private readonly reconciling = new Map<string, Promise<boolean>>();

  constructor(
    private readonly inner: TaskStore,
    private readonly registry: RunRegistry,
  ) {}

  async save(task: SdkTask, context: ServerCallContext): Promise<void> {
    await this.inner.save(await this.hideSecrets(task), context);
    if (task.status?.state === TaskState.TASK_STATE_CANCELED) {
      // Not awaited: the store must not block on the provider. Failures are the registry's to log.
      void this.registry.handleStoreCancel(task.id).catch(() => {});
    }
  }

  /**
   * The SDK appends a reply to `task.history` and saves it before `execute()` runs, so an answer to a SECRET question would
   * sit in the stored task in clear. Ask the registry about each user message and store a copy with the answers removed.
   * The input is never mutated: the provider's request shares those very part objects.
   */
  private async hideSecrets(task: SdkTask): Promise<SdkTask> {
    const history = task.history;
    if (!history || history.length === 0) return task;
    let copy: SdkTask | undefined;
    for (let n = 0; n < history.length; n++) {
      const m = history[n]!;
      if (m.role !== Role.ROLE_USER) continue;
      let redacted: readonly CorePart[] | undefined;
      try {
        redacted = await this.registry.redactReply(task.id, m.messageId, m.parts.map(fromA2APart), n === history.length - 1);
      } catch (e) {
        // Fail closed: what could not be checked for a secret is not stored.
        log.error(`not saving task ${task.id}: checking a reply for secrets failed`, { error: sanitizedMessage(e) });
        throw new Error("the task could not be saved");
      }
      if (!redacted) continue;
      copy ??= { ...task, history: [...history] };
      copy.history![n] = { ...m, parts: redacted.map(toA2APart) };
    }
    return copy ?? task;
  }

  /**
   * Called before a client's request about a task is served (not by `load`: the SDK also loads while it records a run's
   * last events, when the run is already gone and the store still says `working`). A stored task that is not finished and
   * that nothing here runs is an orphan: it is ended `failed` first (or reattached), so a late reply is neither stored nor
   * run as a new prompt. Resolves `false` when the task takes no more messages although the store does not say so yet.
   * Rejects when the orphan cannot be ended. Concurrent requests share one reconciliation.
   */
  reconcile(taskId: string, context: ServerCallContext): Promise<boolean> {
    const key = JSON.stringify([context.tenant ?? "", context.user?.userName ?? "", taskId]);
    let running = this.reconciling.get(key);
    if (!running) {
      running = this.reconcileOnce(taskId, context).finally(() => this.reconciling.delete(key));
      this.reconciling.set(key, running);
    }
    return running;
  }

  private async reconcileOnce(taskId: string, context: ServerCallContext): Promise<boolean> {
    const open = async () => {
      const task = await this.inner.load(taskId, context);
      return task && !FINAL_STATES.includes(task.status?.state) ? task : undefined;
    };
    // Unknown, or finished: the SDK answers that itself.
    if (!(await open())) return true;
    const found = await this.registry.recoverOrphan(taskId, { endTask: endTaskInStore(this.inner) });
    if (found.status === "live") return true;
    if (found.status !== "orphan") return false;
    const task = await open();
    if (task && !this.registry.isLive(taskId)) {
      await endTaskInStore(this.inner, context)({ taskId, contextId: task.contextId, state: "failed", reason: found.reason, owner: { id: "anonymous", kind: "user" } });
    }
    return true;
  }

  load(taskId: string, context: ServerCallContext): ReturnType<TaskStore["load"]> {
    return this.inner.load(taskId, context);
  }

  list(params: Parameters<TaskStore["list"]>[0], context: ServerCallContext): ReturnType<TaskStore["list"]> {
    return this.inner.list(params, context);
  }
}

/** The SDK call context an owner-scoped task store finds a task under (the run record's owner and tenant). */
export function contextForOwner(owner: { id: string; kind: string }, tenant?: string): ServerCallContext {
  return new ServerCallContext({
    user: { isAuthenticated: owner.id !== "anonymous", userName: owner.id === "anonymous" ? "" : owner.id },
    ...(tenant ? { tenant } : {}),
  });
}

/**
 * `SweepOptions.endTask` over a `TaskStore`: mark the task `failed` with the sweep's
 * reason, so a client that asks sees it instead of a task stuck in `working`.
 */
export function endTaskInStore(
  store: TaskStore,
  context?: ServerCallContext | ((info: { owner: { id: string; kind: string }; tenant?: string }) => ServerCallContext),
): NonNullable<SweepOptions["endTask"]> {
  return async ({ taskId, contextId, reason, owner, tenant }) => {
    // Owner-scoped stores find a task only under its owner and tenant: use the run record's.
    const ctx =
      typeof context === "function"
        ? context({ owner, ...(tenant ? { tenant } : {}) })
        : (context ?? contextForOwner(owner, tenant));
    const task = await store.load(taskId, ctx);
    if (!task) return;
    const s = task.status?.state;
    if (s === TaskState.TASK_STATE_COMPLETED || s === TaskState.TASK_STATE_FAILED || s === TaskState.TASK_STATE_CANCELED || s === TaskState.TASK_STATE_REJECTED) return;
    task.status = {
      state: TaskState.TASK_STATE_FAILED,
      timestamp: new Date().toISOString(),
      message: {
        messageId: uuidv4(),
        taskId,
        contextId,
        role: Role.ROLE_AGENT,
        parts: [{ content: { $case: "text", value: reason }, mediaType: "text/plain", filename: "", metadata: {} }],
        metadata: {},
        extensions: [],
        referenceTaskIds: [],
      },
    };
    await store.save(task, ctx);
  };
}
