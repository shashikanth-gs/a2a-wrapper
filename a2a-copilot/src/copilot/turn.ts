/**
 * One turn of a Copilot session: the Copilot-specific half of `provider.run`.
 *
 * Sends the prompt, maps the session's events to what core publishes (status text, trace artifacts, the response artifact,
 * usage) and ends the turn with `complete` / `fail`. Everything A2A (the bus, the task state, the cancel ordering, the
 * queue) is core's; this file only knows the Copilot SDK.
 *
 * ### Steering and held messages
 *
 * `steer` sends the message with `mode: "immediate"` and a `clientTurnId`. Copilot reports how it delivered a message
 * with a `user.message` event that echoes the `clientTurnId`, but only when the message is CONSUMED (at the next model-call
 * boundary, which can be long after the send). So `steer` waits a short while for that echo:
 *
 * - `delivery: "steering"` within the window: folded into the running turn, answered `inserted`.
 * - `delivery: "queued"` / `"idle"` (it became its own run), or no echo yet: answered `queued` with a handle. The message
 *   is held by Copilot; when its `user.message` arrives the turn splits there: the segment so far is completed and
 *   `beginHeldTurn(handle)` hands the rest of the output to the message's own turn, which ends at `session.idle`.
 *
 * ### Why a turn can outlive `session.idle` of a segment
 *
 * `session.idle` means "nothing left to do" (no queued message, no background task), not "the first answer is done", so one
 * `provider.run` call may carry several segments; it returns when the last one ends.
 */

import {
  corePartsText,
  PromptTimeoutError,
  promptTimeoutFailure,
  RunObservability,
  annotateSessionOnTaskSpan,
  createResponseStream,
  type AbortOutcome,
  type AbortReason,
  type CoreInteractionRequest,
  type CoreInteractionResult,
  type CoreMessage,
  type CoreTaskRun,
  type CoreRequest,
  type EventTransport,
  type EventTransportFn,
  type ResponseStream,
  type SteerOutcome,
  type UsageCallRecord,
  type ContextWindowSnapshot,
} from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { createDeferred } from "../utils/deferred.js";
import { logger } from "../utils/logger.js";
import type { McpEvidenceHooks } from "./mcp-hooks.js";
import type { CopilotSession } from "./types.js";

const log = logger.child("turn");

/** How long `steer` waits for Copilot to say how it delivered the message. */
export const DEFAULT_STEER_ACK_MS = 5_000;
/** How long `abort` waits for the session to go idle after `session.abort()`. */
export const ABORT_IDLE_WAIT_MS = 3_000;
/** How long a session is watched for a steered message that was given up on and may still start. */
export const ORPHAN_WATCH_MS = 60_000;
/**
 * The wait handed to the SDK's `sendAndWait` in non-streaming mode: the longest a timer can run. The prompt limit is the
 * wrapper's own timer (which is paused while a person decides), so the SDK must not time the turn out itself.
 */
export const SDK_WAIT_MS = 2_147_483_647;

/**
 * Heuristic: detect when an assistant "response" is actually a tool call serialized as plain text. Models without proper
 * native function-calling support (common with small/local Ollama models) print tool calls into the text channel as JSON
 * like `{"name":"view","arguments":{...}}` instead of using the structured tool-call protocol the CLI expects.
 *
 * Returns true only for a JSON object that has a string `name` plus an `arguments`/`parameters` object — the canonical
 * OpenAI tool-call shape — so ordinary JSON answers from the model are not misclassified.
 */
export function looksLikeRawToolCall(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null) return false;
  const obj = parsed as Record<string, unknown>;
  const hasName = typeof obj.name === "string";
  const hasArgs =
    (typeof obj.arguments === "object" && obj.arguments !== null) ||
    (typeof obj.parameters === "object" && obj.parameters !== null);
  return hasName && hasArgs;
}

/**
 * The text of the failure as the caller sees it (the same wording the wrapper has always used). The missing-token hint is
 * for the SDK's own "no permission handler" start-up error only: an error that merely contains the word "permission" (a
 * file the agent may not read, a denied tool) keeps its own text.
 */
