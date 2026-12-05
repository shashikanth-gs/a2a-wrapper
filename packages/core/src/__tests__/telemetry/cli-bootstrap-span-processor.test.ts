/**
 * `SimpleSpanProcessor` comes from `@opentelemetry/sdk-node` itself (its `tracing` export) when that is there, so a strict
 * installer (pnpm, Yarn PnP) that does not expose sdk-node's own dependencies still gets tracing. Only an sdk-node without
 * the export falls back to importing `@opentelemetry/sdk-trace-base`.
 */
import { describe, it, expect, vi } from "vitest";
import { resolveSimpleSpanProcessor } from "../../telemetry/cli-bootstrap.js";

class FromSdkNode {}
class FromTraceBase {}

describe("resolveSimpleSpanProcessor", () => {
  it("takes it from sdk-node's `tracing` export without importing sdk-trace-base", async () => {
    const loadTraceBase = vi.fn(async () => ({ SimpleSpanProcessor: FromTraceBase }));
    const found = await resolveSimpleSpanProcessor({ tracing: { SimpleSpanProcessor: FromSdkNode } }, loadTraceBase);
    expect(found).toBe(FromSdkNode);
    expect(loadTraceBase).not.toHaveBeenCalled();
  });

  it("falls back to sdk-trace-base when sdk-node has no `tracing` export", async () => {
    const loadTraceBase = vi.fn(async () => ({ SimpleSpanProcessor: FromTraceBase }));
    expect(await resolveSimpleSpanProcessor({}, loadTraceBase)).toBe(FromTraceBase);
    expect(loadTraceBase).toHaveBeenCalledTimes(1);
  });

  it("says which package is missing when neither has it", async () => {
    await expect(resolveSimpleSpanProcessor({}, async () => ({}))).rejects.toThrow(/sdk-trace-base/);
  });
});
