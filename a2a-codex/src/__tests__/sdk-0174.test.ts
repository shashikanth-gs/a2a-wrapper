/**
 * What the wrapper does to keep its behaviour on Codex CLI 0.174: directories dropped from the config are dropped from a
 * resumed thread, MCP servers are waited for, `on-failure` still runs as `never`, and compressed rollouts still count.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryRunStore } from "@a2a-wrapper/core";
import { buildCodexSdkConfig } from "../codex/client-factory.js";
import { CodexProvider } from "../codex/provider.js";
import { buildThreadOptions, threadExistsOnDisk } from "../codex/thread-store.js";
import { createProviderTestServer } from "@a2a-wrapper/core";
import { registryOptionsOf } from "../server/index.js";
import { FakeCodex, T1, streamText, turn, useWorkspace, type Config } from "./helpers/harness.js";

const ctx = useWorkspace();

/** One process: a provider over `store` that records the config of every client it builds and which one a thread used. */
function processWith(config: Config, store: InMemoryRunStore, answers: string[]) {
  const fake = new FakeCodex(answers.map((a) => turn(T1, a)));
  const built: Array<Record<string, unknown> | undefined> = [];
  const used: number[] = [];
  const provider = new CodexProvider(config, {
    clientFactory: (c) => {
      const index = built.push(c.codex.configOverrides) - 1;
      return {
        startThread: (o) => (used.push(index), fake.startThread(o)),
        resumeThread: (id, o) => (used.push(index), fake.resumeThread(id, o)),
      };
    },
  });
  const server = createProviderTestServer(provider, { registry: registryOptionsOf(config, store) });
  const say = async (text: string) => {
    await streamText(server, text, "ctx-d");
    await server.registry.drain();
  };
  const dirs = async () => (await store.getBinding("ctx-d"))?.session.meta?.["writableDirs"];
  return { say, dirs, built, used };
}

const withDirs = (dirs: string[], mode: Config["codex"]["sandboxMode"] = "workspace-write"): Config => ({
  ...ctx.config,
  codex: { ...ctx.config.codex, sandboxMode: mode, additionalDirectories: dirs },
});

describe("writable directories of a resumed thread", () => {
  it("unchanged or added directories resume with the normal client and are recorded", async () => {
    const store = new InMemoryRunStore();
    await processWith(withDirs(["/a"]), store, ["1"]).say("one");
    const next = processWith(withDirs(["/a", "/b"]), store, ["2", "3"]);
    await next.say("two");
    await next.say("three");
    expect(next.built).toHaveLength(1);
    expect(await next.dirs()).toEqual(["/a", "/b"]);
  });

  it("a removed directory resumes with a client that resets writable_roots, once", async () => {
    const store = new InMemoryRunStore();
    await processWith(withDirs(["/a", "/b"]), store, ["1"]).say("one");
    const next = processWith(withDirs(["/a"]), store, ["2", "3"]);
    await next.say("two");
    expect(next.used).toEqual([1]);
    expect(next.built[1]).toMatchObject({ sandbox_workspace_write: { writable_roots: [] } });
    expect(await next.dirs()).toEqual(["/a"]);
    await next.say("three");
    expect(next.used).toEqual([1, 0]);
  });

  it("a read-only turn leaves the saved directories recorded, so a later workspace-write turn still resets them", async () => {
    const store = new InMemoryRunStore();
    await processWith(withDirs(["/a"]), store, ["1"]).say("one");
    const ro = processWith(withDirs([], "read-only"), store, ["2"]);
    await ro.say("two");
    expect(ro.used).toEqual([0]);
    expect(await ro.dirs()).toEqual(["/a"]);
    const ww = processWith(withDirs([]), store, ["3"]);
    await ww.say("three");
    expect(ww.used).toEqual([1]);
  });

  it("a binding from before this was recorded is reset", async () => {
    const store = new InMemoryRunStore();
    await processWith(withDirs([]), store, ["1"]).say("one");
    const binding = (await store.getBinding("ctx-d"))!;
    delete binding.session.meta!["writableDirs"];
    await store.putBinding(binding);
    const next = processWith(withDirs([]), store, ["2"]);
    await next.say("two");
    expect(next.used).toEqual([1]);
    expect(await next.dirs()).toEqual([]);
  });
});

describe("other CLI 0.174 behaviour", () => {
  it("waits for MCP servers, unless the user set the grace", () => {
    expect(buildCodexSdkConfig(ctx.config)).not.toHaveProperty("mcp_optional_startup_grace_ms");
    ctx.config.mcp = { s: { type: "stdio", command: "x" } };
    expect(buildCodexSdkConfig(ctx.config)).toMatchObject({ mcp_optional_startup_grace_ms: 0 });
    ctx.config.codex.configOverrides = { mcp_optional_startup_grace_ms: 500 };
    expect(buildCodexSdkConfig(ctx.config)).toMatchObject({ mcp_optional_startup_grace_ms: 500 });
  });

  it("passes approvalPolicy on-failure as never", () => {
    ctx.config.codex.approvalPolicy = "on-failure";
    expect(buildThreadOptions(ctx.config).approvalPolicy).toBe("never");
  });

  it("finds a compressed rollout", async () => {
    const day = join(ctx.ws, "sessions", "2026", "06", "15");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, `rollout-2026-06-15T02-55-43-${T1}.jsonl.zst`), "");
    expect(await threadExistsOnDisk(T1, ctx.ws)).toBe(true);
  });
});
