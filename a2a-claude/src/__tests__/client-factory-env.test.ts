import { describe, it, expect, afterEach } from "vitest";
import { buildQueryOptions } from "../claude/client-factory.js";
import { DEFAULTS } from "../config/defaults.js";
import type { AgentConfig } from "../config/types.js";

/**
 * The Claude Agent SDK's `env` option REPLACES the subprocess environment.
 * Whenever the wrapper passes one, it has to carry the inherited environment
 * too, or the Claude executable starts without its API key, PATH and HOME.
 */
describe("buildQueryOptions env", () => {
  const saved = { key: process.env["ANTHROPIC_API_KEY"], marker: process.env["A2A_CLAUDE_ENV_TEST_MARKER"] };

  afterEach(() => {
    for (const [name, value] of [["ANTHROPIC_API_KEY", saved.key], ["A2A_CLAUDE_ENV_TEST_MARKER", saved.marker]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  function config(): Required<AgentConfig> {
    return JSON.parse(JSON.stringify(DEFAULTS)) as Required<AgentConfig>;
  }

  it("keeps the inherited environment when backend telemetry is on and no marketplace is configured", () => {
    process.env["ANTHROPIC_API_KEY"] = "test-key-not-real";
    process.env["A2A_CLAUDE_ENV_TEST_MARKER"] = "inherited";
    const cfg = config();
    cfg.otel = {
      enabled: true,
      serviceName: "a2a-claude",
      exporter: { endpoint: "http://127.0.0.1:4318" },
      backend: { claude: { enableTelemetry: true } },
    } as Required<AgentConfig>["otel"];

    const env = buildQueryOptions(cfg, {}).env;

    expect(env?.["CLAUDE_CODE_ENABLE_TELEMETRY"]).toBe("1");
    expect(env?.["ANTHROPIC_API_KEY"]).toBe("test-key-not-real");
    expect(env?.["A2A_CLAUDE_ENV_TEST_MARKER"]).toBe("inherited");
    const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH")!;
    expect(env?.[pathKey]).toBe(process.env[pathKey]);
  });

  it("passes no env at all when nothing needs one, so the SDK inherits the process environment", () => {
    expect(buildQueryOptions(config(), {}).env).toBeUndefined();
  });
});
