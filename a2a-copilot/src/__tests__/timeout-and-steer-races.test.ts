/**
 * Races around the end of a turn (found in review of the prompt-timeout change):
 *
 * 1. the `session.idle {aborted: true}` that ends a timed-out, aborted run can arrive after the next message on the context
 *    was sent. It belongs to the old run and must not complete the new turn;
 * 2. a steered message Copilot still holds when the prompt times out must not start: no part of a timed-out task ends
 *    `completed`;
 * 3. a steer whose turn ends (normally or by timeout) while it waits for Copilot's delivery echo is not answered `queued`
 *    with a handle nobody settles: it is refused (`rejected`), and the task reaches a final state;
 * 4. non-streaming: only the prompt timer is a prompt timeout (an error that mentions "timeout" is not), and the timer is
 *    paused while a person decides a permission.
 */
import { describe, it, expect, vi } from "vitest";
import { createProviderTestServer, summarizeEvent, summarizeTask, deliveryResultFromMetadata, stateName } from "@a2a-wrapper/core";
import { CopilotProvider } from "../copilot/provider.js";
import { interactionPolicyOf } from "../server/index.js";
import { makeConfig } from "./helpers/config.js";
import { ManualClient, ManualSession } from "./helpers/manual-session.js";

const statuses = (events: any[]) => events.map(summarizeEvent).filter((e) => e.k === "status") as Array<Record<string, any>>;

function setup(copilot: Record<string, unknown>, timeouts: Record<string, number>, extra: Record<string, unknown> = {}) {
  const session = new ManualSession();
  const client = new ManualClient([session]);
  const cfg = makeConfig({ ...copilot, timeouts: { prompt: timeouts.prompt }, ...extra }) as any;
  if (timeouts.steerAck !== undefined) cfg.timeouts.steerAck = timeouts.steerAck;
  const provider = new CopilotProvider(cfg, { clientFactory: () => client as never });
  return { session, server: createProviderTestServer(provider) };
}

const settled = (p: Promise<unknown>, ms = 4000) =>
  Promise.race([p.then(() => "done" as const), new Promise<"hung">((res) => setTimeout(() => res("hung"), ms))]);

describe("a late aborted idle after a prompt timeout", () => {
  it("does not complete the next message on the context", async () => {
    const { session, server } = setup({ streaming: true }, { prompt: 400 });
    const first = await server.startStream({ text: "one", contextId: "ctx-s" }).done;
    expect(statuses(first.events).at(-1)!.state).toBe("failed");

    const second = server.startStream({ text: "two", contextId: "ctx-s" });
    await vi.waitFor(() => expect(session.send).toHaveBeenCalledTimes(2));
    // Only now does the Copilot runtime deliver the idle that ends the aborted first run.
    session.emit("session.idle", { aborted: true });
    await new Promise((r) => setTimeout(r, 20));
    session.emit("assistant.message_delta", { deltaContent: "real answer" });
    session.emit("session.idle", {});
    const { events } = await second.done;
    expect(statuses(events).at(-1)!.state).toBe("completed");
    const all = JSON.stringify(events.map(summarizeEvent));
    expect(all).toContain("real answer");
    expect(all).not.toContain("No text response was returned.");
  });
});

describe("a prompt timeout while Copilot holds a steered message", () => {
  it("fails the task; the held message does not start and nothing ends completed", { timeout: 20000 }, async () => {
    const { session, server } = setup({ streaming: true }, { prompt: 600, steerAck: 100 });
    const live = server.startStream({ text: "first", contextId: "ctx" });
    await vi.waitFor(() => expect(session.send).toHaveBeenCalledTimes(1));
    const taskId = (live.events[0] as any).payload.value.id as string;
    let heldId: string | undefined;
    session.send.mockImplementation(async (p: any) => {
      if (p.mode === "immediate") heldId = p.clientTurnId;
      return "m";
    });
    const steer = await server.stream({ text: "also", contextId: "ctx", taskId, delivery: "steer" });
    expect(deliveryResultFromMetadata(steer.events[0].payload.value.metadata)).toMatchObject({ state: "queued" });
    session.emit("assistant.message_delta", { deltaContent: "partial" });

    const order: string[] = [];
    session.rpc.queue.clear.mockImplementation(async () => {
      order.push("clear");
    });
    // A Copilot that starts the queued message as soon as the running one is aborted.
    session.abort.mockImplementation(async () => {
      order.push("abort");
      session.emit("user.message", { clientTurnId: heldId, delivery: "queued" });
      await new Promise((r) => setTimeout(r, 5));
    });

    expect(await settled(live.done)).toBe("done");
    const states = statuses(live.events).map((s) => s.state);
    expect(states).not.toContain("completed");
    expect(states.at(-1)).toBe("failed");
    const task = await server.getTask(taskId);
    expect(stateName(task.status.state)).toBe("failed");
    // the partial text is not published as a finished answer
    expect(summarizeTask(task).artifacts.filter((a: any) => a.name === "response")).toEqual([]);
    // The native queue is emptied before the abort, so Copilot has nothing to start; a message that starts anyway is aborted too.
    expect(order[0]).toBe("clear");
    expect(order.filter((o) => o === "abort").length).toBeGreaterThanOrEqual(2);
  });
});

