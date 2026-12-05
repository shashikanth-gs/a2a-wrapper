/**
 * Environment variables every wrapper reads the same way: where the server listens and what the agent is called.
 *
 * This lives in core so the rules are written once:
 *
 *  - `BIND_HOST` is the bind address (`server.hostname`). The older `HOSTNAME` is still read, but only when its value is an
 *    address a server can listen on (an IP literal or `localhost`). Docker sets `HOSTNAME` to the container id and many
 *    shells export the machine name; such a value is not a bind address and is ignored.
 *  - `AGENT_NAME` and `AGENT_DESCRIPTION` each set only their own field.
 */

import { isIP } from "node:net";

/** The part of a config these variables can set. */
export interface CommonEnvOverrides {
  server?: { port?: number; hostname?: string; advertiseHost?: string };
  agentCard?: { name?: string; description?: string };
}

/** Whether a `HOSTNAME` value is something to listen on rather than the machine's or container's name. */
function isBindAddress(value: string): boolean {
  return value === "localhost" || isIP(value) !== 0;
}

/**
 * Read `PORT`, `BIND_HOST` (or an address-shaped `HOSTNAME`), `ADVERTISE_HOST`, `AGENT_NAME` and `AGENT_DESCRIPTION`.
 * Only what is set is returned, so merging the result over a config never blanks a field.
 */
export function commonEnvOverrides(env: Record<string, string | undefined> = process.env): CommonEnvOverrides {
  const out: CommonEnvOverrides = {};

  const server: NonNullable<CommonEnvOverrides["server"]> = {};
  const port = env["PORT"] ? parseInt(env["PORT"], 10) : NaN;
  if (Number.isFinite(port)) server.port = port;
  const bindHost = env["BIND_HOST"] || (env["HOSTNAME"] && isBindAddress(env["HOSTNAME"]) ? env["HOSTNAME"] : undefined);
  if (bindHost) server.hostname = bindHost;
  if (env["ADVERTISE_HOST"]) server.advertiseHost = env["ADVERTISE_HOST"];
  if (Object.keys(server).length > 0) out.server = server;

  const agentCard: NonNullable<CommonEnvOverrides["agentCard"]> = {};
  if (env["AGENT_NAME"]) agentCard.name = env["AGENT_NAME"];
  if (env["AGENT_DESCRIPTION"]) agentCard.description = env["AGENT_DESCRIPTION"];
  if (Object.keys(agentCard).length > 0) out.agentCard = agentCard;

  return out;
}

/**
 * The agent-card override for `--agent-name` / `--agent-description`: only the flags that were given, so one flag alone
 * never blanks the other field. `undefined` when neither was given.
 */
export function agentCardOverride(name?: string, description?: string): { name?: string; description?: string } | undefined {
  const card: { name?: string; description?: string } = {};
  if (name) card.name = name;
  if (description) card.description = description;
  return Object.keys(card).length > 0 ? card : undefined;
}