export function describeFailure(error: unknown, cliUrl: string | undefined): { message: string; code: "auth" | "unavailable" | "backend" } {
  const msg = (error as Error)?.message ?? String(error);
  const isConnErr = msg.includes("ECONNREFUSED") || msg.includes("ENOTFOUND") || msg.includes("connect") || msg.includes("socket");
  const isAuthErr = msg.includes("onPermissionRequest") || msg.includes("handler is required");
  if (isAuthErr) return { message: "GITHUB_TOKEN not set. Run `gh auth login` or set GITHUB_TOKEN env var.", code: "auth" };
  if (isConnErr && cliUrl) return { message: `Cannot reach GitHub Copilot CLI server at ${cliUrl}. Is it running?`, code: "unavailable" };
  return { message: `Error: ${msg}`, code: "backend" };
}

/**
 * Watches one Copilot session for runs nobody listens to. A steered message a turn gave up on (the turn ended or timed
 * out before Copilot reported what it did with it) can still be started by Copilot afterwards. The watch outlives the
 * turn: when such a message starts it is aborted, and until that run has ended (its idle, or the next turn's own prompt
 * starting) its output is kept out of whichever turn is running on the session by then.
 */
class SessionWatch {
  private readonly dropped = new Map<string, ReturnType<typeof setTimeout>>();
  private unsubs: Array<() => void> = [];
  /** An orphaned run is in progress: text and the next idle are its, not the current turn's. */
  orphanRunning = false;

  constructor(private readonly session: CopilotSession) {}

  /** A turn gave up on this message. `started`: Copilot already reported that it runs it. */
  drop(handle: string, started: boolean): void {
    this.listen();
    if (started) {
      this.stopOrphan(handle);
      return;
    }
    // Copilot's queue was emptied, so the message normally never starts: stop watching for it after a while.
    const forget = setTimeout(() => {
      this.dropped.delete(handle);
      this.unlistenIfIdle();
    }, ORPHAN_WATCH_MS);
    forget.unref?.();
    this.dropped.set(handle, forget);
  }

  /** The current turn's own prompt started: whatever ran before it is over. */
  ownRunStarted(): void {
    this.orphanRunning = false;
    this.unlistenIfIdle();
  }

  /** Listen on the session only while there is something to watch for, so a finished turn leaves no listener behind. */
  private listen(): void {
    if (this.unsubs.length > 0) return;
    this.unsubs.push(
      this.session.on("user.message", (event: any) => {
        const id = event?.data?.clientTurnId;
        if (typeof id !== "string" || !this.dropped.has(id)) return;
        clearTimeout(this.dropped.get(id));
        this.dropped.delete(id);
        this.stopOrphan(id);
      }),
      this.session.on("session.idle", () => {
        if (!this.orphanRunning) return;
        // Cleared after this event was handed to every listener: the turn running now must still see `orphanRunning`
        // when it gets this same idle, whichever listener is called first.
        queueMicrotask(() => {
          this.orphanRunning = false;
          this.unlistenIfIdle();
        });
      }),
    );
  }

  private unlistenIfIdle(): void {
    if (this.orphanRunning || this.dropped.size > 0) return;
    for (const u of this.unsubs.splice(0)) if (typeof u === "function") u();
  }

  private stopOrphan(handle: string): void {
    log.warn("A steered message that was given up on started; aborting it", { handle, sessionId: this.session.sessionId });
    this.orphanRunning = true;
    void Promise.resolve()
      .then(() => this.session.abort())
      .catch((e: Error) => log.debug("Aborting an orphaned run failed", { error: e?.message }));
  }
}

const watches = new WeakMap<object, SessionWatch>();
function watchSession(session: CopilotSession): SessionWatch {
  let watch = watches.get(session as object);
  if (!watch) {
    watch = new SessionWatch(session);
    watches.set(session as object, watch);
  }
  return watch;
}

/** What a turn needs from the provider. */
export interface TurnOptions {
  config: Required<AgentConfig>;
  session: CopilotSession;
  hooks: McpEvidenceHooks;
  request: CoreRequest;
  run: CoreTaskRun;
  customTransport?: EventTransport | EventTransportFn;
  /** `ask`: permission requests and questions go to the client. `auto`: the headless default. */
  interactions: "auto" | "ask" | "allow-all";
  steerAckMs?: number;
  /** Was the session resumed or reused rather than created for this turn? */
  reused: boolean;
}

