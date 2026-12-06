/**
 * `interactions.mode: "allow-all"` for OpenCode: no permission is asked and every question is answered, nobody is ever asked.
 * The translation: `features.autoApprovePermissions` and `features.autoAnswerQuestions` are effectively on, and new sessions get
 * the allow-all ruleset (`AUTO_ALLOW_PERMISSIONS`, so OpenCode raises nothing). When `interactions.autoAnswer` rules exist the
 * sessions get the ask ruleset instead (reads stay allowed, everything with a side effect is raised) and core answers each request:
 * rules first (a decline denies), anything else is accepted. A rule on a read-only tool therefore never fires.
 */

import { assertNoAllowAllConflict, type AllowAllConflict } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";

export const isAllowAll = (config: Pick<AgentConfig, "interactions">): boolean => config.interactions?.mode === "allow-all";

/** Explicit settings that contradict allow-all. The defaults are `true`, so a `false` here was chosen on purpose. */
export function allowAllConflicts(config: Pick<AgentConfig, "features" | "interactions">): AllowAllConflict[] {
  const out: AllowAllConflict[] = [];
  if (config.features?.autoApprovePermissions === false) {
    out.push({ setting: "features.autoApprovePermissions", value: false, expected: "true (or unset: allow-all implies it)" });
  }
  if (config.features?.autoAnswerQuestions === false) {
    out.push({ setting: "features.autoAnswerQuestions", value: false, expected: "true (or unset: allow-all implies it)" });
  }
  return out;
}

/** Translate `allow-all` in place and return the config. Refuses a contradiction. Any other mode: untouched. */
export function applyAllowAll(config: Required<AgentConfig>): Required<AgentConfig> {
  if (!isAllowAll(config)) return config;
  assertNoAllowAllConflict(allowAllConflicts(config));
  config.features.autoApprovePermissions = true;
  config.features.autoAnswerQuestions = true;
  return config;
}

/** The effective access, for the start-up log. */
export function describeAllowAll(config: Required<AgentConfig>): string {
  const rules = config.interactions?.autoAnswer?.length ?? 0;
  return rules > 0
    ? `autoApprovePermissions=true, autoAnswerQuestions=true; sessions use the ask ruleset so ${rules} autoAnswer rule(s) can decline, reads allowed, all else accepted`
    : "autoApprovePermissions=true, autoAnswerQuestions=true; sessions are created with the allow-all ruleset (read, edit, bash, glob, grep, list, task, mcp, fetch)";
}
