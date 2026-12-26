/**
 * An ACP agent that writes down what it is given, for the tests of the `workspace` block. Used by workspace.test.ts and by
 * scripts/check-workspace/acp.test.mjs.
 *
 *   node recording-agent.mjs <record file> [--system-prompt] [--commands=a,b] [--later=c] [--when-told]
 *
 * Each line of the record file is `{ method, params, skills }` of a session/new or session/prompt, with the skill folders
 * in the workspace at that moment. `--system-prompt` offers the ACP capability of that name. `--commands` are the slash
 * commands it publishes when a session opens, `--later` the ones it adds during the first prompt. With `--when-told` it
 * publishes `--commands` only when a file `<record file>.publish` appears.
 *
 * Prompts that contain "refuse" end with a refusal, and "wait" ends only when it is canceled.
 */
import { appendFileSync, existsSync, readdirSync } from "node:fs";
import { createInterface } from "node:readline";

const [file, ...flags] = process.argv.slice(2);
const list = (flag) => flags.find((value) => value.startsWith(`--${flag}=`))?.split("=")[1].split(",").filter(Boolean);
const commands = list("commands");
const later = list("later");
const sessionId = `recording-${process.pid}`;
let waiting;

const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const update = (value) => send({ method: "session/update", params: { sessionId, update: value } });
const publish = (names) => update({ sessionUpdate: "available_commands_update", availableCommands: names.map((name) => ({ name, description: "x" })) });
const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

function skillsIn(folder) {
  try {
    return readdirSync(folder).sort();
  } catch {
    return [];
  }
}
const record = ({ method, params }) => appendFileSync(file, JSON.stringify({ method, params, skills: skillsIn(".agents/skills") }) + "\n");

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  switch (request.method) {
    case "initialize":
      send({ id: request.id, result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {}, ...(flags.includes("--system-prompt") ? { systemPrompt: {} } : {}) } },
      } });
      break;
    case "session/new":
      record(request);
      // Before the answer, as some agents do: the client does not know the id of the session yet.
      if (commands && !flags.includes("--when-told")) publish(commands);
      else if (commands) {
        const timer = setInterval(() => {
          if (!existsSync(`${file}.publish`)) return;
          clearInterval(timer);
          publish(commands);
        }, 10).unref();
      }
      send({ id: request.id, result: { sessionId } });
      break;
    case "session/prompt": {
      record(request);
      const text = request.params.prompt.map((part) => part.text ?? "").join("");
      if (later) publish([...(commands ?? []), ...later]);
      if (text.includes("wait")) {
        say("partial");
        waiting = request.id;
        break;
      }
      say("done");
      send({ id: request.id, result: { stopReason: text.includes("refuse") ? "refusal" : "end_turn" } });
      break;
    }
    case "session/cancel":
      if (waiting !== undefined) send({ id: waiting, result: { stopReason: "cancelled" } });
      waiting = undefined;
      break;
    case "session/close":
      send({ id: request.id, result: {} });
  }
}
