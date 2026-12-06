/**
 * `interactions.mode: "allow-all"`: full access, never asks; a contradicting setting is refused at start-up.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CodexProvider } from "../codex/provider.js";
import { allowAllConflicts, applyAllowAll } from "../codex/allow-all.js";
import { resolveConfig } from "../config/loader.js";
import { T1, serve, streamText, turn, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
afterEach(() => {
  delete process.env["INTERACTIONS_MODE"];
});

describe("allow-all translation", () => {
  it("runs threads with danger-full-access, approvalPolicy never and network on", async () => {
    ctx.config.interactions = { mode: "allow-all" };
    const { server, client } = serve(ctx.config, [turn(T1, "ok")]);
    await streamText(server);
    expect(client.opened[0]?.options).toMatchObject({ sandboxMode: "danger-full-access", approvalPolicy: "never", networkAccessEnabled: true });
  });

  it("the default mode is untouched (workspace-write, no network)", async () => {
    const { server, client } = serve(ctx.config, [turn(T1, "ok")]);
    await streamText(server);
    expect(client.opened[0]?.options).toMatchObject({ sandboxMode: "workspace-write", networkAccessEnabled: false });
  });

  it("an explicit danger-full-access / never / network true is fine", () => {
    ctx.config.interactions = { mode: "allow-all" };
    Object.assign(ctx.config.codex, { sandboxMode: "danger-full-access", approvalPolicy: "never", networkAccessEnabled: true });
    expect(() => new CodexProvider(ctx.config)).not.toThrow();
  });

  it("MCP tools are pre-approved (Codex cannot prompt under never); an explicit non-approve mode is refused", () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.mcp = { a: { type: "stdio", command: "x" }, b: { type: "http", url: "http://x", defaultToolsApprovalMode: "approve" }, c: { type: "stdio", command: "x", enabled: false } };
    new CodexProvider(ctx.config);
    expect(ctx.config.mcp["a"]).toMatchObject({ defaultToolsApprovalMode: "approve" });
    expect(ctx.config.mcp["c"]).not.toHaveProperty("defaultToolsApprovalMode");
    ctx.config.mcp["b"] = { type: "http", url: "http://x", defaultToolsApprovalMode: "prompt", toolApprovalModes: { t: "writes" } };
    expect(() => new CodexProvider(ctx.config)).toThrow(/mcp\.b\.defaultToolsApprovalMode is "prompt"[\s\S]*mcp\.b\.toolApprovalModes\.t is "writes"/);
  });

  it("interactions.mode ask runs as auto (Codex has no ask flow)", () => {
    ctx.config.interactions = { mode: "ask" };
    expect(() => new CodexProvider(ctx.config)).not.toThrow();
    expect(ctx.config.codex.sandboxMode).toBe("workspace-write");
  });
});

describe("allow-all contradictions are refused at start-up", () => {
  it("codex.sandboxMode read-only (provider)", () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.codex.sandboxMode = "read-only";
    expect(() => new CodexProvider(ctx.config)).toThrow(/codex\.sandboxMode is "read-only", allow-all needs "danger-full-access"/);
  });

  it("an autoAnswer decline rule (Codex never asks, nothing could honour it)", () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: {}, answer: { decline: true } }] };
    expect(() => applyAllowAll(ctx.config)).toThrow(/interactions\.autoAnswer/);
  });

  it.each([
    [{ kind: "reject_once" }],
    [{ kind: "reject_always" }],
    [{ optionId: "deny" }],
    [{ optionId: "o1" }],
  ])("an autoAnswer rule that is not an explicit approval (%j) is refused", (answer) => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "Bash" }, answer: answer as never }] };
    expect(() => new CodexProvider(ctx.config)).toThrow(/interactions\.autoAnswer\[0\].*codex\.sandboxMode/s);
  });

  it("an explicit approval rule is accepted", () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: {}, answer: { kind: "allow_once" } }] };
    expect(() => new CodexProvider(ctx.config)).not.toThrow();
  });

  it("the loader sees what was written: workspace-write and networkAccessEnabled:false are explicit there", () => {
    const f = join(ctx.ws, "c.json");
    writeFileSync(f, JSON.stringify({ interactions: { mode: "allow-all" }, codex: { sandboxMode: "workspace-write", networkAccessEnabled: false } }));
    expect(() => resolveConfig(f)).toThrow(/sandboxMode is "workspace-write"[\s\S]*networkAccessEnabled is false/);
    writeFileSync(f, JSON.stringify({ interactions: { mode: "allow-all" } }));
    expect(resolveConfig(f).interactions?.mode).toBe("allow-all");
  });

  it("the mode from the environment against a setting from a flag", () => {
    process.env["INTERACTIONS_MODE"] = "allow-all";
    expect(() => resolveConfig(undefined, { codex: { sandboxMode: "read-only" } })).toThrow(/"read-only"/);
    expect(resolveConfig(undefined, { codex: { sandboxMode: "danger-full-access" } }).interactions?.mode).toBe("allow-all");
  });

  it("allowAllConflicts: merged config treats the defaults as unset", () => {
    expect(allowAllConflicts(ctx.config, false)).toEqual([]);
    expect(allowAllConflicts({ codex: { sandboxMode: "workspace-write" } }, true)).toHaveLength(1);
  });
});
