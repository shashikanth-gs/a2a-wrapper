/**
 * `interactions.mode: "allow-all"`: policies allowAll, no question, nobody asked; deny rules stay; contradictions refused.
 */

import { describe, expect, it } from "vitest";
import { stateName } from "@a2a-wrapper/core";
import { BridgeClient } from "../antigravity/bridge-client.js";
import { AntigravityProvider } from "../antigravity/provider.js";
import { allowAllConflicts, applyAllowAll, needsGate } from "../antigravity/allow-all.js";
import { resolveConfig } from "../config/loader.js";
import { serve, until, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
const bridgeConfig = () => (new BridgeClient(ctx.config) as unknown as { buildBridgeConfig(): any }).buildBridgeConfig();

describe("allow-all translation", () => {
  it("policies become allowAll, the bridge is not told to ask anything", () => {
    ctx.config.interactions = { mode: "allow-all" };
    new AntigravityProvider(ctx.config);
    expect(ctx.config.antigravity.policies).toEqual({ mode: "allowAll" });
    const b = bridgeConfig();
    expect(b.antigravity.policies).toEqual({ mode: "allowAll" });
    expect(b.interactions).toBeUndefined();
  });

  it("the default mode is untouched", () => {
    new AntigravityProvider(ctx.config);
    expect(ctx.config.antigravity.policies).toBeUndefined();
    expect(bridgeConfig().interactions).toBeUndefined();
  });

  it("custom deny rules are kept and the bridge gates (permissions yes, questions no); a gated request is accepted without a person", async () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.antigravity.policies = { mode: "custom", rules: [{ decision: "deny", tool: "run_command" }] };
    const h = serve(ctx.config, ["manual"]);
    expect(ctx.config.antigravity.policies).toEqual({ mode: "custom", rules: [{ decision: "deny", tool: "run_command" }] });
    expect(bridgeConfig().interactions).toMatchObject({ permissions: true, questions: false });
    const live = h.server.startStream({ text: "do it", contextId: "ctx" });
    await until(() => h.bridge.calls.length === 1);
    h.bridge.calls[0]!.live!.pushAll({ kind: "permission_request", askId: "a1", tool: "write_file", args: { path: "x" } });
    await until(() => h.bridge.answers.length === 1);
    expect(h.bridge.answers[0]).toEqual({ askId: "a1", answer: { approved: true } });
    h.bridge.calls[0]!.live!.pushAll({ kind: "completed", text: "done" });
    const { events } = await live.done;
    expect(events.some((x: any) => x.payload.$case === "statusUpdate" && stateName(x.payload.value.status.state) === "input-required")).toBe(false);
  });

  it("autoAnswer rules make the bridge gate and a decline denies", async () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "run_command" }, answer: { decline: true } }] };
    const h = serve(ctx.config, ["manual"]);
    expect(needsGate(ctx.config)).toBe(true);
    const live = h.server.startStream({ text: "do it", contextId: "ctx" });
    await until(() => h.bridge.calls.length === 1);
    const run = h.bridge.calls[0]!.live!;
    run.pushAll({ kind: "permission_request", askId: "a1", tool: "run_command", args: { command_line: "rm -rf x" } });
    run.pushAll({ kind: "permission_request", askId: "a2", tool: "write_file", args: { path: "x" } });
    await until(() => h.bridge.answers.length === 2);
    const by = Object.fromEntries(h.bridge.answers.map((a: any) => [a.askId, a.answer.approved]));
    expect(by).toEqual({ a1: false, a2: true });
    run.pushAll({ kind: "completed", text: "done" });
    await live.done;
  });
});

describe("allow-all contradictions are refused at start-up", () => {
  it("policies.mode denyAll", () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.antigravity.policies = { mode: "denyAll" };
    expect(() => new AntigravityProvider(ctx.config)).toThrow(/antigravity\.policies\.mode is "denyAll", allow-all needs "allowAll"/);
  });

  it("a custom list with an allow rule", () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.antigravity.policies = { mode: "custom", rules: [{ decision: "allow", tool: "read_file" }, { decision: "deny", tool: "run_command" }] };
    expect(() => applyAllowAll(ctx.config)).toThrow(/custom allow rules.*read_file/s);
  });

  it("an explicit allowAll or sdkDefault is not a contradiction", () => {
    expect(allowAllConflicts({ antigravity: { policies: { mode: "allowAll" } } })).toEqual([]);
    expect(allowAllConflicts({ antigravity: { policies: { mode: "sdkDefault" } } })).toEqual([]);
  });

  it("the mode from the environment against a policy from the file layer", () => {
    process.env["INTERACTIONS_MODE"] = "allow-all";
    try {
      const cfg = resolveConfig(undefined, { antigravity: { policies: { mode: "denyAll" } } });
      expect(() => new AntigravityProvider(cfg)).toThrow(/denyAll/);
    } finally {
      delete process.env["INTERACTIONS_MODE"];
    }
  });
});
