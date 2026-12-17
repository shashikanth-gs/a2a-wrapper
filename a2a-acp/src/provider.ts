import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  client, methods, RequestError,
  type ClientConnection, type ContentBlock, type PromptResponse, type SessionNotification,
} from "@agentclientprotocol/sdk";
import {
  ABORT_FAILED_OUTCOME, createLogger, createResponseStream, PromptTimeoutError, promptTimeoutFailure,
  SessionNotFoundError, turnArtifactId,
  type AbortOutcome, type CoreRequest, type CoreTaskRun, type ProviderExecutor, type TaskRunInfo,
} from "@a2a-wrapper/core";
import { AcpConnectionError, AcpProcess } from "./connection.js";
import { validateLaunchConfig, type AcpAgentConfig } from "./config.js";
import { PromptClock } from "./prompt-clock.js";
import { answerPermission } from "./permission.js";
import { publishUpdate, type TurnOutput } from "./translation.js";

const log = createLogger("acp");
const CLEANUP_RETRY_MS = { first: 500, max: 30_000 };

class DeadlineError extends Error {}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([work, delay(ms, undefined, { signal: timer.signal }).then(() => {
      throw new DeadlineError();
    })]);
  } finally {
    timer.abort();
  }
}

interface ActiveTurn extends TurnOutput {
  prompt?: Promise<PromptResponse>;
  stop?: Promise<AbortOutcome>;
  readonly pending: Set<Promise<unknown>>;
}

interface ContextSlot {
  readonly contextId: string;
  readonly ref: string;
  readonly startupStop: AbortController;
  startup?: Promise<void>;
  process?: AcpProcess;
  connection?: ClientConnection;
  sessionId?: string;
  canClose?: boolean;
  active?: ActiveTurn;
  idleTimer?: NodeJS.Timeout;
  /** Order of last use, for choosing which idle session to give up. */
  lastUsed: number;
  retirement?: Promise<void>;
  /** Set while the last cleanup attempt has failed and another one is scheduled. */
  cleanupRetry?: { timer: NodeJS.Timeout; delayMs: number };
}

function positive(value: number | undefined, fallback: number, field: string, max = 2_147_483_647): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0 || value > max) throw new TypeError(`${field} must be an integer from 1 to ${max}.`);
  return value;
}

export class AcpProvider implements ProviderExecutor {
  private readonly slots = new Map<string, ContextSlot>();
  /** Contexts whose bound session is gone. Their next completed turn tells the caller the history is not there. */
  private readonly lostSessions = new Set<string>();
  private readonly maxContexts: number;
  private readonly idleTimeoutMs: number;
  private readonly sessionTimeoutMs: number;
  private readonly promptTimeoutMs: number;
  private readonly cancelGraceMs: number;
  private stopping = false;
  private uses = 0;

  constructor(private readonly config: AcpAgentConfig) {
    this.maxContexts = positive(config.session?.maxContexts, 4, "session.maxContexts");
    this.idleTimeoutMs = positive(config.session?.idleTimeoutMs, 300_000, "session.idleTimeoutMs");
    this.sessionTimeoutMs = positive(config.timeouts?.sessionTimeoutMs, 15_000, "timeouts.sessionTimeoutMs");
    this.promptTimeoutMs = positive(config.timeouts?.promptTimeoutMs, 600_000, "timeouts.promptTimeoutMs");
    this.cancelGraceMs = positive(config.timeouts?.cancelGraceMs, 1_500, "timeouts.cancelGraceMs", 2_000);
  }

  info() {
    return { id: "acp", displayName: this.config.agentCard.name, inputModes: ["text/plain"], outputModes: ["text/plain"] };
  }

  initialize(): Promise<void> {
    return validateLaunchConfig(this.config.acp);
  }

