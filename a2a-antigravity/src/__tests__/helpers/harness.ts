/** Test harness: serve an `AntigravityProvider` over a scripted bridge through the real request handler. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import {
  createProviderTestServer,
  summarizeEvent,
  type EventSummary,
  type EventTransport,
  type EventTransportFn,
  type ProviderTestServer,
  type RunStore,
} from "@a2a-wrapper/core";
import { AntigravityProvider } from "../../antigravity/provider.js";
import { BridgeRequestFailed, type BridgeLike } from "../../antigravity/bridge-client.js";
import type { BridgeAnswer, BridgeRunEvent, SessionSettings } from "../../antigravity/bridge-protocol.js";
import { registryOptionsOf } from "../../server/index.js";
import { DEFAULTS } from "../../config/defaults.js";
import type { AgentConfig } from "../../config/types.js";

export type Config = Required<AgentConfig>;

export const C1 = "0123456789abcdef0123456789abcde1";
export const C2 = "0123456789abcdef0123456789abcde2";
export const C3 = "0123456789abcdef0123456789abcde3";

/** A fresh workspace and config for each test; `ctx.config` is mutable until the first `serve`. */
export function useWorkspace(prefix = "a2a-ag-ws-"): { ws: string; config: Config } {
  const ctx = { ws: "", config: undefined as unknown as Config };
  beforeEach(() => {
    ctx.ws = mkdtempSync(join(tmpdir(), prefix));
    ctx.config = JSON.parse(JSON.stringify({ ...DEFAULTS, configDir: ctx.ws })) as Config;
    ctx.config.antigravity.workingDirectory = ctx.ws;
    ctx.config.logging = { level: "error" };
    ctx.config.events = { enabled: false } as Config["events"];
  });
  afterEach(() => rmSync(ctx.ws, { recursive: true, force: true }));
  return ctx;
}


/** One live (manual) run: the test pushes bridge events and ends it. */
export class ManualRun {
  private chain: Promise<unknown> = Promise.resolve();
  private settle!: (e: BridgeRunEvent) => void;
  private rejectRun!: (e: Error) => void;
  readonly result: Promise<BridgeRunEvent>;
  ended = false;
  constructor(readonly taskId: string, private readonly onEvent: (e: BridgeRunEvent) => void | Promise<void>) {
    this.result = new Promise((resolve, reject) => {
      this.settle = resolve;
      this.rejectRun = reject;
    });
  }
  pushAll(...events: Array<Record<string, unknown>>): void {
    for (const e of events) this.one(e);
  }
  private one(raw: Record<string, unknown>): void {
    if (this.ended) return;
    const event = { taskId: this.taskId, ...raw } as unknown as BridgeRunEvent;
    const terminal = event.kind === "completed" || event.kind === "canceled" || event.kind === "failed";
    if (terminal) this.ended = true;
    this.chain = this.chain.then(() => this.onEvent(event)).then(
      () => terminal && this.settle(event),
      (e: Error) => this.rejectRun(e),
    );
  }
  die(message: string): void {
    this.ended = true;
    this.chain = this.chain.then(() => this.rejectRun(new Error(message)));
  }
}

export interface Call {
  sessionId: string;
  taskId: string;
  prompt: string;
  live?: ManualRun;
}

/** What one `run` of the fake bridge does: the events to deliver, or `"manual"`. */
export type Script = Array<Record<string, unknown>> | "manual";

export const conversation = (id: string): Record<string, unknown> => ({ kind: "conversation", conversationId: id });
export const text = (t: string): Record<string, unknown> => ({ kind: "text_delta", text: t });
export const done = (t = ""): Record<string, unknown> => ({ kind: "completed", text: t });
export const usage = (inputTokens = 10): Record<string, unknown> => ({
  kind: "usage",
  usage: { inputTokens, outputTokens: 2, cacheReadTokens: 4, reasoningTokens: 1, durationMs: 5 },
});
/** A scripted turn on conversation `id` that answers `t`. */
export const turn = (id: string, t: string): Script => [conversation(id), text(t), usage(), done(t)];

/** A bridge that records what it is asked and plays the scripts in order, one per `run`. */
export class FakeBridge implements BridgeLike {
  readonly calls: Call[] = [];
  readonly opened: Array<{ sessionId: string; conversationId?: string; settings?: SessionSettings }> = [];
  readonly closed: string[] = [];
  readonly canceled: string[] = [];
  readonly open = new Set<string>();
  /** Conversations `openSession` answers "not found" for. */
  readonly missing = new Set<string>();
  started = 0;
  shutdowns = 0;
  startError?: Error;
  openError?: Error;
  /** A cancel of a manual run answers `canceled` (as the bridge does); set false to play a bridge that does not. */
  honourCancel = true;
  private next = 0;
  constructor(private readonly scripts: Script[] = []) {}

