/** The `models` command that every wrapper has: what it prints, where, and with which exit code. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NoModelsError, formatModels, isModelsCommand, reportModels, runModelsCommand, type ListModels,
} from "../../cli/models.js";

const about = { agent: "a2a-test", version: "1.2.3" };

async function run(list: ListModels, json: boolean, timeoutMs?: number) {
  let out = "";
  let err = "";
  const code = await runModelsCommand({
    ...about, json, list, timeoutMs,
    out: async (text) => { out += text; },
    err: async (text) => { err += text; },
  });
  return { code, out, err };
}

afterEach(() => vi.restoreAllMocks());

describe("isModelsCommand", () => {
  it("is the first word only", () => {
    expect(isModelsCommand(["node", "cli.js", "models", "--json"])).toBe(true);
    expect(isModelsCommand(["node", "cli.js", "--workspace", "models"])).toBe(false);
    expect(isModelsCommand(["node", "cli.js"])).toBe(false);
  });
});

describe("models --json", () => {
  it("prints one line of JSON and exits with 0", async () => {
    const { code, out, err } = await run(async () => ({ models: [{ id: "b", name: "B" }, { id: "a" }], default: "b" }), true);
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out.endsWith("\n")).toBe(true);
    expect(out.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(out)).toEqual({ schema: 1, ...about, ok: true, models: [{ id: "b", name: "B" }, { id: "a" }], default: "b" });
  });

  it("prints the reason as JSON too, and exits with 1", async () => {
    const { code, out, err } = await run(async () => { throw new NoModelsError("signed-out", "Sign in."); }, true);
    expect(code).toBe(1);
    expect(err).toBe("");
    expect(JSON.parse(out)).toEqual({ schema: 1, ...about, ok: false, code: "signed-out", message: "Sign in." });
  });

  it("reads --json from the command line when it is not given", async () => {
    const argv = process.argv;
    process.argv = ["node", "cli.js", "models", "--json"];
    try {
      let out = "";
      await runModelsCommand({ ...about, list: async () => ({ models: [{ id: "a" }] }), out: async (t) => { out += t; } });
      expect(JSON.parse(out).ok).toBe(true);
    } finally {
      process.argv = argv;
    }
  });

  it("keeps what is logged meanwhile out of stdout, and puts the console back", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = console.log;
    await run(async () => {
      console.log("starting");
      console.info("still starting");
      return { models: [{ id: "a" }] };
    }, true);
    expect(log).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([["starting"], ["still starting"]]);
    expect(console.log).toBe(before);
  });
});

describe("models, for a person", () => {
  it("prints one model a line and says what is used without one", async () => {
    const { code, out } = await run(async () => ({
      models: [{ id: "sonnet", name: "Sonnet 9", resolvesTo: "claude-sonnet-9" }, { id: "x", name: "x" }],
      default: "claude-opus-9",
    }), false);
    expect(code).toBe(0);
    expect(out).toBe('sonnet  Sonnet 9, now claude-sonnet-9\nx\n\nWith no model set ("auto"): claude-opus-9\n');
  });

  it("says so when the provider does not tell its default", () => {
    expect(formatModels({ models: [{ id: "a" }] })).toContain('With no model set ("auto") the provider chooses.');
  });

  it("puts the reason on stderr", async () => {
    expect(await run(async () => { throw new NoModelsError("unsupported", "No way to list."); }, false))
      .toEqual({ code: 1, out: "", err: "No way to list.\n" });
  });
});

describe("the list", () => {
  it("leaves out names that mean `auto`, blank ones and repeats, and keeps the order", async () => {
    const report = await reportModels({
      ...about,
      list: async () => ({ models: [{ id: "default" }, { id: "z" }, { id: "auto" }, { id: "a" }, { id: "" }, { id: "z" }], default: "auto" }),
    });
    expect(report).toEqual({ schema: 1, ...about, ok: true, models: [{ id: "z" }, { id: "a" }] });
  });

  it("is never empty: that is a reason", async () => {
    expect(await reportModels({ ...about, list: async () => ({ models: [{ id: "auto" }] }) })).toMatchObject({ ok: false, code: "empty" });
  });

  it("any other error is `failed`, with its message", async () => {
    expect(await reportModels({ ...about, list: async () => { throw new Error("ENOENT"); } }))
      .toMatchObject({ ok: false, code: "failed", message: "ENOENT" });
  });

  it("gives up in time, and tells the provider to stop", async () => {
    let stopped = false;
    const report = await reportModels({
      ...about,
      timeoutMs: 20,
      list: (signal) => new Promise(() => { signal.addEventListener("abort", () => { stopped = true; }); }),
    });
    expect(report).toMatchObject({ ok: false, code: "failed", message: expect.stringContaining("no answer") });
    expect(stopped).toBe(true);
  });
});
