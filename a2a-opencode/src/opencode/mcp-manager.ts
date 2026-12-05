/**
 * MCP Server Manager
 *
 * Dynamically registers MCP servers with OpenCode at startup,
 * verifies they reach "connected" status, and provides runtime
 * status queries.
 */

import type { McpServerConfig } from "../config/types.js";
import type { OpenCodeBackend } from "./backend.js";
import { sleep } from "../utils/deferred.js";
import { logger } from "../utils/logger.js";


/** Result of registering a single MCP server. */
export interface McpRegistrationResult {
  name: string;
  status: "connected" | "disabled" | "failed" | "needs_auth" | "needs_client_registration" | "unknown";
  error?: string;
}

/** Options for the registration process. */
export interface McpManagerOptions {
  /** Max retries when waiting for "connected" (default: 5) */
  maxRetries?: number;
  /** Initial delay between retries in ms (default: 1000) */
  retryDelay?: number;
}

/**
 * Secret values of the MCP servers being registered (environment and header values, command arguments, OAuth secrets,
 * URL credentials and query values). The OpenCode server can echo any of them in a status or an error, so everything this
 * module and the client log about MCP goes through {@link redactText} with them.
 */
const knownSecrets = new Set<string>();

export function rememberSecrets(config: McpServerConfig): void {
  if (!config || typeof config !== "object") return;
  // Only what can be a secret: a flag, a number or a short word (`true`, `1000`, `debug`) is ordinary configuration, and
  // replacing it would blank those words out of every log line. Short secrets in a URL or an `Authorization` value are
  // still caught by the patterns in `redactText`.
  const add = (v: unknown): void => {
    if (typeof v === "string" && v.length >= 8 && !/^(?:\d+(?:\.\d+)?|true|false|null|undefined)$/i.test(v)) knownSecrets.add(v);
  };
  if (config.type === "remote") {
    for (const v of Object.values(config.headers ?? {})) add(v);
    if (config.oauth && typeof config.oauth === "object") for (const v of Object.values(config.oauth)) add(v);
    try {
      const u = new URL(config.url);
      add(decodeURIComponent(u.username));
      add(decodeURIComponent(u.password));
      for (const v of u.searchParams.values()) add(v);
    } catch {
      /* not a URL: nothing to take from it */
    }
  } else {
    for (const v of Object.values(config.environment ?? {})) add(v);
    for (const v of Array.isArray(config.command) ? config.command.slice(1) : []) if (!String(v).startsWith("-")) add(v);
  }
}

/**
 * Text that is safe to log: URL credentials and query strings, `Bearer` / `Basic` tokens and every known secret value of
 * the registered MCP servers are replaced. What stays is what is useful (host, path, status codes, the message).
 */
export function redactText(text: string): string {
  let out = text;
  // longest first, so a secret that contains another is replaced whole
  for (const secret of [...knownSecrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join("<redacted>");
  return out
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s\/"'@\\]+@/gi, "$1")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s"'?#\\]+)\?[^\s"'\\]*/gi, "$1?<redacted>")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]+/g, "$1 <redacted>");
}

/** A log data object with every string in it passed through {@link redactText}. */
export function redactData<T>(data: T): T {
  if (data === undefined || data === null) return data;
  try {
    return JSON.parse(redactText(JSON.stringify(data))) as T;
  } catch {
    return { redacted: "unloggable value" } as unknown as T;
  }
}

type LogData = Record<string, unknown> | undefined;
const rawLog = logger.child("mcp-manager");
/** This module's logger: every message and data object is redacted on the way out. */
const log = {
  debug: (m: string, d?: LogData): void => rawLog.debug(redactText(m), redactData(d)),
  info: (m: string, d?: LogData): void => rawLog.info(redactText(m), redactData(d)),
  warn: (m: string, d?: LogData): void => rawLog.warn(redactText(m), redactData(d)),
  error: (m: string, d?: LogData): void => rawLog.error(redactText(m), redactData(d)),
};

const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_RETRY_DELAY = 1_000;

/**
 * Register all configured MCP servers with OpenCode, then verify
 * each one reaches "connected" status.
 *
 * Returns per-server results. Never throws — failures are captured
 * in the result array.
 */
