/**
 * Tests: where the server looks for the managed Python environment.
 *
 *  - `setup --venv-dir <path>` created a venv that a later server start never found (it only looked at the default place).
 *  - With both variables set, `A2A_ANTIGRAVITY_HOME` silently won over the exact `A2A_ANTIGRAVITY_VENV`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { IMPORT_CHECK, managedPythonPath, managedVenvDir, pythonEnvironment, recordSetupLocation, runModule } from "../antigravity/python-setup.js";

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

describe("Python that is started in a project", () => {
  const python = ["python3", "python"].find((command) => spawnSync(command, ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]).status === 0);

  it.skipIf(!python)("runs none of its modules, and finds its files", () => {
    const project = mkdtempSync(join(tmpdir(), "a2a-antigravity-project-"));
    try {
      for (const file of ["google/antigravity/__init__.py", "google/__init__.py", "secrets.py", "venv.py", "runpy.py", "json/__init__.py", "json/tool.py",
        // Python 3.13 loads this one before it runs the first line of the code.
        "linecache.py"]) {
        mkdirSync(dirname(join(project, file)), { recursive: true });
        writeFileSync(join(project, file), "open('it-ran.txt', 'w').close()\n");
      }
      writeFileSync(join(project, "data.json"), '{"a":1}');
      vi.stubEnv("PYTHONPATH", ["", join(project, "elsewhere"), ""].join(delimiter));
      const run = (...args: string[]) => spawnSync(python!, args, { cwd: project, encoding: "utf8", env: pythonEnvironment() });
      run("-c", IMPORT_CHECK);
      expect(run(...runModule("venv", "--help")).stdout).toMatch(/usage: .*venv/i);
      // A relative path is one in the folder the operator is in.
      expect(JSON.parse(run(...runModule("json.tool", "data.json")).stdout)).toEqual({ a: 1 });
      expect(existsSync(join(project, "it-ran.txt"))).toBe(false);
      // What the module starts is not restricted: pip builds packages with it.
      mkdirSync(join(project, "elsewhere"));
      writeFileSync(join(project, "elsewhere", "helper.py"), "import os; print(os.environ.get('PYTHONSAFEPATH', 'not set'))\n");
      vi.stubEnv("PYTHONPATH", join(project, "elsewhere"));
      expect(spawnSync(python!, runModule("helper"), { cwd: project, encoding: "utf8", env: pythonEnvironment() }).stdout.trim()).toBe("not set");
      // The project is a real trap.
      spawnSync(python!, ["-m", "venv", "--help"], { cwd: project });
      expect(existsSync(join(project, "it-ran.txt"))).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      rmSync(project, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it("keeps the rest of the environment", () => {
    vi.stubEnv("PYTHONPATH", ["one", "", "two"].join(delimiter));
    expect(pythonEnvironment()).toMatchObject({ PYTHONPATH: ["one", "two"].join(delimiter), PYTHONSAFEPATH: "1" });
    // The bridge finds its own modules next to its file.
    expect(pythonEnvironment({ script: true })).not.toHaveProperty("PYTHONSAFEPATH");
    vi.stubEnv("PYTHONPATH", delimiter);
    expect(pythonEnvironment()).not.toHaveProperty("PYTHONPATH");
    vi.unstubAllEnvs();
  });
});
