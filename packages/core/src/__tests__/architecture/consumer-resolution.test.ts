import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { REPO_ROOT, readNormalised } from "./source-scan.js";

/**
 * A consumer must get the types of both entry points under every `moduleResolution`: `node10` ignores `exports` and needs
 * `typesVersions` for the subpath. The consumer sees core's real `package.json` over stub declarations, so this needs no
 * build and no network.
 */

let consumer = "";

beforeAll(() => {
  consumer = mkdtempSync(join(tmpdir(), "a2a-core-consumer-"));
  const core = join(consumer, "node_modules", "@a2a-wrapper", "core");
  mkdirSync(join(core, "dist"), { recursive: true });
  writeFileSync(join(core, "package.json"), readNormalised(join(REPO_ROOT, "packages/core/package.json")));
  writeFileSync(join(core, "dist", "index.d.ts"), "export declare const main: 1;\n");
  writeFileSync(join(core, "dist", "legacy.d.ts"), "export declare const legacy: 2;\n");
  writeFileSync(join(consumer, "package.json"), '{ "type": "module" }\n');
  writeFileSync(
    join(consumer, "index.ts"),
    'import { main } from "@a2a-wrapper/core";\nimport { legacy } from "@a2a-wrapper/core/legacy";\nexport const both: [1, 2] = [main, legacy];\n',
  );
});

afterAll(() => rmSync(consumer, { recursive: true, force: true }));

const MODES = [
  ["node10", ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Node10],
  ["node16", ts.ModuleKind.Node16, ts.ModuleResolutionKind.Node16],
  ["bundler", ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler],
] as const;

describe("architecture: a consumer resolves core's entry points", () => {
  it.each(MODES)("under moduleResolution %s", (_name, module, moduleResolution) => {
    const program = ts.createProgram([join(consumer, "index.ts")], {
      module,
      moduleResolution,
      target: ts.ScriptTarget.ES2022,
      strict: true,
      noEmit: true,
      types: [],
    });
    expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "))).toEqual([]);
  }, 30_000);
});
