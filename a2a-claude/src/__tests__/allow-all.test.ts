/**
 * `interactions.mode: "allow-all"`: bypassPermissions, nobody asked, a contradicting setting refused at start-up.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClaudeProvider } from "../claude/provider.js";
import { allowAllConflicts, applyAllowAll } from "../claude/allow-all.js";
import { resolveConfig } from "../config/loader.js";
import { serve, streamText, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
afterEach(() => {
  delete process.env["INTERACTIONS_MODE"];
});

describe("allow-all translation", () => {
  it("runs the query with bypassPermissions, no AskUserQuestion and no canUseTool", async () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.claude.disallowedTools = ["WebSearch"];
    ctx.config.claude.allowedTools = ["Read"];
    const s = serve(ctx.config, [{ messages: [] } as never]);
    await streamText(s.server);
    const o = s.client.calls[0].options;
    expect(o.permissionMode).toBe("bypassPermissions");
    expect(o.allowDangerouslySkipPermissions).toBe(true);
    expect(o.disallowedTools).toEqual(["WebSearch", "AskUserQuestion"]);
    expect(o.allowedTools).toEqual(["Read"]);
    expect(o.canUseTool).toBeUndefined();
  });

  it("does not touch the default mode", () => {
    expect(applyAllowAll(ctx.config)).toBe(ctx.config);
    expect(ctx.config.claude.permissionMode).toBe("acceptEdits");
  });

  it("an explicit bypassPermissions is fine; the AskUserQuestion entry is not duplicated", () => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.claude.permissionMode = "bypassPermissions";
    ctx.config.claude.disallowedTools = ["AskUserQuestion"];
    expect(applyAllowAll(ctx.config).claude.disallowedTools).toEqual(["AskUserQuestion"]);
  });
});

describe("allow-all contradictions are refused at start-up", () => {
  it.each(["plan", "default", "dontAsk"] as const)("claude.permissionMode %s (provider)", (mode) => {
    ctx.config.interactions = { mode: "allow-all" };
    ctx.config.claude.permissionMode = mode;
    expect(() => new ClaudeProvider(ctx.config)).toThrow(new RegExp(`claude\.permissionMode is "${mode}", allow-all needs "bypassPermissions"`));
  });

  it("an autoAnswer decline rule (bypass never asks, it could not be honoured)", () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "Bash" }, answer: { decline: true } }] };
    expect(() => new ClaudeProvider(ctx.config)).toThrow(/interactions\.autoAnswer.*claude\.disallowedTools/s);
  });

  it.each([
    [{ kind: "reject_once" }],
    [{ kind: "reject_always" }],
    [{ optionId: "deny" }],
    [{ optionId: "o1" }],
  ])("an autoAnswer rule that is not an explicit approval (%j) is refused", (answer) => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: { tool: "Bash" }, answer: answer as never }] };
    expect(() => new ClaudeProvider(ctx.config)).toThrow(/interactions\.autoAnswer\[0\].*claude\.disallowedTools/s);
  });

  it("an explicit approval rule is accepted", () => {
    ctx.config.interactions = { mode: "allow-all", autoAnswer: [{ match: {}, answer: { kind: "allow_once" } }] };
    expect(() => new ClaudeProvider(ctx.config)).not.toThrow();
  });

  it("the loader sees what was written: acceptEdits and dangerouslyAllowBypassPermissions:false are explicit there", () => {
    const f = join(ctx.ws, "c.json");
    writeFileSync(f, JSON.stringify({ interactions: { mode: "allow-all" }, claude: { permissionMode: "acceptEdits", dangerouslyAllowBypassPermissions: false } }));
    expect(() => resolveConfig(f)).toThrow(/permissionMode is "acceptEdits"[\s\S]*dangerouslyAllowBypassPermissions is false/);
    // the same mode without those is fine, and the default acceptEdits is not a contradiction
    writeFileSync(f, JSON.stringify({ interactions: { mode: "allow-all" } }));
    expect(resolveConfig(f).interactions?.mode).toBe("allow-all");
  });

  it("the mode from the environment against a setting from the file, and a flag against both", () => {
    const f = join(ctx.ws, "c.json");
    writeFileSync(f, JSON.stringify({ claude: { permissionMode: "plan" } }));
    process.env["INTERACTIONS_MODE"] = "allow-all";
    expect(() => resolveConfig(f)).toThrow(/"plan"/);
    expect(() => resolveConfig(undefined, { claude: { permissionMode: "default" } })).toThrow(/"default"/);
    expect(resolveConfig(undefined, { claude: { permissionMode: "bypassPermissions" } }).interactions?.mode).toBe("allow-all");
  });

  it("allowAllConflicts: merged config treats the defaults as unset", () => {
    expect(allowAllConflicts(ctx.config, false)).toEqual([]);
    expect(allowAllConflicts({ claude: { permissionMode: "acceptEdits" } }, true)).toHaveLength(1);
  });
});
