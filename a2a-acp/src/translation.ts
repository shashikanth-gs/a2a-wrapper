import type { RequestPermissionRequest, RequestPermissionResponse, SessionUpdate } from "@agentclientprotocol/sdk";
import type { CoreEvent, CoreTaskRun, InteractionOption, ResponseStream } from "@a2a-wrapper/core";
import type { PromptClock } from "./prompt-clock.js";

type Tool = Extract<CoreEvent, { type: "tool" }>;
export interface TurnOutput {
  readonly run: CoreTaskRun;
  readonly response: ResponseStream;
  readonly tools: Map<string, Tool>;
  readonly permissionStop: AbortController;
  readonly clock: PromptClock;
  streamed: boolean;
}

const toolStates = { pending: "started", in_progress: "running", completed: "completed", failed: "failed" } as const;

export function publishUpdate(turn: TurnOutput, update: SessionUpdate): void {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      if (update.content.type === "text" && update.content.text) {
        turn.streamed = true;
        turn.response.delta(update.content.text);
      }
      break;
    case "tool_call":
    case "tool_call_update": {
      const previous = turn.tools.get(update.toolCallId);
      const event: Tool = {
        type: "tool",
        id: update.toolCallId,
        name: update.title ?? previous?.name ?? "ACP tool",
        kind: update.kind ?? previous?.kind,
        state: update.status ? toolStates[update.status] : previous?.state ?? "started",
      };
      turn.tools.set(event.id, event);
      turn.run.event(event);
      break;
    }
    case "plan":
      turn.run.event({ type: "plan", entries: update.entries.map((entry) => ({ text: entry.content, status: entry.status })) });
      break;
  }
}

const permissionKinds = new Set(["allow_once", "allow_always", "reject_once", "reject_always"]);
const cancelled: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

export async function answerPermission(
  turn: TurnOutput,
  request: RequestPermissionRequest,
  requestSignal: AbortSignal,
): Promise<RequestPermissionResponse> {
  const signal = AbortSignal.any([requestSignal, turn.run.signal, turn.permissionStop.signal]);
  if (signal.aborted) return cancelled;
  const options: InteractionOption[] = request.options.flatMap((option) =>
    permissionKinds.has(option.kind) ? [{ id: option.optionId, label: option.name, kind: option.kind }] : [],
  );
  if (!options.length || new Set(options.map((option) => option.id)).size !== options.length) return cancelled;
  const reply = await turn.clock.whilePaused(() => turn.run.ask({
    kind: "permission",
    title: request.toolCall.title ?? "ACP tool permission",
    subject: { tool: request.toolCall.title ?? undefined, action: request.toolCall.kind ?? undefined },
    options,
  }, { signal }));
  if (signal.aborted || reply.outcome !== "selected" || !options.some((option) => option.id === reply.optionId)) {
    return cancelled;
  }
  return { outcome: { outcome: "selected", optionId: reply.optionId } };
}
