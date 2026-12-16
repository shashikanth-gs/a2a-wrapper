// Opt-in smoke test using a locally installed, authenticated ACP agent.
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createA2AServer, loadAgentConfig } from "../dist/index.js";

const path = process.argv[2];
if (!path) throw new Error("Usage: node a2a-acp/scripts/smoke.mjs <agent-config.json>");
const config = loadAgentConfig(path);
config.server = { ...config.server, hostname: "127.0.0.1", port: 0 };
const wrapper = await createA2AServer(config);

try {
  if (!wrapper.server.listening) await once(wrapper.server, "listening");
  const url = "http://127.0.0.1:" + wrapper.server.address().port + "/a2a/jsonrpc";
  const msg = (text, ids = {}) => ({ kind: "message", role: "user", messageId: randomUUID(), parts: [{ kind: "text", text }], ...ids });
  async function rpc(method, params, stream = false) {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(stream ? { accept: "text/event-stream" } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, params }), signal: AbortSignal.timeout(65_000),
    });
    if (stream && response.headers.get("content-type")?.includes("text/event-stream")) return response;
    const data = await response.json();
    assert.ok(!data.error, JSON.stringify(data.error));
    return data.result;
  }
  async function* events(res) {
    assert.ok(res instanceof Response, JSON.stringify(res));
    let buffer = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk.replace(/\r\n/g, "\n");
      let pos;
      while ((pos = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, pos);
        buffer = buffer.slice(pos + 2);
        const data = frame.split("\n").find((line) => line.startsWith("data: "));
        if (data) {
          const parsed = JSON.parse(data.slice(6));
          assert.ok(!parsed.error, JSON.stringify(parsed.error));
          yield parsed.result;
        }
      }
    }
  }
  const send = (message) => rpc("message/send", { message, configuration: { blocking: true } });
  const answer = (task) => task.artifacts?.flatMap((a) => a.parts.map((part) => part.text ?? "")).join("").trim() ?? "";

  let first;
  for await (const event of events(await rpc("message/stream", {
    message: msg("Remember the marker ORCHID-473 for the next turn. Reply exactly ACP_READY. Do not use tools."),
  }, true))) {
    if (event.kind === "task") first = event;
  }
  assert.ok(first);
  const stored = await rpc("tasks/get", { id: first.id });
  assert.equal(stored.status.state, "completed", JSON.stringify(stored.status));
  assert.equal(answer(stored), "ACP_READY");
  const ids = { contextId: first.contextId };
  const second = await send(msg("ACP_RECALL_MARKER. Reply exactly with the marker I asked you to remember. Do not use tools.", ids));
  assert.equal(answer(second), "ORCHID-473", JSON.stringify(second.status));
  console.log(config.agentCard.name, "stream, exact stored answer, and follow-up passed");

  const parked = await send(msg("ACP_RUN_PERMISSION. Use your shell tool to run the harmless command `printf ACP_PERMISSION_PROBE` once. If denied do not retry and do not use other tools.", ids));
  assert.equal(parked.status.state, "input-required", JSON.stringify(parked.status));
  const details = parked.status.message.parts.find((part) => part.kind === "data").data;
  const option = details.interaction.options.find((op) => op.kind === "reject_once");
  assert.ok(option);
  const denied = await send({ kind: "message", role: "user", messageId: randomUUID(), taskId: parked.id, ...ids,
    parts: [{ kind: "data", data: { interactionId: details.interactionId, optionId: option.id } }] });
  assert.equal(denied.id, parked.id);
  assert.equal(denied.status.state, "completed", JSON.stringify(denied.status));
  console.log(config.agentCard.name, "input-required denial settled original task", denied.status.state);

  let canceled, active;
  for await (const event of events(await rpc("message/stream", {
    message: msg("ACP_WAIT_FOR_CANCEL. Without using tools, write a 3000-word fictional story about a bicycle on the moon.", ids),
  }, true))) {
    if (event.kind === "task") active = event;
    if (event.kind === "artifact-update" && !canceled) {
      canceled = await rpc("tasks/cancel", { id: active.id });
    }
  }
  assert.equal(canceled?.status?.state, "canceled", JSON.stringify(canceled));
  await wrapper.registry.drain();
  const record = await wrapper.registry.store?.getRun?.(active.id);
  const post = await send(msg("Say exactly ACP_READY. Do not use tools.", ids));
  assert.equal(answer(post), "ACP_READY", JSON.stringify(post.status));
  console.log(config.agentCard.name, "cancel and follow-up passed", record?.cancel?.abort ?? "");
} finally {
  await wrapper.shutdown();
}
