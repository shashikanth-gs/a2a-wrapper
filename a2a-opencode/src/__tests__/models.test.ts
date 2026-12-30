/** `a2a-opencode models`: from the server the agent uses, or from the program while no server runs. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listOpenCodeModels, parseModels, type RunOpenCode } from "../opencode/models.js";
import { resolveConfig } from "../config/loader.js";
import { DEFAULTS } from "../config/defaults.js";
import type { AgentConfig } from "../config/types.js";
import { LogLevel, Logger } from "../utils/logger.js";

const config = (opencode: Partial<AgentConfig["opencode"]> = {}) => resolveConfig(undefined, { opencode } as Partial<AgentConfig>);

const servers: Server[] = [];
/** A server with these JSON answers by path, and a page for everything else, as OpenCode has. */
async function serve(answers: Record<string, unknown>): Promise<string> {
  const server = createServer((req, res) => {
    const body = answers[new URL(req.url!, "http://x").pathname];
    res.setHeader("content-type", body === undefined ? "text/html" : "application/json");
    res.end(body === undefined ? "<!doctype html>" : JSON.stringify(body));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("with a server", () => {
  it("1.x: the models of every provider, as provider/model", async () => {
    const baseUrl = await serve({
      "/config/providers": {
        providers: [
          { id: "anthropic", name: "Anthropic", models: { "claude-9": { id: "claude-9", name: "Claude 9" } } },
          { id: "openrouter", name: "OpenRouter", models: { "meta/llama-9": { id: "meta/llama-9", name: "" } } },
        ],
        default: {},
      },
    });
    expect(await listOpenCodeModels(config({ baseUrl }))).toEqual({
      models: [{ id: "anthropic/claude-9", name: "Claude 9" }, { id: "openrouter/meta/llama-9" }],
    });
  });

  it("2.x: the same, without what is switched off or is not for a conversation", async () => {
    const model = { providerID: "opencode", enabled: true };
    const baseUrl = await serve({
      "/api/info": { version: "2.3.2" },
      "/api/model": {
        location: { directory: "/w" },
        data: [
          { ...model, id: "pickle", name: "Pickle" },
          { ...model, id: "chatty", name: "Chatty", type: "chat" },
          { ...model, id: "off", name: "Off", enabled: false },
          { ...model, id: "painter", name: "Painter", type: "image" },
        ],
      },
    });
    expect(await listOpenCodeModels(config({ baseUrl }))).toEqual({
      models: [{ id: "opencode/pickle", name: "Pickle" }, { id: "opencode/chatty", name: "Chatty" }],
    });
  });
});

describe("without a server", () => {
  /** Nothing answers, whatever runs on the machine of the test. */
  const nothingAnswers = () => vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
  const program = (version: string) => vi.fn<RunOpenCode>(async ([command]) => (command === "--version" ? version : "opencode/pickle\n"));

  it("asks the program, and has 2.x leave no server behind", async () => {
    nothingAnswers();
    const run = program("opencode v2.3.2\n");
    expect(await listOpenCodeModels(config(), undefined, run)).toEqual({ models: [{ id: "opencode/pickle" }] });
    expect(run.mock.calls).toEqual([[["--version"]], [["models", "--standalone"]]]);
  });

  it("does not give 1.x a flag it does not know", async () => {
    nothingAnswers();
    const run = program("1.19.6\n");
    await listOpenCodeModels(config(), undefined, run);
    expect(run.mock.calls[1]).toEqual([["models"]]);
  });

  it("says so when there is no program either", async () => {
    nothingAnswers();
    await expect(listOpenCodeModels(config(), undefined, async () => undefined))
      .rejects.toMatchObject({ code: "unreachable", message: expect.stringContaining(DEFAULTS.opencode.baseUrl!) });
  });

  it("does not answer for a server of your own with the models of this machine", async () => {
    nothingAnswers();
    const run = program("2.3.2");
    await expect(listOpenCodeModels(config({ baseUrl: "http://build-box:4096" }), undefined, run))
      .rejects.toMatchObject({ code: "unreachable", message: expect.stringContaining("http://build-box:4096") });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("parseModels", () => {
  it("takes the lines that are a model, without their colors", () => {
    expect(parseModels("\u001b[1mopencode/a\u001b[0m\r\nopenrouter/meta/llama\n\nlist all available models\nopencode models [provider]\n"))
      .toEqual([{ id: "opencode/a" }, { id: "openrouter/meta/llama" }]);
  });
});

describe("the log level", () => {
  it("also counts for the loggers made before it was set", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const root = new Logger("a2a-opencode");
    const child = root.child("client");
    root.setLevel(LogLevel.WARN);
    child.info("not shown");
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
