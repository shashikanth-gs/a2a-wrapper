import { describe, expect, it } from "vitest";
import { PromptTimeoutError, promptTimeoutFailure } from "../../index.js";

describe("prompt timeout", () => {
  it("is a failure with code timeout and a fixed message", () => {
    expect(promptTimeoutFailure(600_000)).toEqual({ message: "Prompt timed out after 600000ms.", code: "timeout" });
  });

  it("the error carries the same message and the timeout", () => {
    const e = new PromptTimeoutError(250);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe(promptTimeoutFailure(250).message);
    expect(e.timeoutMs).toBe(250);
  });
});
