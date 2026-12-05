/**
 * @module a2a/orphan-request-handler
 *
 * The SDK's request handler, reconciling the task a request names ({@link OrphanGuardTaskStore.reconcile}) before serving
 * it: a message to, a read of, or a resubscription to a task left unfinished by an earlier process. `tasks/cancel` needs
 * none (the SDK writes `canceled` and the guard aborts the backend), and `tasks/list` shows what is stored.
 */

import { DefaultRequestHandler } from "@a2a-js/sdk/server";
import type { ServerCallContext } from "@a2a-js/sdk/server";
import { UnsupportedOperationError } from "@a2a-js/sdk/errors";
import type { OrphanGuardTaskStore } from "./orphan-task-store.js";

type Handler = DefaultRequestHandler;

export class OrphanAwareRequestHandler extends DefaultRequestHandler {
  constructor(
    private readonly guard: OrphanGuardTaskStore,
    ...args: ConstructorParameters<typeof DefaultRequestHandler>
  ) {
    super(...args);
  }

  private async admit(taskId: string | undefined, context: ServerCallContext): Promise<void> {
    if (taskId && !(await this.guard.reconcile(taskId, context))) {
      throw new UnsupportedOperationError(`Task ${taskId} has ended and cannot be modified.`);
    }
  }

  private async refresh(taskId: string | undefined, context: ServerCallContext): Promise<void> {
    if (taskId?.trim()) await this.guard.reconcile(taskId, context);
  }

  override async sendMessage(...[params, context]: Parameters<Handler["sendMessage"]>): ReturnType<Handler["sendMessage"]> {
    await this.admit(params.message?.taskId, context);
    return super.sendMessage(params, context);
  }

  override async *sendMessageStream(...[params, context]: Parameters<Handler["sendMessageStream"]>): ReturnType<Handler["sendMessageStream"]> {
    await this.admit(params.message?.taskId, context);
    yield* super.sendMessageStream(params, context);
  }

  override async getTask(...[params, context]: Parameters<Handler["getTask"]>): ReturnType<Handler["getTask"]> {
    await this.refresh(params.id, context);
    return super.getTask(params, context);
  }

  override async *resubscribe(...[params, context]: Parameters<Handler["resubscribe"]>): ReturnType<Handler["resubscribe"]> {
    await this.refresh(params.id, context);
    yield* super.resubscribe(params, context);
  }
}
