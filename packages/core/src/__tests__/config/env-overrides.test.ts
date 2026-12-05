import { describe, expect, it } from "vitest";
import { agentCardOverride, commonEnvOverrides, deepMerge } from "../../index.js";

/**
 * Two start-up traps every wrapper had, because each read the same variables the same way:
 *  - `HOSTNAME` is set by Docker (the container id) and exported by many shells (the machine name). Taken as the bind
 *    address it made the server try to listen on that name.
 *  - `AGENT_NAME` without `AGENT_DESCRIPTION` (or the reverse) overwrote the other one with an empty string.
 */
describe("commonEnvOverrides", () => {
  it("returns nothing when no variable is set", () => {
    expect(commonEnvOverrides({})).toEqual({});
  });

  it("reads PORT, ADVERTISE_HOST and BIND_HOST", () => {
    expect(commonEnvOverrides({ PORT: "8080", ADVERTISE_HOST: "agent.example.com", BIND_HOST: "127.0.0.1" })).toEqual({
      server: { port: 8080, hostname: "127.0.0.1", advertiseHost: "agent.example.com" },
    });
  });

  it("ignores a HOSTNAME that is a machine or container name", () => {
    expect(commonEnvOverrides({ HOSTNAME: "3f2a9c1b7d44" })).toEqual({});
    expect(commonEnvOverrides({ HOSTNAME: "build-box.corp.example" })).toEqual({});
    expect(commonEnvOverrides({ HOSTNAME: "DESKTOP-ABC123", PORT: "3001" })).toEqual({ server: { port: 3001 } });
  });

  it("still honours a HOSTNAME that is an address to listen on", () => {
    for (const address of ["127.0.0.1", "0.0.0.0", "::", "::1", "localhost"]) {
      expect(commonEnvOverrides({ HOSTNAME: address })).toEqual({ server: { hostname: address } });
    }
  });

  it("BIND_HOST wins over HOSTNAME and may be a name", () => {
    expect(commonEnvOverrides({ BIND_HOST: "internal.example", HOSTNAME: "127.0.0.1" })).toEqual({ server: { hostname: "internal.example" } });
  });

  it("AGENT_NAME alone sets only the name; AGENT_DESCRIPTION alone only the description", () => {
    expect(commonEnvOverrides({ AGENT_NAME: "Reviewer" })).toEqual({ agentCard: { name: "Reviewer" } });
    expect(commonEnvOverrides({ AGENT_DESCRIPTION: "Reviews code" })).toEqual({ agentCard: { description: "Reviews code" } });
  });

  it("merged over a config, the other field survives", () => {
    const file = { agentCard: { name: "From file", description: "Described in the file" } };
    const merged = deepMerge(file, commonEnvOverrides({ AGENT_NAME: "From env" }) as Record<string, unknown>);
    expect(merged.agentCard).toEqual({ name: "From env", description: "Described in the file" });
  });

  it("ignores a PORT that is not a number", () => {
    expect(commonEnvOverrides({ PORT: "http" })).toEqual({});
  });
});

describe("agentCardOverride (--agent-name / --agent-description)", () => {
  it("holds only the flags that were given", () => {
    expect(agentCardOverride("Reviewer")).toEqual({ name: "Reviewer" });
    expect(agentCardOverride(undefined, "Reviews code")).toEqual({ description: "Reviews code" });
    expect(agentCardOverride("Reviewer", "Reviews code")).toEqual({ name: "Reviewer", description: "Reviews code" });
    expect(agentCardOverride()).toBeUndefined();
  });

  it("one flag alone does not blank the other field of the config", () => {
    const file = { agentCard: { name: "From file", description: "Described in the file" } };
    const merged = deepMerge(file, { agentCard: agentCardOverride("From flag") } as Record<string, unknown>);
    expect(merged.agentCard).toEqual({ name: "From flag", description: "Described in the file" });
  });
});
