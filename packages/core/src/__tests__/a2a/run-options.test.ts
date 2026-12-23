/**
 * Per-turn run options (`urn:a2a-wrapper:run-options:v1`): parsed from the message that STARTS a turn into
 * `CoreRequest.runOptions`. A malformed value is dropped, never an error. A queued message carries its own run options
 * to the turn it starts; a steered message's are not used by any turn.
 */

import { describe, it, expect, vi } from "vitest";
import { DefaultRequestHandler, InMemoryTaskStore, RequestContext, ServerCallContext } from "@a2a-js/sdk/server";
import {
  DELIVERY_META_KEY,
  InMemoryRunStore,
  RUN_OPTIONS_META_KEY,
  RunRegistry,
  WIRE_EXTENSIONS,
  parseRunOptions,
  type CoreRunOptions,
} from "../../index.js";
import { CoreExecutor, OrphanGuardTaskStore, RunEventBusManager, coreRequestFromContext, createStorePublisherFactory } from "../../legacy.js";
import { makeProvider } from "../runtime/harness.js";

const KEY = RUN_OPTIONS_META_KEY;

describe("RUN_OPTIONS_META_KEY", () => {
  it("is a versioned message-metadata key, declared in WIRE_EXTENSIONS", () => {
    expect(KEY).toBe("urn:a2a-wrapper:run-options:v1");
    expect(WIRE_EXTENSIONS).toContainEqual(expect.objectContaining({ uri: KEY, kind: "metadata-key" }));
  });
});

describe("parseRunOptions", () => {
  it("reads model and effort", () => {
    expect(parseRunOptions({ [KEY]: { model: "m", effort: "high" } })).toEqual({ model: "m", effort: "high" });
  });

  it("drops a field of the wrong type and ignores unknown fields", () => {
    expect(parseRunOptions({ [KEY]: { model: 5, effort: "high", extra: 1 } })).toEqual({ effort: "high" });
  });

  it("trims model and effort; a whitespace-only value is dropped", () => {
    expect(parseRunOptions({ [KEY]: { model: " m ", effort: " high " } })).toEqual({ model: "m", effort: "high" });
    expect(parseRunOptions({ [KEY]: { model: "  " } })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: { model: "  ", effort: "low" } })).toEqual({ effort: "low" });
  });

  it("is undefined when no valid field remains", () => {
    expect(parseRunOptions({ [KEY]: "x" })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: null })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: ["model"] })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: {} })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: { model: "" } })).toBeUndefined();
    expect(parseRunOptions({ [KEY]: { model: "", effort: 1 } })).toBeUndefined();
    expect(parseRunOptions({ other: { model: "m" } })).toBeUndefined();
    expect(parseRunOptions(undefined)).toBeUndefined();
  });
});

describe("coreRequestFromContext", () => {
  const ctxFor = (metadata?: Record<string, unknown>) => {
    const userMessage: any = {
      messageId: "m1",
      contextId: "c1",
      taskId: "t1",
      role: 1,
      parts: [],
      metadata,
      extensions: [],
      referenceTaskIds: [],
    };
    return new RequestContext({ tenant: "", message: userMessage, configuration: undefined, metadata: undefined } as any, "t1", "c1", new ServerCallContext());
  };

  it("carries the parsed run options of the message", () => {
    const req = coreRequestFromContext(ctxFor({ [KEY]: { model: "m", effort: "low", extra: true } }), { runId: "r" });
    expect(req.runOptions).toEqual({ model: "m", effort: "low" });
  });

  it("has no runOptions property without the key, or when nothing valid is left", () => {
    expect("runOptions" in coreRequestFromContext(ctxFor(), { runId: "r" })).toBe(false);
    expect("runOptions" in coreRequestFromContext(ctxFor({ [KEY]: { model: "" } }), { runId: "r" })).toBe(false);
    expect("runOptions" in coreRequestFromContext(ctxFor({ [KEY]: "x" }), { runId: "r" })).toBe(false);
  });
});

// ─── Which turn the options belong to (real SDK handler, CoreExecutor, run runtime) ───

