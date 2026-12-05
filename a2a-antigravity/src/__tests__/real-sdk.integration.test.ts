/**
 * Opt-in: the provider over the real `bridge.py` and the REAL `google-antigravity` SDK, with a key that is deliberately wrong.
 * No model answers, but everything up to the model is real: the harness starts, conversations are created on disk, resumed by id
 * and refused when absent, and the credential failure comes back cleanly. Needs network (the key is rejected by Google).
 *
 *   a2a-antigravity setup --venv-dir <dir>
 *   A2A_ANTIGRAVITY_REAL_SDK_PYTHON=<dir>/bin/python npx vitest --run src/__tests__/real-sdk.integration.test.ts
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryRunStore, createProviderTestServer, summarizeTask, type RunStore } from "@a2a-wrapper/core";
import { AntigravityProvider } from "../antigravity/provider.js";
import { BridgeClient, BridgeRequestFailed } from "../antigravity/bridge-client.js";
import { isConversationId } from "../antigravity/conversation.js";
import { registryOptionsOf } from "../server/index.js";
import { useWorkspace } from "./helpers/harness.js";

const python = process.env["A2A_ANTIGRAVITY_REAL_SDK_PYTHON"];
const SENTINEL = "SENTINEL-not-a-real-key-123";

describe.skipIf(!python)("real google-antigravity SDK, wrong key", { timeout: 90_000 }, () => {
  const ctx = useWorkspace("a2a-ag-real-");
  const providers: AntigravityProvider[] = [];
  const saved = { ...process.env };
  // Its own save directory: it is removed only after the bridges (and their harnesses, which hold the files) are gone.
  let saveDir = "";
  beforeEach(() => {
    saveDir = mkdtempSync(join(tmpdir(), "a2a-ag-real-save-"));
  });
  afterEach(async () => {
    await Promise.all(providers.splice(0).map((p) => p.shutdown()));
    process.env = { ...saved };
    try {
      rmSync(saveDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    } catch {
      // Windows can keep a SQLite file locked a moment longer: the OS temp cleanup takes it.
    }
  });

  function configure(): void {
    process.env["A2A_ANTIGRAVITY_EXPLICIT_PYTHON"] = "1";
    ctx.config.antigravity.pythonPath = python!;
    ctx.config.antigravity.saveDir = saveDir;
    ctx.config.antigravity.provider = { authMode: "apiKey", apiKey: SENTINEL };
    ctx.config.timeouts.bridgeStartup = 60_000;
  }

  function serve(runStore: RunStore) {
    const provider = new AntigravityProvider(ctx.config);
    providers.push(provider);
    return { provider, server: createProviderTestServer(provider, { registry: registryOptionsOf(ctx.config, runStore) }) };
  }

  it("handshakes; a turn fails cleanly with code auth; the conversation is bound and resumed after a restart", async () => {
    configure();
    const store = new InMemoryRunStore();
    const first = serve(store);
    const one = await first.server.stream({ text: "hello", contextId: "ctx-real" });
    const dump = JSON.stringify(one.events);
    expect(dump).toContain("API key not valid");
    expect(dump).toContain('"code":"auth"');
    expect(dump).not.toContain(SENTINEL);
    await first.server.registry.drain();
    const ref = (await store.getBinding("ctx-real"))?.session.ref;
    expect(ref && isConversationId(ref)).toBe(true);
    expect(await first.provider.probeSession({ ref: ref! })).toBe("alive");
    await first.provider.shutdown();

    const second = serve(store);
    expect(await second.provider.probeSession({ ref: ref! })).toBe("alive");
    const two = summarizeTask(await second.server.send({ text: "again", contextId: "ctx-real" }));
    expect(two.state).toBe("failed");
    expect(two.text).toContain("API key not valid");
    await second.server.registry.drain();
    expect((await store.getBinding("ctx-real"))?.session.ref).toBe(ref); // resumed, not replaced
  });

  it("answers a conversation it does not have with SESSION_NOT_FOUND", async () => {
    configure();
    const bridge = new BridgeClient(ctx.config);
    try {
      await bridge.start();
      const error = await bridge.openSession("s1", { conversationId: "a".repeat(32) }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BridgeRequestFailed);
      expect((error as BridgeRequestFailed).code).toBe("SESSION_NOT_FOUND");
      await expect(bridge.openSession("s2")).resolves.toEqual({}); // no id before the first message
    } finally {
      await bridge.shutdown();
    }
  });
});
