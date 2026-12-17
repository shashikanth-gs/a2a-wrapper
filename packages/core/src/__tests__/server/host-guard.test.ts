import http from "node:http";
import { hostname as machineName } from "node:os";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createA2AServer } from "../../server/factory.js";
import { hostName } from "../../server/host-guard.js";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

let executed = 0;
let built = 0;

async function start(server: Record<string, unknown> = {}): Promise<number> {
  executed = 0;
  built = 0;
  const handle = await createA2AServer(
    {
      agentCard: { name: "guard", description: "guard test" },
      server: { port: 0, hostname: "127.0.0.1", ...server },
    } as never,
    () => ({
      initialize: async () => {},
      shutdown: async () => {},
      execute: async (_ctx: unknown, bus: { finished(): void }) => {
        executed++;
        bus.finished();
      },
      cancelTask: async () => {},
    }) as never,
    {
      registerRoutes: (app) => {
        app.get("/custom", (_req, res) => void res.json({ ok: true }));
        // Like the wrappers' POST /context/build: it does its work whether or not there is a body.
        app.post("/act", (_req, res) => {
          built++;
          res.json({ ok: true });
        });
      },
    },
  );
  if (!handle.server.listening) await new Promise<void>((resolve) => handle.server.once("listening", resolve));
  close = () => handle.shutdown();
  return (handle.server.address() as AddressInfo).port;
}

function request(port: number, host: string, path = "/health", method = "GET", body?: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method, headers: { host, "content-type": "application/json" }, agent: false },
      (res) => {
        resolve(res.statusCode!);
        res.destroy();
      },
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe("DNS rebinding protection", () => {
  it.each(["/health", "/.well-known/agent-card.json", "/custom"])("refuses a foreign Host on %s", async (path) => {
    expect(await request(await start(), "attacker.example", path)).toBe(403);
  });

  it.each(["/a2a/jsonrpc", "/a2a/rest/v1/message:send"])("refuses a foreign Host before %s does anything", async (path) => {
    const port = await start();
    const body = { jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", messageId: "m", role: "user", parts: [{ kind: "text", text: "hi" }] } } };
    expect(await request(port, "attacker.example:8080", path, "POST", body)).toBe(403);
    expect(executed).toBe(0);
  });

  it("applies to the default 0.0.0.0 bind as well", async () => {
    expect(await request(await start({ hostname: "0.0.0.0" }), "attacker.example")).toBe(403);
  });

  it.each([
    "localhost", "localhost:3000", "LOCALHOST.", "127.0.0.1:3000", "[::1]:3000", "192.168.1.20:3000",
    "agent.localhost", "host.docker.internal:3000", "host.containers.internal", machineName(),
  ])("accepts %s", async (host) => {
    expect(await request(await start(), host)).toBe(200);
  });

  it.each(["localhost.attacker.example", "127.0.0.1.nip.io", "attacker.example.", "notlocalhost"])("refuses the lookalike %s", async (host) => {
    expect(await request(await start(), host)).toBe(403);
  });

  it("accepts the advertised name and configured names, and nothing else", async () => {
    const port = await start({ advertiseHost: "agents.example.com", allowedHosts: ["tunnel.example.net"] });
    expect(await request(port, "agents.example.com")).toBe(200);
    expect(await request(port, "Tunnel.Example.NET:443")).toBe(200);
    expect(await request(port, "attacker.example")).toBe(403);
  });

  it('can be turned off with "*"', async () => {
    expect(await request(await start({ allowedHosts: ["*"] }), "anything.example")).toBe(200);
  });

  it("reads the name out of a Host header", () => {
    expect(hostName("Example.COM.:8443")).toBe("example.com");
    expect(hostName("[::1]:3000")).toBe("::1");
    expect(hostName("::1")).toBe("::1");
  });
});

describe("requests another web site makes a browser send", () => {
  function send(port: number, method: string, path: string, headers: Record<string, string>): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers, agent: false }, (res) => {
        resolve(res.statusCode!);
        res.destroy();
      });
      req.on("error", reject);
      req.end();
    });
  }

  it.each(["text/plain", "application/x-www-form-urlencoded"])("refuses a cross-site %s POST to a route that acts", async (type) => {
    const port = await start();
    expect(await send(port, "POST", "/act", { "content-type": type, origin: "https://attacker.example", "sec-fetch-site": "cross-site" })).toBe(403);
    expect(built).toBe(0);
  });

  it.each([
    ["a client that is not a browser", {}],
    ["a page of this server", { "sec-fetch-site": "same-origin" }],
    ["a page on another port of this machine", { "sec-fetch-site": "same-site" }],
    ["a request the user typed", { "sec-fetch-site": "none" }],
  ])("lets %s through", async (_name, headers) => {
    expect(await send(await start(), "POST", "/act", headers as Record<string, string>)).toBe(200);
  });

  it("lets a cross-site link read, which changes nothing", async () => {
    expect(await send(await start(), "GET", "/health", { "sec-fetch-site": "cross-site" })).toBe(200);
  });
});
