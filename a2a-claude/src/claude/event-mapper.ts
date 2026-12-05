/**
 * Event Mapper — Claude SDKMessage → A2A Sideband
 *
 * Translates @anthropic-ai/claude-agent-sdk messages into A2A sideband events
 * published via AgentEventEmitter.
 *
 * Sanitization rules (applied to all emitted data):
 * - Redact fields matching SENSITIVE_KEYS
 * - Truncate tool output to MAX_OUTPUT_LENGTH characters
 * - Never emit file contents (only path + operation kind)
 * - Never emit raw environment variable values
 */

import type { AgentEventEmitter } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import type { BackgroundTaskInfo } from "./background-tasks.js";
import type { SDKMessageLike } from "./client-factory.js";
import type { RateLimitVerdict } from "./rate-limit-tracker.js";
import { logger } from "../utils/logger.js";

const log = logger.child("event-mapper");

const MAX_OUTPUT_LENGTH = 10_000;
const MAX_COMMAND_LENGTH = 500;

const SENSITIVE_KEYS = new Set([
  "token", "access_token", "authorization", "api_key", "apikey",
  "password", "secret", "credential", "private_key", "client_secret",
]);

const FILE_TOOLS: Record<string, string> = {
  Edit: "edit",
  Write: "write",
  NotebookEdit: "edit",
};

// ─── Sanitization Helpers ─────────────────────────────────────────────────────

function redactSecrets(text: string): string {
  // Negative lookbehind (rather than \b) so compound, underscore-joined names like
  // DB_PASSWORD or API_KEY still match — "_" is a \w char and would otherwise block \b.
  return text.replace(
    /(?<![A-Za-z0-9])(api_?key|access_?token|private_?key|client_?secret|token|key|password|secret|credential|authorization)s?\s*[:=]\s*(?:Bearer\s+|Basic\s+)?\S+/gi,
    "$1=<redacted>",
  );
}

export function sanitizeMessage(msg: unknown): string {
  if (typeof msg !== "string") return "An error occurred.";
  return redactSecrets(msg).substring(0, 2000);
}

function sanitizeData(data: unknown): unknown {
  if (data === null || data === undefined) return data;
  if (typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map(sanitizeData);
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? "<redacted>" : sanitizeData(val);
  }
  return out;
}

function truncateOutput(output: unknown): string {
  const raw =
    typeof output === "string"
      ? output
      : output === undefined || output === null
        ? ""
        : JSON.stringify(sanitizeData(output));
  const text = redactSecrets(raw);
  if (text.length > MAX_OUTPUT_LENGTH) {
    return text.substring(0, MAX_OUTPUT_LENGTH) + `\n... [truncated, ${text.length} total chars]`;
  }
  return text;
}

// ─── EventMapper ─────────────────────────────────────────────────────────────

/**
 * An API failure (bad key, forbidden, overloaded) arrives as a result with `subtype: "success"` and `is_error: true`, its `result`
 * being the CLI's error text. Returns a fixed message and code for it (the text is not echoed), or `undefined` for any other result.
 */
export function apiError(msg: SDKMessageLike): { message: string; code: "auth" | "backend" } | undefined {
  if (msg.type !== "result" || msg.subtype !== "success" || msg.is_error !== true) return undefined;
  const status = typeof msg.api_error_status === "number" ? msg.api_error_status : undefined;
  if (status === 401 || status === 403) {
    return { message: `Claude authentication failed (HTTP ${status}). Check the API key or login.`, code: "auth" };
  }
  return { message: status ? `Claude API error (HTTP ${status}).` : "Claude API error.", code: "backend" };
}

export class EventMapper {
  private readonly emitter: AgentEventEmitter;
  private readonly config: Required<AgentConfig>;

  /**
   * A background-task wake re-emits `system/init` for the same session, so
   * without this an A2A Task that spans several SDK turns would emit
   * `agent_started` once per turn. Both bookends are per-A2A-Task, and this
   * mapper is constructed per `execute()` call, so instance state is the
   * right scope.
   */
  private sawInit = false;
  private emittedFinished = false;

  constructor(emitter: AgentEventEmitter, config: Required<AgentConfig>) {
    this.emitter = emitter;
    this.config = config;
  }

