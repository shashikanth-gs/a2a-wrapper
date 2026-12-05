/**
 * What the wrapper hands to the real SDK: the client options (its constructor validates them without starting anything),
 * `copilot.cliUrl` and BYOK.
 */

import { describe, expect, it } from "vitest";
import { parseCliUrl } from "../copilot/cli-url.js";
import { CopilotProvider } from "../copilot/provider.js";
import { buildByokOptions, buildSessionOptions, resumeRoutingOptions } from "../copilot/session-options.js";
import { makeConfig } from "./helpers/config.js";

const connectionOf = (copilot: Record<string, unknown>, otel?: unknown): any => {
  const config = makeConfig();
  Object.assign(config.copilot, copilot);
  if (otel) config.otel = otel as never;
  return (new CopilotProvider(config) as any).createClient().connectionConfig;
};

describe("the client", () => {
  it("keeps the runtime a child process, in the workspace directory", () => {
    expect(connectionOf({ workspaceDirectory: "/work", githubToken: "t" })).toMatchObject({
      kind: "spawned-stdio",
      workingDirectory: "/work",
    });
  });

  it("attaches to cliUrl, and leaves the options an external server refuses out", () => {
    const otel = { backend: { copilot: { otlpEndpoint: "http://localhost:4318" } } };
    expect(connectionOf({ cliUrl: "localhost:4321", githubToken: "t" }, otel)).toMatchObject({
      kind: "tcp",
      host: "localhost",
      port: 4321,
    });
  });

  it.each([
    ["4321", "localhost", 4321],
    ["localhost:4321", "localhost", 4321],
    ["http://10.0.0.2:80/", "10.0.0.2", 80],
    ["[::1]:4321", "::1", 4321],
  ])("reads cliUrl %s", (url, host, port) => {
    expect(parseCliUrl(url)).toEqual({ host, port });
  });

  it.each(["https://host:1", "host", "host:0", "host:70000", "a:b:1"])("refuses cliUrl %s", (url) => {
    expect(() => parseCliUrl(url)).toThrow(/cliUrl/);
  });
});

describe("BYOK", () => {
  const provider = { type: "openai" as const, baseUrl: "http://localhost:11434/v1", apiKey: "k", wireApi: "completions" as const };

  it("routes the model to a default connection, with Copilot's own models off", () => {
    expect(buildByokOptions({ model: "llama3", provider })).toEqual({
      model: "llama3",
      inference: { providers: [{ name: "byok", ...provider }], defaultProvider: "byok" },
      github: { capi: { enabled: false } },
    });
  });

  it("registers a model whose name contains a slash", () => {
    expect(buildByokOptions({ model: "meta-llama/Llama-3", provider })).toMatchObject({
      model: "byok/meta-llama/Llama-3",
      inference: { models: [{ provider: "byok", id: "meta-llama/Llama-3" }] },
    });
  });

  it("adds nothing without a provider", () => {
    expect(buildByokOptions({ model: "auto" })).toEqual({});
    const opts = buildSessionOptions(makeConfig());
    expect(opts.inference).toBeUndefined();
    expect(opts.github).toBeUndefined();
  });
});

describe("routing on resume", () => {
  // The runtime keeps a session's routing: without this, removing `provider` breaks every session created with it.
  it("is reset to Copilot's own models when no provider is configured", () => {
    expect(resumeRoutingOptions({ model: "auto" })).toEqual({ inference: { defaultProvider: null }, github: { capi: { enabled: true } } });
  });

  it("is left to the BYOK options when a provider is configured", () => {
    expect(resumeRoutingOptions({ model: "llama3", provider: { type: "openai", baseUrl: "http://localhost:11434/v1" } })).toEqual({});
  });
});
