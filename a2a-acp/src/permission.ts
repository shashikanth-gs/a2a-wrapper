import type { RequestPermissionRequest, RequestPermissionResponse } from "@agentclientprotocol/sdk";
import { ACTION_RISK, type CoreInteractionRequest, type InteractionOption, type InteractionSubject } from "@a2a-wrapper/core";
import { capped, visible } from "./display.js";
import { mergeToolCall, type ToolCallState, type TurnOutput } from "./translation.js";

const permissionKinds = new Set(["allow_once", "allow_always", "reject_once", "reject_always"]);
const cancelled: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
const MAX_SHOWN = 20_000;

function commandOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const command = (input as { command?: unknown }).command;
  if (typeof command === "string" && command) return command;
  if (Array.isArray(command) && command.length && command.every((part) => typeof part === "string")) return command.join(" ");
  return undefined;
}

function describe(call: ToolCallState, command: string | undefined): string | undefined {
  const sections: string[] = [];
  for (const item of call.content ?? []) {
    if (item.type === "diff") {
      const lines = (prefix: string, text: string) => text.split("\n").map((line) => `${prefix} ${line}`);
      sections.push([item.path, ...(item.oldText ? lines("-", item.oldText) : []), ...lines("+", item.newText)].join("\n"));
    } else if (item.type === "content" && item.content.type === "text") {
      sections.push(item.content.text);
    }
  }
  // A command is shown on its own line by core. Any other input is all the approver has to go by.
  if (call.input !== undefined && !(command && Object.keys(call.input as object).length === 1)) {
    sections.push(`Input: ${JSON.stringify(call.input, null, 2)}`);
  }
  return sections.length ? visible(capped(sections.join("\n\n"), MAX_SHOWN)) : undefined;
}

/**
 * What a person is asked. ACP lets a permission request carry nothing but the id of a tool call the agent announced
 * earlier, so the request is merged over what is known about that call.
 */
export function permissionRequest(
  call: ToolCallState,
  options: readonly [InteractionOption, ...InteractionOption[]],
): CoreInteractionRequest {
  const command = commandOf(call.input);
  const risk = call.kind ? (ACTION_RISK as Record<string, "low" | "medium" | "high">)[call.kind] : undefined;
  const subject: InteractionSubject = {
    ...(call.title ? { tool: visible(call.title) } : {}),
    ...(call.kind ? { action: call.kind } : {}),
    ...(command ? { command: visible(command) } : {}),
    ...(call.locations?.length
      ? { resources: call.locations.map((at) => visible(at.line == null ? at.path : `${at.path}:${at.line}`)) }
      : {}),
    ...(risk ? { risk } : {}),
  };
  const description = describe(call, command);
  return {
    kind: "permission",
    title: call.title ? visible(call.title) : "ACP tool permission",
    ...(description ? { description } : {}),
    subject,
    options,
  };
}

export async function answerPermission(
  turn: TurnOutput,
  request: RequestPermissionRequest,
  requestSignal: AbortSignal,
): Promise<RequestPermissionResponse> {
  const signal = AbortSignal.any([requestSignal, turn.run.signal, turn.permissionStop.signal]);
  if (signal.aborted) return cancelled;
  const options: InteractionOption[] = request.options.flatMap((option) =>
    permissionKinds.has(option.kind) ? [{ id: option.optionId, label: visible(option.name), kind: option.kind }] : [],
  );
  const [first, ...rest] = options;
  if (!first || new Set(options.map((option) => option.id)).size !== options.length) return cancelled;
  const call = mergeToolCall(turn.tools.get(request.toolCall.toolCallId), request.toolCall);
  const reply = await turn.clock.whilePaused(() => turn.run.ask(permissionRequest(call, [first, ...rest]), { signal }));
  if (signal.aborted || reply.outcome !== "selected" || !options.some((option) => option.id === reply.optionId)) {
    return cancelled;
  }
  return { outcome: { outcome: "selected", optionId: reply.optionId } };
}