describe("a steer whose turn ends while it waits for the delivery echo", () => {
  it("turn goes idle: the steer is not left queued on a finished turn and the task ends", { timeout: 15000 }, async () => {
    const { session, server } = setup({ streaming: true }, { prompt: 60000, steerAck: 1000 });
    const live = server.startStream({ text: "first", contextId: "ctx" });
    await vi.waitFor(() => expect(session.send).toHaveBeenCalledTimes(1));
    const taskId = (live.events[0] as any).payload.value.id as string;
    setTimeout(() => session.emit("session.idle"), 200);
    const started = Date.now();
    const steer = await server.stream({ text: "also", contextId: "ctx", taskId, delivery: "steer" });
    // answered when the turn ended, not after the whole ack window
    expect(Date.now() - started).toBeLessThan(900);
    const result = deliveryResultFromMetadata(steer.events[0].payload.value.metadata) as Record<string, unknown> | undefined;
    // refused, and taken back from Copilot's queue: the client knows the message was not delivered and can send it again
    expect(result).toMatchObject({ state: "rejected" });
    expect(session.rpc.queue.clear).toHaveBeenCalled();
    expect(await settled(live.done)).toBe("done");
    expect(stateName((await server.getTask(taskId)).status.state)).toBe("completed");
  });

  it("prompt times out: the task fails and does not stay working", { timeout: 15000 }, async () => {
    const { session, server } = setup({ streaming: true }, { prompt: 200, steerAck: 1000 });
    const live = server.startStream({ text: "first", contextId: "ctx" });
    await vi.waitFor(() => expect(session.send).toHaveBeenCalledTimes(1));
    const taskId = (live.events[0] as any).payload.value.id as string;
    await server.stream({ text: "also", contextId: "ctx", taskId, delivery: "steer" });
    expect(await settled(live.done)).toBe("done");
    expect(stateName((await server.getTask(taskId)).status.state)).toBe("failed");
  });
});

describe("non-streaming", () => {
  it("an error that mentions a timeout is that error, not the prompt timeout, and nothing is aborted", async () => {
    const { session, server } = setup({ streaming: false }, { prompt: 60000 });
    session.sendAndWait.mockRejectedValue(new Error("MCP server 'files': connect timeout after 30s"));
    const { events } = await server.stream({ text: "hi" });
    const last = events.at(-1);
    expect(last.payload.value.metadata.code).toBe("backend");
    expect(summarizeEvent(last)).toMatchObject({ text: "Error: MCP server 'files': connect timeout after 30s" });
    expect(session.abort).not.toHaveBeenCalled();
  });

  it("the SDK is not given the prompt limit as its own wait (the wrapper's timer is the only prompt timeout)", async () => {
    const { session, server } = setup({ streaming: false }, { prompt: 60000 });
    session.sendAndWait.mockResolvedValue({ data: { content: "ok" } });
    await server.stream({ text: "hi" });
    expect(session.sendAndWait.mock.calls[0][1]).toBeGreaterThan(60000 * 100);
  });
});

describe("non-streaming: the prompt timer is paused while a person decides", () => {
  it("a permission that waits longer than timeouts.prompt does not time the turn out", { timeout: 15000 }, async () => {
    const session = new ManualSession();
    const client = new ManualClient([session]);
    const config = { streaming: false, timeouts: { prompt: 150 }, interactions: { mode: "ask", timeoutMs: 60_000 } };
    const provider = new CopilotProvider(makeConfig(config), { clientFactory: () => client as never });
    const server = createProviderTestServer(provider, { registry: { interactionPolicy: interactionPolicyOf(makeConfig(config)) } });
    let answer!: (v: unknown) => void;
    session.sendAndWait.mockImplementation(() => new Promise((resolve) => (answer = resolve)));

    const live = server.startStream({ text: "do it", contextId: "ctx" });
    await vi.waitFor(() => expect(session.sendAndWait).toHaveBeenCalledTimes(1));
    const options = client.createOptions[0] as any;
    const shell = { kind: "shell", intention: "Create perm.txt", fullCommandText: "echo hi > perm.txt", hasWriteFileRedirection: true };
    const decision = options.permissions.onRequest(shell, { sessionId: "sess-1" });
    decision.catch(() => {});

    // three times the prompt limit passes while the request waits for an answer
    await new Promise((r) => setTimeout(r, 450));
    expect(session.abort).not.toHaveBeenCalled();
    const states = () => live.events.map(summarizeEvent).filter((e: any) => e.k === "status").map((e: any) => e.state);
    expect(states()).not.toContain("failed");
    expect(states()).toContain("input-required");
  });
});
