/**
 * Per-turn run options (`urn:a2a-wrapper:run-options:v1`, opt-in with `features.runOptions`): the model and effort of each turn
 * come from the message that starts it, over the config, and nothing is kept for the next turn. A model outside
 * `features.runOptionsAllowedModels` or an unknown effort fails the turn before any query starts.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { RUN_OPTIONS_META_KEY, summarizeEvent, type ProviderTestServer } from "@a2a-wrapper/core";
import { ClaudeProvider } from "../claude/provider.js";
import { DEFAULTS } from "../config/defaults.js";
import { FakeClaudeClient, happyTurn } from "./helpers/fake-client.js";
import { serve, states, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();

beforeEach(() => {
  ctx.config.claude.model = "claude-boot";
  ctx.config.claude.effort = "medium";
  ctx.config.claude.thinking = { type: "enabled", budgetTokens: 2048 };
  ctx.config.features.runOptions = true;
});

async function send(server: ProviderTestServer, runOptions?: unknown, contextId = "ctx-ro") {
  const got = await server.stream({
    text: "go",
    contextId,
    ...(runOptions !== undefined ? { metadata: { [RUN_OPTIONS_META_KEY]: runOptions } } : {}),
  });
  return { ...got, summary: got.events.map(summarizeEvent) };
}

/** The last status update of a stream: its text and metadata, as the wire carries them. */
function terminal(events: unknown[]): { text: string; metadata: Record<string, unknown> } {
  const updates = events.filter((e: any) => e.payload?.$case === "statusUpdate") as any[];
  const v = updates[updates.length - 1].payload.value;
  const part = v.status?.message?.parts?.[0]?.content;
  return { text: part?.$case === "text" ? part.value : "", metadata: v.metadata ?? {} };
}

describe("features.runOptions on", () => {
  it("uses the model and effort of the run options, leaving thinking as configured", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    await send(server, { model: "claude-opus-5-5", effort: "high" });
    const opts = client.calls[0].options;
    expect(opts.model).toBe("claude-opus-5-5");
    expect(opts.effort).toBe("high");
    expect(opts.thinking).toEqual({ type: "enabled", budgetTokens: 2048, display: "summarized" });
  });

  it("only an effort: the configured model with that effort", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    await send(server, { effort: "low" });
    expect(client.calls[0].options).toMatchObject({ model: "claude-boot", effort: "low" });
  });

  it("no run options: the configured model and effort", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    await send(server);
    expect(client.calls[0].options).toMatchObject({ model: "claude-boot", effort: "medium" });
  });

  it("an empty value or an empty model is no run options: the configured model", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok"), happyTurn("s", "ok")]);
    await send(server, {}, "ctx-a");
    await send(server, { model: "" }, "ctx-b");
    for (const call of client.calls) expect(call.options).toMatchObject({ model: "claude-boot", effort: "medium" });
  });

  it("is not kept for the next turn, which still resumes the session", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "one"), happyTurn("s", "two")]);
    await send(server, { model: "a" });
    await send(server);
    expect(client.calls[0].options.model).toBe("a");
    expect(client.calls[1].options.model).toBe("claude-boot");
    expect(client.calls[1].options.resume).toBe("s");
  });

  it("reports usage under the model the turn ran on", async () => {
    const { server } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary } = await send(server, { model: "x" });
    const done = summary.filter((e: any) => e.k === "status" && e.state === "completed").pop() as any;
    expect(done.usage.model).toBe("x");
  });
});

describe("model normalization", () => {
  it("auto / default mean the configured model, and pass the allow-list check", async () => {
    ctx.config.features.runOptionsAllowedModels = ["only-this"];
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok"), happyTurn("s", "ok")]);
    const a = await send(server, { model: "auto" }, "ctx-a");
    const b = await send(server, { model: " Default " }, "ctx-b");
    expect(states(a.summary).at(-1)).toBe("completed");
    expect(states(b.summary).at(-1)).toBe("completed");
    for (const call of client.calls) expect(call.options.model).toBe("claude-boot");
  });
});

