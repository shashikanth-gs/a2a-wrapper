/**
 * Private Node ↔ Python bridge protocol.
 *
 * This is not a public API. It intentionally carries neutral Antigravity
 * events instead of A2A/Core types so TypeScript remains the owner of wrapper
 * semantics and Python stays a thin SDK adapter.
 *
 * Version 3 adds the request/response channel of `interactions`: the bridge holds a tool call (`permission_request`) or the
 * model's question (`question_request`) until an `answer` command arrives.
 *
 * Version 2 (version 1 had no way to resume a conversation or to tell Node which SDK conversation a session is):
 * - `open_session` may carry `conversationId`, the SDK conversation to resume, and its ack carries `conversationId`.
 * - `conversation` events announce the SDK conversation id of a turn as soon as the SDK has one.
 * - `session_opened` is gone (its information is in the ack), and `contextId` is no longer sent (a session is a conversation,
 *   not an A2A context: core owns the context to conversation binding).
 */

import type { AntigravityConfig, McpServerConfig } from "../config/types.js";

export const BRIDGE_PROTOCOL_VERSION = 3;

/** What the `workspace` block adds to one SDK session. */
export interface SessionSettings {
  /** Replace the configured values, which they include. */
  antigravity: Pick<AntigravityConfig, "workspaces" | "systemInstructions" | "skillsPaths">;
  /** The folders of the skills the wrapper handed over. While calls are held, reading in them is not asked about. */
  skillRoots: string[];
}

export interface BridgeConfig {
  antigravity: AntigravityConfig;
  /** See {@link SessionSettings.skillRoots}. */
  skillRoots?: string[];
  mcp?: Record<string, McpServerConfig>;
  logLevel?: string;
  /** Present when a person or a rule answers: hold every tool call that could act (`permissions`); `questions` in ask mode. */
  interactions?: {
    permissions: boolean;
    questions: boolean;
    /** The bridge's own backstop: a request unanswered this long is denied. Longer than the interaction timeout. */
    askTimeoutMs?: number;
  };
}

/** The answer to a `permission_request` (`approved`) or a `question_request` (`answers`, one per question; absent: not answered). */
export interface BridgeAnswer {
  approved?: boolean;
  answers?: Array<{ optionIds?: string[]; text?: string }>;
}

export interface BridgeQuestion {
  question: string;
  options: Array<{ id: string; text: string }>;
  multi?: boolean;
}

export type BridgeRequest =
  | {
      protocolVersion: 3;
      id: string;
      command: "initialize";
      config: BridgeConfig;
    }
  | {
      protocolVersion: 3;
      id: string;
      command: "open_session";
      sessionId: string;
      /** The SDK conversation to resume (it must exist in `antigravity.saveDir`); absent: a new conversation. */
      conversationId?: string;
      config: BridgeConfig;
    }
  | {
      protocolVersion: 3;
      id: string;
      command: "run";
      taskId: string;
      sessionId: string;
      prompt: string;
    }
  | {
      protocolVersion: 3;
      id: string;
      command: "cancel";
      taskId: string;
    }
  | ({
      protocolVersion: 3;
      id: string;
      command: "answer";
      taskId: string;
      askId: string;
    } & BridgeAnswer)
  | {
      protocolVersion: 3;
      id: string;
      command: "close_session";
      sessionId: string;
    }
  | {
      protocolVersion: 3;
      id: string;
      command: "shutdown";
    };

export interface BridgeAck {
  kind: "ack";
  requestId: string;
  ok: true;
  /** `open_session`: the conversation id when the SDK already has one (a resumed session reports it after its first message too). */
  conversationId?: string | null;
}

export interface BridgeRequestError {
  kind: "ack";
  requestId: string;
  ok: false;
  code: string;
  message: string;
  details?: unknown;
}

export interface BridgeUsage {
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  reasoningTokens?: number | null;
  totalTokens?: number | null;
  durationMs?: number | null;
}

export type BridgeRunEvent =
  | {
      /** The SDK conversation id of the session, sent once per turn as soon as the SDK has it (before the first output). */
      kind: "conversation";
      taskId: string;
      sessionId?: string;
      conversationId: string;
    }
  | {
      kind: "text_delta";
      taskId: string;
      text: string;
    }
  | {
      kind: "thought_delta";
      taskId: string;
      text: string;
    }
  | {
      kind: "tool_call_start";
      taskId: string;
      toolName: string;
      toolId?: string | null;
      args?: Record<string, unknown>;
    }
  | {
      /** A tool call the SDK holds until it is answered. `server` is set for MCP tools. */
      kind: "permission_request";
      taskId: string;
      askId: string;
      tool: string;
      server?: string | null;
      args?: Record<string, unknown>;
    }
  | {
      kind: "question_request";
      taskId: string;
      askId: string;
      questions: BridgeQuestion[];
    }
  | {
      /** Usage of THIS turn only (the SDK's `ChatResponse.usage_metadata` is the turn's, not a running total). */
      kind: "usage";
      taskId: string;
      usage: BridgeUsage;
    }
  | {
      kind: "structured_output";
      taskId: string;
      output: unknown;
    }
  | {
      kind: "completed";
      taskId: string;
      text?: string;
      usage?: BridgeUsage;
      structuredOutput?: unknown;
    }
  | {
      kind: "canceled";
      taskId: string;
      message?: string;
    }
  | {
      kind: "failed";
      taskId?: string;
      code: string;
      message: string;
      details?: unknown;
    }
  | {
      kind: "log";
      level: "debug" | "info" | "warn" | "error";
      message: string;
      data?: Record<string, unknown>;
    };

export type BridgeMessage = BridgeAck | BridgeRequestError | BridgeRunEvent;

export function parseBridgeMessage(line: string): BridgeMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line) as unknown;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`BRIDGE_PROTOCOL_ERROR: invalid JSONL message: ${msg}`);
  }

  if (!parsed || typeof parsed !== "object" || !("kind" in parsed)) {
    throw new Error("BRIDGE_PROTOCOL_ERROR: message missing kind");
  }
  return parsed as BridgeMessage;
}
