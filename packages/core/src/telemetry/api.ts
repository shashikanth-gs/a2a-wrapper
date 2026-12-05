/**
 * Optional OpenTelemetry tracer registry (skillmap-style).
 *
 * No hard dependency on `@opentelemetry/api`. Hosts that use the real API
 * obtain a tracer from their SDK and register it here (or rely on
 * {@link tryGetGlobalTracer} when the API package is installed).
 *
 * @module telemetry/api
 */

import { createRequire } from "node:module";
import type { OtelSpanLike, OtelSpanLinkLike, OtelTracerLike } from "./types.js";

export interface WithSpanOptions {
  /** Span links (e.g. prior attempt of the same A2A task). */
  links?: OtelSpanLinkLike[];
  /** OpenTelemetry `SpanKind` numeric value (INTERNAL 0, SERVER 1). Default: the API default (INTERNAL). */
  kind?: number;
  /**
   * Parent OpenTelemetry `Context` for the span. The span is also made active
   * within this context. Omit to use the active context.
   */
  parentContext?: unknown;
}

const require = createRequire(import.meta.url);

let _tracer: OtelTracerLike | undefined;
let _warnedMissingProvider = false;

/**
 * Register the tracer core creates its spans with; `undefined` clears it.
 *
 * Takes an `@opentelemetry/api` `Tracer` as it is (without core depending on that package) or anything shaped like
 * {@link OtelTracerLike}.
 */
export function setOtelTracer(tracer: OtelTracerLike | undefined): void;
// `Tracer` declares wider span options than OtelTracerLike does, so it is not assignable to it.
export function setOtelTracer(
  tracer: { startSpan(name: string, options?: object, context?: never): OtelSpanLike } | undefined,
): void;
export function setOtelTracer(tracer: unknown): void {
  _tracer = tracer as OtelTracerLike | undefined;
}

export function getOtelTracer(): OtelTracerLike | undefined {
  return _tracer ?? tryGetGlobalTracer();
}

/**
 * Best-effort: if `@opentelemetry/api` is resolvable and a non-no-op provider
 * is registered, return its tracer. Never throws.
 */
export function tryGetGlobalTracer(name = "a2a-wrapper", version?: string): OtelTracerLike | undefined {
  try {
    const api = require("@opentelemetry/api") as {
      trace: {
        getTracer: (n: string, v?: string) => OtelTracerLike;
        getTracerProvider: () => { constructor?: { name?: string } };
      };
    };
    const provider = api.trace.getTracerProvider?.();
    const providerName = provider?.constructor?.name ?? "";
    if (!provider || providerName === "NoopTracerProvider") {
      return undefined;
    }
    return api.trace.getTracer(name, version);
  } catch {
    return undefined;
  }
}

/**
 * Run `block` under a span when a tracer is available; otherwise run plainly.
 * Always ends the span (including on throw).
 *
 * When `@opentelemetry/api` is installed and the span looks like a real API
 * span (`spanContext()`), the span is set as the active context so
 * {@link getW3cTraceContext} / Copilot `onGetTraceContext` / Claude
 * `TRACEPARENT` see this span as parent (Hook F).
 */
export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  block: (span: OtelSpanLike | undefined) => Promise<T>,
  options?: WithSpanOptions,
): Promise<T> {
  const tracer = getOtelTracer();
  if (!tracer) {
    if (!_warnedMissingProvider && process.env["A2A_OTEL_DEBUG"] === "1") {
      _warnedMissingProvider = true;
      console.warn("[a2a-wrapper/otel] no tracer registered; spans are no-ops");
    }
    return block(undefined);
  }

  const span = tracer.startSpan(
    name,
    {
      attributes,
      ...(options?.kind !== undefined ? { kind: options.kind } : {}),
      ...(options?.links?.length ? { links: options.links } : {}),
    },
    options?.parentContext,
  );

  const run = async (): Promise<T> => {
    try {
      return await block(span);
    } catch (err) {
      try {
        span.recordException?.(err);
        // SpanStatusCode.ERROR === 2 in @opentelemetry/api
        span.setStatus?.({ code: 2, message: err instanceof Error ? err.message : String(err) });
      } catch {
        /* ignore span status failures */
      }
      throw err;
    } finally {
      span.end();
    }
  };

  // Bind active context when possible so Hook F parent-link works.
  // Only catch failures while *building* the context — never catch `run()`
  // errors (that would fall through and invoke the block a second time).
  type Api = {
    context: {
      active: () => unknown;
      with: <R>(ctx: unknown, fn: () => R) => R;
    };
    trace: { setSpan: (ctx: unknown, s: unknown) => unknown };
  };

  let api: Api | undefined;
  try {
    api = require("@opentelemetry/api") as Api;
  } catch {
    api = undefined;
  }

  if (api && typeof span.spanContext === "function") {
    let ctx: unknown;
    try {
      ctx = api.trace.setSpan(options?.parentContext ?? api.context.active(), span);
    } catch {
      return run();
    }
    return await api.context.with(ctx, run);
  }

  return run();
}