export async function registerMcpServers(
  client: OpenCodeBackend,
  servers: Record<string, McpServerConfig>,
  directory?: string,
  opts?: McpManagerOptions,
): Promise<McpRegistrationResult[]> {
  const entries = Object.entries(servers);
  if (entries.length === 0) {
    log.info("No MCP servers configured — skipping registration");
    return [];
  }

  log.info("╔══ MCP Registration Start ══════════════════════════════════╗");
  log.info("MCP servers to register", {
    count: entries.length,
    names: entries.map(([n]) => n),
    directory: directory || "(default)",
  });

  // Log what each server is, never the values it carries: `${VAR}` references were substituted before this point, so the
  // config holds real tokens (environment, headers, command arguments, URL credentials).
  for (const [, config] of entries) rememberSecrets(config);
  for (const [name, config] of entries) {
    log.info(`MCP server '${name}' config`, describeMcpServer(config));
  }

  // Log pre-registration MCP status from OpenCode
  try {
    const preStatus = await client.mcpStatus(directory);
    log.info("MCP status BEFORE registration", { status: JSON.stringify(preStatus) });
  } catch (e) {
    log.warn("Could not get pre-registration MCP status", { error: (e as Error).message });
  }

  const results: McpRegistrationResult[] = [];

  for (const [name, config] of entries) {
    const result = await registerOne(client, name, config, directory, opts);
    results.push(result);
  }

  // Log post-registration MCP status from OpenCode
  try {
    const postStatus = await client.mcpStatus(directory);
    log.info("MCP status AFTER registration", { status: JSON.stringify(postStatus) });
  } catch (e) {
    log.warn("Could not get post-registration MCP status", { error: (e as Error).message });
  }

  const connected = results.filter((r) => r.status === "connected").length;
  const failed = results.filter((r) => r.status !== "connected" && r.status !== "disabled").length;
  log.info("MCP registration summary", {
    total: results.length,
    connected,
    failed,
    results: results.map((r) => ({ name: r.name, status: r.status, error: r.error })),
  });
  log.info("╚══ MCP Registration End ════════════════════════════════════╝");

  return results;
}

/**
 * Query the current status of all MCP servers known to OpenCode.
 */
export async function getMcpStatus(
  client: OpenCodeBackend,
  directory?: string,
): Promise<Record<string, { status: string; error?: string }>> {
  const raw = await client.mcpStatus(directory) as Record<string, { status: string; error?: string }>;
  return raw;
}

// ─── Internal ───────────────────────────────────────────────────────────────

/** A URL without its credentials and query string (both can carry tokens). Unparseable input is not echoed. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}${u.search ? "?<redacted>" : ""}`;
  } catch {
    return "<unparseable url>";
  }
}

/**
 * What a server config is, safe to log: the executable or the host, and the NAMES of the environment variables and headers
 * that are set. Values, command arguments, URL credentials and OAuth secrets are left out.
 */
export function describeMcpServer(config: McpServerConfig): Record<string, unknown> {
  if (config.type === "remote") {
    return {
      type: "remote",
      url: redactUrl(config.url),
      ...(config.enabled !== undefined ? { enabled: config.enabled } : {}),
      ...(config.headers ? { headers: Object.keys(config.headers) } : {}),
      ...(config.oauth !== undefined ? { oauth: config.oauth === false ? false : "configured" } : {}),
      ...(config.timeout !== undefined ? { timeout: config.timeout } : {}),
    };
  }
  return {
    type: "local",
    command: config.command[0] ?? "",
    args: Math.max(0, config.command.length - 1),
    ...(config.enabled !== undefined ? { enabled: config.enabled } : {}),
    ...(config.environment ? { environment: Object.keys(config.environment) } : {}),
    ...(config.timeout !== undefined ? { timeout: config.timeout } : {}),
  };
}

