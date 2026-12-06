/**
 * One turn of an Antigravity conversation: the Antigravity-specific half of `provider.run`.
 *
 * Drives one `run` of the Python bridge, maps its events to what core publishes (trace artifacts and lifecycle events through
 * the shared event mapper, the response artifact, usage) and ends the turn with `complete` or `fail`. Everything A2A (the bus,
 * the task state, the cancel ordering, the queue, the per-context lane) is core's; this file only knows the bridge.
 *
 * - **Conversation id.** The SDK assigns it during the first message of a session, not when the session opens. The bridge
 *   announces it (`conversation` event) before the first output; the turn then stores it with `run.bind` and awaits that, so
 *   nothing is published unbound. A turn that resumes a conversation must see exactly that id, else it is not the
 *   conversation that was asked for (`session-not-found`, before anything is published).
 * - **Usage is per turn.** The SDK's `ChatResponse.usage_metadata` is `last_turn_usage` (the connection's cumulative usage minus
 *   the usage at the start of the turn), so each `usage` event is a delta and is recorded as a call: no running total to diff.
 * - **Asking.** A `permission_request` or `question_request` is put to `run.ask` without holding up the events behind it,
 *   and the answer goes back through the bridge. Only an explicit allow approves. The prompt timeout does not run while a
 *   person decides, and starts again afterwards.
 * - **Abort.** `abort` sends the SDK's halt request (through the bridge) and waits, bounded, for the turn to end. A cancel that
 *   arrives before the run was sent is not lost, and a turn whose signal is already aborted is never sent.
 */

import {
  RunObservability,
  SESSION_NOT_FOUND,
  annotateSessionOnTaskSpan,
  corePartsText,
  createResponseStream,
  promptTimeoutFailure,
  traceArtifact,
  turnArtifactId,
  type AbortOutcome,
  type CoreError,
  type CoreRequest,
  type CoreTaskRun,
  type EventTransport,
  type EventTransportFn,
} from "@a2a-wrapper/core";

