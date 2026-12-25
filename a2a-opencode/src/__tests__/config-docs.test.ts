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

  it("--no-auto-approve help says requests are rejected, not approved by hand", () => {
    const line = cli.split(String.fromCharCode(10)).find((l) => l.includes("--no-auto-approve  ")) ?? "";
    expect(line).not.toMatch(/manual/i);
    expect(line).toMatch(/reject/i);
  });

  it("--fetch-skills is in the help and is read", () => {
    expect(cli).toMatch(/^  --fetch-skills  +\S/m);
    expect(cli).toContain('values["fetch-skills"]');
  });

  it("the block has the same settings as in every wrapper, and memory is marked as the old name", () => {
    expect(Object.keys(schema.definitions["WorkspaceConfig"]?.properties ?? {})).toEqual(["directory", "instructions", "skills"]);
    expect(prop("AgentConfig", "workspace").description).toBeTruthy();
    expect((prop("AgentConfig", "memory") as { deprecated?: unknown }).deprecated).toBeTruthy();
  });
});