/** One output segment: the turn itself, then one per held message that starts. */
interface Segment {
  view: CoreTaskRun;
  obs: RunObservability;
  response: ResponseStream;
  text: string;
  reasoning: string;
  timedOut: boolean;
}

export class CopilotTurn {
  private readonly cfg: Required<AgentConfig>;
  private readonly session: CopilotSession;
  private readonly request: CoreRequest;
  private seg: Segment;
  private readonly unsubs: Array<() => void> = [];
  /** Settles the streaming wait: idle, a timeout or an error. */
  private readonly done = createDeferred<void>();
  /** Settles when any segment's signal aborts (cancel or interrupt). */
  private readonly stopped = createDeferred<void>();
  private stopReason: AbortReason | undefined;
  private ended = false;
  /** The turn is being ended by the prompt timeout: nothing new starts (no steer, no held message). */
  private closing = false;
  /** This turn asked Copilot to abort: an `aborted` idle is then ours. */
  private abortRequested = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Set (to the limit, in ms) when our own prompt timer fired. */
  private promptTimedOut: number | undefined;
  private pendingFinishes: Promise<void>[] = [];
  /** Steers waiting for the `user.message` that says how Copilot delivered them. */
  private readonly echoWaiters = new Map<string, (delivery: string | undefined) => void>();
  /** Handles answered `queued` and not yet begun. */
  private readonly held = new Set<string>();
  /** Outlives the turn: stops a steered message this turn gave up on if Copilot starts it anyway. */
  private readonly watch: SessionWatch;
  /** The idle that ends the turn was seen: the turn is finishing, nothing new is taken on. */
  private finishing = false;
  private readonly idleWaiters = new Set<() => void>();
  private readonly steerAckMs: number;