  handleMessage(msg: SDKMessageLike): void {
    try {
      switch (msg.type) {
        case "system":
          this.handleSystem(msg);
          break;
        case "assistant":
          if (msg.parent_tool_use_id == null) this.handleAssistant(msg);
          break;
        case "user":
          if (msg.parent_tool_use_id == null) this.handleUser(msg);
          break;
        // Secondary entry point only. The executor routes non-result messages
        // here and calls `handleResult` directly for results, because only it
        // knows whether the A2A Task is being held open. This case therefore
        // hardcodes `{ held: false }` and would emit the `agent_finished`
        // bookend on an intermediate round — do not re-route the executor's
        // results through `handleMessage`, or hold suppression is silently
        // lost. Kept because other callers (and tests) hand whole message
        // streams to `handleMessage`.
        case "result":
          this.handleResult(msg, { held: false });
          break;
        case "stream_event":
          break; // consumed by the executor for artifact deltas
        default:
          log.debug("Unhandled SDK message type", { type: msg.type });
      }
    } catch (err) {
      log.warn("EventMapper.handleMessage error", { error: (err as Error).message, type: msg.type });
    }
  }

  /**
   * Emit a rate-limit sideband event. Called by the executor with the tracker's
   * verdict rather than re-parsing the message, so detection rules live in
   * exactly one place.
   */
  handleRateLimit(verdict: RateLimitVerdict): void {
    if (verdict.kind === "none") return;
    if (!this.config.features.emitRateLimitEvents) return;

    const { snapshot } = verdict;
    const action =
      verdict.kind === "rejected" ? "ended_turn"
        : snapshot.source === "api_retry" ? "retrying"
          : "warning";

    this.emitter.emit("rate_limit", {
      backend: "claude",
      status: snapshot.status,
      action,
      ...(snapshot.rateLimitType !== undefined ? { rateLimitType: snapshot.rateLimitType } : {}),
      ...(snapshot.resetsAt !== undefined ? { resetsAt: snapshot.resetsAt } : {}),
      ...(snapshot.utilization !== undefined ? { utilization: snapshot.utilization } : {}),
      // Retry counters make a retry storm legible: how many attempts remain and
      // how long each backoff is burning out of the prompt window.
      ...(snapshot.retry !== undefined ? { retry: snapshot.retry } : {}),
    });
  }

  /**
   * Emit the live background-task set. Called by the executor only when
   * membership actually changed, so this is a transition, not a heartbeat.
   */
  handleBackgroundTasks(tasks: BackgroundTaskInfo[]): void {
    if (!this.config.features.emitBackgroundTaskEvents) return;
    this.emitter.emit("background_tasks", {
      backend: "claude",
      count: tasks.length,
      tasks,
    });
  }

  private handleSystem(msg: SDKMessageLike): void {
    if (msg.subtype === "init") {
      if (this.sawInit) return;
      this.sawInit = true;
      this.emitter.emit("agent_started", {
        backend: "claude",
        model: typeof msg.model === "string" ? msg.model : "",
      });
    } else if (msg.subtype === "permission_denied") {
      this.emitter.emit("decision", {
        backend: "claude",
        kind: "permission_denied",
        tool: typeof msg.tool_name === "string" ? msg.tool_name : "<tool>",
        message: sanitizeMessage(msg.message),
      });
    }
  }

  private handleAssistant(msg: SDKMessageLike): void {
    const features = this.config.features;
    const inner = msg.message as Record<string, unknown> | undefined;
    const content = inner?.content;
    if (!Array.isArray(content)) return;

    for (const rawBlock of content) {
      const block = rawBlock as Record<string, unknown>;

      if (block.type === "thinking") {
        if (features.emitThinkingEvents && typeof block.thinking === "string" && block.thinking) {
          this.emitter.emit("thinking", { content: redactSecrets(block.thinking).substring(0, 2000) });
        }
        continue;
      }

      if (block.type !== "tool_use") continue;
      const name = typeof block.name === "string" ? block.name : "";
      const input = (block.input ?? {}) as Record<string, unknown>;
      const itemId = typeof block.id === "string" ? block.id : "";

      // File changes and todos are decisions, not tool_call events.
      if (name in FILE_TOOLS) {
        if (features.emitFileChangeEvents) {
          const path = typeof input.file_path === "string"
            ? input.file_path
            : typeof input.notebook_path === "string" ? input.notebook_path : "<unknown>";
          this.emitter.emit("decision", {
            backend: "claude",
            kind: "file_change",
            changes: [{ path, kind: FILE_TOOLS[name] }],
          });
        }
        continue;
      }

      if (name === "TodoWrite") {
        if (features.emitTodoEvents) {
          const todos = Array.isArray(input.todos) ? (input.todos as Array<Record<string, unknown>>) : [];
          this.emitter.emit("decision", {
            backend: "claude",
            kind: "todo_list",
            items: todos.map((t) => ({
              text: typeof t.content === "string" ? t.content : String(t.content ?? ""),
              completed: t.status === "completed",
            })),
          });
        }
        continue;
      }

      if (!features.emitToolEvents) continue;

      if (name === "Bash") {
        this.emitter.emit("tool_call_start", {
          backend: "claude",
          toolKind: "shell",
          command: typeof input.command === "string" ? redactSecrets(input.command).substring(0, MAX_COMMAND_LENGTH) : "<command>",
          itemId,
        });
      } else if (name.startsWith("mcp__")) {
        const rest = name.slice("mcp__".length);
        const sep = rest.indexOf("__");
        const server = sep >= 0 ? rest.slice(0, sep) : rest;
        const tool = sep >= 0 ? rest.slice(sep + 2) : "";
        const isDelegation = server === "a2a-subagents";
        this.emitter.emit("tool_call_start", {
          backend: "claude",
          toolKind: isDelegation ? "a2a_subagent" : "mcp",
          server,
          tool,
          itemId,
          ...(isDelegation ? { delegation: true } : {}),
        });
      } else {
        this.emitter.emit("tool_call_start", {
          backend: "claude",
          toolKind: "builtin",
          tool: name,
          itemId,
        });
      }
    }
  }