async function registerOne(
  client: OpenCodeBackend,
  name: string,
  config: McpServerConfig,
  directory?: string,
  opts?: McpManagerOptions,
): Promise<McpRegistrationResult> {
  const label = config.type === "remote"
    ? `remote:${redactUrl(config.url)}`
    : `local:${config.command[0] ?? ""}`;

  log.info(`── Registering MCP server '${name}' ──`, { type: config.type, target: label });

  // The payload sent to OpenCode is the config as resolved; only its redacted description is logged.
  const addPayload = config as unknown as Record<string, unknown>;
  log.debug(`MCP '${name}' — mcpAdd payload`, describeMcpServer(config));

  try {
    // 1. Add the server
    const addResult = await client.mcpAdd(name, addPayload, directory) as Record<string, { status: string; error?: string }> | undefined;
    log.info(`MCP '${name}' — mcpAdd succeeded`, { result: JSON.stringify(addResult) });

    // Check if the mcpAdd response already tells us the server is connected.
    // OpenCode returns the full MCP status map from mcpAdd, which includes
    // dynamically added servers — but mcp.status only returns config-file servers.
    if (addResult && typeof addResult === "object" && addResult[name]) {
      const addStatus = addResult[name];
      log.info(`MCP '${name}' — status from mcpAdd response`, { status: addStatus.status, error: addStatus.error });
      if (addStatus.status === "connected") {
        log.info(`MCP '${name}' — CONNECTED ✓ (confirmed from mcpAdd response)`);
        return { name, status: "connected" };
      }
      if (addStatus.status === "disabled") {
        log.info(`MCP '${name}' — DISABLED (from mcpAdd response)`);
        return { name, status: "disabled" };
      }
      if (addStatus.status === "needs_auth" || addStatus.status === "needs_client_registration") {
        log.warn(`MCP '${name}' — requires authentication (from mcpAdd response)`, { status: addStatus.status });
        return { name, status: addStatus.status as McpRegistrationResult["status"], error: addStatus.error };
      }
      if (addStatus.status === "failed") {
        log.error(`MCP '${name}' — FAILED (from mcpAdd response)`, { error: addStatus.error });
        return { name, status: "failed", error: addStatus.error };
      }
      // Status present but not terminal — fall through to polling
      log.info(`MCP '${name}' — non-terminal status from mcpAdd, will poll`, { status: addStatus.status });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error(`MCP '${name}' — mcpAdd FAILED`, { error: msg, stack: e instanceof Error ? e.stack : undefined });
    return { name, status: "failed", error: msg };
  }

  // 2. Wait for it to become connected
  const maxRetries = opts?.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryDelay = opts?.retryDelay ?? DEFAULT_RETRY_DELAY;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const status = await queryServerStatus(client, name, directory);
    log.info(`MCP '${name}' — status check attempt ${attempt}/${maxRetries}`, { status: JSON.stringify(status) });

    if (status.status === "connected") {
      log.info(`MCP '${name}' — CONNECTED ✓`, { attempts: attempt });
      return { name, status: "connected" };
    }

    if (status.status === "disabled") {
      log.info(`MCP '${name}' — DISABLED (config has enabled=false?)`);
      return { name, status: "disabled" };
    }

    // Terminal failure states
    if (status.status === "needs_auth" || status.status === "needs_client_registration") {
      log.warn(`MCP '${name}' — requires authentication`, { status: status.status, error: status.error });
      return { name, status: status.status as McpRegistrationResult["status"], error: status.error };
    }

    if (status.status === "failed" && attempt === maxRetries) {
      log.error(`MCP '${name}' — FAILED after ${maxRetries} attempts`, { error: status.error });
      return { name, status: "failed", error: status.error };
    }

    // Try explicit connect if not yet connected
    if (attempt === 1) {
      try {
        log.info(`MCP '${name}' — attempting explicit connect...`);
        await client.mcpConnect(name, directory);
        log.info(`MCP '${name}' — explicit connect call succeeded`);
      } catch (e) {
        log.warn(`MCP '${name}' — explicit connect failed`, { error: (e as Error).message });
      }
    }

    log.debug(`MCP '${name}' — waiting ${retryDelay}ms before retry`, { attempt, status: status.status });
    await sleep(retryDelay);
  }

  // Exhausted retries — return last known status
  const final = await queryServerStatus(client, name, directory);
  log.info(`MCP '${name}' — final status after all retries`, { status: JSON.stringify(final) });
  if (final.status === "connected") {
    log.info(`MCP '${name}' — CONNECTED (late) ✓`);
    return { name, status: "connected" };
  }
  log.error(`MCP '${name}' — did NOT reach connected state`, { status: final.status, error: final.error });
  return { name, status: final.status as McpRegistrationResult["status"], error: final.error };
}

async function queryServerStatus(
  client: OpenCodeBackend,
  name: string,
  directory?: string,
): Promise<{ status: string; error?: string }> {
  try {
    const all = await client.mcpStatus(directory) as Record<string, { status: string; error?: string }>;
    const serverStatus = all[name] ?? { status: "unknown" };
    log.debug(`MCP '${name}' — queryServerStatus`, { found: !!all[name], status: serverStatus.status, allServers: Object.keys(all) });
    return serverStatus;
  } catch (e) {
    log.warn(`MCP '${name}' — queryServerStatus failed`, { error: e instanceof Error ? e.message : String(e) });
    return { status: "unknown", error: e instanceof Error ? e.message : String(e) };
  }
}
