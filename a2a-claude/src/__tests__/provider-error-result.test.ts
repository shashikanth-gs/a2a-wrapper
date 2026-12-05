/**
 * The SDK reports an API failure (bad key, forbidden, overloaded) as a result with `subtype: "success"` and `is_error: true`.
 * The task must fail, not complete with the error text as its answer. Shapes below were captured from the real CLI.
 */
import { describe, it, expect } from "vitest";
import { summarizeEvent } from "@a2a-wrapper/core";
import { artifacts, serve, states, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
const init = { type: "system", subtype: "init", session_id: "s", model: "m" };
const TEXT = "Invalid API key · Fix external API key";
const turn = (status: number | undefined) => ({
  messages: [
    init,
    { type: "assistant", error: "authentication_failed", message: { model: "<synthetic>", content: [{ type: "text", text: TEXT }] } },
    {
      type: "result", subtype: "success", is_error: true, api_error_status: status, result: TEXT,
      total_cost_usd: 0, usage: {}, num_turns: 1, session_id: "s",
    },
  ] as never,
});

async function run(status: number | undefined) {
  const { server } = serve(ctx.config, [turn(status)]);
  const { events } = await server.startStream({ text: "hi" }).done;
  const summary = events.map(summarizeEvent);
  const failed = summary.find((e) => e.k === "status" && e.state === "failed") as { text?: string } | undefined;
  // the machine-readable code is in the failed status metadata (the summary keeps only its keys)
  const raw = events.map((e: any) => e.payload?.value ?? e.data).find((v: any) => v?.metadata?.code !== undefined) as any;
  return { summary, failed, code: raw?.metadata?.code as string | undefined };
}

describe("a success result flagged is_error", () => {
  it.each([401, 403])("fails the task with an authentication error for HTTP %i", async (status) => {
    const { summary, failed, code } = await run(status);

    expect(states(summary)).not.toContain("completed");
    expect(failed?.text).toBe(`Claude authentication failed (HTTP ${status}). Check the API key or login.`);
    expect(code).toBe("auth");
    // the backend's text is never published as an answer
    expect(artifacts(summary).filter((a) => a.name === "response")).toEqual([]);
    expect(JSON.stringify(summary)).not.toContain("agent_finished");
  });

  it("fails the task for any other API error", async () => {
    const { failed, code } = await run(529);
    expect(failed?.text).toBe("Claude API error (HTTP 529).");
    expect(code).toBe("backend");
  });

  it("fails the task when no status is given", async () => {
    const { failed } = await run(undefined);
    expect(failed?.text).toBe("Claude API error.");
  });
});
