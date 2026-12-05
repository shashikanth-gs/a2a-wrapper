/**
 * A steered message that is refused because its turn ended can already have been taken by Copilot, which then runs it with
 * nobody listening (found in the second review):
 *
 * - that run is stopped, also when it starts after the turn's own listeners are gone (the watch is on the session);
 * - what it still produces (text, its idle) does not end up in the next message on the context;
 * - when Copilot's echo for the steer comes in the same tick as the idle that ends the turn, the steer is refused like any
 *   other steer that outlived its turn. It was answered `queued` and its answer was lost.
 */
import { describe, it, expect, vi } from "vitest";
import { createProviderTestServer, summarizeTask, deliveryResultFromMetadata, stateName } from "@a2a-wrapper/core";
import { CopilotProvider } from "../copilot/provider.js";
import { makeConfig } from "./helpers/config.js";
import { ManualClient, ManualSession } from "./helpers/manual-session.js";

const responses = (task: any) => summarizeTask(task).artifacts.filter((a: any) => a.name === "response").map((a: any) => a.text);

async function steeredTurn() {
  const session = new ManualSession();
  const client = new ManualClient([session]);
  const cfg = makeConfig({ streaming: true, timeouts: { prompt: 60000 } }) as any;
  cfg.timeouts.steerAck = 2000;
  const server = createProviderTestServer(new CopilotProvider(cfg, { clientFactory: () => client as never }));
  const live = server.startStream({ text: "first", contextId: "ctx" });
  await vi.waitFor(() => expect(session.send).toHaveBeenCalledTimes(1));
  const taskId = (live.events[0] as any).payload.value.id as string;
  let heldId: string | undefined;
  session.send.mockImplementation(async (p: any) => {
    if (p.mode === "immediate") heldId = p.clientTurnId;
    return "m";
  });
  const steer = server.stream({ text: "also", contextId: "ctx", taskId, delivery: "steer" });
  await vi.waitFor(() => expect(heldId).toBeDefined());
  return { session, server, live, taskId, steer, heldId: () => heldId! };
}

describe("a refused steer that Copilot starts anyway", () => {
  it("is stopped, and its output does not reach the next message on the context", { timeout: 15000 }, async () => {
    const h = await steeredTurn();
    h.session.emit("assistant.message_delta", { deltaContent: "first answer" });
    h.session.emit("session.idle", {});
    // Copilot takes the steered message as a run of its own, after the turn (and its listeners) are gone
    setTimeout(() => h.session.emit("user.message", { clientTurnId: h.heldId(), delivery: "queued" }), 5);
    const steered = await h.steer;
    await h.live.done;
    expect(deliveryResultFromMetadata(steered.events[0].payload.value.metadata)).toMatchObject({ state: "rejected" });
    await vi.waitFor(() => expect(h.session.abort).toHaveBeenCalled());

    // the client sends the refused text again, as a new message on the context
    const second = h.server.startStream({ text: "also", contextId: "ctx" });
    await vi.waitFor(() => expect(h.session.send.mock.calls.filter((c: any[]) => !c[0].mode).length).toBe(2));
    // the orphaned run still says something and ends; only then does Copilot run the new prompt
    h.session.emit("assistant.message_delta", { deltaContent: "ORPHAN answer" });
    h.session.emit("session.idle", {});
    setTimeout(() => {
      h.session.emit("assistant.message_delta", { deltaContent: "turn-2 answer" });
      h.session.emit("session.idle", {});
    }, 30);
    const r2 = await second.done;
    const task2 = await h.server.getTask((r2.events[0] as any).payload.value.id);
    expect(stateName(task2.status.state)).toBe("completed");
    expect(responses(task2)).toEqual(["turn-2 answer"]);
  });

  it("the next turn does not wait for ever when the orphaned run never reports its end: its own echo releases it", { timeout: 15000 }, async () => {
    const h = await steeredTurn();
    h.session.emit("session.idle", {});
    setTimeout(() => h.session.emit("user.message", { clientTurnId: h.heldId(), delivery: "queued" }), 5);
    await h.steer;
    await h.live.done;
    await vi.waitFor(() => expect(h.session.abort).toHaveBeenCalled());

    const second = h.server.startStream({ text: "again", contextId: "ctx" });
    await vi.waitFor(() => expect(h.session.send.mock.calls.filter((c: any[]) => !c[0].mode).length).toBe(2));
    const ownTurnId = (h.session.send.mock.calls.filter((c: any[]) => !c[0].mode)[1][0] as any).clientTurnId;
    // no idle for the orphan: Copilot goes straight to the new prompt
    h.session.emit("user.message", { clientTurnId: ownTurnId });
    h.session.emit("assistant.message_delta", { deltaContent: "turn-2 answer" });
    h.session.emit("session.idle", {});
    const r2 = await second.done;
    expect(responses(await h.server.getTask((r2.events[0] as any).payload.value.id))).toEqual(["turn-2 answer"]);
  });
});

describe.each([0, 1, 5])("Copilot idles the run and starts the steered message %ims later", (gap) => {
  it("the steer is refused, the started run is stopped and the task ends with its own answer", { timeout: 15000 }, async () => {
    const h = await steeredTurn();
    h.session.emit("assistant.message_delta", { deltaContent: "first answer" });
    h.session.emit("session.idle", {});
    const echo = (): void => h.session.emit("user.message", { clientTurnId: h.heldId(), delivery: "queued" });
    if (gap === 0) echo();
    else setTimeout(echo, gap);

    const steered = await h.steer;
    expect(deliveryResultFromMetadata(steered.events[0].payload.value.metadata)).toMatchObject({ state: "rejected" });
    const outcome = await Promise.race([h.live.done.then(() => "done"), new Promise((res) => setTimeout(() => res("hung"), 3000))]);
    expect(outcome).toBe("done");
    const task = await h.server.getTask(h.taskId);
    expect(stateName(task.status.state)).toBe("completed");
    expect(responses(task)).toEqual(["first answer"]);
    await vi.waitFor(() => expect(h.session.abort).toHaveBeenCalled());
  });
});
