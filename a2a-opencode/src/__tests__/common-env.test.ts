/**
 * Tests: the shared environment variables do not surprise.
 *  - `HOSTNAME` set by Docker or the shell (a container id, a machine name) is not taken as the bind address.
 *  - `AGENT_NAME` alone does not blank the description from the config file, and the reverse.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadEnvOverrides, resolveConfig } from "../config/loader.js";

const NAMES = ["HOSTNAME", "BIND_HOST", "AGENT_NAME", "AGENT_DESCRIPTION", "PORT", "ADVERTISE_HOST"] as const;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const n of NAMES) {
    saved.set(n, process.env[n]);
    delete process.env[n];
  }
});

afterEach(() => {
  for (const n of NAMES) {
    const v = saved.get(n);
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
});

describe("environment overrides", () => {
  it("a container id or machine name in HOSTNAME is not the bind address", () => {
    process.env["HOSTNAME"] = "3f2a9c1b7d44";
    expect(loadEnvOverrides().server).toBeUndefined();
    expect(resolveConfig().server.hostname).toBe("0.0.0.0");
  });

  it("an address in HOSTNAME still is, and BIND_HOST wins", () => {
    process.env["HOSTNAME"] = "127.0.0.1";
    expect(resolveConfig().server.hostname).toBe("127.0.0.1");
    process.env["BIND_HOST"] = "::1";
    expect(resolveConfig().server.hostname).toBe("::1");
  });

  it("AGENT_NAME alone keeps the description, AGENT_DESCRIPTION alone keeps the name", () => {
    const before = resolveConfig().agentCard;
    process.env["AGENT_NAME"] = "Renamed";
    expect(resolveConfig().agentCard).toMatchObject({ name: "Renamed", description: before.description });
    delete process.env["AGENT_NAME"];
    process.env["AGENT_DESCRIPTION"] = "Described again";
    expect(resolveConfig().agentCard).toMatchObject({ name: before.name, description: "Described again" });
  });
});

describe("--agent-name / --agent-description overrides", () => {
  it("one alone keeps the other", () => {
    const before = resolveConfig().agentCard;
    expect(resolveConfig(undefined, { agentCard: { name: "Only the name" } } as never).agentCard).toMatchObject({ name: "Only the name", description: before.description });
    expect(resolveConfig(undefined, { agentCard: { description: "Only the description" } } as never).agentCard).toMatchObject({ name: before.name, description: "Only the description" });
  });
});
