/**
 * Tests for four things the config or the HTTP surface promised and the code did not do:
 *  1. `codex.developerInstructions` was never passed to Codex.
 *  2. `POST /context/build` answered "Context file built successfully" without writing the file.
 *  3. The JSON schema allowed values the server rejects at startup (`approvalPolicy: "on-request"`, MCP `type: "sse"`).
 *  4. `agent_finished` carried only Codex's running total of the thread, not what the task spent.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCodexSdkConfig, type CodexClientLike, type CodexThreadLike, type ThreadOptionsLike } from "../codex/client-factory.js";
import { CodexProvider } from "../codex/provider.js";
import { T1, serve, streamText, turn, useWorkspace } from "./helpers/harness.js";

const ctx = useWorkspace();
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("codex.developerInstructions", () => {
  it("is passed to Codex as the developer_instructions config override", () => {
    ctx.config.codex.developerInstructions = "Operate only within the workspace.";
    expect(buildCodexSdkConfig(ctx.config)).toMatchObject({ developer_instructions: "Operate only within the workspace." });
  });

  it("is left out when unset or blank (Codex rejects a blank value)", () => {
    expect(buildCodexSdkConfig(ctx.config)).not.toHaveProperty("developer_instructions");
    ctx.config.codex.developerInstructions = "   ";
    expect(buildCodexSdkConfig(ctx.config)).not.toHaveProperty("developer_instructions");
  });

  it("an explicit configOverrides.developer_instructions wins", () => {
    ctx.config.codex.developerInstructions = "from the dedicated key";
    ctx.config.codex.configOverrides = { developer_instructions: "from configOverrides" };
    expect(buildCodexSdkConfig(ctx.config)).toMatchObject({ developer_instructions: "from configOverrides" });
  });
});

/** A client whose `run` answers with fixed text, for `buildContext`. `runs` counts the (paid) turns. */
function contextClient(finalResponse: string): { client: CodexClientLike; opened: Array<ThreadOptionsLike | undefined>; runs: { count: number } } {
  const opened: Array<ThreadOptionsLike | undefined> = [];
  const runs = { count: 0 };
  const thread: CodexThreadLike = {
    id: null,
    async runStreamed() { throw new Error("not used"); },
    async run() { runs.count++; return { finalResponse, items: [], usage: null }; },
  };
  return { opened, runs, client: { startThread: (o) => { opened.push(o); return thread; }, resumeThread: () => thread } };
}

describe("buildContext", () => {
  it("writes Codex's description to the context file, so GET /context returns it", async () => {
    const { client, opened } = contextClient("# Repo\n\nA small service.");
    const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

    const response = await provider.buildContext();

    expect(response).toBe("# Repo\n\nA small service.");
    expect(readFileSync(join(ctx.ws, "context.md"), "utf-8")).toBe("# Repo\n\nA small service.\n");
    expect(await provider.getContextContent()).toBe("# Repo\n\nA small service.\n");
    expect(opened[0]).toMatchObject({ sandboxMode: "read-only", approvalPolicy: "never" }); // Codex itself still cannot write
    await provider.shutdown();
  });

  it("fails, and writes nothing, when Codex returned no description", async () => {
    const { client } = contextClient("  ");
    const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

    await expect(provider.buildContext()).rejects.toThrow(/no description/i);
    expect(existsSync(join(ctx.ws, "context.md"))).toBe(false);
    await provider.shutdown();
  });

  it("refuses a context file outside the workspace", async () => {
    ctx.config.codex.contextFile = "../outside.md";
    const { client } = contextClient("text");
    const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

    await expect(provider.buildContext()).rejects.toThrow(/inside the workspace/i);
    await provider.shutdown();
  });

  it("checks the path before it runs Codex: a refused path costs no turn", async () => {
    ctx.config.codex.contextFile = "../outside.md";
    const { client, runs } = contextClient("text");
    const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

    await expect(provider.buildContext()).rejects.toThrow(/inside the workspace/i);
    expect(runs.count).toBe(0);
    await provider.shutdown();
  });

  describe("links that leave the workspace", () => {
    let outside: string;
    beforeEach(() => {
      outside = mkdtempSync(join(tmpdir(), "codex-outside-"));
      writeFileSync(join(outside, "secret.md"), "outside content\n");
    });
    afterEach(() => rmSync(outside, { recursive: true, force: true }));

    it("does not write, read or run through a directory link that points outside", async () => {
      // a junction needs no privilege on Windows; elsewhere this is an ordinary directory symlink
      symlinkSync(outside, join(ctx.ws, "docs"), "junction");
      ctx.config.codex.contextFile = "docs/secret.md";
      const { client, runs } = contextClient("overwritten");
      const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

      await expect(provider.buildContext()).rejects.toThrow(/inside the workspace/i);
      expect(runs.count).toBe(0);
      expect(readFileSync(join(outside, "secret.md"), "utf-8")).toBe("outside content\n");
      // GET /context must not serve a file outside the workspace either
      expect(await provider.getContextContent()).toBeNull();
      await provider.shutdown();
    });

    it("does not write or read through a file link that points outside", async (t) => {
      try {
        symlinkSync(join(outside, "secret.md"), join(ctx.ws, "context.md"), "file");
      } catch {
        t.skip(); // creating a file symlink needs a privilege this machine does not grant
        return;
      }
      const { client, runs } = contextClient("overwritten");
      const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

      await expect(provider.buildContext()).rejects.toThrow(/inside the workspace/i);
      expect(runs.count).toBe(0);
      expect(readFileSync(join(outside, "secret.md"), "utf-8")).toBe("outside content\n");
      expect(await provider.getContextContent()).toBeNull();
      await provider.shutdown();
    });

    it("still writes into a real sub-directory of the workspace, creating it when needed", async () => {
      mkdirSync(join(ctx.ws, "notes"));
      ctx.config.codex.contextFile = "notes/deep/context.md";
      const { client } = contextClient("fine");
      const provider = new CodexProvider(ctx.config, { clientFactory: () => client });

      await provider.buildContext();
      expect(readFileSync(join(ctx.ws, "notes", "deep", "context.md"), "utf-8")).toBe("fine\n");
      await provider.shutdown();
    });
  });
});

