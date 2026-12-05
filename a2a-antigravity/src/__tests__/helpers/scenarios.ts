/**
 * Scripted bridge runs for the golden-parity test: each scenario is the sequence of events the Python bridge sends for one
 * `run` (what `bridge.py` emits over the JSONL protocol) plus how the run ends. The same scenarios were recorded through the
 * OLD `AntigravityExecutor` (see `golden/README.md`) and are replayed through `AntigravityProvider`.
 *
 * Only the bridge is faked: everything else (event mapping, artifacts, usage, the A2A handler) is real.
 */

import { tmpdir } from "node:os";
import type { BridgeRunEvent, BridgeUsage } from "../../antigravity/bridge-protocol.js";

export interface Scenario {
  name: string;
  /** The events of the run, in order (a terminal `completed`, `canceled` or `failed` ends it). */
  events: BridgeRunEvent[];
  /** `bridge.run` itself rejects with this message (the bridge process died, a request timed out). */
  throws?: string;
  /** The run never ends by itself: it ends when the bridge is told to cancel it (a prompt timeout test). */
  hang?: boolean;
  features?: Record<string, boolean>;
  promptTimeoutMs?: number;
  events_config?: { enabled: boolean; transport: string };
  model?: string;
}

export const TASK = "task-placeholder";
const usage = (extra: BridgeUsage = {}): BridgeUsage => ({
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 40,
  cacheWriteTokens: 0,
  reasoningTokens: 5,
  totalTokens: 125,
  durationMs: 12,
  ...extra,
});
const text = (t: string): BridgeRunEvent => ({ kind: "text_delta", taskId: TASK, text: t });
const completed = (extra: Partial<Extract<BridgeRunEvent, { kind: "completed" }>> = {}): BridgeRunEvent => ({ kind: "completed", taskId: TASK, ...extra });
const usageEvent = (u: BridgeUsage = usage()): BridgeRunEvent => ({ kind: "usage", taskId: TASK, usage: u });

export const SCENARIOS: Scenario[] = [
  { name: "plain-answer", events: [text("Hello there"), usageEvent(), completed({ text: "Hello there", usage: usage() })] },
  {
    name: "streamed-chunks",
    features: { streamArtifactChunks: true },
    events: [text("Hel"), text("lo wor"), text("ld"), usageEvent(), completed({ text: "Hello world", usage: usage() })],
  },
  {
    name: "chunks-on-but-text-only-in-terminal",
    features: { streamArtifactChunks: true },
    events: [completed({ text: "only at the end" })],
  },
  { name: "text-only-in-terminal", events: [completed({ text: "only at the end" })] },
  { name: "empty-answer", events: [completed({ text: "" })] },
  {
    name: "structured-output-only",
    events: [
      { kind: "structured_output", taskId: TASK, output: { answer: 42, items: ["a", "b"] } },
      completed({ text: "", structuredOutput: { answer: 42, items: ["a", "b"] } }),
    ],
  },
  {
    name: "structured-output-with-text",
    events: [
      text("see data"),
      { kind: "structured_output", taskId: TASK, output: { ok: true } },
      completed({ text: "see data", structuredOutput: { ok: true } }),
    ],
  },
  {
    name: "trace-events",
    events: [
      { kind: "thought_delta", taskId: TASK, text: "thinking about it" },
      { kind: "tool_call_start", taskId: TASK, toolName: "view_file", toolId: "t1", args: { path: "a.txt" } },
      { kind: "tool_call_start", taskId: TASK, toolName: "view_file", toolId: "t1", args: { path: "a.txt" } }, // duplicate id: dropped
      { kind: "tool_call_start", taskId: TASK, toolName: "run_command", args: { command_line: "ls", api_key: "sk-123", nested: { Token: "t", ok: 1 } } },
      { kind: "tool_call_start", taskId: TASK, toolName: "run_command", args: { command_line: "ls", api_key: "sk-123", nested: { Token: "t", ok: 1 } } }, // same name+args: dropped
      text("done with tools"),
      usageEvent(),
      completed({ text: "done with tools", usage: usage() }),
    ],
  },
  {
    name: "trace-features-off",
    features: { emitReasoning: false, emitToolEvents: false },
    events: [
      { kind: "thought_delta", taskId: TASK, text: "thinking" },
      { kind: "tool_call_start", taskId: TASK, toolName: "view_file", toolId: "t1", args: {} },
      text("quiet"),
      completed({ text: "quiet" }),
    ],
  },
  { name: "no-usage", events: [text("no usage reported"), completed({ text: "no usage reported" })] },
  { name: "usage-only-in-terminal", events: [text("late usage"), completed({ text: "late usage", usage: usage({ model: "gemini-x" }) })] },
  { name: "track-usage-off", features: { trackUsage: false }, events: [text("untracked"), usageEvent(), completed({ text: "untracked", usage: usage() })] },
  { name: "model-from-config", model: "gemini-3-pro", events: [text("m"), usageEvent(usage({ model: null })), completed({ text: "m" })] },
  {
    name: "bridge-failed-event",
    events: [{ kind: "failed", taskId: TASK, code: "AUTH_ERROR", message: "API key not valid. token=abc123 and password: hunter2" }],
  },
  { name: "failed-after-partial-text", events: [text("partial"), { kind: "failed", taskId: TASK, code: "RUNTIMEERROR", message: "boom" }] },
  { name: "bridge-dies", events: [text("partial")], throws: "Antigravity bridge exited (1, null) secret=s3" },
  { name: "bridge-canceled-by-itself", events: [text("partial"), { kind: "canceled", taskId: TASK, message: "Canceled" }] },
  { name: "events-disabled", events_config: { enabled: false, transport: "a2a" }, events: [text("silent"), completed({ text: "silent" })] },
  { name: "prompt-timeout", hang: true, promptTimeoutMs: 40, events: [text("slow")] },
];

