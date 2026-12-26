/**
 * The config schema and the CLI help must not promise what the wrapper does not do: a setting that is accepted but not
 * applied says so, and the help lists the values the code accepts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const schema = JSON.parse(readFileSync(join(root, "schemas", "agent-config.schema.json"), "utf-8")) as {
  definitions: Record<string, { properties?: Record<string, { description?: string; default?: unknown }> }>;
};
const cli = readFileSync(join(root, "src", "cli.ts"), "utf-8");
const prop = (type: string, key: string) => schema.definitions[type]?.properties?.[key] ?? {};

describe("config schema and CLI help say what the wrapper does", () => {
  it("agentCard.protocolVersion is ignored and carries no default", () => {
    expect(prop("AgentCardConfig", "protocolVersion").default).toBeUndefined();
  });

  it("session.titlePrefix is described as not used", () => {
    expect(prop("SessionConfig", "titlePrefix").description ?? "").toMatch(/not used/i);
  });

  it("timeouts.prompt is described as not applied", () => {
    expect(prop("TimeoutConfig", "prompt").description ?? "").toMatch(/not applied/i);
  });

  it("--fetch-skills is in the help and in the README", () => {
    expect(cli).toMatch(/^ {2}--fetch-skills /m);
    expect(readFileSync(join(root, "README.md"), "utf-8")).toMatch(/^ {2}--fetch-skills /m);
  });

  it("cli is readable", () => {
    expect(cli.length).toBeGreaterThan(0);
  });
});
