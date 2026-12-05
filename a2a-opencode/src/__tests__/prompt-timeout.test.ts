/**
 * Tests: a turn that reaches `timeouts.prompt` fails the task and stops the OpenCode session.
 *
 * It used to end `completed` with the text received so far (or the transcript), and the session kept working on the server.
 * The two scenarios are the ones the golden recording has for the old behaviour; they are excluded from the parity test
 * (intentional difference 5 there) and asserted here.
 */

import { describe, expect, it } from "vitest";
import { createProviderTestServer, stateName, summarizeEvent } from "@a2a-wrapper/core";
import { OpenCodeProvider } from "../opencode/provider.js";
import { FakeBackend } from "./helpers/fake-backend.js";
import { SCENARIOS, configFor, type Scenario } from "./helpers/scenarios.js";

const TIMEOUT_SCENARIOS = SCENARIOS.filter((s) => s.name.startsWith("prompt-timeout-"));

function serve(s: Scenario, kind: "v1" | "v2", tweak: (b: FakeBackend) => void = () => {}) {
  const backend = new FakeBackend({ kind, scripts: [s.script], ...(s.messages ? { messages: s.messages } : {}) });
  tweak(backend);
  const provider = new OpenCodeProvider(configFor(s), { backendFactory: async () => backend as never });
  return { backend, server: createProviderTestServer(provider) };
}

const stops = (b: FakeBackend) => b.calls.filter((c) => c.startsWith("sessionAbort:") || c.startsWith("sessionInterrupt:"));

describe("prompt timeout", () => {
  it("covers both recorded timeout scenarios", () => {
    expect(TIMEOUT_SCENARIOS.map((s) => s.name)).toEqual(["prompt-timeout-with-partial-text", "prompt-timeout-without-text-uses-messages"]);
  });

  for (const kind of ["v1", "v2"] as const) {
    for (const s of TIMEOUT_SCENARIOS) {
      it(`${s.name} (${kind}): streamed task fails with code timeout and the session is stopped`, async () => {
        const { server, backend } = serve(s, kind);
        const got = await server.stream({ text: "hello", contextId: "ctx-t" });

        expect(got.error).toBeUndefined();
        const statuses = got.events.map(summarizeEvent).filter((e) => e.k === "status") as Array<Record<string, any>>;
        expect(statuses.at(-1)!.state).toBe("failed");
        expect(statuses.at(-1)!.text).toBe("Prompt timed out after 150ms.");
        expect(statuses.map((x) => x.state)).not.toContain("completed");
        const raw = got.events.findLast((e: any) => e.payload.$case === "statusUpdate") as any;
        expect(raw.payload.value.metadata.code).toBe("timeout");
        expect(stops(backend)).toHaveLength(1);
      });

      it(`${s.name} (${kind}): blocking send returns a failed task`, async () => {
        const { server, backend } = serve(s, kind);
        const task = await server.send({ text: "hello", contextId: "ctx-t2" });
        expect(stateName(task.status.state)).toBe("failed");
        expect(stops(backend)).toHaveLength(1);
      });
    }
  }

  it("a failing abort does not hide the timeout", async () => {
    const { server } = serve(TIMEOUT_SCENARIOS[0], "v1", (b) => { b.abortError = new Error("server gone"); });
    const task = await server.send({ text: "hello", contextId: "ctx-t3" });
    expect(stateName(task.status.state)).toBe("failed");
  });
});