  private handleUser(msg: SDKMessageLike): void {
    if (!this.config.features.emitToolEvents) return;
    const inner = msg.message as Record<string, unknown> | undefined;
    const content = inner?.content;
    if (!Array.isArray(content)) return;

    for (const rawBlock of content) {
      const block = rawBlock as Record<string, unknown>;
      if (block.type !== "tool_result") continue;
      this.emitter.emit("tool_call_end", {
        backend: "claude",
        itemId: typeof block.tool_use_id === "string" ? block.tool_use_id : "",
        output: truncateOutput(block.content),
        status: block.is_error === true ? "error" : "completed",
      });
    }
  }

  /**
   * @param opts.held - True when the executor is keeping the A2A Task open
   *   because background work is still in flight. `agent_finished` is a
   *   per-A2A-Task bookend, not a per-SDK-turn one, so it is suppressed until
   *   the turn that actually ends the Task.
   */
  handleResult(msg: SDKMessageLike, opts: { held: boolean } = { held: false }): void {
    const failure = apiError(msg);
    if (failure) {
      this.emitter.emit("agent_error", { backend: "claude", message: failure.message });
      return;
    }
    if (msg.subtype === "success") {
      if (opts.held || this.emittedFinished) return;
      this.emittedFinished = true;
      this.emitter.emit("agent_finished", {
        backend: "claude",
        usage: sanitizeData(msg.usage) ?? null,
        totalCostUsd: typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : null,
        numTurns: typeof msg.num_turns === "number" ? msg.num_turns : null,
      });
      return;
    }

    const reasons: Record<string, string> = {
      error_max_turns: "Turn limit reached (max_turns).",
      error_max_budget_usd: "Budget limit reached (max_budget_usd).",
      error_during_execution: "Error during execution.",
      error_max_structured_output_retries: "Structured output retries exhausted.",
    };
    const errs = Array.isArray(msg.errors) ? (msg.errors as unknown[]).map((e) => sanitizeMessage(String(e))) : [];
    this.emitter.emit("agent_error", {
      backend: "claude",
      message: reasons[String(msg.subtype)] ?? `Execution failed (${String(msg.subtype)}).`,
      ...(errs.length > 0 ? { errors: errs } : {}),
    });
  }

  /**
   * Close the `agent_finished` bookend on a path that completes the A2A Task
   * without an unheld result to carry it.
   *
   * The executor's post-loop fallback is the case: the SDK iterator ended
   * while the Task was still held, so the last result was already consumed
   * with `{ held: true }` and its bookend suppressed. That round is the one
   * that completes the Task, so the bookend belongs to it — otherwise the
   * trace stream shows `agent_started` with nothing closing it and a consumer
   * pairing bookends leaks a span.
   *
   * Pass the last result seen so its usage figures survive; pass `null` when
   * the iterator ended before any result arrived. Idempotent: shares the
   * `emittedFinished` latch with {@link handleResult}, so a Task whose
   * bookend already went out emits nothing here.
   */
  emitFinishedBookend(lastResult: SDKMessageLike | null): void {
    if (this.emittedFinished) return;
    if (lastResult && lastResult.subtype === "success") {
      this.handleResult(lastResult, { held: false });
      return;
    }
    this.emittedFinished = true;
    this.emitter.emit("agent_finished", {
      backend: "claude",
      usage: null,
      totalCostUsd: null,
      numTurns: null,
    });
  }
}
