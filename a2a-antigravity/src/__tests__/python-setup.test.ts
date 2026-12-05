/**
 * Tests: where the server looks for the managed Python environment.
 *
 *  - `setup --venv-dir <path>` created a venv that a later server start never found (it only looked at the default place).
 *  - With both variables set, `A2A_ANTIGRAVITY_HOME` silently won over the exact `A2A_ANTIGRAVITY_VENV`.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { managedPythonPath, managedVenvDir, recordSetupLocation } from "../antigravity/python-setup.js";

let base: string;
const saved = { home: process.env["A2A_ANTIGRAVITY_HOME"], venv: process.env["A2A_ANTIGRAVITY_VENV"] };

/** Make `dir` look like a venv that `setup` finished. */
function fakeVenv(dir: string): void {
  const python = managedPythonPath(dir);
  mkdirSync(dirname(python), { recursive: true });
  writeFileSync(python, "");
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "a2a-antigravity-setup-"));
  delete process.env["A2A_ANTIGRAVITY_HOME"];
  delete process.env["A2A_ANTIGRAVITY_VENV"];
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
  for (const [name, value] of [["A2A_ANTIGRAVITY_HOME", saved.home], ["A2A_ANTIGRAVITY_VENV", saved.venv]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("managed venv location", () => {
  it("defaults to <base>/venv", () => {
    expect(managedVenvDir(base)).toBe(join(base, "venv"));
  });

  it("a venv created with `setup --venv-dir` is found by a later start", () => {
    const custom = join(base, "elsewhere", "my-venv");
    fakeVenv(custom);
    recordSetupLocation(custom, base);
    expect(managedVenvDir(base)).toBe(resolve(custom));
  });

  it("a later plain `setup` goes back to the default location", () => {
    const custom = join(base, "elsewhere", "my-venv");
    fakeVenv(custom);
    recordSetupLocation(custom, base);
    recordSetupLocation(join(base, "venv"), base);
    expect(managedVenvDir(base)).toBe(join(base, "venv"));
  });

  it("a recorded venv that no longer exists is ignored", () => {
    recordSetupLocation(join(base, "gone"), base);
    expect(managedVenvDir(base)).toBe(join(base, "venv"));
  });

  it("the exact A2A_ANTIGRAVITY_VENV wins over A2A_ANTIGRAVITY_HOME", () => {
    process.env["A2A_ANTIGRAVITY_HOME"] = join(base, "home");
    process.env["A2A_ANTIGRAVITY_VENV"] = join(base, "exact");
    expect(managedVenvDir(base)).toBe(resolve(join(base, "exact")));
  });

  it("A2A_ANTIGRAVITY_HOME alone means <home>/venv, and both variables win over a recorded location", () => {
    const custom = join(base, "elsewhere");
    fakeVenv(custom);
    recordSetupLocation(custom, base);
    process.env["A2A_ANTIGRAVITY_HOME"] = join(base, "home");
    expect(managedVenvDir(base)).toBe(resolve(join(base, "home"), "venv"));
  });
});
