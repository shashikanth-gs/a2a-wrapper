/**
 * `a2a.method.name` on the request span is the method the caller used. It was the constant `message/send`, so a
 * streamed request (`message/stream`, `SendStreamingMessage`, REST `message:stream`) was recorded as a blocking one.
 *
 * The request handler notes the method on the call context it is handed (the same object the executor later receives
 * as `RequestContext.context`), and returns exactly what the SDK handler returned.
 */
import { describe, it, expect, afterEach } from "vitest";
import type { ExecutionEventBus, RequestContext } from "@a2a-js/sdk/server";
import { setOtelTracer, type OtelTracerLike, type OtelSpanLike } from "../../index.js";
import { instrumentExecutor, type A2AExecutor } from "../../legacy.js";
import { noteRequestMethods, requestMethodName } from "../../telemetry/context.js";

afterEach(() => setOtelTracer(undefined));

function fakeTracer() {
  const spans: Array<{ name: string; attributes: Record<string, unknown> }> = [];
  const tracer: OtelTracerLike = {
    startSpan(name, options) {
      spans.push({ name, attributes: { ...(options?.attributes ?? {}) } });
      const span: OtelSpanLike = { setAttribute() {}, end() {}, spanContext: () => ({ traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 }) };
      return span;
    },
  };
  return { tracer, spans };
}

let seq = 0;
function requestContext(callContext: unknown): RequestContext {
  return {
    taskId: `method-task-${++seq}`,
    contextId: "ctx",
    userMessage: { messageId: "m", role: 1, parts: [], metadata: {} },
    task: undefined,
    context: callContext,
  } as unknown as RequestContext;
}

const executor: A2AExecutor = { initialize: async () => {}, shutdown: async () => {}, execute: async () => {} };

async function methodOnSpan(callContext: unknown): Promise<unknown> {
  const { tracer, spans } = fakeTracer();
  setOtelTracer(tracer);
  await instrumentExecutor(executor, { otel: { enabled: true } as never, agentName: "Agent" }).execute(
    requestContext(callContext),
    {} as ExecutionEventBus,
  );
  return spans.find((s) => s.name === "a2a.task.execute")!.attributes["a2a.method.name"];
}

describe("noteRequestMethods", () => {
  it("notes message/send and message/stream on the call context and returns the handler's own result", async () => {
    const sendResult = { kind: "task" };
    const stream = (async function* () {})();
    const calls: unknown[][] = [];
    const handler = {
      marker: 7,
      async sendMessage(...args: unknown[]) {
        calls.push(["send", this.marker, ...args]);
        return sendResult;
      },
      sendMessageStream(...args: unknown[]) {
        calls.push(["stream", this.marker, ...args]);
        return stream;
      },
    };
    noteRequestMethods(handler);

    const sendCtx = { state: new Map<string, unknown>() };
    const streamCtx = { state: new Map<string, unknown>() };
    expect(await handler.sendMessage("p1", sendCtx)).toBe(sendResult);
    expect(handler.sendMessageStream("p2", streamCtx)).toBe(stream);

    expect(calls).toEqual([
      ["send", 7, "p1", sendCtx],
      ["stream", 7, "p2", streamCtx],
    ]);
    expect(requestMethodName(requestContext(sendCtx))).toBe("message/send");
    expect(requestMethodName(requestContext(streamCtx))).toBe("message/stream");
  });

  it("does not disturb a call that has no context or no state", async () => {
    const handler = {
      async sendMessage(..._args: unknown[]) {
        return "ok";
      },
      sendMessageStream(..._args: unknown[]) {
        return "stream";
      },
    };
    noteRequestMethods(handler);
    expect(await handler.sendMessage("p", undefined)).toBe("ok");
    expect(handler.sendMessageStream("p", {})).toBe("stream");
    expect(requestMethodName(requestContext(undefined))).toBeUndefined();
  });
});

describe("a2a.method.name on the request span", () => {
  it("is message/stream for a streamed request", async () => {
    const handler = { async sendMessage() {}, sendMessageStream(..._args: unknown[]) {} };
    noteRequestMethods(handler);
    const callContext = { state: new Map<string, unknown>() };
    handler.sendMessageStream({}, callContext);
    expect(await methodOnSpan(callContext)).toBe("message/stream");
  });

  it("is message/send for a blocking request, and when the method is not known", async () => {
    const handler = { async sendMessage(..._args: unknown[]) {}, sendMessageStream() {} };
    noteRequestMethods(handler);
    const callContext = { state: new Map<string, unknown>() };
    await handler.sendMessage({}, callContext);
    expect(await methodOnSpan(callContext)).toBe("message/send");
    expect(await methodOnSpan({ state: new Map() })).toBe("message/send");
  });
});