describe("JSON schema", () => {
  const schema = JSON.parse(readFileSync(join(PACKAGE_ROOT, "schemas/agent-config.schema.json"), "utf-8"));

  it("does not offer approvalPolicy on-request, which the server rejects at startup", () => {
    expect(schema.definitions.CodexConfig.properties.approvalPolicy.enum).toEqual(["never", "on-failure", "untrusted"]);
  });

  it("offers only the MCP transports the server accepts (stdio, http)", () => {
    const refs = schema.definitions.McpServerConfig.anyOf.map((x: { $ref?: string }) => x.$ref);
    expect(refs).toEqual(["#/definitions/McpStdioServerConfig", "#/definitions/McpHttpServerConfig"]);
  });

  it("the server still rejects both with a clear message when they come from a hand-written config", async () => {
    const mk = async (edit: (c: any) => void) => {
      const config = JSON.parse(JSON.stringify(ctx.config));
      edit(config);
      const provider = new CodexProvider(config, { clientFactory: () => contextClient("x").client });
      try { await provider.initialize(); } finally { await provider.shutdown().catch(() => {}); }
    };
    await expect(mk((c) => (c.codex.approvalPolicy = "on-request"))).rejects.toThrow(/on-request/);
    await expect(mk((c) => (c.mcp = { old: { type: "sse", url: "http://127.0.0.1:1/sse" } }))).rejects.toThrow(/SSE/);
  });
});

describe("agent_finished usage", () => {
  it("carries what the task spent (taskUsage) next to Codex's running total of the thread (usage)", async () => {
    ctx.config.events = { enabled: true, transport: "a2a" } as typeof ctx.config.events;
    const { server } = serve(ctx.config, [turn(T1, "one", 1), turn(T1, "two", 3)]);
    await streamText(server, "a", "ctx-u");
    const second = await streamText(server, "b", "ctx-u");

    const finished = second.events
      .map((e: any) => e.payload)
      .filter((p: any) => p.$case === "artifactUpdate" && p.value.artifact?.name === "trace.lifecycle")
      .map((p: any) => JSON.stringify(p.value.artifact.parts))
      .find((s: string) => s.includes("finished"))!;
    const data = JSON.parse(finished);
    const payload = JSON.stringify(data);
    // raw reading: 30 input tokens so far on the thread; the task itself spent 20
    expect(payload).toContain('"input_tokens":30');
    expect(payload).toMatch(/"taskUsage":\{[^}]*"inputTokens":20/);
    const completed = second.summary.find((e) => e.k === "status" && e.state === "completed") as any;
    expect(completed.usage.inputTokens).toBe(20);
  });
});
