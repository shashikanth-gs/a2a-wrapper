/**
 * The trace extension on the agent card names the artifacts the server really emits. Reasoning goes out as
 * `trace.thinking`; the description said `trace.thought`, a name no artifact has.
 */
import { describe, it, expect } from "vitest";
import { buildAgentCard } from "../../server/agent-card.js";

/** The artifact names the default (A2A) event transport and the usage publisher emit. */
const REAL = new Set([
  "trace.mcp", "trace.thinking", "trace.decision", "trace.lifecycle", "trace.background_tasks", "trace.usage",
]);

describe("trace extension description", () => {
  it("names trace.thinking and no artifact that does not exist", () => {
    const card = buildAgentCard({
      agentCard: {
        name: "a", description: "d", version: "1.0.0", skills: [],
        defaultInputModes: ["text"], defaultOutputModes: ["text"], streaming: true,
      },
      server: { port: 3000, hostname: "127.0.0.1", advertiseHost: "localhost", advertiseProtocol: "http" },
    } as never) as unknown as { capabilities?: { extensions?: Array<{ uri: string; description?: string }> } };
    const description = (card.capabilities?.extensions ?? []).map((e) => e.description ?? "").join(" ");
    const named = description.match(/trace\.[a-z_]+/g) ?? [];
    expect(named).toContain("trace.thinking");
    expect(named.filter((n) => !REAL.has(n))).toEqual([]);
  });
});
