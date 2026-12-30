/** `a2a-codex models`: the account's list, from the Codex that runs the turns. */
import { existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listCodexModels, type RunCodex } from "../codex/models.js";
import { bundledCodex, runCodex } from "../codex/program.js";
import { resolveConfig } from "../config/loader.js";
import type { AgentConfig } from "../config/types.js";

const catalog = JSON.stringify({
  models: [
    { slug: "second", display_name: "Second", visibility: "list", priority: 2 },
    { slug: "hidden", visibility: "hide", priority: 0 },
    { slug: "first", display_name: "First", description: "The best.", visibility: "list", priority: 1 },
  ],
});
const config = (codex: Partial<AgentConfig["codex"]> = {}) => resolveConfig(undefined, { codex } as Partial<AgentConfig>);

/** A Codex that answers `debug models` with `models` and `login status` as signed in or not. */
const codex = (models: string | Error, signedIn = true) => vi.fn<RunCodex>(async ([command]) => {
  if (command === "login") {
    if (!signedIn) throw new Error("Not logged in");
    return "Logged in";
  }
  if (models instanceof Error) throw models;
  return models;
});

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("CODEX_API_KEY", "");
  vi.stubEnv("CODEX_HOME", mkdtempSync(join(tmpdir(), "a2a-codex-models-")));
});
afterEach(() => vi.unstubAllEnvs());

describe("listCodexModels", () => {
  it("lists what the account can pick, best first, and says what `auto` takes", async () => {
    expect(await listCodexModels(config(), undefined, codex(catalog))).toEqual({
      models: [{ id: "first", name: "First", description: "The best." }, { id: "second", name: "Second" }],
      default: "first",
    });
  });

  it("does not pass on the built-in list of a Codex that is signed out", async () => {
    await expect(listCodexModels(config(), undefined, codex(catalog, false))).rejects.toMatchObject({ code: "signed-out" });
  });

  it("with a key it needs no login, and Codex gets the key a turn would get", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    const run = codex(catalog, false);
    expect((await listCodexModels(config(), undefined, run)).models).toHaveLength(2);
    expect(run.mock.calls).toEqual([[["debug", "models"], { CODEX_API_KEY: "sk-test" }]]);
  });

  it.each([
    [{ baseUrl: "https://gateway.example/v1" }, "codex.baseUrl"],
    [{ configOverrides: { model_provider: "local" } }, "codex.configOverrides.model_provider"],
  ])("does not offer OpenAI's models for another server (%j)", async (set, named) => {
    const run = codex(catalog);
    await expect(listCodexModels(config(set), undefined, run)).rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining(named) });
    expect(run).not.toHaveBeenCalled();
  });

  it("says what went wrong when Codex fails or answers something else", async () => {
    await expect(listCodexModels(config(), undefined, codex(new Error("spawn ENOENT\nat ...")))).rejects.toMatchObject({
      code: "failed", message: "Codex did not list its models: spawn ENOENT",
    });
    await expect(listCodexModels(config(), undefined, codex("Usage: codex"))).rejects.toMatchObject({ code: "failed" });
  });
});

describe("the program", () => {
  it("is the Codex that comes with the SDK, not the one in the PATH", async () => {
    const program = bundledCodex();
    expect(program && existsSync(program)).toBe(true);
    vi.stubEnv("PATH", "");
    expect(await runCodex(["--version"], { timeoutMs: 20_000 })).toMatch(/codex-cli 0\.174\./);
  }, 30_000);
});
