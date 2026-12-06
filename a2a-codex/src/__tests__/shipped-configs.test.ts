/**
 * Every shipped agents config.json files (the Docker images load some of them) must accept INTERACTIONS_MODE=allow-all
 * from the environment, unless it deliberately restricts access (the read-only reviewers), which allow-all contradicts.
 */

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveConfig } from "../config/loader.js";

const agentsDir = fileURLToPath(new URL("../../agents", import.meta.url));
/** Configs that restrict access on purpose: allow-all is refused for them, with a clear error. */
const RESTRICTED = new Set<string>(["read-only-reviewer"]);
const names = readdirSync(agentsDir).filter((n) => existsSync(join(agentsDir, n, "config.json")));

describe("shipped agent configs and INTERACTIONS_MODE=allow-all", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env["WORKSPACE_DIR"] = process.cwd();
    process.env["INTERACTIONS_MODE"] = "allow-all";
  });
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it("finds the shipped configs", () => {
    expect(names.length).toBeGreaterThan(0);
  });

  for (const name of names) {
    const file = join(agentsDir, name, "config.json");
    if (RESTRICTED.has(name)) {
      it(`${name} is refused (it restricts access on purpose)`, () => {
        expect(() => resolveConfig(file)).toThrow(/allow-all/);
      });
    } else {
      it(`${name} accepts allow-all`, () => {
        expect(resolveConfig(file).interactions?.mode).toBe("allow-all");
      });
    }
  }

  it("INTERACTIONS_MODE typos are refused, not ignored", () => {
    process.env["INTERACTIONS_MODE"] = "allow_all";
    expect(() => resolveConfig()).toThrow(/INTERACTIONS_MODE must be one of "auto", "ask", "allow-all", got "allow_all"/);
  });

  it("the Docker config keeps full access under INTERACTIONS_MODE=auto and ask (Codex's own sandbox cannot start in Docker)", () => {
    for (const mode of ["auto", "ask", "allow-all"]) {
      process.env["INTERACTIONS_MODE"] = mode;
      const c = resolveConfig(join(agentsDir, "docker", "config.json"));
      expect(c.codex).toMatchObject({ sandboxMode: "danger-full-access", approvalPolicy: "never", networkAccessEnabled: true });
    }
  });
});
