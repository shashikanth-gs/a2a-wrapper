#!/usr/bin/env node
/**
 * A2A client check for one running wrapper.
 *
 * Fetches the agent card and /health, sends one blocking task (message/send) and one streamed
 * task (message/stream), and fails unless both end in state "completed" with the expected text.
 *
 *   node examples/mock-ollama/check-agent.mjs http://127.0.0.1:3101
 *   node examples/mock-ollama/check-agent.mjs http://127.0.0.1:3101 --expect pong-from-mock-ollama
 *   node examples/mock-ollama/check-agent.mjs http://127.0.0.1:3020 --card-only
 *
 * smoke.mjs and docker/smoke.sh both use it. No dependencies: Node 20+ only.
 */

import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export const DEFAULT_REPLY = "pong-from-mock-ollama";

function fail(message, detail) {
  const err = new Error(message);
  if (detail !== undefined) err.detail = detail;
  return err;
}

/** Every text part in a JSON-RPC result or stream event (status message, artifacts, history). */
export function collectText(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out);
  } else if (node && typeof node === "object") {
    if (node.kind === "text" && typeof node.text === "string") out.push(node.text);
    for (const value of Object.values(node)) collectText(value, out);
  }
  return out;
}

function agentText(node) {
  // The request text is echoed in task.history with role "user": leave it out.
  const withoutUser = JSON.parse(
    JSON.stringify(node, (_key, value) =>
      value && typeof value === "object" && value.role === "user" ? undefined : value,
    ),
  );
  return collectText(withoutUser).join("\n");
}

function userMessage(text) {
  return {
    kind: "message",
    messageId: randomUUID(),
    role: "user",
    contextId: randomUUID(),
    parts: [{ kind: "text", text }],
  };
}

async function getJson(url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw fail(`GET ${url} returned HTTP ${res.status}`);
  return res.json();
}

export async function checkCard(baseUrl, { timeoutMs = 15_000 } = {}) {
  const card = await getJson(`${baseUrl}/.well-known/agent-card.json`, timeoutMs);
  if (typeof card.name !== "string" || !card.name) throw fail("agent card has no name", card);
  if (typeof card.url !== "string" || !card.url) throw fail("agent card has no url", card);
  const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!health.ok) throw fail(`GET ${baseUrl}/health returned HTTP ${health.status}`);
  return card;
}

export async function sendBlocking(baseUrl, { expect = DEFAULT_REPLY, timeoutMs = 120_000 } = {}) {
  const res = await fetch(`${baseUrl}/a2a/jsonrpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "message/send",
      params: { message: userMessage("Reply with exactly: pong"), configuration: { blocking: true } },
    }),
  });
  const body = await res.json();
  if (body.error) throw fail("message/send returned a JSON-RPC error", body.error);
  const result = body.result;
  const state = result?.status?.state;
  if (result?.kind !== "task" || state !== "completed") {
    throw fail(`message/send: expected a completed task, got kind=${result?.kind} state=${state}`, result);
  }
  const text = agentText(result);
  if (!text.includes(expect)) throw fail(`message/send: reply does not contain "${expect}"`, result);
  return { taskId: result.id, state, text };
}

export async function sendStreaming(baseUrl, { expect = DEFAULT_REPLY, timeoutMs = 120_000 } = {}) {
  const res = await fetch(`${baseUrl}/a2a/jsonrpc`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "message/stream",
      params: { message: userMessage("Reply with exactly: pong") },
    }),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("text/event-stream")) {
    throw fail(`message/stream: expected an event stream, got HTTP ${res.status} ${type}`, await res.text());
  }

  const events = [];
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
    let end;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      const parsed = JSON.parse(data);
      if (parsed.error) throw fail("message/stream returned a JSON-RPC error", parsed.error);
      events.push(parsed.result);
    }
  }

  const last = [...events].reverse().find((e) => e?.kind === "status-update" && e.final === true);
  if (!last) throw fail("message/stream: the stream ended without a final status-update", events);
  if (last.status?.state !== "completed") {
    throw fail(`message/stream: final state is ${last.status?.state}, expected completed`, events);
  }
  const text = agentText(events);
  if (!text.includes(expect)) throw fail(`message/stream: no event contains "${expect}"`, events);
  return { taskId: last.taskId, state: last.status.state, events: events.length, text };
}

/** Card, health, one blocking task and one streamed task. Throws on the first failure. */
export async function checkAgent(baseUrl, options = {}) {
  const log = options.log ?? console.log;
  const card = await checkCard(baseUrl, options);
  log(`  agent card: "${card.name}" (protocol ${card.protocolVersion ?? "?"}), /health OK`);
  if (options.cardOnly) return { card };
  const blocking = await sendBlocking(baseUrl, options);
  log(`  message/send: task ${blocking.taskId} ${blocking.state}, reply contains "${options.expect ?? DEFAULT_REPLY}"`);
  const streaming = await sendStreaming(baseUrl, options);
  log(
    `  message/stream: task ${streaming.taskId} ${streaming.state} after ${streaming.events} events, reply contains "${options.expect ?? DEFAULT_REPLY}"`,
  );
  return { card, blocking, streaming };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const baseUrl = args.find((a) => !a.startsWith("--"))?.replace(/\/+$/, "");
  const expectAt = args.indexOf("--expect");
  if (!baseUrl) {
    console.error("usage: check-agent.mjs <base-url> [--expect <text>] [--card-only]");
    process.exit(64);
  }
  console.log(`Checking ${baseUrl}`);
  checkAgent(baseUrl, {
    cardOnly: args.includes("--card-only"),
    ...(expectAt !== -1 ? { expect: args[expectAt + 1] } : {}),
  }).then(
    () => console.log("OK"),
    (err) => {
      console.error(`FAILED: ${err.message}`);
      if (err.detail !== undefined) console.error(JSON.stringify(err.detail, null, 2).slice(0, 4000));
      process.exit(1);
    },
  );
}
