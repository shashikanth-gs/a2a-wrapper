import type { SessionUpdate, ToolCallContent, ToolCallLocation, ToolCallStatus, ToolCallUpdate } from "@agentclientprotocol/sdk";
import type { CoreTaskRun, ResponseStream } from "@a2a-wrapper/core";
import type { PromptClock } from "./prompt-clock.js";

/** What is known about one tool call so far. ACP sends it in pieces. */
export interface ToolCallState {
  readonly id: string;
  title?: string;
  kind?: string;
  status?: ToolCallStatus;
  input?: unknown;
  output?: unknown;
  locations?: readonly ToolCallLocation[];
  content?: readonly ToolCallContent[];
}

export interface TurnOutput {
  readonly run: CoreTaskRun;
  readonly response: ResponseStream;
  readonly tools: Map<string, ToolCallState>;
  readonly permissionStop: AbortController;
  readonly clock: PromptClock;
  streamed: boolean;
  /** `messageId` of the text streamed last, when the agent sends one. */
  messageId?: string;
}

/** `update` over `previous`: a field that is absent or null keeps its earlier value, `content` is replaced as a whole. */
export function mergeToolCall(previous: ToolCallState | undefined, update: ToolCallUpdate): ToolCallState {
  return {
    id: update.toolCallId,
    title: update.title ?? previous?.title,
    kind: update.kind ?? previous?.kind,
    status: update.status ?? previous?.status,
    input: update.rawInput ?? previous?.input,
    output: update.rawOutput ?? previous?.output,
    locations: update.locations ?? previous?.locations,
    content: update.content ?? previous?.content,
  };
}

const toolStates = { pending: "started", in_progress: "running", completed: "completed", failed: "failed" } as const;

function publishText(turn: TurnOutput, text: string, messageId: string | null | undefined): void {
  const newMessage = turn.streamed && messageId != null && turn.messageId !== undefined && messageId !== turn.messageId;
  turn.streamed = true;
  if (messageId != null) turn.messageId = messageId;
  turn.response.delta(newMessage ? `\n\n${text}` : text);
}

export function publishUpdate(turn: TurnOutput, update: SessionUpdate): void {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      if (update.content.type === "text" && update.content.text) publishText(turn, update.content.text, update.messageId);
      break;
    case "tool_call":
    case "tool_call_update": {
      const call = mergeToolCall(turn.tools.get(update.toolCallId), update);
      turn.tools.set(call.id, call);
      turn.run.event({
        type: "tool",
        id: call.id,
        name: call.title ?? "ACP tool",
        kind: call.kind,
        state: toolStates[call.status ?? "pending"],
      });
      break;
    }
    case "plan":
      turn.run.event({ type: "plan", entries: update.entries.map((entry) => ({ text: entry.content, status: entry.status })) });
      break;
  }
}
