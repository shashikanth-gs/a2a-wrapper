/** The Node side of a cancel that arrives before the run request was sent. */

import { describe, expect, it } from "vitest";
import { BridgeClient } from "../antigravity/bridge-client.js";
import { DEFAULTS } from "../config/defaults.js";

describe("BridgeClient: cancel before the run is sent", () => {
  it("holds the cancel and sends it after the run", async () => {
    const client = new BridgeClient(DEFAULTS) as any;
    let started!: () => void;
    client.start = () => new Promise<void>((resolve) => (started = resolve));
    client.proc = {}; // a bridge process exists (an earlier turn started it)
    const sent: string[] = [];
    client.sendAndWait = async (request: { command: string; taskId?: string }) => {
      sent.push(`${request.command}:${request.taskId}`);
      return { kind: "ack", requestId: "x", ok: true };
    };

    void client.run("s1", "t1", "prompt", () => {});
    await client.cancel("t1");
    expect(sent).toEqual([]);
    started();
    await new Promise((r) => setTimeout(r, 10));

    expect(sent).toEqual(["run:t1", "cancel:t1"]);
  });
});
