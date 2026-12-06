/**
 * `interactions.mode: "allow-all"` for Claude: no permission is asked and everything is accepted. Core says "nobody is ever asked";
 * this file is the Claude translation: `permissionMode: "bypassPermissions"` (with `dangerouslyAllowBypassPermissions` implied),
 * and the `AskUserQuestion` tool removed, so the model never waits for a person. `allowedTools` / `disallowedTools` still apply
 * (`disallowedTools` is how a tool stays denied: `bypassPermissions` never asks, so `autoAnswer` decline rules cannot be honoured
 * and are refused).
 */

import { assertNoAllowAllConflict, type AllowAllConflict } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";

/** The `claude.permissionMode` the built-in defaults ship; indistinguishable from "not set" once the layers are merged. */
const DEFAULT_PERMISSION_MODE = "acceptEdits";

export const isAllowAll = (config: Pick<AgentConfig, "interactions">): boolean => config.interactions?.mode === "allow-all";

/**
 * What contradicts allow-all in `config`.
 *
 * @param explicit `true` when `config` holds only what the operator wrote (file, environment, flags: no defaults merged), so
 *   `acceptEdits` and `dangerouslyAllowBypassPermissions: false` were chosen on purpose. `false` for a fully merged config, where
 *   those two are the defaults and cannot be told from "not set": only a mode that was clearly chosen (plan, default, dontAsk) counts.
 */
export function allowAllConflicts(config: Pick<AgentConfig, "claude" | "interactions">, explicit: boolean): AllowAllConflict[] {
  const out: AllowAllConflict[] = [];
  const mode = config.claude?.permissionMode;
  if (mode !== undefined && mode !== "bypassPermissions" && (explicit || mode !== DEFAULT_PERMISSION_MODE)) {
    out.push({ setting: "claude.permissionMode", value: mode, expected: '"bypassPermissions" (or unset: allow-all sets it)' });
  }
  if (explicit && config.claude?.dangerouslyAllowBypassPermissions === false) {
    out.push({ setting: "claude.dangerouslyAllowBypassPermissions", value: false, expected: "true (or unset: allow-all implies it)" });
  }
  if ((config.interactions?.autoAnswer ?? []).some((r) => (r.answer as { decline?: boolean }).decline === true)) {
    out.push({
      setting: "interactions.autoAnswer (a decline rule)",
      value: "decline",
      expected: "no decline rule: bypassPermissions never asks, so a rule cannot deny; use claude.disallowedTools",
    });
  }
  return out;
}

/** Throw when the config contradicts allow-all. Does nothing for any other mode. */
export function assertAllowAllCompatible(config: Pick<AgentConfig, "claude" | "interactions">, explicit: boolean): void {
  if (isAllowAll(config)) assertNoAllowAllConflict(allowAllConflicts(config, explicit));
}

/**
 * Translate `allow-all` in place (the provider, the server and the log all read the same object) and return the config.
 * Refuses a contradiction. Any other mode: untouched.
 */
export function applyAllowAll(config: Required<AgentConfig>): Required<AgentConfig> {
  if (!isAllowAll(config)) return config;
  assertAllowAllCompatible(config, false);
  const disallowed = config.claude.disallowedTools ?? [];
  config.claude.permissionMode = "bypassPermissions";
  config.claude.dangerouslyAllowBypassPermissions = true;
  config.claude.disallowedTools = disallowed.includes("AskUserQuestion") ? disallowed : [...disallowed, "AskUserQuestion"];
  return config;
}

/** The effective access, for the start-up log. */
export function describeAllowAll(config: Required<AgentConfig>): string {
  const c = config.claude;
  return (
    `permissionMode=${c.permissionMode}, dangerouslyAllowBypassPermissions=true, AskUserQuestion disabled` +
    (c.allowedTools?.length ? `, allowedTools=[${c.allowedTools.join(", ")}]` : "") +
    (c.disallowedTools?.length ? `, disallowedTools=[${c.disallowedTools.join(", ")}]` : "")
  );
}
