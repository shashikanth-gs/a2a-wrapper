/**
 * The agent card advertises the run-options extension only when `features.runOptions` is on, and the caller's config is not
 * changed to do so.
 */

import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RUN_OPTIONS_META_KEY } from "@a2a-wrapper/core";
import { DEFAULTS } from "../config/defaults.js";
import type { AgentConfig } from "../config/types.js";
import { createA2AServer, type ServerHandle } from "../server/index.js";

let ws: string;
let config: Required<AgentConfig>;
let handle: ServerHandle | undefined;

beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), "a2a-claude-card-"));
  config = JSON.parse(JSON.stringify({ ...DEFAULTS, configDir: ws })) as Required<AgentConfig>;
  config.claude.workingDirectory = ws;
  config.server = { ...config.server, port: 0, hostname: "127.0.0.1" };
  config.session = { ...config.session, cleanupInterval: 0 };
  config.events = { enabled: false } as Required<AgentConfig>["events"];
});

afterEach(async () => {
  if (handle) await handle.shutdown();
  handle = undefined;
  rmSync(ws, { recursive: true, force: true });
});

async function cardExtensionUris(version?: string): Promise<string[]> {
  handle ??= await createA2AServer(config);
  if (!handle.server.listening) await once(handle.server, "listening");
  const { port } = handle.server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/.well-known/agent-card.json`, {
    headers: version ? { "A2A-Version": version } : {},
  });
  const card = (await res.json()) as { capabilities: { extensions?: Array<{ uri: string }> } };
  return (card.capabilities.extensions ?? []).map((e) => e.uri);
}

describe("agent card run-options extension", () => {
  it("is advertised on both card versions when features.runOptions is on", async () => {
    config.features.runOptions = true;
    expect(await cardExtensionUris("1.0")).toContain(RUN_OPTIONS_META_KEY);
    expect(await cardExtensionUris()).toContain(RUN_OPTIONS_META_KEY);
  });

  it("is not advertised by default", async () => {
    expect(await cardExtensionUris("1.0")).not.toContain(RUN_OPTIONS_META_KEY);
    expect(await cardExtensionUris()).not.toContain(RUN_OPTIONS_META_KEY);
  });

  it("keeps the extensions the operator declared, and leaves the caller's config unchanged", async () => {
    config.features.runOptions = true;
    const own = [{ uri: "urn:example:own:v1", description: "own" }];
    config.agentCard.extensions = own;
    const uris = await cardExtensionUris("1.0");
    expect(uris).toContain("urn:example:own:v1");
    expect(uris).toContain(RUN_OPTIONS_META_KEY);
    expect(config.agentCard.extensions).toBe(own);
    expect(own).toEqual([{ uri: "urn:example:own:v1", description: "own" }]);
  });

  it("is not advertised when the operator declared it but features.runOptions is off", async () => {
    config.agentCard.extensions = [
      { uri: RUN_OPTIONS_META_KEY, description: "mine" },
      { uri: "urn:example:own:v1", description: "own" },
    ];
    const uris = await cardExtensionUris("1.0");
    expect(uris).not.toContain(RUN_OPTIONS_META_KEY);
    expect(uris).toContain("urn:example:own:v1");
    expect(await cardExtensionUris()).not.toContain(RUN_OPTIONS_META_KEY);
  });

  it("is listed once when the operator already declared it", async () => {
    config.features.runOptions = true;
    config.agentCard.extensions = [{ uri: RUN_OPTIONS_META_KEY, description: "mine" }];
    expect((await cardExtensionUris("1.0")).filter((u) => u === RUN_OPTIONS_META_KEY)).toHaveLength(1);
  });
});
