import { describe, expect, it } from "vitest";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * `setOtelTracer` takes the `Tracer` of `@opentelemetry/api` as it is: the documented host setup must type-check.
 * vitest does not check types, so this compiles a consumer file (held in memory) against core's sources.
 */

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..").replace(/\\/g, "/");
const FIXTURE = `${SRC}/__otel_tracer_consumer__.ts`;
const CODE = `
import { trace } from "@opentelemetry/api";
import { setOtelTracer } from "./telemetry/api.js";
import type { OtelTracerLike } from "./telemetry/types.js";

declare const own: OtelTracerLike;
setOtelTracer(trace.getTracer("a2a-wrapper"));
setOtelTracer(own);
setOtelTracer(undefined);
setOtelTracer({ startSpan: (name) => ({ setAttribute: () => void name.length, end: () => {} }) });
// @ts-expect-error a tracer must have startSpan
setOtelTracer({});
`;

describe("setOtelTracer types", () => {
  it("accepts an OpenTelemetry API tracer", () => {
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      skipLibCheck: true,
      noEmit: true,
    };
    const host = ts.createCompilerHost(options);
    const isFixture = (file: string) => file.replace(/\\/g, "/") === FIXTURE;
    const { fileExists, readFile } = host;
    host.fileExists = (file) => isFixture(file) || fileExists(file);
    host.readFile = (file) => (isFixture(file) ? CODE : readFile(file));
    const program = ts.createProgram([FIXTURE], options, host);
    expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))).toEqual([]);
  }, 60_000);
});
