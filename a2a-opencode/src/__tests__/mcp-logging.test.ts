/**
 * Tests: registering MCP servers does not write their secrets to the log.
 *
 * `${VAR}` references in MCP `environment`, `headers`, `command` and `url` are substituted before registration, so the config
 * the manager holds contains the real tokens. It used to be logged in full at info level.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenCodeClientWrapper } from "../opencode/client.js";
import { redactText, registerMcpServers, rememberSecrets } from "../opencode/mcp-manager.js";

const SECRETS = ["sk-env-SECRET-1", "Bearer hdr-SECRET-2", "arg-SECRET-3", "query-SECRET-4", "userinfo-SECRET-5"];

function fakeClient() {
  return {
    mcpStatus: vi.fn(async () => ({})),
    mcpAdd: vi.fn(async (name: string) => ({ [name]: { status: "connected" } })),
    mcpConnect: vi.fn(async () => true),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("MCP registration logging", () => {
  it("never logs environment values, header values, command arguments or URL credentials", async () => {
    const lines: string[] = [];
    for (const m of ["log", "warn", "error"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
    }
    const client = fakeClient();

    const results = await registerMcpServers(client as never, {
      files: { type: "local", command: ["npx", "-y", "some-mcp", "--token", "arg-SECRET-3"], environment: { API_KEY: "sk-env-SECRET-1" } },
      search: {
        type: "remote",
        url: "https://user:userinfo-SECRET-5@mcp.example.com/sse?key=query-SECRET-4",
        headers: { Authorization: "Bearer hdr-SECRET-2" },
      },
    } as never);

    expect(results.map((r) => r.status)).toEqual(["connected", "connected"]);
    const out = lines.join("\n");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
    // What is useful for debugging is still there: names, the executable, the host, and which keys were set.
    expect(out).toContain("files");
    expect(out).toContain("npx");
    expect(out).toContain("mcp.example.com");
    expect(out).toContain("API_KEY");
    expect(out).toContain("Authorization");
    // The server still receives the real config.
    expect(client.mcpAdd.mock.calls[0][1]).toMatchObject({ environment: { API_KEY: "sk-env-SECRET-1" } });
  });

  it("the 1.x client does not log the config it sends", async () => {
    const lines: string[] = [];
    for (const m of ["log", "warn", "error"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
    }
    const client = new OpenCodeClientWrapper({ baseUrl: "http://127.0.0.1:1", healthCheckInterval: 0 } as never);
    const add = vi.fn(async () => ({ data: { files: { status: "connected" } }, response: { status: 200 } }));
    (client as unknown as { sdk: unknown }).sdk = { mcp: { add } };

    await client.mcpAdd("files", { type: "local", command: ["npx", "x", "arg-SECRET-3"], environment: { API_KEY: "sk-env-SECRET-1" } });

    expect(add).toHaveBeenCalledTimes(1);
    const out = lines.join(" | ");
    expect(out).toContain("mcp.add request");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
  });
});

describe("what the OpenCode server answers is not logged raw", () => {
  const ECHO =
    "connect to https://user:userinfo-SECRET-5@mcp.example.com/sse?key=query-SECRET-4 failed: 401 for Bearer hdr-SECRET-2 (env sk-env-SECRET-1, arg-SECRET-3)";
  const servers = {
    files: { type: "local", command: ["npx", "-y", "some-mcp", "--token", "arg-SECRET-3"], environment: { API_KEY: "sk-env-SECRET-1" } },
    search: {
      type: "remote",
      url: "https://user:userinfo-SECRET-5@mcp.example.com/sse?key=query-SECRET-4",
      headers: { Authorization: "Bearer hdr-SECRET-2" },
    },
  };

  function capture(): string[] {
    const lines: string[] = [];
    for (const m of ["log", "warn", "error"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
    }
    return lines;
  }

  it("a status or an error that echoes the URL, a header or an environment value is redacted (manager)", async () => {
    const lines = capture();
    const echoing = { files: { status: "failed", error: ECHO }, search: { status: "failed", error: ECHO, url: servers.search.url } };
    const client = {
      mcpStatus: vi.fn(async () => echoing),
      mcpAdd: vi.fn(async () => ({ files: { status: "pending", error: ECHO }, search: { status: "pending", error: ECHO } })),
      mcpConnect: vi.fn(async () => { throw new Error(ECHO); }),
    };
    const results = await registerMcpServers(client as never, servers as never, undefined, { maxRetries: 1, retryDelay: 1 });
    expect(results.map((r) => r.status)).toEqual(["failed", "failed"]);
    const out = lines.join(" | ");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
    expect(out).toContain("mcp.example.com");
    expect(out).toContain("401");
  });

  it("a thrown mcpAdd error is redacted, stack included (manager)", async () => {
    const lines = capture();
    const client = {
      mcpStatus: vi.fn(async () => ({})),
      mcpAdd: vi.fn(async () => { throw new Error(ECHO); }),
      mcpConnect: vi.fn(async () => true),
    };
    await registerMcpServers(client as never, servers as never, undefined, { maxRetries: 1, retryDelay: 1 });
    const out = lines.join(" | ");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
  });

  it("the 1.x client redacts the mcp.add, mcp.connect and mcp.status responses it logs", async () => {
    const lines = capture();
    const client = new OpenCodeClientWrapper({ baseUrl: "http://127.0.0.1:1", healthCheckInterval: 0 } as never);
    const answer = { data: { search: { status: "failed", error: ECHO } }, error: { message: ECHO }, response: { status: 200 } };
    (client as unknown as { sdk: unknown }).sdk = {
      mcp: { add: vi.fn(async () => answer), connect: vi.fn(async () => answer), status: vi.fn(async () => answer) },
    };
    await client.mcpAdd("files", servers.files).catch(() => {});
    await client.mcpAdd("search", servers.search).catch(() => {});
    await client.mcpConnect("search").catch(() => {});
    await client.mcpStatus().catch(() => {});
    const out = lines.join(" | ");
    expect(out).toContain("mcp.add response");
    expect(out).toContain("mcp.connect response");
    for (const secret of SECRETS) expect(out).not.toContain(secret);
  });
});

describe("ordinary config values are not treated as secrets", () => {
  it("a flag, a number or a short word in the config is not blanked out of every log line", () => {
    rememberSecrets({
      type: "local",
      command: ["npx", "server", "true", "1000", "info"],
      environment: { DEBUG: "true", PORT: "1000", LOG_LEVEL: "debug", API_KEY: "sk-live-0123456789" },
    } as never);
    const line = redactText("status true after 1000ms, level debug info, key sk-live-0123456789");
    expect(line).toBe("status true after 1000ms, level debug info, key <redacted>");
  });
});
