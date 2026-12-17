import { beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { REPO_ROOT, readNormalised } from "./source-scan.js";
import { emitDeclarations, entryDts, findSdkLeaks, type VirtualFiles } from "./public-dts.js";

/**
 * Architecture guard: no public declaration reaches a type of `@a2a-js/sdk`.
 *
 * Only core knows A2A and the SDK (docs/design/core-owned-a2a-boundary.md). This
 * emits the declaration files of every package (in memory, so it needs no build)
 * and walks each public export symbol by symbol, through every declaration it
 * references. Public entry points:
 *
 * - core: every `exports` subpath except `./legacy`, the SDK-typed one;
 * - wrappers: EVERY emitted declaration file (they declare no `exports` map, so
 *   any module can be deep-imported).
 */

const WRAPPERS = ["a2a-acp", "a2a-antigravity", "a2a-claude", "a2a-codex", "a2a-copilot", "a2a-opencode"];
const SDK_TYPED_SUBPATHS = ["./legacy"];

const files: VirtualFiles = new Map();
const emitted = new Map<string, string[]>();

const coreExports = (): Record<string, { types: string }> =>
  (JSON.parse(readNormalised(join(REPO_ROOT, "packages/core/package.json"))) as {
    exports: Record<string, { types: string }>;
  }).exports;

describe("architecture: no public type from @a2a-js/sdk", () => {
  beforeAll(() => {
    // Core first: the wrappers type-check against its emitted declarations.
    for (const dir of ["packages/core", ...WRAPPERS]) {
      emitted.set(dir, emitDeclarations(dir, files).filter((f) => f.endsWith(".d.ts")));
    }
  }, 120_000);

  it("core's public entry points", () => {
    const entries = Object.entries(coreExports())
      .filter(([subpath]) => !SDK_TYPED_SUBPATHS.includes(subpath))
      .map(([, target]) => entryDts("packages/core", target.types));
    expect(entries.length).toBeGreaterThan(0);
    expect(findSdkLeaks(entries, files)).toEqual([]);
  }, 60_000);

  it.each(WRAPPERS)("every declaration of %s", (wrapper) => {
    const entries = emitted.get(wrapper)!;
    expect(entries.some((f) => f.endsWith(`${wrapper}/dist/index.d.ts`))).toBe(true);
    expect(findSdkLeaks(entries, files)).toEqual([]);
  }, 60_000);

  // The guard must be able to fail.
  it("sees a leak through the SDK-typed subpath", () => {
    const leaks = findSdkLeaks([entryDts("packages/core", coreExports()["./legacy"]!.types)], files);
    expect(leaks.join("\n")).toMatch(/RequestContext/);
    expect(leaks.join("\n")).toMatch(/createA2AServer/);
  }, 60_000);

  it("sees direct, indirect and inline SDK references", () => {
    const dist = join(REPO_ROOT, "packages/core/dist").split("\\").join("/");
    const probe: VirtualFiles = new Map(files);
    const add = (name: string, text: string): string => {
      const path = `${dist}/${name}`;
      probe.set(process.platform === "win32" || process.platform === "darwin" ? path.toLowerCase() : path, text);
      return path;
    };
    add("zz-inner.d.ts", `import type { Message } from "@a2a-js/sdk";\nexport interface Inner { m: Message }\n`);
    const entry = add(
      "zz-probe.d.ts",
      [
        `import type { Inner } from "./zz-inner.js";`,
        `export declare function indirect(): Inner;`,
        `export declare const inline: import("@a2a-js/sdk").Part;`,
        `export { TaskState } from "@a2a-js/sdk";`,
        `export declare const clean: string;`,
        ``,
      ].join("\n"),
    );
    const names = new Set(findSdkLeaks([entry], probe).map((l) => l.split(" ")[0]));
    expect([...names].sort()).toEqual(["TaskState", "indirect", "inline"]);
  }, 60_000);
});
