/**
 * The workspace is not trusted to run commands: the runtime starts the commands in its `.github/hooks/*.json` by itself,
 * without a permission request, unless the session says no. Every session the wrapper opens has to say no.
 */

import { describe, expect, it } from "vitest";
import { InMemoryRunStore, createProviderTestServer } from "@a2a-wrapper/core";
import { CopilotProvider } from "../copilot/provider.js";
import { makeConfig } from "./helpers/config.js";
import { ManualClient, ManualSession } from "./helpers/manual-session.js";

function answering(id: string): ManualSession {
  const s = new ManualSession(id);
  s.send.mockImplementation(async () => {
    queueMicrotask(() => {
      s.emit("assistant.message_delta", { deltaContent: "ok" });
      s.emit("session.idle");
    });
    return "m";
  });
  return s;
}

function boot(client: ManualClient, store: InMemoryRunStore, mode: "auto" | "ask" | "allow-all" = "auto") {
  const config = makeConfig();
  config.interactions = { mode };
  const provider = new CopilotProvider(config, { clientFactory: () => client as never });
  return { provider, server: createProviderTestServer(provider, { registry: { store } }) };
}

describe("hooks from the workspace repository", () => {
  it.each(["auto", "ask", "allow-all"] as const)("are off in a new session (%s), and the wrapper's own hooks stay", async (mode) => {
    const client = new ManualClient([answering("s")]);
    await boot(client, new InMemoryRunStore(), mode).server.send({ text: "hi", contextId: "c" });
    expect(client.createOptions).toHaveLength(1);
    expect(client.createOptions[0]).toMatchObject({
      hooks: { enableRepositoryHooks: false, handlers: { onPreToolUse: expect.any(Function) } },
    });
  });

  it("are off in a session resumed after a restart", async () => {
    const client = new ManualClient([answering("s")]);
    const store = new InMemoryRunStore();
    const first = boot(client, store);
    await first.server.send({ text: "hi", contextId: "c" });
    await first.provider.shutdown();
    await boot(client, store).server.send({ text: "again", contextId: "c" });
    expect(client.createOptions).toHaveLength(2);
    expect(client.createOptions[1]).toMatchObject({
      hooks: { enableRepositoryHooks: false, handlers: { onPreToolUse: expect.any(Function) } },
    });
  });

  it("are off in the session of a context build", async () => {
    const session = Object.assign(answering("s"), { sendAndWait: async () => ({ data: { content: "context" } }) });
    const client = new ManualClient([session]);
    await expect(boot(client, new InMemoryRunStore()).provider.buildContext("describe")).resolves.toBe("context");
    expect(client.createOptions).toHaveLength(1);
    expect(client.createOptions[0]).toMatchObject({ hooks: { enableRepositoryHooks: false } });
  });
});
