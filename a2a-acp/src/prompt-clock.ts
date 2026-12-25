import { PromptTimeoutError } from "@a2a-wrapper/core";

/**
 * The prompt limit of one turn. It does not run while a person is deciding on a permission request, and starts again
 * in full once the last request is answered, like the prompt timer of the native wrappers: waiting for a person is not
 * the agent being slow. Core expires an unanswered request on its own.
 */
export class PromptClock {
  private timer?: NodeJS.Timeout;
  private paused = 0;
  private expire?: (error: PromptTimeoutError) => void;

  constructor(private readonly timeoutMs: number) {}

  /** Settle with `work`, or reject with `PromptTimeoutError` once the clock has run for the full limit. */
  async race<T>(work: Promise<T>): Promise<T> {
    const expired = new Promise<never>((_, reject) => { this.expire = reject; });
    this.start();
    try {
      return await Promise.race([work, expired]);
    } finally {
      clearTimeout(this.timer);
      this.expire = undefined;
    }
  }

  async whilePaused<T>(wait: () => Promise<T>): Promise<T> {
    this.paused++;
    clearTimeout(this.timer);
    try {
      return await wait();
    } finally {
      if (--this.paused === 0) this.start();
    }
  }

  private start(): void {
    const expire = this.expire;
    if (!expire || this.paused > 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => expire(new PromptTimeoutError(this.timeoutMs)), this.timeoutMs);
  }
}
