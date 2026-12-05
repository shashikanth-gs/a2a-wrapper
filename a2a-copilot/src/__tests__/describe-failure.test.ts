/**
 * Only the SDK's own "no permission handler" start-up error reads as the missing-token hint. Any other error that
 * happens to contain the word "permission" (a file the agent may not read, a denied tool) keeps its own text: it was
 * reported as "GITHUB_TOKEN not set", which sent people to fix a token that was fine.
 */
import { describe, it, expect } from "vitest";
import { describeFailure } from "../copilot/turn.js";

const TOKEN_HINT = "GITHUB_TOKEN not set. Run `gh auth login` or set GITHUB_TOKEN env var.";

describe("describeFailure", () => {
  it.each([
    "EACCES: permission denied, open '/workspace/secret.txt'",
    "Permission denied by user for tool shell",
    "MCP server 'files' failed: insufficient permissions",
  ])("%s keeps its own text and is a backend error", (text) => {
    expect(describeFailure(new Error(text), undefined)).toEqual({ message: `Error: ${text}`, code: "backend" });
  });

  it.each(["onPermissionRequest handler is required", "A handler is required to create a session"])(
    "%s still reads as the missing-token hint",
    (text) => {
      expect(describeFailure(new Error(text), undefined)).toEqual({ message: TOKEN_HINT, code: "auth" });
    },
  );

  it("a connection error with cliUrl still names the server", () => {
    expect(describeFailure(new Error("connect ECONNREFUSED 127.0.0.1:4321"), "localhost:4321").code).toBe("unavailable");
  });
});
