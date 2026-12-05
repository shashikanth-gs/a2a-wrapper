/**
 * Executor instrumentation — Hook A.
 *
 * Wraps `execute` / `cancelTask` once in {@link createA2AServer} so every
 * provider gets **one** `a2a.task.execute` span per inbound request
 * (~99% case). We do not invent multi-span trees for “purposes.”
 *
 * Re-entry / retry (orchestrator calls again — the wrapper cannot block that):
 * still **one new span per request**, same `a2a.task.id` /
 * `gen_ai.conversation.id`, plus `a2a.task.invocation` /
 * `a2a.task.invocation_kind` so Langfuse/Datadog/Phoenix can join turns.
 *
 * @module telemetry/instrument
 */

import { requestSpanName } from "./span-naming.js";
import { compatRequestAttributes } from "./compat.js";
import type { RequestContext, ExecutionEventBus } from "@a2a-js/sdk/server";
import type { A2AExecutor } from "../executor/types.js";
import { withSpan } from "./api.js";
import {
  buildTaskSpanAttributes,
  slugAgentId,
  type TaskInvocationKind,
} from "./attributes.js";
import { extractA2ATraceContext, requestMethodName, runWithTaskOtelStore, type TaskOtelStore } from "./context.js";
import { decideInbound, resolvePropagationSettings } from "./propagation.js";
import {
  resolveOtelEmissionPolicy,
  type OtelConfig,
  type OtelSpanContextLike,
  type OtelSpanLinkLike,
} from "./types.js";
import { getCorePackageVersion } from "./package-meta.js";

export interface InstrumentExecutorOptions {
  /** Optional otel block from agent config. */
  otel?: OtelConfig | null;
  /** e.g. "a2a-copilot" */
  wrapperName?: string;
  wrapperVersion?: string;
  protocolVersion?: string;
  agentName: string;
}

/** In-process execute() counts keyed by taskId (retries / continue). */
const taskInvocationCounts = new Map<string, number>();
/** Prior span contexts for optional span links on continue/retry. */
const lastSpanContexts = new Map<string, OtelSpanContextLike>();

function nextInvocation(taskId: string): number {
  const n = (taskInvocationCounts.get(taskId) ?? 0) + 1;
  taskInvocationCounts.set(taskId, n);
  // Bound memory: drop after a large number of distinct tasks.
  if (taskInvocationCounts.size > 10_000) {
    const first = taskInvocationCounts.keys().next().value;
    if (first !== undefined) {
      taskInvocationCounts.delete(first);
      lastSpanContexts.delete(first);
    }
  }
  return n;
}

function linkToPriorAttempt(
  taskId: string,
  invocation: number,
  kind: TaskInvocationKind,
): OtelSpanLinkLike[] | undefined {
  if (invocation <= 1) return undefined;
  const prev = lastSpanContexts.get(taskId);
  if (!prev) return undefined;
  return [
    {
      context: prev,
      attributes: {
        "a2a.task.link_reason": kind,
        "a2a.task.prior_invocation": invocation - 1,
      },
    },
  ];
}

function resolveInvocationKind(
  invocation: number,
  hasExistingTask: boolean,
): TaskInvocationKind {
  if (invocation === 1) return "new";
  if (hasExistingTask) return "continue";
  return "retry";
}

function extractMessageId(ctx: RequestContext): string | undefined {
  try {
    const msg = ctx.userMessage as { messageId?: string } | undefined;
    if (msg?.messageId) return msg.messageId;
    const req = (ctx as unknown as { request?: { params?: { message?: { messageId?: string } } } })
      .request;
    return req?.params?.message?.messageId;
  } catch {
    return undefined;
  }
}

/**
 * Return an executor whose execute/cancelTask are wrapped with task spans.
 * Lifecycle methods are passed through unchanged.
 */