/** A run of a scenario: calls `onEvent` for each event and settles with the terminal one, as the bridge client does. */
export async function playScenario(
  s: Scenario,
  taskId: string,
  onEvent: (event: BridgeRunEvent) => void,
  waitForCancel: Promise<void>,
): Promise<BridgeRunEvent> {
  const withTask = (e: BridgeRunEvent): BridgeRunEvent => ("taskId" in e ? { ...e, taskId } : e);
  for (const e of s.events) {
    if (e.kind === "completed" || e.kind === "canceled" || e.kind === "failed") {
      onEvent(withTask(e));
      return withTask(e);
    }
    onEvent(withTask(e));
  }
  if (s.throws) throw new Error(s.throws);
  if (s.hang) {
    await waitForCancel;
    const canceled: BridgeRunEvent = { kind: "canceled", taskId, message: "Canceled" };
    onEvent(canceled);
    return canceled;
  }
  throw new Error("scenario has no terminal event");
}

/** A full resolved config for a scenario (what `resolveConfig` would produce, trimmed to what the code reads). */
export function configFor(s: Pick<Scenario, "features" | "events_config" | "promptTimeoutMs" | "model">, extra: Record<string, unknown> = {}): any {
  return {
    agentCard: { name: "Test Agent", description: "test" },
    server: { port: 3000, hostname: "0.0.0.0", advertiseHost: "localhost", advertiseProtocol: "http" },
    antigravity: { provider: { authMode: "sdkDefault" }, pythonPath: "python3", workingDirectory: tmpdir(), ...(s.model ? { model: s.model } : {}) },
    session: { reuseByContext: true, ttl: 3_600_000, cleanupInterval: 0 },
    features: { streamArtifactChunks: false, emitReasoning: true, emitToolEvents: true, trackUsage: true, ...(s.features ?? {}) },
    timeouts: { prompt: s.promptTimeoutMs ?? 600_000, bridgeStartup: 30_000 },
    logging: { level: "error" },
    mcp: {},
    events: s.events_config ?? { enabled: true, transport: "a2a" },
    ...extra,
  };
}
