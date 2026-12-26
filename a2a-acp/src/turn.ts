/** One prompt against one live ACP session, from dispatch to the task outcome. */
import { methods, RequestError, type ContentBlock, type PromptResponse } from "@agentclientprotocol/sdk";
import {
  createResponseStream, PromptTimeoutError, promptTimeoutFailure, RunObservability, turnArtifactId,
  type AbortOutcome, type CoreError, type CoreRequest, type CoreTaskRun, type CoreUsage, type Meta,
} from "@a2a-wrapper/core";
import { AcpAuthError, AcpConnectionError } from "./connection.js";
import { withInstructions } from "./input.js";
import { PromptClock } from "./prompt-clock.js";
import { DeadlineError, type Session } from "./sessions.js";
import type { TurnOutput } from "./translation.js";

export interface ActiveTurn extends TurnOutput {
  prompt?: Promise<PromptResponse>;
  stop?: Promise<AbortOutcome>;
  readonly pending: Set<Promise<unknown>>;
}

export function createTurn(request: CoreRequest, run: CoreTaskRun, promptTimeoutMs: number, emitFileContents: boolean): ActiveTurn {
  return {
    run,
    turn: request.turn,
    response: createResponseStream(run, { chunks: true, id: turnArtifactId("response", run.taskId, request.turn) }),
    tools: new Map(),
    pending: new Set(),
    permissionStop: new AbortController(),
    clock: new PromptClock(promptTimeoutMs),
    emitFileContents,
    streamed: false,
    attachments: 0,
  };
}

export function finishOutput(turn: ActiveTurn): void {
  if (turn.streamed) {
    turn.response.finish("");
    turn.streamed = false;
  }
}

/** The session's running cost, if the agent reported one, as what this turn spent. */
async function usageOf(turn: ActiveTurn, session: Session, fresh: boolean): Promise<CoreUsage | undefined> {
  if (turn.costUsd === undefined) return undefined;
  return turn.run.reportUsage({ scope: "cumulative", series: session.ref, fresh, tokens: {}, costUsd: turn.costUsd });
}

/** Send the prompt and publish how the agent ended it. Throws what `failureOf` explains. */
export async function runPrompt(
  turn: ActiveTurn,
  session: Session,
  prompt: ContentBlock[],
  context: { fresh: boolean; sessionReset: () => boolean; observability: RunObservability },
): Promise<void> {
  const { run } = turn;
  const { connection, sessionId, instructions } = session;
  if (!connection || !sessionId || connection.signal.aborted) throw new Error("ACP session closed before the prompt.");

  void context.observability.start();
  turn.prompt = connection.agent.request(methods.agent.session.prompt, {
    sessionId, prompt: instructions ? withInstructions(instructions, prompt) : prompt,
  });
  const result = await turn.clock.race(turn.prompt);
  // An agent can leave a canceled or refused prompt out of the conversation, and the instructions with it.
  if (result.stopReason !== "cancelled" && result.stopReason !== "refusal") session.instructions = undefined;
  if (run.signal.aborted) return;

  finishOutput(turn);
  const usage = await usageOf(turn, session, context.fresh);
  const meta = { acpStopReason: result.stopReason };
  const complete = async (extra: Meta) => {
    await context.observability.finish();
    if (run.signal.aborted) return;
    const completed = { ...extra, ...(context.sessionReset() ? { sessionReset: true } : {}) };
    run.complete({ ...(Object.keys(completed).length ? { meta: completed } : {}), ...(usage ? { usage } : {}) });
  };
  const refuse = (kind: "reject" | "fail", error: CoreError) => {
    void context.observability.error(error.message);
    run[kind](error);
  };
  switch (result.stopReason) {
    case "end_turn":
      return complete({});
    case "max_tokens":
    case "max_turn_requests":
      return complete({ ...meta, truncated: true });
    case "refusal":
      return refuse("reject", { code: "forbidden", message: "The ACP agent refused the prompt.", meta });
    default:
      return refuse("fail", { code: "backend", message: "The ACP agent unexpectedly canceled the prompt.", meta });
  }
}

/** The task failure for what went wrong. Messages are fixed or ours: agent-controlled error text is not echoed. */
export function failureOf(error: unknown, turn: ActiveTurn, promptTimeoutMs: number): CoreError {
  if (error instanceof PromptTimeoutError) return promptTimeoutFailure(promptTimeoutMs);
  if (error instanceof DeadlineError) return { code: "timeout", message: "ACP session startup timed out." };
  if (error instanceof AcpAuthError) return { code: "auth", message: error.message };
  if (error instanceof RequestError && error.code === RequestError.authRequired().code) {
    return { code: "auth", message: "The ACP agent requires sign-in. Authenticate with the agent CLI and retry." };
  }
  if (error instanceof AcpConnectionError) return { code: "backend", message: error.message };
  return { code: "backend", message: turn.prompt ? "ACP prompt failed." : "ACP session startup failed." };
}