import type { AgentConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import type { BridgeLike } from "./bridge-client.js";
import type { BridgeAnswer, BridgeRunEvent, BridgeUsage } from "./bridge-protocol.js";
import { isConversationId } from "./conversation.js";
import { EventMapper, sanitizeMessage, usageToCallRecord } from "./event-mapper.js";
import { denial, toAnswer, toInteraction, type BridgeAsk } from "./interactions.js";

const log = logger.child("turn");

/** How long `abort` (and a prompt timeout) waits for the bridge to end the turn after the halt request. */
export const ABORT_WAIT_MS = 5_000;

/** Extra time after {@link ABORT_WAIT_MS} before a turn the bridge did not stop is abandoned. */
const ABANDON_GRACE_MS = 500;

/** The error code for a failure, so a caller can tell a credential problem or a rate limit from a crash. `bridgeCode` is the bridge's (`AUTH_ERROR`, ...). */
export function failureCode(bridgeCode: string | undefined, message: string): NonNullable<CoreError["code"]> {
  if (bridgeCode === "AUTH_ERROR") return "auth";
  if (bridgeCode === "SDK_NOT_INSTALLED") return "unavailable";
  if (bridgeCode === "CONFIG_VALIDATION_ERROR") return "invalid_request";
  const m = message.toLowerCase();
  if (/rate limit|resource_exhausted|\b429\b|quota/.test(m)) return "rate_limit";
  if (/bridge is not running|bridge exited|bridge process error|shutting down|cannot import google-antigravity|failed to start python/.test(m)) return "unavailable";
  return "backend";
}

export interface AntigravityTurnOptions {
  config: Required<AgentConfig>;
  bridge: BridgeLike;
  /** The bridge session (an SDK `Agent`) this turn runs on. */
  sessionId: string;
  request: CoreRequest;
  run: CoreTaskRun;
  customTransport?: EventTransport | EventTransportFn;
  /** The conversation id this turn resumes (`request.session.ref`), if it resumes one. */
  resumeRef?: string;
  /** Persist contextId to conversation (session reuse on). */
  bindSession: boolean;
}

export class AntigravityTurn {
  private readonly cfg: Required<AgentConfig>;
  private readonly request: CoreRequest;
  private readonly run_: CoreTaskRun;
  /** Settles when `run()` is over. */
  private readonly finished: Promise<void>;
  private markFinished!: () => void;
  private cancelRequested = false;
  /** Rejects when a halt request was not followed by the end of the run: the turn stops waiting for the bridge. */
  private readonly abandoned: Promise<never>;
  private abandon!: (error: Error) => void;
  private abandonTimer: ReturnType<typeof setTimeout> | undefined;
  private timedOut = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Requests waiting for an answer; the prompt timeout is stopped while there are any. */
  private pausedAsks = 0;
  /** Withdraws what is still being asked when the bridge run is over. */
  private readonly asks = new AbortController();
  /** The resumed conversation is not the one that was asked for. */
  private lost = false;
  private lifecycleStarted = false;
  private lifecycleClosed = false;
  private done = false;

  /** The conversation id the SDK reported for this turn. */
  conversationId: string | undefined;
  /** The conversation is bound to the context (or was resumed from its binding): the session stays open for the next message. */
  keepSession = false;
  /** The session must not be reused (it is not the conversation that was asked for). */
  discardSession = false;

  constructor(private readonly opts: AntigravityTurnOptions) {
    this.cfg = opts.config;
    this.request = opts.request;
    this.run_ = opts.run;
    this.finished = new Promise<void>((resolve) => {
      this.markFinished = resolve;
    });
    this.abandoned = new Promise<never>((_, reject) => {
      this.abandon = reject;
    });
    this.abandoned.catch(() => undefined);
    // A turn on a conversation core already has bound keeps its session open, whatever happens to the turn.
    if (opts.resumeRef) this.keepSession = true;
    // A cancel or an interrupt aborts the run's signal: that halts the SDK turn.
    const signal = opts.run.signal;
    if (signal.aborted) this.requestCancel();
    else signal.addEventListener("abort", () => this.requestCancel(), { once: true });
  }

  /** Ask the bridge to halt the turn (the SDK's halt request). Once per turn; a failure to ask ends the turn through the dead bridge. */
  private requestCancel(): void {
    if (this.cancelRequested) return;
    this.cancelRequested = true;
    // The halt request ends the run (a `canceled` event) in the normal case; a bridge that does not must not hold the context.
    this.abandonTimer = setTimeout(() => this.abandon(new Error("Antigravity did not stop the turn")), ABORT_WAIT_MS + ABANDON_GRACE_MS);
    this.abandonTimer.unref?.();
    this.opts.bridge.cancel(this.request.taskId).catch((e: unknown) => {
      log.warn("Cancel request to the bridge failed", { taskId: this.request.taskId, error: e instanceof Error ? e.message : String(e) });
    });
  }

  /** Run the turn to its end. Never throws: a failure ends the turn with `fail`. */
  async run(): Promise<void> {
    const run = this.run_;
    const req = this.request;
    const cfg = this.cfg;
    const obs = new RunObservability({
      agentName: cfg.agentCard.name,
      backend: "antigravity",
      request: req,
      run,
      events: cfg.events,
      trackUsage: cfg.features.trackUsage === true,
      ...(this.opts.customTransport ? { customTransport: this.opts.customTransport } : {}),
      warn: (m, d) => log.warn(m, d as Record<string, unknown> | undefined),
    });
    const mapper = new EventMapper(obs.emitter, cfg);
    const chunks = cfg.features.streamArtifactChunks === true;
    const artifactId = turnArtifactId("response", req.taskId, req.turn);
    const streamed = createResponseStream(run, { chunks: true, id: artifactId });
    const buffered = createResponseStream(run, { chunks: false, id: artifactId });
    const model = cfg.antigravity.model;
    const started = Date.now();

    let finalText = "";
    let chunkStarted = false;
    let usageRecorded = false;

    /** The lifecycle bookend `agent_started`, published before the first output (and only once the conversation is confirmed). */
    const ensureStarted = async (): Promise<void> => {
      if (this.lifecycleStarted) return;
      this.lifecycleStarted = true;
      await obs.start();
    };

    const record = (usage: BridgeUsage, trace: boolean): void => {
      const call = usageToCallRecord(usage, model, Date.now() - started);
      if (trace) obs.recordCall(call);
      else obs.accumulator.record(call); // usage that only came with the terminal event is counted, not published as a trace
    };

    const onEvent = async (event: BridgeRunEvent): Promise<void> => {
      const asked = event.kind === "permission_request" || event.kind === "question_request";
      if (this.done || this.lost) {
        if (asked) this.reply(event.askId, denial());
        return;
      }
      if (event.kind === "conversation") {
        await this.onConversation(event.conversationId);
        if (!this.lost) await ensureStarted();
        return;
      }
      // The bridge no longer knows the session: not a failure of the turn, the conversation has to be resumed or started again.
      if (event.kind === "failed" && event.code === "SESSION_NOT_FOUND" && !this.lifecycleStarted) return;
      await ensureStarted();
      if (asked) {
        void this.ask(event);
        return;
      }
      if (event.kind === "completed" || event.kind === "failed") this.lifecycleClosed = true;
      await mapper.handleEvent(event);

      if (event.kind === "text_delta") {
        finalText += event.text;
        if (chunks) {
          chunkStarted = true;
          streamed.delta(event.text);
        }
      } else if (event.kind === "usage") {
        record(event.usage, true);
        usageRecorded = true;
      } else if (event.kind === "structured_output") {
        run.artifact(traceArtifact("trace.structured_output", { output: event.output as unknown }));
      }
    };

    try {
      if (run.signal.aborted || this.cancelRequested) {
        await ensureStarted();
        await obs.canceled();
        return;
      }
      log.info("Executing task", { taskId: req.taskId, contextId: req.contextId, resume: this.opts.resumeRef ? "yes" : "no" });
      const prompt = corePartsText(req.input);
      const timeoutMs = cfg.timeouts.prompt ?? 600_000;
      const runPromise = this.opts.bridge.run(this.opts.sessionId, req.taskId, prompt, onEvent);
      runPromise.catch(() => undefined); // its outcome is read below; a late rejection after the turn ended is not unhandled
      this.startTimer();
      const terminal = await Promise.race([runPromise, this.abandoned]);
      this.asks.abort();

      if (run.signal.aborted) {
        // Core already published `canceled` (or the interrupt continues with the next turn).
        if (!this.lifecycleClosed) {
          await ensureStarted();
          await obs.canceled();
        }
        return;
      }
      if (this.lost) {
        // Reported before anything was published: core forgets the binding and runs this turn again on a fresh conversation.
        this.discardSession = true;
        run.fail({ message: `Antigravity has no conversation ${this.opts.resumeRef ?? ""}`.trim(), code: SESSION_NOT_FOUND });
        return;
      }
      if (terminal.kind === "failed" && terminal.code === "SESSION_NOT_FOUND" && !this.lifecycleStarted) {
        this.discardSession = true;
        run.fail({ message: "Antigravity has no such session", code: SESSION_NOT_FOUND });
        return;
      }
      if (this.timedOut && terminal.kind !== "completed") {
        const failure = promptTimeoutFailure(timeoutMs);
        await this.failWith(obs, ensureStarted, failure.message, failure.code ?? "timeout");
        return;
      }
      await ensureStarted();

      if (terminal.kind === "completed") {
        if (!finalText && terminal.text) finalText = terminal.text;
        if (terminal.usage && !usageRecorded) record(terminal.usage, false);
        if (!finalText && terminal.structuredOutput !== undefined) {
          finalText = JSON.stringify(terminal.structuredOutput, null, 2);
        }
        finalText ||= "No text response was returned.";
        // The answer: one artifact, appended chunks closed with the full text when text was streamed.
        if (chunks && chunkStarted) streamed.finish(finalText);
        else buffered.finish(finalText);
        const usage = obs.usageNow();
        run.complete({ ...(usage.usage ? { usage: usage.usage } : {}), meta: usage.meta });
        log.info("Task completed", { taskId: req.taskId, len: finalText.length });
        return;
      }

      if (terminal.kind === "failed") {
        // The mapper closed the lifecycle with `agent_error`.
        const message = sanitizeMessage(terminal.message);
        log.error("Turn failed", { taskId: req.taskId, code: terminal.code });
        run.fail({ message, code: failureCode(terminal.code, message) });
        return;
      }

      // `canceled` that nobody asked for (core and the timeout did not): the backend ended the turn on its own.
      await this.failWith(obs, ensureStarted, "The Antigravity turn was canceled by the backend", "backend");
    } catch (err) {
      if (run.signal.aborted) {
        // The error is a side effect of the abort (the bridge went away while halting).
        log.info("Task execution aborted", { taskId: req.taskId });
        if (!this.lifecycleClosed) {
          await ensureStarted().catch(() => {});
          await obs.canceled().catch(() => {});
        }
        return;
      }
      if (this.lost) {
        this.discardSession = true;
        run.fail({ message: `Antigravity has no conversation ${this.opts.resumeRef ?? ""}`.trim(), code: SESSION_NOT_FOUND });
        return;
      }
      const message = sanitizeMessage(
        this.timedOut ? promptTimeoutFailure(cfg.timeouts.prompt ?? 600_000).message : err instanceof Error ? err.message : String(err),
      );
      log.error("Task execution failed", { taskId: req.taskId, error: message });
      // Gave up waiting for the halt: the session may still be generating.
      if (this.timedOut) this.discardSession = true;
      if (!this.lifecycleClosed) {
        await ensureStarted().catch(() => {});
        await obs.error(message).catch(() => {});
      }
      run.fail({ message, code: this.timedOut ? "timeout" : failureCode(undefined, message) });
    } finally {
      this.done = true;
      this.asks.abort();
      this.clearTimer();
      if (this.abandonTimer) clearTimeout(this.abandonTimer);
      this.markFinished();
    }
  }

  private startTimer(): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timedOut = true;
      this.requestCancel();
    }, this.cfg.timeouts.prompt ?? 600_000);
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Put one request of the bridge to core and send the answer back. Never rejects. */
  private async ask(event: BridgeAsk): Promise<void> {
    if (!this.opts.bridge.answer) {
      // No way to send an answer back, so nothing can be approved: halt the turn rather than leave it waiting.
      log.warn("The bridge asks but has no answer(); canceling the turn", { taskId: this.request.taskId });
      this.requestCancel();
      return;
    }
    if (this.cancelRequested) return this.reply(event.askId, denial());
    this.pausedAsks++;
    this.clearTimer();
    let answer = denial();
    try {
      answer = toAnswer(event, await this.run_.ask(toInteraction(event), { signal: this.asks.signal }));
    } catch (e) {
      log.warn("Could not ask", { taskId: this.request.taskId, error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.pausedAsks--;
      if (this.pausedAsks === 0 && !this.done && !this.cancelRequested) this.startTimer();
    }
    this.reply(event.askId, answer);
  }

  private reply(askId: string, answer: BridgeAnswer): void {
    this.opts.bridge.answer?.(this.request.taskId, askId, answer).catch((e: unknown) => {
      log.warn("Failed to answer the bridge", { taskId: this.request.taskId, error: e instanceof Error ? e.message : String(e) });
    });
  }

  /** End the turn with a failure that no bridge event announced: close the lifecycle, then fail. */
  private async failWith(obs: RunObservability, ensureStarted: () => Promise<void>, message: string, code: NonNullable<CoreError["code"]>): Promise<void> {
    log.error("Task execution failed", { taskId: this.request.taskId, error: message });
    if (!this.lifecycleClosed) {
      await ensureStarted();
      await obs.error(message).catch(() => {});
    }
    this.run_.fail({ message, code });
  }

  /** The SDK reported the conversation of this session. Bind it, or recognise that a resume landed on another conversation. */
  private async onConversation(id: string): Promise<void> {
    if (!isConversationId(id)) {
      log.warn("The bridge reported a conversation id of an unexpected shape; not binding it", { taskId: this.request.taskId });
      return;
    }
    const resumeRef = this.opts.resumeRef;
    if (resumeRef && id !== resumeRef) {
      // Not the conversation we asked the SDK to resume: stop it before it publishes anything; core forgets the binding and
      // runs the turn on a fresh conversation.
      log.warn("Antigravity reported another conversation than the one to resume", { contextId: this.request.contextId });
      this.lost = true;
      this.requestCancel();
      return;
    }
    this.conversationId = id;
    annotateSessionOnTaskSpan({ reused: Boolean(resumeRef), sessionId: id });
    if (resumeRef) return;
    if (!this.opts.bindSession) return;
    // Persist contextId -> conversation before the first output, so a restart mid-turn can resume it.
    const bound = await this.run_.bind({ ref: id });
    if (bound === "stored") this.keepSession = true;
    else log.debug("Conversation binding was not stored", { contextId: this.request.contextId });
  }

  /** Halt the turn and wait (bounded) until it has ended. */
  async abort(): Promise<AbortOutcome> {
    this.requestCancel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = await Promise.race([
      this.finished.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), ABORT_WAIT_MS);
        timer.unref?.();
      }),
    ]);
    if (timer) clearTimeout(timer);
    // A turn that did not end after the halt request leaves a session that may still be generating: do not reuse it.
    if (!ended) this.discardSession = true;
    return { stopped: ended ? "confirmed" : "unconfirmed", session: ended ? "reusable" : "discard" };
  }
}
