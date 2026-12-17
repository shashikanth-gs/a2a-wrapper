/**
 * A complete ACP agent in one file, for the demo next to it. No model, no account, no dependencies.
 *
 * It does what a coding agent does with a risky step: announces a tool call, asks the client for permission, and acts
 * only if the answer is yes. Here the step is writing hello.txt into its workspace.
 */
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const sessionId = `demo-${process.pid}`;
let workspace = process.cwd();
let promptId;

const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const update = (value) => send({ method: "session/update", params: { sessionId, update: value } });
const say = (text, messageId) => update({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } });
const finish = (stopReason) => {
  send({ id: promptId, result: { stopReason } });
  promptId = undefined;
};

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  switch (message.method) {
    case "initialize":
      send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
      break;
    case "session/new":
      workspace = message.params.cwd;
      send({ id: message.id, result: { sessionId } });
      break;
    case "session/prompt":
      promptId = message.id;
      say("I can do that. I need to create a file first.", "plan");
      update({
        sessionUpdate: "tool_call",
        toolCallId: "write-hello",
        title: "Create hello.txt",
        kind: "edit",
        status: "pending",
        locations: [{ path: `${workspace}/hello.txt` }],
        content: [{ type: "diff", path: `${workspace}/hello.txt`, newText: "Hello from an ACP agent, approved over A2A." }],
      });
      // Only the id of the tool call is needed here. a2a-acp shows the client what was announced under it.
      send({
        id: "ask-1",
        method: "session/request_permission",
        params: {
          sessionId,
          toolCall: { toolCallId: "write-hello" },
          options: [
            { optionId: "allow", kind: "allow_once", name: "Allow" },
            { optionId: "reject", kind: "reject_once", name: "Reject" },
          ],
        },
      });
      break;
    case "session/cancel":
      if (promptId !== undefined) finish("cancelled");
      break;
    default:
      if (message.id !== "ask-1" || promptId === undefined) break;
      if (message.result?.outcome?.optionId === "allow") {
        writeFileSync(`${workspace}/hello.txt`, "Hello from an ACP agent, approved over A2A.\n");
        update({ sessionUpdate: "tool_call_update", toolCallId: "write-hello", status: "completed" });
        say("Done. hello.txt is in the workspace.", "result");
      } else {
        update({ sessionUpdate: "tool_call_update", toolCallId: "write-hello", status: "failed" });
        say("Understood. I did not create the file.", "result");
      }
      finish("end_turn");
  }
}
