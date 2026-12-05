/** `antigravity.conversationId` without `saveDir` is warned about at start-up, and does not fail it. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { C1, serve, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();

describe("conversationId without saveDir", () => {
  afterEach(() => vi.restoreAllMocks());

  const warningsAtStart = async (antigravity: { conversationId?: string; saveDir?: string }): Promise<string[]> => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const config = { ...ctx.config, antigravity: { ...ctx.config.antigravity, ...antigravity } };
    const { provider } = serve(config, []);
    await provider.initialize(); // resolves: a warning, not a failure
    await provider.shutdown();
    return warn.mock.calls.map((args) => args.join(" ")).filter((line) => line.includes("saveDir"));
  };

  it("warns once at start-up", async () => {
    const warnings = await warningsAtStart({ conversationId: C1 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("every message starts without history");
  });

  it("is silent with a saveDir, or with no conversationId", async () => {
    expect(await warningsAtStart({ conversationId: C1, saveDir: ctx.config.antigravity.workingDirectory })).toEqual([]);
    expect(await warningsAtStart({})).toEqual([]);
  });
});
