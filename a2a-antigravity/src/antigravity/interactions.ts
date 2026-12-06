/**
 * The bridge's permission requests and questions as core interactions, and core's answers back as bridge answers.
 *
 * - permission: only an explicit `selected` outcome on the `allow` option approves. The SDK takes a boolean, so there is no
 *   "always allow", and a denial carries no feedback to the model.
 * - question: one core question per SDK question (choices plus free text); anything but an answer leaves them skipped.
 */

import { ACTION_RISK } from "@a2a-wrapper/core";
import type {
  CoreInteractionRequest,
  CoreInteractionResult,
  InteractionOption,
  InteractionSubject,
  JsonObject,
  Question,
} from "@a2a-wrapper/core";
import type { BridgeAnswer, BridgeRunEvent } from "./bridge-protocol.js";
import { sanitizeData } from "./event-mapper.js";

export type BridgeAsk = Extract<BridgeRunEvent, { kind: "permission_request" | "question_request" }>;

const ALLOW_ONCE: InteractionOption = { id: "allow", label: "Allow", kind: "allow_once", scope: "call" };
const REJECT_ONCE: InteractionOption = { id: "reject", label: "Deny", kind: "reject_once" };

/** What the bridge is told when nothing was approved or answered. */
export const denial = (): BridgeAnswer => ({ approved: false });

const TOOL_ACTIONS: Record<string, readonly [action: string, risk: string]> = {
  view_file: ["read", ACTION_RISK.read],
  list_directory: ["read", ACTION_RISK.read],
  search_directory: ["read", ACTION_RISK.read],
  find_file: ["read", ACTION_RISK.read],
  run_command: ["execute", ACTION_RISK.execute],
  run_workflow: ["execute", ACTION_RISK.execute],
  create_file: ["edit", ACTION_RISK.edit],
  edit_file: ["edit", ACTION_RISK.edit],
  invoke_subagent: ["subagent", ACTION_RISK.subagent],
  schedule: ["schedule", ACTION_RISK.schedule],
  search_web: ["fetch", ACTION_RISK.fetch],
  read_url_content: ["fetch", ACTION_RISK.fetch],
};

/** Argument names the harness uses for a command, and for the paths and URLs a call touches. */
const COMMAND_KEYS = ["command_line", "CommandLine", "command"];
const RESOURCE_KEYS = ["path", "file_path", "directory_path", "TargetFile", "output_path", "script_path", "ScriptPath", "url", "Url", "AbsolutePath", "DirectoryPath", "SearchPath", "SearchDirectory"];

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

const MAX_DESCRIPTION = 4000;

/** The arguments as text; a cut one says so, so that nobody approves believing they saw all of it. */
function describe(args: Record<string, unknown>): string {
  const text = JSON.stringify(args);
  if (text.length <= MAX_DESCRIPTION) return text;
  return `${text.slice(0, MAX_DESCRIPTION)} [truncated: ${text.length - MAX_DESCRIPTION} more characters not shown]`;
}

function permissionInteraction(event: Extract<BridgeAsk, { kind: "permission_request" }>): CoreInteractionRequest {
  const args = (sanitizeData(event.args ?? {}) ?? {}) as Record<string, unknown>;
  // `server/tool` is also how a policy rule names an MCP tool.
  const tool = event.server ? `${event.server}/${event.tool}` : event.tool;
  const [action, risk] = event.server ? (["mcp", ACTION_RISK.mcp] as const) : (TOOL_ACTIONS[event.tool] ?? [undefined, "medium"]);
  const command = COMMAND_KEYS.map((k) => str(args[k])).find((v) => v !== undefined);
  const resources = [...new Set(RESOURCE_KEYS.map((k) => str(args[k])).filter((r): r is string => r !== undefined))];
  const subject: InteractionSubject = {
    tool,
    ...(action ? { action } : {}),
    ...(event.server ? { mcpServer: event.server, mcpTool: event.tool } : {}),
    ...(command ? { command } : {}),
    ...(resources.length > 0 ? { resources } : {}),
    risk,
    detail: { args: args as JsonObject },
  };
  return {
    kind: "permission",
    title: `Use ${tool}`,
    // The approver sees the arguments: what is written, or what the tool is called with.
    description: describe(args),
    subject,
    options: [ALLOW_ONCE, REJECT_ONCE],
  };
}

/** A request of the bridge as the interaction core presents. */
export function toInteraction(event: BridgeAsk): CoreInteractionRequest {
  if (event.kind === "permission_request") return permissionInteraction(event);
  const questions: Question[] = event.questions.map((q, i) => ({
    id: `q${i}`,
    prompt: q.question,
    ...(q.options.length > 0 ? { options: q.options.map((o) => ({ id: o.id, label: o.text })) } : {}),
    ...(q.multi ? { multi: true } : {}),
    allowFreeform: true,
  }));
  return {
    kind: "question",
    title: questions.length === 1 ? questions[0]!.prompt : "Antigravity has some questions",
    questions: questions as unknown as readonly [Question, ...Question[]],
  };
}

/** Core's result as the bridge's answer. */
export function toAnswer(event: BridgeAsk, result: CoreInteractionResult): BridgeAnswer {
  if (event.kind === "permission_request") {
    return { approved: result.outcome === "selected" && result.optionId === ALLOW_ONCE.id };
  }
  if (result.outcome !== "answered") return denial();
  return {
    answers: event.questions.map((_, i) => {
      const a = result.answers[`q${i}`];
      const text = a?.freeText ?? a?.text;
      return {
        ...(a?.optionIds?.length ? { optionIds: [...a.optionIds] } : {}),
        ...(text ? { text } : {}),
      };
    }),
  };
}