describe("fallbackModel", () => {
  it("is omitted for a turn whose model is the fallback, and kept for another model", async () => {
    ctx.config.claude.fallbackModel = "x";
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok"), happyTurn("s", "ok")]);
    await send(server, { model: "x" }, "ctx-a");
    await send(server, { model: "y" }, "ctx-b");
    expect(client.calls[0].options.model).toBe("x");
    expect(client.calls[0].options.fallbackModel).toBeUndefined();
    expect(client.calls[1].options.model).toBe("y");
    expect(client.calls[1].options.fallbackModel).toBe("x");
  });
});

describe("runOptionsAllowedModels", () => {
  it("the configured claude.model is always allowed", async () => {
    ctx.config.features.runOptionsAllowedModels = ["a"];
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary } = await send(server, { model: "claude-boot" });
    expect(states(summary).at(-1)).toBe("completed");
    expect(client.calls[0].options.model).toBe("claude-boot");
  });

  it("a model outside the list fails the turn before any query starts", async () => {
    ctx.config.features.runOptionsAllowedModels = ["a"];
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary, events } = await send(server, { model: "b" });
    expect(states(summary).at(-1)).toBe("failed");
    const end = terminal(events);
    expect(end.text).toBe('Model "b" is not allowed by features.runOptionsAllowedModels.');
    expect(end.metadata).toMatchObject({ code: "invalid_request", retryable: false });
    expect(client.calls.length).toBe(0);
  });

  it("a model in the list runs", async () => {
    ctx.config.features.runOptionsAllowedModels = ["a"];
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary } = await send(server, { model: "a" });
    expect(states(summary).at(-1)).toBe("completed");
    expect(client.calls[0].options.model).toBe("a");
  });
});

describe("an unknown effort", () => {
  it("fails the turn before any query starts", async () => {
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary, events } = await send(server, { effort: "extreme" });
    expect(states(summary).at(-1)).toBe("failed");
    const end = terminal(events);
    expect(end.text).toBe('Effort "extreme" is invalid. Use one of: low, medium, high, xhigh, max.');
    expect(end.metadata).toMatchObject({ code: "invalid_request", retryable: false });
    expect(client.calls.length).toBe(0);
  });
});

describe("features.runOptions off", () => {
  it("ignores the run options: the configured model and effort, and the turn completes", async () => {
    ctx.config.features.runOptions = false;
    ctx.config.features.runOptionsAllowedModels = ["a"];
    const { server, client } = serve(ctx.config, [happyTurn("s", "ok")]);
    const { summary } = await send(server, { model: "b", effort: "extreme" });
    expect(states(summary).at(-1)).toBe("completed");
    expect(client.calls[0].options).toMatchObject({ model: "claude-boot", effort: "medium" });
  });

  it("is the default", () => {
    expect(DEFAULTS.features.runOptions).toBe(false);
    expect(DEFAULTS.features.runOptionsAllowedModels).toEqual([]);
  });
});

describe("run-options config validation", () => {
  const init = () => new ClaudeProvider(ctx.config, { clientFactory: () => new FakeClaudeClient([]) }).initialize();

  it("accepts the flags as booleans and an array of model names, and accepts them unset", async () => {
    ctx.config.features.runOptionsAllowedModels = ["a", "b"];
    await expect(init()).resolves.toBeUndefined();
    ctx.config.features.runOptions = false;
    ctx.config.features.runOptionsAllowedModels = [];
    await expect(init()).resolves.toBeUndefined();
    delete ctx.config.features.runOptions;
    delete ctx.config.features.runOptionsAllowedModels;
    await expect(init()).resolves.toBeUndefined();
  });

  it("rejects a runOptions that is not a boolean", async () => {
    ctx.config.features.runOptions = "true" as never;
    await expect(init()).rejects.toThrow('features.runOptions must be a boolean (got "true").');
  });

  it("rejects a runOptionsAllowedModels that is not an array", async () => {
    ctx.config.features.runOptionsAllowedModels = "claude-opus-5-5" as never;
    await expect(init()).rejects.toThrow(
      'features.runOptionsAllowedModels must be an array of model names (got "claude-opus-5-5").',
    );
  });

  it("rejects a runOptionsAllowedModels with an entry that is not a string", async () => {
    ctx.config.features.runOptionsAllowedModels = ["a", 5] as never;
    await expect(init()).rejects.toThrow('features.runOptionsAllowedModels must be an array of model names (got ["a",5]).');
  });
});
