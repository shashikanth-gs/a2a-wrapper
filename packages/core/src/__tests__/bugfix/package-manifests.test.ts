/**
 * What a published package promises in its manifest must be true:
 *
 * - every entry in `files` exists, so the tarball holds what the manifest lists. The one LICENSE lives at the repository
 *   root (wrapper directories must not duplicate it), so `prepack` copies it in and `postpack` removes it;
 * - a script shipped in `agents/` can find the launcher it executes;
 * - every `@opentelemetry/*` package core imports at run time is a declared (optional) peer.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(__dirname, "../../../../..");
const PACKAGES = ["packages/core", "a2a-copilot", "a2a-claude", "a2a-codex", "a2a-opencode", "a2a-antigravity"];

interface Manifest {
  files?: string[];
  scripts?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function manifest(pkg: string): Manifest {
  return JSON.parse(readFileSync(join(REPO_ROOT, pkg, "package.json"), "utf-8")) as Manifest;
}

describe("package manifests", () => {
  it.each(PACKAGES)("%s: every `files` entry exists (dist is built, LICENSE is copied in by prepack)", (pkg) => {
    const missing = (manifest(pkg).files ?? [])
      .filter((entry) => entry !== "dist" && entry !== "LICENSE")
      .filter((entry) => !existsSync(join(REPO_ROOT, pkg, entry)));
    expect(missing).toEqual([]);
  });

  it.each(PACKAGES)("%s: the root LICENSE is copied in for packing (it is not kept in the package directory)", (pkg) => {
    const m = manifest(pkg);
    expect(m.files ?? []).toContain("LICENSE");
    const prepack = m.scripts?.prepack ?? "";
    const match = /copyFileSync\('([^']+)','LICENSE'\)/.exec(prepack);
    expect(match, `prepack of ${pkg}`).not.toBeNull();
    expect(resolve(REPO_ROOT, pkg, match![1])).toBe(join(REPO_ROOT, "LICENSE"));
    expect(m.scripts?.postpack ?? "").toContain("rmSync('LICENSE'");
  });

  it.each(PACKAGES)("%s: the launcher its shipped agents/*/start.sh executes is shipped too", (pkg) => {
    const agentsDir = join(REPO_ROOT, pkg, "agents");
    if (!existsSync(agentsDir)) return;
    const files = manifest(pkg).files ?? [];
    for (const agent of readdirSync(agentsDir)) {
      const start = join(agentsDir, agent, "start.sh");
      if (!existsSync(start)) continue;
      if (readFileSync(start, "utf-8").includes("${ROOT_DIR}/server.sh")) {
        expect(files, `${pkg}/agents/${agent}/start.sh runs server.sh`).toContain("server.sh");
      }
    }
  });

  it("core: every @opentelemetry package imported at run time is a declared optional peer", () => {
    const src = readFileSync(join(REPO_ROOT, "packages/core/src/telemetry/cli-bootstrap.ts"), "utf-8");
    const imported = new Set([...src.matchAll(/Spec = "(@opentelemetry\/[^"]+)"/g)].map((m) => m[1]));
    expect(imported.size).toBeGreaterThan(0);
    const core = manifest("packages/core");
    for (const name of imported) {
      expect(core.peerDependencies ?? {}, name).toHaveProperty([name]);
      expect(core.peerDependenciesMeta?.[name]?.optional, name).toBe(true);
    }
  });
});
