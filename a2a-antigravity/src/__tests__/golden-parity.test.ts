/**
 * Golden parity: the provider publishes what the executor it replaced published.
 *
 * `golden/old-executor.golden.json` was recorded by running `helpers/scenarios.ts` through the a2a-antigravity 0.2.2 executor
 * (an `AgentExecutor` publishing on the event bus) and the real SDK request handler. This test replays the same scenarios
 * through the provider and the same handler (via core's test server) and compares what an A2A client receives.
 *
 * Intentional differences, each applied to the old summaries below (everything else must be equal):
 *  1. The redundant `submitted` status event after the initial Task snapshot is not published.
 *  2. The completed status also carries core's `urn:a2a-wrapper:usage:v1` metadata next to `x-usage`.
 *  3. A failed status also carries `code` metadata (`auth`, `backend`, `timeout`, `unavailable`, ...).
 *  4. Events are delivered one at a time, in order. The old executor did not await its event handler, so the closing
 *     `agent_finished` lifecycle artifact overtook the artifacts of events that came BEFORE it (response chunks, `trace.usage`).
 *     It now follows them, just before the final response artifact.
 *  5. A turn that ends without the bridge announcing a failure (the bridge died, a prompt timeout) closes its lifecycle with
 *     one `agent_error` (`trace.lifecycle`) event; the old executor published none.
 *  7. A prompt timeout is worded as in every wrapper (core's `promptTimeoutFailure`): "Prompt timed out after Nms." The old
 *     executor said "Prompt timeout after Nms".
 *  6. A `canceled` event nobody asked for (not a cancel, not the timeout) FAILS the task; the old executor published
 *     `canceled`. Only core cancels a task now.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createProviderTestServer, summarizeEvent, summarizeTask } from "@a2a-wrapper/core";
import { AntigravityProvider } from "../antigravity/provider.js";
import type { BridgeRunEvent } from "../antigravity/bridge-protocol.js";
import { FakeBridge } from "./helpers/harness.js";
import { SCENARIOS, configFor, playScenario, type Scenario } from "./helpers/scenarios.js";

const golden = JSON.parse(readFileSync(new URL("./golden/old-executor.golden.json", import.meta.url), "utf-8")) as Record<
  string,
  { stream: any[]; streamError?: string; blocking: any }
>;

/** Random ids differ per run (event ids in trace data); everything else must match exactly. */
const noIds = (v: unknown): any => JSON.parse(JSON.stringify(v, (k, x) => (k === "event_id" ? "<id>" : x)));

/** A bridge that plays a golden scenario, delivering its events one at a time like the real client. */
class ScenarioBridge extends FakeBridge {
  private readonly release = new Map<string, () => void>();
  constructor(private readonly scenario: Scenario) {
    super();
  }
  override async run(_sessionId: string, taskId: string, _prompt: string, onEvent: (e: BridgeRunEvent) => void | Promise<void>): Promise<BridgeRunEvent> {
    const wait = new Promise<void>((r) => this.release.set(taskId, r));
    let chain: Promise<unknown> = Promise.resolve();
    try {
      return await playScenario(this.scenario, taskId, (e) => void (chain = chain.then(() => onEvent(e))), wait);
    } finally {
      await chain;
    }
  }
  override async cancel(taskId: string): Promise<void> {
    this.release.get(taskId)?.();
  }
}

function serve(s: Scenario) {
  const provider = new AntigravityProvider(configFor(s), { bridgeFactory: () => new ScenarioBridge(s) });
  return createProviderTestServer(provider);
}

/** Difference 5: the scenarios the old executor closed no lifecycle for. */
const UNANNOUNCED = new Set(["bridge-dies", "prompt-timeout"]);
const FAIL_CODE: Record<string, string> = { "prompt-timeout": "timeout" };

const lifecycle = {
  k: "artifact",
  name: "trace.lifecycle",
  append: false,
  lastChunk: true,
  parts: [expect.anything()],
  extensions: ["urn:x-a2a:trace:v1"],
  metaKeys: ["eventId", "timestamp", "traceType"],
  traceType: "trace.lifecycle",
};

