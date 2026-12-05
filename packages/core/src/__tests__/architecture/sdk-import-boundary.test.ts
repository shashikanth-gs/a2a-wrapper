import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  REPO_ROOT,
  listCodeFiles,
  readNormalised,
  repoRel,
  stripComments,
} from "./source-scan.js";

/**
 * Architecture guard: only `@a2a-wrapper/core` may depend on `@a2a-js/sdk`.
 *
 * See docs/design/core-owned-a2a-boundary.md (section 3, "Enforced by tests").
 * Core owns the A2A protocol and the SDK; provider wrappers speak core's types.
 *
 * Every wrapper has been migrated (#111), so there are no exceptions: no source
 * file (tests included) and no package.json outside core may name the SDK.
 */

const SDK = "@a2a-js/sdk";
const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/** Workspace package directories other than core, derived from the root workspaces globs. */
function nonCorePackageDirs(): string[] {
  const root = JSON.parse(readNormalised(join(REPO_ROOT, "package.json"))) as {
    workspaces: string[];
  };
  const dirs: string[] = [];
  for (const glob of root.workspaces) {
    const m = /^(.*)\*(.*)$/.exec(glob);
    if (!m) {
      dirs.push(glob);
      continue;
    }
    const [, prefix, suffix] = m;
    const slash = prefix.lastIndexOf("/");
    const base = slash >= 0 ? prefix.slice(0, slash) : "";
    const namePrefix = slash >= 0 ? prefix.slice(slash + 1) : prefix;
    for (const entry of readdirSync(join(REPO_ROOT, base), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!entry.name.startsWith(namePrefix) || !entry.name.endsWith(suffix)) continue;
      dirs.push(base ? `${base}/${entry.name}` : entry.name);
    }
  }
  return dirs
    .filter((d) => d !== "packages/core")
    .filter((d) => existsSync(join(REPO_ROOT, d, "package.json")))
    .sort();
}

const SDK_STRING = /["'`]@a2a-js\/sdk(?:\/[^"'`]*)?["'`]/;

/** True when the code (comments removed) references the SDK in a string literal. */
function importsSdk(file: string): boolean {
  return SDK_STRING.test(stripComments(readNormalised(file)));
}

function declaresSdk(pkgJsonPath: string): boolean {
  const pkg = JSON.parse(readNormalised(pkgJsonPath)) as Record<
    string,
    Record<string, string> | undefined
  >;
  return DEP_FIELDS.some((f) => pkg[f] !== undefined && SDK in (pkg[f] as Record<string, string>));
}

describe("architecture: only core imports @a2a-js/sdk", () => {
  const packageDirs = nonCorePackageDirs();

  it("discovers the wrapper packages", () => {
    expect(packageDirs).toEqual(
      expect.arrayContaining([
        "a2a-antigravity",
        "a2a-claude",
        "a2a-codex",
        "a2a-copilot",
        "a2a-opencode",
      ]),
    );
  });

  it("no source file outside core imports the SDK", () => {
    const importers = packageDirs.flatMap((dir) => {
      const src = join(REPO_ROOT, dir, "src");
      return existsSync(src) ? listCodeFiles(src).filter(importsSdk).map(repoRel) : [];
    });
    expect(importers, `${SDK} import outside packages/core. Use core's own types instead.`).toEqual([]);
  });

  it("no package.json outside core declares the SDK", () => {
    const declarers = packageDirs.map((d) => `${d}/package.json`).filter((p) => declaresSdk(join(REPO_ROOT, p)));
    expect(declarers, `${SDK} dependency outside packages/core.`).toEqual([]);
  });

  it("stripComments ignores mentions in comments but sees string imports", () => {
    expect(SDK_STRING.test(stripComments(`// from "${SDK}"\n/* "${SDK}" */\nconst a = 1;`))).toBe(false);
    expect(SDK_STRING.test(stripComments(`import type { X } from "${SDK}/server";`))).toBe(true);
    expect(SDK_STRING.test(stripComments(`vi.mock('${SDK}', () => ({}));`))).toBe(true);
  });
});
