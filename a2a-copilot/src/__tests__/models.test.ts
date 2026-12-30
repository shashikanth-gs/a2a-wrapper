/** `a2a-copilot models`: what Copilot offers the account of the turns. */
import { describe, expect, it, vi } from "vitest";
import { listCopilotModels, type CopilotModelSource } from "../copilot/models.js";
import { resolveConfig } from "../config/loader.js";
import type { AgentConfig } from "../config/types.js";

const config = (copilot: Partial<AgentConfig["copilot"]> = {}) => resolveConfig(undefined, { copilot } as Partial<AgentConfig>);
const client = (set: Partial<CopilotModelSource> = {}) => ({
  start: vi.fn(async () => {}),
  stop: vi.fn(async () => []),
  getAuthStatus: vi.fn(async () => ({ isAuthenticated: true })),
  listModels: vi.fn(async () => [
    { id: "auto", name: "Auto" },
    { id: "gpt-9", name: "GPT-9", policy: { state: "enabled" } },
    { id: "blocked", name: "Blocked", policy: { state: "disabled" } },
    { id: "open", policy: { state: "unconfigured" } },
  ]),
  ...set,
});

describe("listCopilotModels", () => {
  it("lists the models, without those the organization switched off", async () => {
    const copilot = client();
    expect(await listCopilotModels(config(), undefined, () => copilot)).toEqual({
      models: [{ id: "auto", name: "Auto" }, { id: "gpt-9", name: "GPT-9" }, { id: "open" }], // core leaves `auto` out
    });
    expect(copilot.stop).toHaveBeenCalled();
  });

  it("says when nobody is signed in, and does not ask for models", async () => {
    const copilot = client({ getAuthStatus: async () => ({ isAuthenticated: false }) });
    await expect(listCopilotModels(config(), undefined, () => copilot)).rejects.toMatchObject({ code: "signed-out" });
    expect(copilot.listModels).not.toHaveBeenCalled();
    expect(copilot.stop).toHaveBeenCalled();
  });

  it("an account without a list still has `auto`, and is told so", async () => {
    await expect(listCopilotModels(config(), undefined, () => client({ listModels: async () => [] })))
      .rejects.toMatchObject({ code: "empty", message: expect.stringContaining('"auto"') });
  });

  it("does not offer Copilot's models for a provider of your own", async () => {
    const copilot = client();
    const provider = { type: "openai", baseUrl: "http://localhost:11434/v1" } as AgentConfig["copilot"]["provider"];
    await expect(listCopilotModels(config({ provider }), undefined, () => copilot))
      .rejects.toMatchObject({ code: "unsupported", message: expect.stringContaining("copilot.provider") });
    expect(copilot.start).not.toHaveBeenCalled();
  });

  it("names the server of copilot.cliUrl when that does not answer", async () => {
    const copilot = () => client({ start: async () => { throw new Error("ECONNREFUSED"); } });
    await expect(listCopilotModels(config({ cliUrl: "127.0.0.1:4321" }), undefined, copilot))
      .rejects.toMatchObject({ code: "unreachable", message: expect.stringContaining("127.0.0.1:4321") });
    await expect(listCopilotModels(config(), undefined, copilot)).rejects.toThrow("ECONNREFUSED");
  });

  it("stops the runtime when the time is up", async () => {
    const copilot = client({ listModels: () => new Promise(() => {}) });
    const late = new AbortController();
    void listCopilotModels(config(), late.signal, () => copilot);
    late.abort();
    expect(copilot.stop).toHaveBeenCalled();
  });
});
