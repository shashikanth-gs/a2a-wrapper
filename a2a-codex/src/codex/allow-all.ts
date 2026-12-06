/**
 * `interactions.mode: "allow-all"` for Codex: no permission is asked and everything is accepted. Codex has no interaction flow
 * (`codex exec` never asks anybody), so allow-all is only the access it runs with: `sandboxMode: "danger-full-access"`,
 * `approvalPolicy: "never"` and `networkAccessEnabled: true`, and every MCP server's tools are pre-approved
 * (`defaultToolsApprovalMode: "approve"` where unset; under `never` Codex cannot prompt, so an unapproved MCP tool call would fail).
 * It is what the Docker image config sets by hand.
 *
 * A decline rule is refused (nothing could honour it). `interactions.mode: "ask"` has nothing to ask through: it runs as `auto`
 * and the provider says so at start-up (not refused: a shared INTERACTIONS_MODE for several wrappers must not stop this one).
 */

import { assertNoAllowAllConflict, type AllowAllConflict } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";

/** What the built-in defaults ship; indistinguishable from "not set" once the layers are merged. */
const DEFAULT_SANDBOX_MODE = "workspace-write";

export const isAllowAll = (config: Pick<AgentConfig, "interactions">): boolean => config.interactions?.mode === "allow-all";

/**
 * What contradicts allow-all in `config`.
 *
 * @param explicit `true` when `config` holds only what the operator wrote (file, environment, flags: no defaults merged), so
 *   `workspace-write` and `networkAccessEnabled: false` were chosen on purpose. `false` for a fully merged config, where those two are
 *   the defaults and cannot be told from "not set": only `read-only` (and a decline rule) counts.
 */
export function allowAllConflicts(config: Pick<AgentConfig, "codex" | "interactions" | "mcp">, explicit: boolean): AllowAllConflict[] {
  const out: AllowAllConflict[] = [];
  const sandbox = config.codex?.sandboxMode;
  if (sandbox !== undefined && sandbox !== "danger-full-access" && (explicit || sandbox !== DEFAULT_SANDBOX_MODE)) {
    out.push({ setting: "codex.sandboxMode", value: sandbox, expected: '"danger-full-access" (or unset: allow-all sets it)' });
  }
  const approval = config.codex?.approvalPolicy as string | undefined;
  if (approval !== undefined && approval !== "never" && approval !== "on-failure") {
    out.push({ setting: "codex.approvalPolicy", value: approval, expected: '"never" (or unset: allow-all sets it)' });
  }
  if (explicit && config.codex?.networkAccessEnabled === false) {
    out.push({ setting: "codex.networkAccessEnabled", value: false, expected: "true (or unset: allow-all sets it)" });
  }
  for (const [name, server] of Object.entries(config.mcp ?? {})) {
    if (server.enabled === false) continue;
    if (server.defaultToolsApprovalMode !== undefined && server.defaultToolsApprovalMode !== "approve") {
      out.push({ setting: `mcp.${name}.defaultToolsApprovalMode`, value: server.defaultToolsApprovalMode, expected: '"approve" (or unset: allow-all sets it)' });
    }
    for (const [tool, mode] of Object.entries(server.toolApprovalModes ?? {})) {
      if (mode !== "approve") out.push({ setting: `mcp.${name}.toolApprovalModes.${tool}`, value: mode, expected: '"approve"' });
    }
  }
  if ((config.interactions?.autoAnswer ?? []).some((r) => (r.answer as { decline?: boolean }).decline === true)) {
    out.push({
      setting: "interactions.autoAnswer (a decline rule)",
      value: "decline",
      expected: "no decline rule: Codex never asks, so a rule cannot deny; use codex.sandboxMode",
    });
  }
  return out;
}

/** Throw when the config contradicts allow-all. Does nothing for any other mode. */
export function assertAllowAllCompatible(config: Pick<AgentConfig, "codex" | "interactions" | "mcp">, explicit: boolean): void {
  if (isAllowAll(config)) assertNoAllowAllConflict(allowAllConflicts(config, explicit));
}

/** Translate `allow-all` in place and return the config. Refuses a contradiction. Any other mode: untouched. */
export function applyAllowAll(config: Required<AgentConfig>): Required<AgentConfig> {
  assertAllowAllCompatible(config, false);
  if (!isAllowAll(config)) return config;
  config.codex.sandboxMode = "danger-full-access";
  config.codex.approvalPolicy = "never";
  config.codex.networkAccessEnabled = true;
  for (const server of Object.values(config.mcp ?? {})) {
    if (server.enabled !== false && server.defaultToolsApprovalMode === undefined) server.defaultToolsApprovalMode = "approve";
  }
  return config;
}

/** The effective access, for the start-up log. */
export function describeAllowAll(config: Required<AgentConfig>): string {
  const c = config.codex;
  return `sandboxMode=${c.sandboxMode}, approvalPolicy=${c.approvalPolicy}, networkAccessEnabled=${c.networkAccessEnabled}, MCP tools pre-approved`;
}