  async run(request: CoreRequest, run: CoreTaskRun): Promise<void> {
    const prompt: ContentBlock[] = [];
    for (const part of request.input) {
      if (part.kind !== "text") {
        run.reject({ code: "invalid_request", message: `ACP does not support the ${part.kind} input part.` });
        return;
      }
      prompt.push({ type: "text", text: part.text });
    }
    if (!prompt.length) {
      run.reject({ code: "invalid_request", message: "An ACP prompt requires a text part." });
      return;
    }

    if (run.signal.aborted) return;
    let slot = this.slots.get(run.contextId);
    if (slot && !request.session && !slot.active && !slot.retirement) {
      // Core decides who may resume a context. With no session handed over (expired, deleted, or the binding could
      // not be read) this turn must not see the old conversation, so the live session is retired first.
      await this.retire(slot).catch(() => {});
      if (run.signal.aborted) return;
      slot = this.slots.get(run.contextId);
    }
    if (this.stopping || slot?.retirement || slot?.active) {
      run.fail({ code: "unavailable", retryable: true, message: "The ACP context is still closing or busy." });
      return;
    }
    if (request.session && (slot?.ref !== request.session.ref || slot.connection?.signal.aborted)) {
      this.lostSessions.add(run.contextId);
      throw new SessionNotFoundError();
    }

    const fresh = slot === undefined;
    if (!slot) {
      if (this.slots.size >= this.maxContexts) {
        const [idle] = [...this.slots.values()]
          .filter((entry) => entry.idleTimer && !entry.active && !entry.retirement)
          .sort((a, b) => a.lastUsed - b.lastUsed);
        if (idle) await this.retire(idle).catch(() => {});
      }
      if (run.signal.aborted) return;
      if (this.slots.size >= this.maxContexts || this.stopping) {
        run.fail({ code: "unavailable", retryable: true, message: "ACP child process capacity is full." });
        return;
      }
      slot = { contextId: run.contextId, ref: randomUUID(), startupStop: new AbortController(), lastUsed: 0 };
      this.slots.set(run.contextId, slot);
    }

    clearTimeout(slot.idleTimer);
    slot.idleTimer = undefined;
    slot.lastUsed = ++this.uses;
    const turn: ActiveTurn = {
      run,
      response: createResponseStream(run, { chunks: true, id: turnArtifactId("response", run.taskId, request.turn) }),
      streamed: false,
      tools: new Map(),
      pending: new Set(),
      permissionStop: new AbortController(),
      clock: new PromptClock(this.promptTimeoutMs),
    };
    slot.active = turn;

    try {
      if (fresh) {
        slot.startup = this.open(slot);
        await slot.startup;
        if (run.signal.aborted) return;
        if (await run.bind({ ref: slot.ref }) !== "stored") {
          await this.retire(slot);
          if (!run.signal.aborted) run.fail({ code: "unavailable", retryable: true, message: "Could not bind the ACP session." });
          return;
        }
      }
      if (run.signal.aborted) return;
      const { connection, sessionId } = slot;
      if (!connection || !sessionId || connection.signal.aborted) {
        throw new Error("ACP session closed before the prompt.");
      }
      turn.prompt = connection.agent.request(methods.agent.session.prompt, { sessionId, prompt });
      const result = await turn.clock.race(turn.prompt);
      if (run.signal.aborted) return;
      const reset = this.lostSessions.delete(run.contextId) ? { sessionReset: true } : undefined;

      this.finishOutput(turn);
      const meta = { acpStopReason: result.stopReason };
      switch (result.stopReason) {
        case "end_turn":
          run.complete(reset ? { meta: reset } : {});
          break;
        case "max_tokens":
        case "max_turn_requests":
          run.complete({ meta: { ...meta, ...reset, truncated: true } });
          break;
        case "refusal":
          run.reject({ code: "forbidden", message: "The ACP agent refused the prompt.", meta });
          break;
        default:
          run.fail({ code: "backend", message: "The ACP agent unexpectedly canceled the prompt.", meta });
      }
    } catch (error) {
      if (run.signal.aborted) return;
      this.finishOutput(turn);
      if (error instanceof PromptTimeoutError) {
        // Stop before releasing the context lane and keep the timeout outcome.
        await this.stopTurn(slot, turn);
        run.fail(promptTimeoutFailure(this.promptTimeoutMs));
      } else {
        await this.retire(slot).catch(() => {});
        if (error instanceof RequestError && error.code === RequestError.authRequired().code) {
          run.fail({ code: "auth", message: "The ACP agent requires sign-in. Authenticate with the agent CLI and retry." });
        } else if (error instanceof DeadlineError) {
          run.fail({ code: "timeout", message: "ACP session startup timed out." });
        } else {
          const message = error instanceof AcpConnectionError ? error.message :
            turn.prompt ? "ACP prompt failed." : "ACP session startup failed.";
          run.fail({ code: "backend", message });
        }
      }
    } finally {
      turn.permissionStop.abort();
      if (!run.signal.aborted && slot.active === turn && !slot.retirement) this.markIdle(slot);
    }
  }