export function instrumentExecutor(
  executor: A2AExecutor,
  options: InstrumentExecutorOptions,
): A2AExecutor {
  const policy = resolveOtelEmissionPolicy(options.otel);
  const propagation = resolvePropagationSettings(options.otel);
  const agentName = options.agentName;
  const agentId = slugAgentId(agentName);

  const wrappedExecute = async (ctx: RequestContext, bus: ExecutionEventBus): Promise<void> => {
    const taskId = ctx.taskId;
    const contextId = ctx.contextId;
    const trace = extractA2ATraceContext(ctx);
    const invocation = nextInvocation(taskId);
    const hasExistingTask = Boolean(ctx.task);
    const invocationKind = resolveInvocationKind(invocation, hasExistingTask);
    const messageId = extractMessageId(ctx);
    const attrs = buildTaskSpanAttributes({
      taskId,
      contextId,
      agentName,
      agentId,
      wrapperName: options.wrapperName,
      wrapperVersion: options.wrapperVersion,
      protocolVersion: options.protocolVersion,
      parentAgentId: trace.parentAgentId,
      orchestratorTraceId: trace.traceId,
      conversationId: trace.conversationId,
      sessionId: trace.sessionId,
      gateway: trace.gateway,
      messageId,
      methodName: requestMethodName(ctx),
      invocation,
      invocationKind,
    });

    if (!policy.enabled) {
      // Still establish ALS with disabled policy so emitter hooks stay cheap/no-op.
      const store: TaskOtelStore = {
        policy,
        taskId,
        contextId,
        agentId,
        agentName,
        toolSpans: new Map(),
      };
      return runWithTaskOtelStore(store, () => executor.execute(ctx, bus));
    }

    // Opt-in Langfuse / Phoenix attributes (otel.compat). Standard attributes are never changed.
    Object.assign(
      attrs,
      compatRequestAttributes(policy.compat, { agentId, agentName, parentAgentId: trace.parentAgentId }),
    );

    // Relationship to the caller's trace and to any existing server span
    // (design sections 8.2 to 8.4): parent, kind and links for the request span.
    const inbound = decideInbound(ctx, propagation);
    attrs["a2a.propagation.policy"] = inbound.policy;
    attrs["a2a.propagation.source"] = inbound.source;
    if (inbound.ambient && propagation.enrichServerSpan) {
      for (const key of ["a2a.task.id", "a2a.context.id", "a2a.message.id", "gen_ai.conversation.id", "gen_ai.agent.name"]) {
        const v = attrs[key];
        if (v !== undefined) inbound.ambient.setAttribute?.(key, v);
      }
    }

    const priorLinks = linkToPriorAttempt(taskId, invocation, invocationKind);
    const links = [...(priorLinks ?? []), ...(inbound.links ?? [])];
    return withSpan(
      requestSpanName(policy.spanNaming, agentName),
      attrs,
      async (span) => {
        const sc = span?.spanContext?.();
        if (sc?.traceId && sc?.spanId) lastSpanContexts.set(taskId, sc);
        const store: TaskOtelStore = {
          span,
          policy,
          taskId,
          contextId,
          agentId,
          agentName,
          toolSpans: new Map(),
        };
        return runWithTaskOtelStore(store, () => executor.execute(ctx, bus));
      },
      {
        kind: inbound.kind,
        ...(inbound.parentContext !== undefined ? { parentContext: inbound.parentContext } : {}),
        ...(links.length > 0 ? { links } : {}),
      },
    );
  };

  const wrappedCancel = executor.cancelTask
    ? async (taskId: string, bus: ExecutionEventBus): Promise<void> => {
        const attrs: Record<string, string | number | boolean> = {
          "a2a.task.id": taskId,
          "a2a.agent.name": agentName,
          "gen_ai.agent.name": agentName,
          "a2a.method.name": "tasks/cancel",
          "a2a.wrapper.core.version": getCorePackageVersion(),
        };
        if (options.wrapperName) {
          attrs["a2a.wrapper.sdk"] = options.wrapperName;
          attrs["a2a.wrapper.name"] = options.wrapperName;
        }
        if (options.wrapperVersion) {
          attrs["a2a.wrapper.sdk.version"] = options.wrapperVersion;
          attrs["a2a.wrapper.version"] = options.wrapperVersion;
        }

        if (!policy.enabled) {
          return executor.cancelTask!(taskId, bus);
        }

        return withSpan("a2a.task.cancel", attrs, async () => executor.cancelTask!(taskId, bus));
      }
    : undefined;

  return {
    initialize: () => executor.initialize(),
    shutdown: () => executor.shutdown(),
    execute: wrappedExecute,
    cancelTask: wrappedCancel,
    getContextContent: executor.getContextContent?.bind(executor),
    buildContext: executor.buildContext?.bind(executor),
  };
}
