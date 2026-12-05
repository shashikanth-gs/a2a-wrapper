/**
 * The prompt timeout: one turn took longer than the wrapper's `timeouts.prompt`.
 *
 * Every provider reports it the same way: the task fails with code `timeout` and this message, and the provider stops the
 * backend turn. A turn that timed out must not end `completed` with whatever text had arrived: a caller that only reads the
 * task state could not tell it from an answer.
 */

import type { CoreError } from "../model/run.js";

/** Thrown inside a provider's turn when its prompt timer fires, so one place turns it into the failure. */
export class PromptTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(promptTimeoutMessage(timeoutMs));
    this.name = "PromptTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

function promptTimeoutMessage(timeoutMs: number): string {
  return `Prompt timed out after ${timeoutMs}ms.`;
}

/** The failure a provider passes to `run.fail` when the prompt timeout elapsed. */
export function promptTimeoutFailure(timeoutMs: number): CoreError {
  return { message: promptTimeoutMessage(timeoutMs), code: "timeout" };
}
