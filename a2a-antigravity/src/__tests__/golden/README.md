# Golden fixture

`old-executor.golden.json` is what an A2A client received from a2a-antigravity 0.2.2 (the `AgentExecutor` that published on an
event bus, on `integration/core-boundary-impl` at f872d28) for the scripted bridge runs in `../helpers/scenarios.ts`, through the
real SDK `DefaultRequestHandler`: for each scenario the events of `message/stream`, and the Task `message/send` returns, as
plain-data summaries (`summarizeEvent`, `summarizeTask` of `@a2a-wrapper/core`). Only the Python bridge is faked.

`../golden-parity.test.ts` replays the scenarios through `AntigravityProvider` and compares. It is the parity proof of the
provider migration; the intentional differences are listed in its header and asserted there.

## Re-recording

The fixture records the OLD behaviour, so it only changes if the scenarios change. To re-record, check out the commit above, copy
`../helpers/scenarios.ts` there, build `packages/core` and `a2a-antigravity`, and run this as a vitest test inside
`a2a-antigravity/src/__tests__/`:

```ts
import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { createTestServer, summarizeEvent, summarizeTask } from "@a2a-wrapper/core";
import { AntigravityExecutor } from "../antigravity/executor.js";
import { SessionManager } from "../antigravity/session-manager.js";
import { SCENARIOS, configFor, playScenario } from "./helpers/scenarios.js";

/** The OLD bridge client surface, scripted. */
class OldFakeBridge {
  private release = new Map<string, () => void>();
  constructor(private readonly s: any) {}
  async start() {}
  async openSession() {}
  async closeSession() {}
  async shutdown() {}
  async cancel(taskId: string) { this.release.get(taskId)?.(); }
  run(_sessionId: string, taskId: string, _prompt: string, onEvent: (e: any) => void) {
    const wait = new Promise<void>((r) => this.release.set(taskId, r));
    return playScenario(this.s, taskId, onEvent, wait);
  }
}

it("records the golden fixture from the OLD executor", async () => {
  const out: Record<string, unknown> = {};
  for (const s of SCENARIOS) {
    const config = configFor(s);
    const exec: any = new AntigravityExecutor(config);
    const bridge = new OldFakeBridge(s);
    exec.bridge = bridge;
    exec.sessionManager = new SessionManager(bridge as any, config);
    exec.initialized = true;
    const server = createTestServer(exec);
    const streamed = await server.stream({ text: "hello", contextId: "ctx-g" });
    const blocking = summarizeTask(await server.send({ text: "hello", contextId: "ctx-g2" }));
    out[s.name] = { stream: streamed.events.map(summarizeEvent), streamError: streamed.error ? String(streamed.error) : undefined, blocking };
  }
  writeFileSync(new URL("./golden/old-executor.golden.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
}, 60000);
```