  constructor(private readonly opts: TurnOptions) {
    this.cfg = opts.config;
    this.session = opts.session;
    this.watch = watchSession(opts.session);
    this.request = opts.request;
    this.steerAckMs = opts.steerAckMs ?? DEFAULT_STEER_ACK_MS;
    this.seg = this.newSegment(opts.run);
    // `done` may be rejected after the wait ended (a stop won the race): that must not be an unhandled rejection.
    this.done.promise.catch(() => {});
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  /** The view of the segment that is producing output now. */
  get view(): CoreTaskRun {
    return this.seg.view;
  }

  private newSegment(view: CoreTaskRun): Segment {
    const obs = new RunObservability({
      agentName: this.cfg.agentCard.name,
      backend: "copilot",
      request: this.request,
      run: view,
      events: this.cfg.events,
      ...(this.opts.customTransport ? { customTransport: this.opts.customTransport } : {}),
      trackUsage: this.cfg.features.trackUsage === true,
      warn: (m, d) => log.warn(m, d as Record<string, unknown> | undefined),
    });
    const seg: Segment = {
      view,
      obs,
      response: createResponseStream(view, { chunks: this.cfg.features.streamArtifactChunks === true }),
      text: "",
      reasoning: "",
      timedOut: false,
    };
    // A cancel or an interrupt aborts the signal of whichever segment is live.
    const onAbort = (): void => {
      this.stopReason = (view.signal.reason ?? "cancel") as AbortReason;
      this.stopped.resolve();
    };
    if (view.signal.aborted) onAbort();
    else view.signal.addEventListener("abort", onAbort, { once: true });
    return seg;
  }

  // ─── Running the turn ─────────────────────────────────────────────────────

  /** Run the turn to its end. Never throws: a failure ends the turn with `fail`. */
  async run(): Promise<void> {
    const { run } = this.opts;
    this.opts.hooks.setEmitter(this.seg.obs.emitter);
    annotateSessionOnTaskSpan({ reused: this.opts.reused, sessionId: this.sessionId });
    try {
      // Fire and forget, as the lifecycle bookend always was: a slow collector must not delay the prompt.
      void this.seg.obs.start();
      // Canceled while the session was being opened: nothing was sent, so there is nothing to abort.
      if (run.signal.aborted) {
        await this.finishStopped();
        return;
      }
      const prompt = corePartsText(this.request.input);
      log.info("Sending prompt", { taskId: this.request.taskId, sessionId: this.sessionId, len: prompt.length });
      if (this.cfg.copilot.streaming) await this.runStreaming(prompt);
      else await this.runBlocking(prompt);
    } catch (error) {
      await this.fail(error);
    } finally {
      this.ended = true;
      this.clearTimer();
      this.releaseEchoWaiters();
      for (const u of this.unsubs.splice(0)) if (typeof u === "function") u();
      this.opts.hooks.clearEmitter();
      for (const w of this.idleWaiters) w();
      this.idleWaiters.clear();
    }
  }

  private subscribe(event: string, handler: (event: any) => void): void {
    this.unsubs.push(this.session.on(event, handler));
  }

  /** Streaming mode: listen to the session's events and complete on `session.idle`. */
  private async runStreaming(prompt: string): Promise<void> {
    this.attachCommonListeners();
    const taskId = this.request.taskId;

    this.subscribe("assistant.message_delta", (event) => {
      const delta = event?.data?.deltaContent ?? "";
      if (!delta || this.watch.orphanRunning) return; // an orphaned run's text is not this turn's answer
      this.seg.text += delta;
      this.seg.response.delta(delta);
    });

    // Thinking / reasoning deltas are accumulated; the completed reasoning goes out as a trace.thinking event.
    this.subscribe("assistant.reasoning_delta", (event) => {
      const delta = event?.data?.deltaContent ?? "";
      if (delta) {
        this.seg.reasoning += delta;
        log.debug("Reasoning delta", { taskId, len: delta.length });
      }
    });

    // Final assistant message (safety net if deltas were empty)
    this.subscribe("assistant.message", (event) => {
      const content = event?.data?.content ?? "";
      if (content && !this.seg.text && !this.watch.orphanRunning) this.seg.text = content;
    });

    this.subscribe("assistant.reasoning", (event) => {
      const content = event?.data?.content ?? this.seg.reasoning;
      if (content) {
        log.debug("Reasoning complete", { taskId, len: content.length });
        void this.seg.obs.emitter.emit("thinking", { content });
        this.seg.reasoning = "";
      }
    });

    this.subscribe("assistant.intent", (event) => {
      const intent = event?.data?.intent ?? "";
      if (intent) {
        log.debug("Intent", { taskId, intent });
        this.seg.view.progress(`Intent: ${intent}`);
      }
    });

    this.subscribe("tool.execution_start", (event) => {
      const toolName = event?.data?.toolName ?? event?.data?.mcpToolName ?? "unknown";
      log.info("Tool execution start", { taskId, toolName });
      this.seg.view.progress(`Executing ${toolName}...`);
    });

    this.subscribe("tool.execution_progress", (event) => {
      const msg = event?.data?.progressMessage ?? "";
      if (msg) this.seg.view.progress(msg);
    });

    this.subscribe("tool.execution_complete", (event) => {
      const toolCallId = event?.data?.toolCallId ?? "";
      const success = event?.data?.success ?? true;
      if (success) {
        log.info("Tool execution complete", { taskId, toolCallId });
        this.seg.view.progress("Tool completed");
      } else {
        const errMsg = event?.data?.error?.message ?? "Unknown error";
        log.warn("Tool execution failed", { taskId, toolCallId, error: errMsg });
        this.seg.view.progress(`Tool error: ${errMsg}`);
      }
    });

    this.subscribe("subagent.started", (event) => {
      const name = event?.data?.agentDisplayName ?? event?.data?.agentName ?? "subagent";
      this.seg.view.progress(`Delegating to ${name}...`);
    });
    this.subscribe("subagent.completed", (event) => {
      this.seg.view.progress(`${event?.data?.agentName ?? "subagent"} completed`);
    });
    this.subscribe("subagent.failed", (event) => {
      const name = event?.data?.agentName ?? "subagent";
      this.seg.view.progress(`${name} failed: ${event?.data?.error ?? "Unknown error"}`);
    });

    this.subscribe("session.error", (event) => {
      const msg: string = event?.data?.message ?? "Session error";
      // SDK may emit a timeout error from its internal sendAndWait — treat as graceful completion if we have any content
      if (msg.toLowerCase().includes("timeout")) {
        log.warn("SDK session timeout (treating as completion)", { taskId, error: msg, hasContent: !!this.seg.text });
        this.seg.timedOut = true;
        this.done.resolve();
      } else {
        log.error("Session error", { taskId, error: msg });
        this.done.reject(new Error(msg));
      }
    });

    this.subscribe("session.idle", (event) => {
      // An `aborted` idle this turn did not ask for ends an earlier run on this session (a timed-out turn is aborted, and
      // its idle can arrive after the next prompt was sent). It says nothing about this turn.
      if (event?.data?.aborted === true && !this.abortRequested) {
        log.warn("Ignoring the idle of an earlier, aborted run", { taskId, sessionId: this.sessionId });
        return;
      }
      // The end of a run nobody listens to (a steered message an earlier turn gave up on), not of this turn.
      if (this.watch.orphanRunning) {
        log.warn("Ignoring the idle of an orphaned run", { taskId, sessionId: this.sessionId });
        return;
      }
      this.finishing = true;
      this.done.resolve();
    });

    this.startTimer();
    // Fire-and-forget send: completion is the session.idle listener (sendAndWait's 60s default is too short for tool-heavy turns).
    this.session
      .send({ prompt, clientTurnId: this.request.turnId })
      .catch((e: Error) => {
        // send() itself can fail (connection error etc.); a timeout still returns what we have
        if (e.message?.toLowerCase().includes("timeout")) {
          log.warn("send() timeout — resolving with partial content", { taskId });
          this.seg.timedOut = true;
          this.done.resolve();
        } else {
          this.done.reject(e);
        }
      });

    await Promise.race([this.done.promise, this.stopped.promise]);
    this.clearTimer();
    if (this.stopReason !== undefined) {
      await this.finishStopped();
      return;
    }
    if (this.promptTimedOut !== undefined) throw new PromptTimeoutError(this.promptTimedOut);
    await this.finishAll();
  }

  /** Non-streaming mode: `sendAndWait` returns the complete answer. */
  private async runBlocking(prompt: string): Promise<void> {
    this.attachCommonListeners();
    // The prompt limit is the wrapper's own timer, the same one streaming mode uses: it is paused while a person decides
    // (see `ask`), and it is the only thing reported as a prompt timeout. An error from Copilot that merely mentions a
    // timeout (an MCP server that did not connect, a tool) is that error.
    this.startTimer();
    try {
      const sent = this.session.sendAndWait({ prompt }, SDK_WAIT_MS);
      sent.catch(() => {}); // an abort() makes it reject; that is the cancel, not a failure
      const response = await Promise.race([
        sent,
        this.done.promise.then(() => "timer" as const),
        this.stopped.promise.then(() => "stopped" as const),
      ]);
      if (response === "timer") throw new PromptTimeoutError(this.promptTimedOut ?? this.cfg.timeouts.prompt ?? 600_000);
      if (response !== "stopped") this.seg.text = (response as { data?: { content?: string } } | undefined)?.data?.content ?? "";
    } catch (e) {
      // An abort() makes sendAndWait reject; that is the cancel, not a failure.
      if (this.stopReason === undefined) throw e;
    } finally {
      this.clearTimer();
    }
    if (this.stopReason !== undefined) {
      await this.finishStopped();
      return;
    }
    await this.finishAll();
  }

  /** Listeners both modes need: usage and the delivery echo of steered messages. */
  private attachCommonListeners(): void {
    this.subscribe("assistant.usage", (event) => {
      const d = event?.data ?? {};
      const callRecord: UsageCallRecord = {
        model: d.model ?? "",
        inputTokens: d.inputTokens ?? 0,
        outputTokens: d.outputTokens ?? 0,
        cacheReadTokens: d.cacheReadTokens ?? 0,
        cacheWriteTokens: d.cacheWriteTokens ?? 0,
        reasoningTokens: d.reasoningTokens ?? 0,
        durationMs: d.duration ?? 0,
        timeToFirstTokenMs: d.timeToFirstTokenMs ?? null,
        cost: d.cost ?? null,
        apiEndpoint: d.apiEndpoint ?? null,
        initiator: d.initiator ?? null,
      };
      this.seg.obs.recordCall(callRecord);
    });

    this.subscribe("session.usage_info", (event) => {
      const d = event?.data ?? {};
      const snapshot: ContextWindowSnapshot = {
        currentTokens: d.currentTokens,
        tokenLimit: d.tokenLimit ?? null,
        conversationTokens: d.conversationTokens ?? null,
        systemTokens: d.systemTokens ?? null,
        toolDefinitionsTokens: d.toolDefinitionsTokens ?? null,
        messagesLength: d.messagesLength ?? null,
      };
      this.seg.obs.setContextWindow(snapshot);
    });

    this.subscribe("user.message", (event) => this.onUserMessage(event?.data?.clientTurnId, event?.data?.delivery));
    this.subscribe("session.idle", () => {
      for (const w of [...this.idleWaiters]) w();
      this.idleWaiters.clear();
    });
  }

  // ─── Finishing ────────────────────────────────────────────────────────────

  /** The answer text of a segment: partial-timeout note, fallbacks and the raw-tool-call guard, as the wrapper always did. */
  private finalText(seg: Segment): string {
    let text = seg.text;
    // If we timed out but have content, append a note
    if (seg.timedOut && text) text += "\n\n---\n*Response truncated: processing time limit reached.*";
    if (!text) text = seg.timedOut ? "The request timed out before a response was produced." : "No text response was returned.";

    // BYOK guard: some local models (via Ollama / vLLM, etc.) print the tool call as plain text instead of emitting a
    // structured one. Replace it with an actionable message rather than leaking raw tool-call JSON to the caller.
    if (this.cfg.copilot.provider && looksLikeRawToolCall(text)) {
      log.warn("Model emitted a tool call as plain text — likely a model that lacks native tool-calling support", {
        taskId: this.request.taskId,
        model: this.cfg.copilot.model,
        preview: text.slice(0, 120),
      });
      text =
        "The configured model returned a tool call as plain text instead of a usable " +
        "response. This usually means the model does not fully support the native " +
        "function-calling (tool) protocol required by the agent runtime. Try a model " +
        "with robust tool-calling support (e.g. qwen3.6, llama3.3, mistral-nemo).";
    }
    return text;
  }

  /** End one segment successfully: the response artifact, the lifecycle close and `complete` with `x-usage`. */
  private async finishSegment(seg: Segment): Promise<void> {
    const text = this.finalText(seg);
    seg.response.finish(text);
    const done = await seg.obs.finish();
    seg.view.complete({ ...(done.usage ? { usage: done.usage } : {}), meta: done.meta });
    log.info("Task completed", { taskId: this.request.taskId, len: text.length });
  }

  private async finishAll(): Promise<void> {
    // A message Copilot never delivered (the queue was drained or flushed): it will not run, so release it.
    for (const handle of [...this.held]) {
      this.held.delete(handle);
      try {
        this.seg.view.settleSteer(handle, "dropped");
      } catch {
        /* the run is gone */
      }
    }
    await Promise.all(this.pendingFinishes);
    await this.finishSegment(this.seg);
  }

  /** Canceled or interrupted: core has published what it publishes; only the lifecycle bookend is ours. */
  private async finishStopped(): Promise<void> {
    log.info("Execution stopped", { taskId: this.request.taskId, reason: this.stopReason ?? "cancel" });
    await Promise.all(this.pendingFinishes);
    await this.seg.obs.error(this.stopReason === "interrupt" ? "Turn interrupted" : "Task canceled");
  }

  /** The turn failed: close the lifecycle with the same text the caller sees, then fail. */
  private async fail(error: unknown): Promise<void> {
    if (this.stopReason !== undefined || this.opts.run.signal.aborted) {
      // The failure is a side effect of the abort (core already published `canceled`).
      log.info("Execution ended by cancellation", { taskId: this.request.taskId, error: (error as Error)?.message });
      await this.seg.obs.error(this.stopReason === "interrupt" ? "Turn interrupted" : "Task canceled").catch(() => {});
      return;
    }
    if (error instanceof PromptTimeoutError) {
      await this.failTimedOut(error.timeoutMs);
      return;
    }
    const { message, code } = describeFailure(error, this.cfg.copilot.cliUrl);
    log.error("Execution failed", { taskId: this.request.taskId, error: (error as Error)?.message ?? String(error) });
    // Tokens spent before the failure still count toward accounting.
    await this.seg.obs.error(message);
    this.seg.view.fail({ message, code });
  }

  /**
   * `timeouts.prompt` elapsed: stop the Copilot turn, then fail the task (code `timeout`). The session stays usable for the next
   * message on the context. A failing abort is logged and does not change the outcome.
   */
  private async failTimedOut(timeoutMs: number): Promise<void> {
    const failure = promptTimeoutFailure(timeoutMs);
    log.error("Prompt timed out", { taskId: this.request.taskId, sessionId: this.sessionId, timeoutMs, hadContent: !!this.seg.text });
    // From here nothing new starts on this turn: a steer is refused and a held message does not begin.
    this.closing = true;
    this.abortRequested = true;
    this.releaseEchoWaiters();
    // A steered message Copilot still holds will not run: the task is over. Release it first, and empty Copilot's queue
    // before the abort, because Copilot starts the next queued message as soon as the running one stops.
    for (const handle of [...this.held]) {
      this.held.delete(handle);
      this.watch.drop(handle, false);
      try {
        this.seg.view.settleSteer(handle, "dropped");
      } catch {
        /* the run is gone */
      }
    }
    await this.clearNativeQueue();
    try {
      await this.session.abort();
    } catch (e) {
      log.warn("Aborting the timed-out turn failed", { taskId: this.request.taskId, error: (e as Error).message });
    }
    await this.clearNativeQueue();
    await Promise.all(this.pendingFinishes).catch(() => {});
    // Tokens spent before the timeout still count toward accounting.
    await this.seg.obs.error(failure.message).catch(() => {});
    this.seg.view.fail(failure);
  }

  /** Best effort: empty Copilot's native queue of messages it has not started. */
  private async clearNativeQueue(): Promise<void> {
    try {
      await this.session.rpc?.queue?.clear?.();
    } catch (e) {
      log.debug("Clearing the native queue failed", { error: (e as Error).message });
    }
  }

  /** Wake every steer that waits for its delivery echo: the turn is over and no echo will be acted on. */
  private releaseEchoWaiters(): void {
    for (const waiter of [...this.echoWaiters.values()]) waiter(undefined);
  }

  private startTimer(): void {
    this.clearTimer();
    const timeoutMs = this.cfg.timeouts.prompt ?? 600_000;
    this.timer = setTimeout(() => {
      log.warn("Prompt timeout", { taskId: this.request.taskId, timeoutMs, hasContent: !!this.seg.text });
      this.promptTimedOut = timeoutMs;
      this.done.resolve(); // wake the turn; it fails the task
    }, timeoutMs);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  // ─── Interactions (permission, ask_user) ──────────────────────────────────

  /** Ask through core. While the client decides, the prompt timer is paused: waiting for a person is not the model being slow. */
  async ask(request: CoreInteractionRequest): Promise<CoreInteractionResult> {
    this.clearTimer();
    try {
      return await this.seg.view.ask(request);
    } finally {
      if (!this.ended && !this.closing) this.startTimer();
    }
  }

  // ─── Steering ─────────────────────────────────────────────────────────────

  async steer(message: CoreMessage): Promise<SteerOutcome> {
    if (this.ended || this.closing || this.finishing) return { state: "rejected", reason: "no-active-turn" };
    const text = corePartsText(message.parts);
    if (!text) return { state: "rejected", reason: "unsupported", detail: "only text can be steered into a Copilot turn" };
    const handle = `copilot-steer-${message.id}`;
    let echo!: (delivery: string | undefined) => void;
    const delivered = new Promise<string | undefined>((resolve) => {
      echo = resolve;
    });
    this.echoWaiters.set(handle, echo);
    try {
      await this.session.send({ prompt: text, mode: "immediate", clientTurnId: handle });
    } catch (e) {
      this.echoWaiters.delete(handle);
      return { state: "rejected", reason: "not-steerable", detail: (e as Error)?.message ?? String(e) };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delivery = await Promise.race([
      delivered,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), this.steerAckMs);
      }),
    ]);
    clearTimeout(timer);
    this.echoWaiters.delete(handle);

