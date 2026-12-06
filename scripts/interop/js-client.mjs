#!/usr/bin/env node
/**
 * Interoperability check with the official A2A JavaScript SDK client (@a2a-js/sdk, ClientFactory).
 *
 *   node scripts/interop/js-client.mjs http://127.0.0.1:3101
 *
 * Against one running wrapper it creates a client for every combination of transport (JSON-RPC, REST)
 * and protocol version (1.0, 0.3), and with each one sends a blocking message and a streamed message.
 * Every call must end in a completed task whose answer contains the expected text.
 *
 * Run through examples/mock-ollama/smoke.mjs (see scripts/interop/README.md), which starts the wrapper.
 */
import { randomUUID } from "node:crypto";
import { Role, TaskState } from "@a2a-js/sdk";
import { ClientFactory, JsonRpcTransportFactory, RestTransportFactory, DefaultAgentCardResolver } from "@a2a-js/sdk/client";

const baseUrl = process.argv[2]?.replace(/\/+$/, "");
const expected = process.env.INTEROP_EXPECT || "pong-from-mock-ollama";
if (!baseUrl) {
  console.error("usage: js-client.mjs <base-url>");
  process.exit(64);
}

/** The text of every text part, leaving out the user's own message (it is echoed in task.history). */
function texts(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => texts(n, out));
  else if (node && typeof node === "object") {
    if (node.role === Role.ROLE_USER) return out;
    if (node.$case === "text" && typeof node.value === "string") out.push(node.value);
    for (const value of Object.values(node)) texts(value, out);
  }
  return out;
}

function isCompleted(state) {
  return state === TaskState.TASK_STATE_COMPLETED;
}

function userMessage() {
  return {
    messageId: randomUUID(),
    contextId: randomUUID(),
    role: Role.ROLE_USER,
    parts: [{ content: { $case: "text", value: "Reply with exactly: pong" } }],
  };
}

function assert(condition, message, detail) {
  if (!condition) {
    const err = new Error(message);
    err.detail = detail;
    throw err;
  }
}

async function run(binding, version) {
  const legacyCompat = { enabled: true };
  // Record what goes over the wire, to show which protocol version and transport each client really used.
  const wire = new Set();
  const fetchImpl = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    let rpc = "";
    try {
      rpc = JSON.parse(init?.body ?? "{}").method ?? "";
    } catch {
      /* not JSON */
    }
    wire.add(`${init?.method ?? "GET"} ${url.pathname}${rpc ? ` ${rpc}` : ""}`);
    return fetch(input, init);
  };
  const factory = new ClientFactory({
    transports: [
      new JsonRpcTransportFactory({ legacyCompat, fetchImpl }),
      new RestTransportFactory({ legacyCompat, fetchImpl }),
    ],
    cardResolver: new DefaultAgentCardResolver({ legacyCompat }),
  });
  // The card lists every interface the server has. Keep the one under test so the factory cannot pick another.
  const card = await new DefaultAgentCardResolver({ legacyCompat }).resolve(baseUrl);
  const chosen = card.supportedInterfaces.filter((i) => i.protocolBinding === binding && i.protocolVersion === version);
  assert(chosen.length > 0, `the agent card lists no ${binding} ${version} interface`, card.supportedInterfaces);
  const client = await factory.createFromAgentCard({ ...card, supportedInterfaces: chosen });

  const result = await client.sendMessage({ message: userMessage(), configuration: { returnImmediately: false } });
  assert(isCompleted(result?.status?.state), `sendMessage: task state is ${result?.status?.state}`, result);
  assert(texts(result).join("\n").includes(expected), `sendMessage: answer does not contain "${expected}"`, result);

  const events = [];
  for await (const event of client.sendMessageStream({ message: userMessage() })) events.push(event);
  const states = events.map((e) => e?.payload?.value?.status?.state).filter((s) => s !== undefined);
  assert(isCompleted(states.at(-1)), `sendMessageStream: last state is ${states.at(-1)}`, events);
  assert(texts(events).join("\n").includes(expected), `sendMessageStream: no event contains "${expected}"`, events);
  return { events: events.length, wire: [...wire] };
}

let failed = false;
for (const binding of ["JSONRPC", "HTTP+JSON"]) {
  for (const version of ["1.0", "0.3"]) {
    const label = `@a2a-js/sdk  ${binding.padEnd(9)}  A2A ${version}`;
    try {
      const { events, wire } = await run(binding, version);
      console.log(`  PASS  ${label}  sendMessage + sendMessageStream (${events} events)  wire: ${wire.join(", ")}`);
    } catch (err) {
      failed = true;
      console.error(`  FAIL  ${label}  ${err.message}`);
      if (err.detail !== undefined) console.error(JSON.stringify(err.detail, null, 2).slice(0, 3000));
      else console.error(err);
    }
  }
}
process.exit(failed ? 1 : 0);
