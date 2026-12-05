/**
 * Tests: a turn that reaches `timeouts.prompt` fails the task and stops the Copilot turn.
 *
 * It used to end `completed`, with the partial text and a truncation note, and left the Copilot session working. A caller
 * that only reads the task state could not tell a timeout from an answer.
 */

import { describe, it, expect, vi } from "vitest";
import { createProviderTestServer, stateName, summarizeEvent } from "@a2a-wrapper/core";
import { CopilotProvider } from "../copilot/provider.js";
import { makeConfig, type ConfigOptions } from "./helpers/config.js";
import { ManualClient, ManualSession } from "./helpers/manual-session.js";

function setup(config: ConfigOptions = {}) {
  const session = new ManualSession();
  const client = new ManualClient([session]);
  const provider = new CopilotProvider(makeConfig(config), { clientFactory: () => client as never });
  return { session, server: createProviderTestServer(provider) };
}

const statuses = (events: any[]) => events.map(summarizeEvent).filter((e) => e.k === "status") as Array<Record<string, any>>;

describe("prompt timeout", () => {
  it("streaming: the task fails with code timeout and the Copilot turn is aborted", async () => {
    const h = setup({ streaming: true, timeouts: { prompt: 60 } });
    const live = h.server.startStream({ text: "hello", contextId: "ctx-t" });
    await vi.waitFor(() => expect(h.session.send).toHaveBeenCalledTimes(1));
    h.session.emit("assistant.message_delta", { deltaContent: "partial" });

    const { events, error } = await live.done;

    expect(error).toBeUndefined();
    const last = statuses(events).at(-1)!;
    expect(last.state).toBe("failed");
    expect(last.text).toBe("Prompt timed out after 60ms.");
    expect(last.metaKeys).toContain("code");
    expect(statuses(events).map((s) => s.state)).not.toContain("completed");
    expect(h.session.abort).toHaveBeenCalledTimes(1);
    const raw = events.findLast((e: any) => e.payload.$case === "statusUpdate");
    expect(raw.payload.value.metadata.code).toBe("timeout");
  });

  it("non-streaming: the task fails with code timeout and the Copilot turn is aborted", async () => {
    const h = setup({ streaming: false, timeouts: { prompt: 60 } });

    const task = await h.server.send({ text: "hello", contextId: "ctx-t2" });

    expect(stateName(task.status.state)).toBe("failed");
    expect((task.status as any).metadata?.code ?? (task as any).metadata?.code).toBe("timeout");
    expect(h.session.abort).toHaveBeenCalledTimes(1);
  });

  it("a failing abort does not hide the timeout", async () => {
    const h = setup({ streaming: true, timeouts: { prompt: 60 } });
    h.session.abort.mockRejectedValue(new Error("connection lost"));
    const live = h.server.startStream({ text: "hello", contextId: "ctx-t3" });

    const { events } = await live.done;

    expect(statuses(events).at(-1)!.state).toBe("failed");
    expect(statuses(events).at(-1)!.text).toBe("Prompt timed out after 60ms.");
  });
});