    if (delivery === "steering") return { state: "inserted" };

    if (this.ended || this.closing || this.finishing) {
      // The turn ended (or its closing idle was seen) while the message waited for its echo. Nobody would settle a handle
      // now (the task would stay `working` for ever), so the message is not held: the client is told `rejected` and sends
      // it again. Copilot must not run it unseen: it is taken out of Copilot's queue, and if Copilot has started it
      // already (the echo came), or starts it later, the session watch aborts that run.
      this.watch.drop(handle, delivery !== undefined);
      await this.clearNativeQueue();
      return { state: "rejected", reason: "no-active-turn", detail: "the turn ended before Copilot delivered the message" };
    }

    // `queued` / `idle`: the message runs as its own Copilot run. No echo yet: Copilot has it and has not consumed it.
    this.held.add(handle);
    if (delivery !== undefined) setTimeout(() => this.beginHeld(handle), 0); // core registers the handle when this call returns
    return { state: "queued", handle };
  }

  /** A `user.message` arrived: did it answer a steer, or is it a held message starting? */
  private onUserMessage(clientTurnId: unknown, delivery: unknown): void {
    if (typeof clientTurnId !== "string") return;
    const waiter = this.echoWaiters.get(clientTurnId);
    if (waiter) {
      waiter(typeof delivery === "string" ? delivery : undefined);
      return;
    }
    if (clientTurnId === this.request.turnId) {
      this.watch.ownRunStarted();
      return;
    }
    if (!this.held.has(clientTurnId)) return;
    if (delivery === "steering") {
      // Copilot folded the message into the turn that is running NOW (the echo only came after the ack window): there is no
      // new turn. Tell core the message was delivered and stay in this segment.
      this.held.delete(clientTurnId);
      try {
        this.seg.view.settleSteer(clientTurnId, "inserted");
      } catch (e) {
        log.warn("settleSteer failed", { handle: clientTurnId, error: (e as Error).message });
      }
      return;
    }
    this.beginHeld(clientTurnId);
  }

  /** A held message starts: the segment so far is complete, the held message's own turn takes over the output. */
  private beginHeld(handle: string): void {
    if (!this.held.delete(handle) || this.ended || this.closing) return;
    const prev = this.seg;
    let view: CoreTaskRun;
    try {
      view = prev.view.beginHeldTurn(handle);
    } catch (e) {
      log.warn("beginHeldTurn failed", { handle, error: (e as Error).message });
      return;
    }
    const next = this.newSegment(view);
    this.seg = next;
    this.opts.hooks.setEmitter(next.obs.emitter);
    this.pendingFinishes.push(
      this.finishSegment(prev).catch((e) => log.warn("finishing a segment failed", { error: (e as Error).message })),
    );
    void next.obs.start();
  }

  // ─── Abort ────────────────────────────────────────────────────────────────

  /**
   * Stop the turn in flight. `interrupt` keeps Copilot's native queue (the task goes on with the next turn); `cancel` and
   * `shutdown` flush it, because the task is going away.
   */
  async abort(reason: AbortReason): Promise<AbortOutcome> {
    if (this.ended) return { stopped: "confirmed", session: "reusable" };
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const idle = new Promise<boolean>((resolve) => {
      const waiter = (): void => resolve(true);
      this.idleWaiters.add(waiter);
      idleTimer = setTimeout(() => {
        this.idleWaiters.delete(waiter);
        resolve(false);
      }, ABORT_IDLE_WAIT_MS);
      idleTimer.unref?.();
    });
    void idle.then(() => clearTimeout(idleTimer));
    this.abortRequested = true;
    await this.session.abort();
    log.info("Session turn aborted", { taskId: this.request.taskId, sessionId: this.sessionId, reason });
    if (reason !== "interrupt") {
      try {
        await this.session.rpc?.queue?.clear?.();
      } catch (e) {
        log.debug("Clearing the native queue failed", { error: (e as Error).message });
      }
      for (const handle of [...this.held]) {
        this.held.delete(handle);
        try {
          this.seg.view.dropHeld(handle);
        } catch {
          /* the run is gone */
        }
      }
    }
    const confirmed = await idle;
    return { stopped: confirmed ? "confirmed" : "unconfirmed", session: "reusable" };
  }
}
