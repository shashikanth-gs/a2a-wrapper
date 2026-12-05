import { describe, expect, it, vi } from "vitest";
import { createProviderServer, InMemoryTaskStore } from "@a2a-wrapper/core";
import { DEFAULTS } from "../config/defaults.js";
import type { AgentConfig } from "../config/types.js";
import { createA2AServer } from "../server/index.js";

vi.mock("@a2a-wrapper/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@a2a-wrapper/core")>()),
  createProviderServer: vi.fn(async () => ({ registry: { sweepBindings: async () => {} }, shutdown: async () => {} })),
}));

const optionsOfLastCall = () => vi.mocked(createProviderServer).mock.lastCall![2]!;
const config = () => JSON.parse(JSON.stringify({ ...DEFAULTS, session: { ...DEFAULTS.session, cleanupInterval: 0 } })) as Required<AgentConfig>;

describe("createA2AServer taskStore", () => {
  it("passes the task store on to core, and none when none is given", async () => {
    const taskStore = new InMemoryTaskStore();
    await (await createA2AServer(config(), { taskStore })).shutdown();
    expect(optionsOfLastCall().taskStore).toBe(taskStore);
    await (await createA2AServer(config())).shutdown();
    expect(optionsOfLastCall().taskStore).toBeUndefined();
  });
});
