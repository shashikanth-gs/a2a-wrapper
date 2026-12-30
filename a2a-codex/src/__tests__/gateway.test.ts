import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexOptions } from "@openai/codex-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCodexClient } from "../codex/client-factory.js";
import { resolveConfig } from "../config/loader.js";

const Codex = vi.hoisted(() => vi.fn<[CodexOptions], void>());
vi.mock("@openai/codex-sdk", () => ({ Codex }));

describe("gateway options passed to the Codex SDK", () => {
  const baseUrl = "https://gateway.invalid/team/v1";
  let home: string;
  let file: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "codex-gateway-"));
    vi.stubEnv("CODEX_HOME", home);
    vi.stubEnv("CODEX_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "gateway-fixture");
    file = join(home, "gateway.json");
    writeFileSync(file, JSON.stringify({ codex: { baseUrl } }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Codex.mockClear();
    rmSync(home, { recursive: true, force: true });
  });

  it("preserves the full API root from JSON when a model is set via the environment", () => {
    vi.stubEnv("CODEX_MODEL", "gateway-model");
    const config = resolveConfig(file);
    expect(config.codex.model).toBe("gateway-model");
    createCodexClient(config);
    expect(Codex).toHaveBeenCalledWith(expect.objectContaining({ baseUrl, apiKey: "gateway-fixture" }));
  });

  it.each(["CODEX_API_KEY", "auth.json"])("omits the fallback key when %s is present", (source) => {
    if (source === "auth.json") writeFileSync(join(home, "auth.json"), "{}");
    else vi.stubEnv("CODEX_API_KEY", "codex-fixture");

    createCodexClient(resolveConfig(file));
    const options = Codex.mock.lastCall![0];
    expect(options.baseUrl).toBe(baseUrl);
    expect(options).not.toHaveProperty("apiKey");
  });

  it("leaves the SDK endpoint alone when no gateway is configured", () => {
    createCodexClient(resolveConfig());
    expect(Codex.mock.lastCall![0]).not.toHaveProperty("baseUrl");
  });
});
