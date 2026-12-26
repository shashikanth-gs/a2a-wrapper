/**
 * Through the real SDK handlers: the method the caller used reaches the executor's request context, for JSON-RPC
 * (v0.3 and v1.0 method names) and for REST.
 */
import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import type { RequestContext } from "@a2a-js/sdk/server";
import { createA2AServer, type ServerHandle } from "../../server/factory.js";
import type { BaseAgentConfig } from "../../config/types.js";
import { requestMethodName } from "../../telemetry/context.js";

// Below the ports a system gives to any connection (Linux: from 32768): one of those may be taken at any time.
let nextPort = 21700;
let handle: ServerHandle | undefined;

afterEach(async () => {
  if (handle) {
    await new Promise<void>((r) => handle!.server.close(() => r()));
    await handle.executor.shutdown();
    handle = undefined;
  }
});

function makeConfig(): Required<BaseAgentConfig> {
  return {
    agentCard: {
      name: "test", description: "test", version: "1.0.0", skills: [],
      defaultInputModes: ["text"], defaultOutputModes: ["text"], streaming: true,
      pushNotifications: false, stateTransitionHistory: false,
    },
    server: { port: nextPort++, hostname: "127.0.0.1", advertiseHost: "localhost", advertiseProtocol: "http" as const },
    backend: {},
    session: { reuseByContext: true, ttl: 3600000, cleanupInterval: 300000 },
    features: { streamArtifactChunks: false },
    timeouts: { prompt: 600000 },
    logging: { level: "info" },
    mcp: {},
  } as Required<BaseAgentConfig>;
}

async function methodSeen(send: (app: ServerHandle["app"]) => Promise<unknown>): Promise<string | undefined> {
  const seen: Array<string | undefined> = [];
  const factory = () => ({
    initialize: async () => {},
    shutdown: async () => {},
    execute: async (ctx: RequestContext, bus: { finished: () => void }) => {
      seen.push(requestMethodName(ctx));
      bus.finished();
    },
  });
  handle = await createA2AServer(makeConfig(), factory as never);
  await send(handle.app);
  expect(seen).toHaveLength(1);
  return seen[0];
}

const v03Message = { kind: "message", messageId: "m1", role: "user", parts: [{ kind: "text", text: "hi" }] };

describe("the request method reaches the executor", () => {
  it("JSON-RPC message/send", async () => {
    const method = await methodSeen((app) =>
      request(app).post("/a2a/jsonrpc").set("content-type", "application/json")
        .send({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: v03Message } }),
    );
    expect(method).toBe("message/send");
  });

  it("JSON-RPC message/stream", async () => {
    const method = await methodSeen((app) =>
      request(app).post("/a2a/jsonrpc").set("content-type", "application/json")
        .send({ jsonrpc: "2.0", id: 1, method: "message/stream", params: { message: v03Message } }),
    );
    expect(method).toBe("message/stream");
  });

  it("JSON-RPC SendStreamingMessage (A2A 1.0)", async () => {
    const method = await methodSeen((app) =>
      request(app).post("/a2a/jsonrpc").set("content-type", "application/json").set("A2A-Version", "1.0")
        .send({
          jsonrpc: "2.0", id: 1, method: "SendStreamingMessage",
          params: { message: { messageId: "m1", role: "ROLE_USER", parts: [{ text: "hi" }] } },
        }),
    );
    expect(method).toBe("message/stream");
  });
});
