import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "../config/loader.js";

describe("a ${VAR} in the address of an MCP server", () => {
  let dir: string;
  const saved = { ...process.env };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "a2a-opencode-url-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env = { ...saved };
  });

  const urlOf = (url: string): string => {
    const file = join(dir, "config.json");
    writeFileSync(
      file,
      JSON.stringify({
        agentCard: { name: "t", description: "t" },
        mcp: { search: { type: "remote", url } },
      }),
    );
    return (resolveConfig(file).mcp as Record<string, { url: string }>).search!.url;
  };

  it("is filled in, encoded in the query string and as it is before it", () => {
    process.env.SEARCH_BASE = "http://127.0.0.1:9000/v1";
    process.env.SEARCH_API_KEY = "a+b&c=d";
    expect(urlOf("${SEARCH_BASE}/mcp?apiKey=${SEARCH_API_KEY}")).toBe(
      "http://127.0.0.1:9000/v1/mcp?apiKey=a%2Bb%26c%3Dd",
    );
  });

  it("is left as it is when the variable is not set", () => {
    delete process.env.SEARCH_API_KEY;
    expect(urlOf("https://mcp.example.com/mcp?apiKey=${SEARCH_API_KEY}")).toBe(
      "https://mcp.example.com/mcp?apiKey=${SEARCH_API_KEY}",
    );
  });
});
