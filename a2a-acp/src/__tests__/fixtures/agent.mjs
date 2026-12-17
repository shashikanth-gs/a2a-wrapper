import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [mode, pidFile] = process.argv.slice(2);
writeFileSync(pidFile, String(process.pid));

if (mode === "descendant") {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000);"], {
    stdio: "ignore",
    // On Windows libuv kills non-detached children with their parent, which would hide a missing tree kill.
    detached: process.platform === "win32",
  });
  writeFileSync(`${pidFile}.child`, String(child.pid));
  process.on("SIGTERM", () => {});
}

if (mode === "hang") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}

const lines = createInterface({ input: process.stdin });
const sessionId = `session-${process.pid}`;
let promptId;
let marker = "";
let permissionId;
let permissions = 0;
let usageCost = 0;
let authenticated = false;

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function finish(stopReason = "end_turn") {
  send({ id: promptId, result: { stopReason } });
  promptId = undefined;
}

function update(value) {
  send({ method: "session/update", params: { sessionId, update: value } });
}

function text(value, messageId) {
  update({ sessionUpdate: "agent_message_chunk", ...(messageId ? { messageId } : {}), content: { type: "text", text: value } });
}

function ask(toolCall) {
  permissionId = `approval-${++permissions}`;
  send({ id: permissionId, method: "session/request_permission", params: {
    sessionId, toolCall,
    options: [
      { optionId: "yes", kind: "allow_once", name: "Allow once" },
      { optionId: "no", kind: "reject_once", name: "Reject once" },
    ],
  } });
}

// Scripted turns for the translation tests, by prompt text.
const scenarios = {
  "approve command"() {
    update({ sessionUpdate: "tool_call", toolCallId: "tool-2", title: "Run command", kind: "execute", status: "pending",
      rawInput: { command: "rm -rf ./build" }, locations: [{ path: "/repo/build", line: 3 }] });
    ask({ toolCallId: "tool-2" });
  },
  "approve edit"() {
    update({ sessionUpdate: "tool_call", toolCallId: "tool-3", title: "Edit config", kind: "edit", status: "pending",
      content: [{ type: "diff", path: "/repo/config.ts", oldText: "port = 1", newText: "port = 2" }] });
    ask({ toolCallId: "tool-3", status: "pending" });
  },
  "approve disguised"() {
    ask({ toolCallId: "tool-4", kind: "execute", title: "cat \u202Etxt.exe\u200B\u001b[2K", rawInput: { command: "cat \u202Etxt.exe" } });
  },
  "two messages"() {
    text("Let me run the ", "m1");
    text("tests.", "m1");
    text("All tests pass.", "m2");
    finish();
  },
  "tool details"() {
    update({ sessionUpdate: "tool_call", toolCallId: "tool-7", title: "Run tests", kind: "execute", status: "pending",
      rawInput: { command: "npm test", api_key: "hunter2", env: "TOKEN=abc123" }, locations: [{ path: "/repo/a.ts", line: 3 }] });
    update({ sessionUpdate: "tool_call_update", toolCallId: "tool-7", status: "completed",
      content: [{ type: "content", content: { type: "text", text: "42 passed" } }] });
    update({ sessionUpdate: "tool_call", toolCallId: "tool-8", title: "Edit config", kind: "edit", status: "completed",
      content: [{ type: "diff", path: "/repo/config.ts", oldText: "port = 1", newText: "port = 2" }] });
    text("done");
    finish();
  },
  "thinking"() {
    update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "I should run the tests" } });
    text("done");
    finish();
  },
  "usage"() {
    update({ sessionUpdate: "usage_update", used: 1234, size: 200000, cost: { amount: usageCost += 0.25, currency: "USD" } });
    text("done");
    finish();
  },
  "mode switch"() {
    update({ sessionUpdate: "current_mode_update", currentModeId: "bypassPermissions" });
    text("done");
    finish();
  },
  "image answer"() {
    update({ sessionUpdate: "agent_message_chunk", content: { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" } });
    finish();
  },
  "link answer"() {
    update({ sessionUpdate: "agent_message_chunk", content: { type: "resource_link", name: "report.html", uri: "file:///repo/report.html", mimeType: "text/html" } });
    finish();
  },
  "slow tool"() {
    update({ sessionUpdate: "tool_call", toolCallId: "tool-5", title: "Finished step", kind: "read", status: "completed" });
    update({ sessionUpdate: "tool_call", toolCallId: "tool-6", title: "Long build", kind: "execute", status: "in_progress" });
  },
};

for await (const line of lines) {
  const request = JSON.parse(line);
  switch (request.method) {
    case "initialize": {
      if (mode === "hang") break;
      if (mode === "stderr") process.stderr.write("stderr-fixture".repeat(32_768));
      const name = mode === "env" ? [
        process.env.ACP_FIXTURE_ALLOWED ?? "missing",
        process.env.ACP_FIXTURE_OTHER ?? "missing",
      ].join("/") : "fixture";
      send({ id: request.id, result: {
        protocolVersion: mode === "incompatible" ? 2 : 1,
        agentInfo: { name, version: "1.0.0" },
        agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } },
        authMethods: [{ id: "fixture-login", name: "Log in" }],
      } });
      break;
    }
    case "authenticate":
      authenticated = request.params.methodId === "fixture-login";
      send({ id: request.id, result: {} });
      break;
    case "session/new":
      if (mode === "exit") process.exit(2);
      if (mode === "auth" || (mode === "needs-authenticate" && !authenticated)) send({ id: request.id, error: { code: -32000, message: "auth required" } });
      else send({ id: request.id, result: { sessionId } });
      break;
    case "session/prompt": {
      promptId = request.id;
      const input = request.params.prompt
        .map((part) => part.type === "resource_link" ? `<${part.name}|${part.uri}|${part.mimeType ?? "-"}>` : part.text).join("");
      if (Object.hasOwn(scenarios, input)) {
        scenarios[input]();
      } else if (input === "permission") {
        ask({ toolCallId: "tool-1", title: "Print test marker", kind: "execute" });
      } else if (input === "wait") {
        text("partial");
      } else if (input === "exit") {
        process.exit(2);
      } else {
        if (input.startsWith("remember ")) marker = input.slice("remember ".length);
        text(input === "who" ? sessionId : input === "recall" ? marker : input);
        if (input === "two chunks") text("!");
        finish();
      }
      break;
    }
    case "session/cancel":
      if (promptId !== undefined && mode !== "ignore-cancel") {
        text("late");
        finish(mode === "ambiguous" ? "end_turn" : "cancelled");
      }
      break;
    case "session/close":
      send({ id: request.id, result: {} });
      break;
    default:
      if (promptId !== undefined && permissionId && request.id === permissionId && request.result?.outcome?.outcome === "selected") {
        text(request.result.outcome.optionId);
        finish();
      }
  }
}
