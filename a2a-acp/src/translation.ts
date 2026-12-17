/** ACP session updates to core events, artifacts and response text. */
import type {
  ContentBlock, SessionUpdate, ToolCallContent, ToolCallLocation, ToolCallStatus, ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import { turnArtifactId, type CoreFilePart, type CoreTaskRun, type ResponseStream, type ToolLocation } from "@a2a-wrapper/core";
import { redactText, redactValue } from "./display.js";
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
  /** The turn's ordinal within its task, for artifact ids. */
  readonly turn: number;
  readonly response: ResponseStream;
  readonly tools: Map<string, ToolCallState>;
  readonly permissionStop: AbortController;
  readonly clock: PromptClock;
  /** Publish the contents of file edits as `diff` events. Paths are published either way. */
  readonly emitFileContents: boolean;
  streamed: boolean;
  /** `messageId` of the text streamed last, when the agent sends one. */
  messageId?: string;
  attachments: number;
  /** The session's running cost in USD, as the agent last reported it. */
  costUsd?: number;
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

function locationsOf(call: ToolCallState): ToolLocation[] {
  const locations: ToolLocation[] = (call.locations ?? []).map((at) =>
    at.line == null ? { path: at.path } : { path: at.path, line: at.line },
  );
  for (const item of call.content ?? []) {
    if (item.type === "diff" && !locations.some((at) => at.path === item.path)) locations.push({ path: item.path });
  }
  return locations;
}

function outputOf(call: ToolCallState): unknown {
  const text = (call.content ?? []).flatMap((item) =>
    item.type === "content" && item.content.type === "text" ? [item.content.text] : [],
  );
  if (text.length) return redactValue(text.join("\n"));
  // The raw output of an edit usually repeats the file, which only goes out when the operator opted in.
  if (call.output === undefined || call.content?.some((item) => item.type === "diff")) return undefined;
  return redactValue(call.output);
}

function inputOf(call: ToolCallState, emitFileContents: boolean): unknown {
  if (call.input === undefined || (call.kind === "edit" && !emitFileContents)) return undefined;
  return redactValue(call.input);
}

function publishToolCall(turn: TurnOutput, update: ToolCallUpdate): void {
  const call = mergeToolCall(turn.tools.get(update.toolCallId), update);
  turn.tools.set(call.id, call);
  const input = inputOf(call, turn.emitFileContents);
  const output = outputOf(call);
  const locations = locationsOf(call);
  turn.run.event({
    type: "tool",
    id: call.id,
    name: redactText(call.title ?? "ACP tool"),
    kind: call.kind,
    state: toolStates[call.status ?? "pending"],
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(locations.length ? { locations } : {}),
  });
  if (!turn.emitFileContents) return;
  // `content` replaces the earlier content, so only an update that carries it has new diffs.
  for (const item of update.content ?? []) {
    if (item.type !== "diff") continue;
    turn.run.event({
      type: "diff",
      path: item.path,
      ...(item.oldText != null ? { oldText: redactText(item.oldText) } : {}),
      newText: redactText(item.newText),
    });
  }
}

function publishText(turn: TurnOutput, text: string, messageId: string | null | undefined): void {
  if (!text) return;
  const newMessage = turn.streamed && messageId != null && turn.messageId !== undefined && messageId !== turn.messageId;
  turn.streamed = true;
  if (messageId != null) turn.messageId = messageId;
  turn.response.delta(newMessage ? `\n\n${text}` : text);
}

function fileOf(content: ContentBlock): CoreFilePart | undefined {
  const bytes = (data: string) => new Uint8Array(Buffer.from(data, "base64"));
  switch (content.type) {
    case "image":
    case "audio":
      return { kind: "file", mediaType: content.mimeType, bytes: bytes(content.data) };
    case "resource_link":
      return { kind: "file", name: content.name, uri: content.uri, ...(content.mimeType ? { mediaType: content.mimeType } : {}) };
    case "resource": {
      const { resource } = content;
      return {
        kind: "file",
        ...(resource.mimeType ? { mediaType: resource.mimeType } : {}),
        uri: resource.uri,
        bytes: "blob" in resource ? bytes(resource.blob) : new TextEncoder().encode(resource.text),
      };
    }
    default:
      return undefined;
  }
}

function publishMessageContent(turn: TurnOutput, content: ContentBlock, messageId: string | null | undefined): void {
  if (content.type === "text") return publishText(turn, content.text, messageId);
  const file = fileOf(content);
  if (!file) return;
  turn.run.artifact({
    id: turnArtifactId(`attachment-${++turn.attachments}`, turn.run.taskId, turn.turn),
    name: file.name ?? "attachment",
    parts: [file],
    lastChunk: true,
  });
}

export function publishUpdate(turn: TurnOutput, update: SessionUpdate): void {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      publishMessageContent(turn, update.content, update.messageId);
      break;
    case "agent_thought_chunk":
      if (update.content.type === "text" && update.content.text) {
        turn.run.event({ type: "thought", text: update.content.text, ...(update.messageId ? { messageId: update.messageId } : {}) });
      }
      break;
    case "tool_call":
    case "tool_call_update":
      publishToolCall(turn, update);
      break;
    case "plan":
      turn.run.event({
        type: "plan",
        entries: update.entries.map((entry) => ({ text: entry.content, status: entry.status })),
        meta: { priorities: update.entries.map((entry) => entry.priority) },
      });
      break;
    case "usage_update":
      if (update.cost?.currency === "USD") turn.costUsd = update.cost.amount;
      turn.run.event({
        type: "usage",
        usage: { scope: "delta", tokens: {}, contextWindow: { used: update.used, limit: update.size } },
      });
      break;
    case "current_mode_update":
      // A mode can decide whether the agent asks before it acts, so a caller should know.
      turn.run.event({ type: "log", level: "warn", message: `The agent switched to mode "${update.currentModeId}".` });
      break;
  }
}