  async start(): Promise<void> {
    if (this.startError) throw this.startError;
    this.started++;
  }
  async openSession(sessionId: string, options: { conversationId?: string; settings?: SessionSettings } = {}): Promise<{ conversationId?: string }> {
    this.opened.push({
      sessionId,
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
      ...(options.settings ? { settings: options.settings } : {}),
    });
    if (this.openError) throw this.openError;
    if (options.conversationId && this.missing.has(options.conversationId)) {
      throw new BridgeRequestFailed("SESSION_NOT_FOUND", `conversation "${options.conversationId}" not found (cannot resume)`);
    }
    this.open.add(sessionId);
    return {};
  }
  hasSession(sessionId: string): boolean {
    return this.open.has(sessionId);
  }
  run(sessionId: string, taskId: string, prompt: string, onEvent: (e: BridgeRunEvent) => void | Promise<void>): Promise<BridgeRunEvent> {
    const script = this.scripts[this.next++];
    if (script === undefined) return Promise.reject(new Error("FakeBridge: no script for this run"));
    const live = new ManualRun(taskId, onEvent);
    this.calls.push({ sessionId, taskId, prompt, live });
    if (script !== "manual") live.pushAll(...script);
    return live.result;
  }
  async cancel(taskId: string): Promise<void> {
    this.canceled.push(taskId);
    if (!this.honourCancel) return;
    for (const c of this.calls) if (c.taskId === taskId && c.live && !c.live.ended) c.live.pushAll({ kind: "canceled", message: "Canceled" });
  }
  readonly answers: Array<{ askId: string; answer: BridgeAnswer }> = [];
  async answer(_taskId: string, askId: string, answer: BridgeAnswer): Promise<void> {
    this.answers.push({ askId, answer });
  }
  async closeSession(sessionId: string): Promise<void> {
    this.closed.push(sessionId);
    this.open.delete(sessionId);
  }
  async shutdown(): Promise<void> {
    this.shutdowns++;
    this.open.clear();
  }
}

export interface Served {
  bridge: FakeBridge;
  provider: AntigravityProvider;
  server: ProviderTestServer;
}

export function serve(
  config: Config,
  scripts: Script[],
  opts: { eventTransport?: EventTransport | EventTransportFn; runStore?: RunStore; bridge?: FakeBridge } = {},
): Served {
  const bridge = opts.bridge ?? new FakeBridge(scripts);
  const provider = new AntigravityProvider(config, {
    bridgeFactory: () => bridge,
    ...(opts.eventTransport ? { eventTransport: opts.eventTransport } : {}),
  });
  // The same run runtime options the real server builds (session lifetime, store).
  const server = createProviderTestServer(provider, { registry: registryOptionsOf(config, opts.runStore) });
  return { bridge, provider, server };
}

/** `message/stream` run to its end, as summaries. */
export async function streamText(server: ProviderTestServer, message = "do the thing", contextId = "ctx-1") {
  const got = await server.stream({ text: message, contextId });
  return { ...got, summary: got.events.map(summarizeEvent) };
}

/** The task and status states of a stream, in order (`submitted` comes from the task snapshot). */
export function states(summary: EventSummary[]): string[] {
  return summary.flatMap((e) => (e.k === "task" || e.k === "status" ? [e.state] : []));
}

export const terminals = (summary: EventSummary[]) => states(summary).filter((s) => ["completed", "failed", "canceled", "rejected"].includes(s));

export const artifacts = (summary: EventSummary[]) => summary.filter((e): e is Extract<EventSummary, { k: "artifact" }> => e.k === "artifact");
export const responses = (summary: EventSummary[]) => artifacts(summary).filter((a) => a.name === "response");

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until `pred` is true (polling), or fail. */
export async function until(pred: () => boolean | Promise<boolean>, ms = 3000, what = "condition"): Promise<void> {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) throw new Error(`${what} not reached within ${ms}ms`);
    await sleep(5);
  }
}

/** The task id of a live stream (from its first events). */
export function taskIdOf(events: any[]): string {
  const e = events.find((x) => x.payload?.$case === "task" || x.payload?.$case === "statusUpdate");
  return e.payload.value.id ?? e.payload.value.taskId;
}