/** Difference 7: the prompt-timeout wording. */
const newWording = (text: string | undefined): string | undefined => text?.replace(/^Prompt timeout after (\d+)ms$/, "Prompt timed out after $1ms.");

/** Apply the documented differences to the old summaries so the rest is compared exactly. */
function expectedStream(name: string, oldEvents: any[]): any[] {
  let out = oldEvents
    .filter((e) => !(e.k === "status" && e.state === "submitted"))
    .map((e) => {
      if (e.k !== "status") return e;
      if (e.state === "completed") return { ...e, metaKeys: ["urn:a2a-wrapper:usage:v1", ...e.metaKeys].sort() };
      if (e.state === "failed") return { ...e, text: newWording(e.text), metaKeys: ["code"] };
      return e;
    });
  // 4: `agent_finished` goes right before the final response artifact
  const finished = out.find((e) => e.name === "trace.lifecycle" && e.parts[0].data.state === "finished");
  if (finished) {
    out = out.filter((e) => e !== finished);
    const at = out.map((e) => e.name === "response" && e.lastChunk).lastIndexOf(true);
    out.splice(at, 0, finished);
  }
  // 5: the closing `agent_error` goes before the failed status
  if (UNANNOUNCED.has(name)) {
    out.splice(out.findIndex((e) => e.k === "status" && e.state === "failed"), 0, lifecycle);
  }
  return out;
}

/** Difference 6 is asserted on its own. */
const DIFFERENT = new Set(["bridge-canceled-by-itself"]);

describe("provider output equals the executor it replaced (golden)", () => {
  it("covers every recorded scenario", () => {
    expect(Object.keys(golden).sort()).toEqual(SCENARIOS.map((s) => s.name).sort());
  });

  for (const s of SCENARIOS.filter((x) => !DIFFERENT.has(x.name))) {
    it(`${s.name}: streamed events`, async () => {
      const got = await serve(s).stream({ text: "hello", contextId: "ctx-g" });
      expect(got.error ? String(got.error) : undefined).toBe(golden[s.name].streamError);
      const events = got.events.map(summarizeEvent).map((e) => noIds(e));
      expect(events).toEqual(expectedStream(s.name, noIds(golden[s.name].stream)));
    });

    it(`${s.name}: blocking result and stored task`, async () => {
      const task = summarizeTask(await serve(s).send({ text: "hello", contextId: "ctx-g2" }));
      const want = golden[s.name].blocking;
      expect(task.state).toBe(want.state);
      expect(task.text).toBe(newWording(want.text));
      expect(task.metaKeys.filter((k) => k !== "urn:a2a-wrapper:usage:v1")).toEqual(want.state === "failed" ? ["code"] : want.metaKeys);
      // the same artifacts with the same content; only their order may differ (difference 4), plus one closing lifecycle (5)
      const byContent = (list: any[]) => list.map((a) => JSON.stringify(a)).sort();
      expect(byContent(task.artifacts)).toEqual(
        byContent([...want.artifacts, ...(UNANNOUNCED.has(s.name) ? [{ name: "trace.lifecycle", text: "", parts: 1 }] : [])]),
      );
    });

    if (golden[s.name].blocking.state === "failed") {
      it(`${s.name}: the failed status says why (code)`, async () => {
        const got = await serve(s).stream({ text: "hello", contextId: "ctx-g3" });
        const failed = got.events.map((e: any) => e.payload).find((p: any) => p.$case === "statusUpdate" && p.value.metadata?.code);
        const expected = FAIL_CODE[s.name] ?? (s.name === "bridge-failed-event" ? "auth" : s.name === "bridge-dies" ? "unavailable" : "backend");
        expect(failed.value.metadata.code).toBe(expected);
      });
    }
  }

  it("bridge-canceled-by-itself: the old executor published canceled, the provider fails the task (difference 6)", async () => {
    expect(golden["bridge-canceled-by-itself"].blocking.state).toBe("canceled");
    const task = summarizeTask(await serve(SCENARIOS.find((x) => x.name === "bridge-canceled-by-itself")!).send({ text: "hello", contextId: "c" }));
    expect(task.state).toBe("failed");
    expect(task.text).toContain("canceled by the backend");
  });
});