const agentCard: any = { name: "t", description: "t", capabilities: { streaming: true }, defaultInputModes: [], defaultOutputModes: [], skills: [] };
const ctx = () => new ServerCallContext();

let seq = 0;
function message(taskId: string, text: string, metadata?: Record<string, unknown>) {
  return {
    messageId: `m-${++seq}`,
    contextId: "ctx-run-options",
    taskId,
    role: 1,
    parts: [{ content: { $case: "text", value: text }, metadata: undefined, filename: "", mediaType: "text/plain" }],
    metadata,
    extensions: [],
    referenceTaskIds: [],
  } as any;
}
const withOptions = (delivery: string, options: CoreRunOptions) => ({ [DELIVERY_META_KEY]: delivery, [KEY]: options });

function build(providerOpts: Parameters<typeof makeProvider>[0] = {}) {
  const provider = makeProvider(providerOpts);
  const registry = new RunRegistry({ provider, store: new InMemoryRunStore(), interactionPolicy: { mode: "auto" }, logger: { warn: vi.fn() } });
  const taskStore = new InMemoryTaskStore();
  registry.setDetachedPublisher(createStorePublisherFactory(taskStore));
  const handler = new DefaultRequestHandler(agentCard, new OrphanGuardTaskStore(taskStore, registry), new CoreExecutor(registry) as any, new RunEventBusManager(registry));
  const params = (m: any) => ({ tenant: "", message: m, configuration: undefined, metadata: undefined }) as any;
  const drain = async (m: any) => {
    const events: any[] = [];
    for await (const e of handler.sendMessageStream(params(m), ctx())) events.push(e);
    return events;
  };
  return { provider, drain };
}

describe("which message's run options a turn gets", () => {
  it("a queued message carries its own run options to the turn it starts; the first turn had none", async () => {
    const h = build();
    const first = h.drain(message("", "first"));
    await vi.waitFor(() => expect(h.provider.runs).toHaveLength(1));
    const { taskId } = h.provider.runs[0].req;

    await h.drain(message(taskId, "second", withOptions("queue", { model: "queued-model" })));
    expect(h.provider.runs).toHaveLength(1);

    h.provider.runs[0].view.complete({});
    await vi.waitFor(() => expect(h.provider.runs).toHaveLength(2));
    expect(h.provider.runs[0].req.runOptions).toBeUndefined();
    expect("runOptions" in h.provider.runs[0].req).toBe(false);
    expect(h.provider.runs[1].req.runOptions).toEqual({ model: "queued-model" });

    h.provider.runs[1].view.complete({});
    await first;
  });

  it("an interrupting message carries its own run options to the turn it starts", async () => {
    const h = build();
    const first = h.drain(message("", "first"));
    await vi.waitFor(() => expect(h.provider.runs).toHaveLength(1));
    const { taskId } = h.provider.runs[0].req;

    const second = h.drain(message(taskId, "second", withOptions("interrupt", { model: "interrupt-model", effort: "low" })));
    await vi.waitFor(() => expect(h.provider.runs).toHaveLength(2));
    expect(h.provider.abort).toHaveBeenCalledTimes(1);
    expect(h.provider.runs[0].req.runOptions).toBeUndefined();
    expect(h.provider.runs[1].req.runOptions).toEqual({ model: "interrupt-model", effort: "low" });

    h.provider.runs[1].view.complete({});
    await Promise.all([first, second]);
  });

  it("a steered message's run options are not used: steer() is called and no run() request carries them", async () => {
    const h = build({ steer: async () => ({ state: "inserted" }) });
    const first = h.drain(message("", "first"));
    await vi.waitFor(() => expect(h.provider.runs).toHaveLength(1));
    const { taskId } = h.provider.runs[0].req;

    await h.drain(message(taskId, "also", withOptions("steer", { model: "steered-model" })));
    expect(h.provider.steer).toHaveBeenCalledTimes(1);

    h.provider.runs[0].view.complete({});
    await first;
    expect(h.provider.runs).toHaveLength(1);
    for (const r of h.provider.runs) expect(JSON.stringify(r.req.runOptions ?? null)).not.toContain("steered-model");
    expect(h.provider.runs[0].req.runOptions).toBeUndefined();
  });
});
