/**
 * `interactions.mode: "allow-all"` for Antigravity: no permission is asked, no question blocks a turn, every tool is allowed.
 *
 * The translation: `antigravity.policies.mode` is effectively `allowAll` (the SDK's `policy.allow_all()`), and the model's
 * `ask_question` is not enabled, so a turn never waits for an answer. The explicit deny layer on top stays:
 *
 * - `policies.mode: "custom"` whose rules are ALL `deny` rules is accepted: those tools stay denied, everything else is allowed.
 *   (The bridge then holds every tool call that could act and core accepts it, because the SDK has no "allow all except"; no
 *   person is involved, nothing is presented.)
 * - `interactions.autoAnswer` rules work the same way: core evaluates them first, so a decline denies.
 * - `policies.mode: "denyAll"`, `"sdkDefault"` is not a contradiction (nothing explicit), and a custom list with any `allow`
 *   rule is: an allow list narrows access to the listed tools, allow-all means all of them. Those are refused.
 */

import { assertNoAllowAllConflict, type AllowAllConflict } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";

export const isAllowAll = (config: Pick<AgentConfig, "interactions">): boolean => config.interactions?.mode === "allow-all";

/** The deny rules an allow-all session keeps (`policies.mode: "custom"` with deny rules only). */
export function denyRulesOf(config: Pick<AgentConfig, "antigravity">): string[] {
  const p = config.antigravity?.policies;
  return p?.mode === "custom" ? (p.rules ?? []).filter((r) => r.decision === "deny").map((r) => r.tool) : [];
}

/** Explicit policies that contradict allow-all. */
export function allowAllConflicts(config: Pick<AgentConfig, "antigravity">): AllowAllConflict[] {
  const p = config.antigravity?.policies;
  if (!p) return [];
  if (p.mode === "denyAll") return [{ setting: "antigravity.policies.mode", value: "denyAll", expected: '"allowAll" (or unset: allow-all sets it)' }];
  if (p.mode === "custom") {
    const allows = (p.rules ?? []).filter((r) => r.decision === "allow");
    if (allows.length > 0) {
      return [
        {
          setting: "antigravity.policies (custom allow rules)",
          value: allows.map((r) => r.tool),
          expected: "no allow list (it narrows access); only deny rules are accepted on top of allow-all",
        },
      ];
    }
  }
  return [];
}

/** Translate `allow-all` in place and return the config. Refuses a contradiction. Any other mode: untouched. */
export function applyAllowAll(config: Required<AgentConfig>): Required<AgentConfig> {
  if (!isAllowAll(config)) return config;
  assertNoAllowAllConflict(allowAllConflicts(config));
  if (config.antigravity.policies?.mode !== "custom") config.antigravity.policies = { mode: "allowAll" };
  return config;
}

/**
 * Does the bridge have to hold tool calls so that core can decline some? Only when something explicit denies: deny rules in the
 * policies, or `interactions.autoAnswer` rules. Otherwise the SDK's own `allow_all` runs and nothing round-trips.
 */
export function needsGate(config: Pick<AgentConfig, "antigravity" | "interactions">): boolean {
  return (config.interactions?.autoAnswer?.length ?? 0) > 0 || denyRulesOf(config).length > 0;
}

/** The effective access, for the start-up log. */
export function describeAllowAll(config: Required<AgentConfig>): string {
  const deny = denyRulesOf(config);
  const rules = config.interactions?.autoAnswer?.length ?? 0;
  const base = "policies=allowAll, ask_question not enabled (no question blocks a turn)";
  const extra = [
    deny.length ? `deny rules kept: ${deny.join(", ")}` : "",
    rules ? `${rules} autoAnswer rule(s) evaluated first` : "",
  ].filter(Boolean);
  return extra.length ? `${base}; ${extra.join("; ")}` : base;
}