  private async open(slot: ContextSlot): Promise<void> {
    const app = client({ name: "a2a-acp" })
      .onNotification(methods.client.session.update, ({ params }) => this.update(slot, params))
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) => {
        const turn = slot.active;
        if (!turn || params.sessionId !== slot.sessionId || slot.retirement) return { outcome: { outcome: "cancelled" } };
        const reply = answerPermission(turn, params, signal).finally(() => turn.pending.delete(reply));
        turn.pending.add(reply);
        return reply;
      });
    const opened = await AcpProcess.connect(this.config.acp, app, slot.startupStop.signal, (child) => { slot.process = child; });
    slot.connection = opened.connection;
    slot.canClose = Boolean(opened.initialization.agentCapabilities?.sessionCapabilities?.close);
    const signal = AbortSignal.any([slot.startupStop.signal, AbortSignal.timeout(this.sessionTimeoutMs)]);
    try {
      const result = await opened.connection.agent.request(methods.agent.session.new, {
        cwd: this.config.acp.workingDirectory, mcpServers: [],
      }, { cancellationSignal: signal, stopWaitingOnCancel: true });
      slot.sessionId = result.sessionId;
    } catch (error) {
      if (signal.aborted && !slot.startupStop.signal.aborted) throw new DeadlineError();
      throw error;
    }
    void opened.connection.closed.then(() => {
      if (!slot.active && !slot.retirement) void this.retire(slot).catch(() => {});
    });
  }

  private update(slot: ContextSlot, params: SessionNotification): void {
    const turn = slot.active;
    if (!turn || turn.run.signal.aborted || turn.permissionStop.signal.aborted || params.sessionId !== slot.sessionId) return;
    publishUpdate(turn, params.update);
  }

  private finishOutput(turn: ActiveTurn): void {
    if (turn.streamed) {
      turn.response.finish("");
      turn.streamed = false;
    }
  }

  private markIdle(slot: ContextSlot): void {
    slot.active = undefined;
    slot.idleTimer = setTimeout(() => { void this.retire(slot).catch(() => {}); }, this.idleTimeoutMs);
    slot.idleTimer.unref();
  }

  async abort(info: TaskRunInfo): Promise<AbortOutcome> {
    const slot = this.slots.get(info.contextId);
    if (!slot) return { stopped: "confirmed", session: "discard" };
    if (slot.retirement) {
      await slot.retirement.catch(() => {});
      return ABORT_FAILED_OUTCOME;
    }
    if (slot.active?.run.turnId !== info.turnId) return ABORT_FAILED_OUTCOME;
    return this.stopTurn(slot, slot.active);
  }

  private stopTurn(slot: ContextSlot, turn: ActiveTurn): Promise<AbortOutcome> {
    return turn.stop ??= this.cancelTurn(slot, turn);
  }

  private async cancelTurn(slot: ContextSlot, turn: ActiveTurn): Promise<AbortOutcome> {
    turn.permissionStop.abort();
    const { connection, sessionId } = slot;
    if (!turn.prompt || !connection || !sessionId) {
      await this.retire(slot).catch(() => {});
      return { stopped: "confirmed", session: "discard" };
    }

    try {
      const response = await within((async () => {
        await connection.agent.notify(methods.agent.session.cancel, { sessionId });
        const result = await turn.prompt!;
        await Promise.allSettled([...turn.pending]);
        return result;
      })(), this.cancelGraceMs);
      if (response.stopReason === "cancelled" && !connection.signal.aborted && !this.stopping && !slot.retirement) {
        // A caller's canceled run has no further provider work. A timed-out run
        // keeps its lane until it publishes the timeout failure in run().
        if (turn.run.signal.aborted) this.markIdle(slot);
        return { stopped: "confirmed", session: "reusable" };
      }
    } catch {
      // Closing the connection does not prove that the backend stopped.
    }
    await this.retire(slot).catch(() => {});
    return ABORT_FAILED_OUTCOME;
  }

  private retire(slot: ContextSlot): Promise<void> {
    if (!slot.retirement) {
      slot.retirement = this.closeSlot(slot);
      slot.retirement.then(() => { slot.cleanupRetry = undefined; }, (error: unknown) => this.scheduleCleanupRetry(slot, error));
    }
    return slot.retirement;
  }

  /** The slot stays reserved until its child is confirmed gone, so a failed attempt must be tried again. */
  private scheduleCleanupRetry(slot: ContextSlot, error: unknown): void {
    if (this.stopping) return;
    const delayMs = Math.min(slot.cleanupRetry ? slot.cleanupRetry.delayMs * 2 : CLEANUP_RETRY_MS.first, CLEANUP_RETRY_MS.max);
    log.warn("ACP child cleanup failed; retrying", {
      contextId: slot.contextId, retryInMs: delayMs, error: error instanceof Error ? error.message : String(error),
    });
    const timer = setTimeout(() => {
      slot.retirement = undefined;
      void this.retire(slot).catch(() => {});
    }, delayMs);
    timer.unref();
    slot.cleanupRetry = { timer, delayMs };
  }

  private async closeSlot(slot: ContextSlot): Promise<void> {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = undefined;
    slot.active?.permissionStop.abort();
    slot.startupStop.abort();
    await slot.startup?.catch(() => {});

    if (slot.canClose && slot.connection && !slot.connection.signal.aborted && slot.sessionId && !slot.active?.prompt) {
      await within(slot.connection.agent.request(methods.agent.session.close, { sessionId: slot.sessionId }), 250).catch(() => {});
    }
    // Keep the slot reserved if exit cannot be confirmed. Core can time out
    // its abort/release hooks before this independent cleanup finishes.
    await slot.process?.close();
    if (this.slots.get(slot.contextId) === slot) this.slots.delete(slot.contextId);
  }

  async release({ ref }: { ref: string }): Promise<void> {
    const slot = [...this.slots.values()].find((entry) => entry.ref === ref);
    if (slot) await this.retire(slot);
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    const results = await Promise.allSettled([...this.slots.values()].map(async (slot) => {
      clearTimeout(slot.cleanupRetry?.timer);
      // One more attempt for a child whose earlier cleanup failed or fails now.
      await this.retire(slot).catch(() => {
        slot.retirement = undefined;
        return this.retire(slot);
      });
    }));
    if (results.some((result) => result.status === "rejected")) throw new Error("Some ACP child exits could not be confirmed.");
  }
}
