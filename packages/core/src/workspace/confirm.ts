/**
 * After the agent has started: does it have the skills it was given?
 *
 * @module workspace/confirm
 */

import path from "node:path";
import { createLogger } from "../utils/logger.js";
import type { LoadedSkill, PreparedSkill } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

/** What the agent answered, or why it could not be asked. */
export type SkillReport = { loaded: LoadedSkill[] } | { unavailable: string };

/**
 * Compare what the agent loaded with the config. A configured skill it does not have is an error, so the server does not
 * start without it. When the agent cannot be asked, that is logged and the server starts.
 *
 * @param expected a configured skill and the name the agent uses for it, and the folder it was given when the agent
 *   reports folders: a skill of that name from somewhere else is then not the configured one
 * @param options.strict false for the deprecated `memory` block (`PreparedWorkspace.includeProject`): a missing skill is then a
 *   warning, as it always was
 */
export function confirmSkills(expected: Array<{ skill: PreparedSkill; name?: string; dir?: string }>, report: SkillReport, { strict = true }: { strict?: boolean } = {}): void {
  if ("unavailable" in report) {
    if (expected.length > 0) log.warn(`could not check which skills the agent loaded: ${report.unavailable}`, { configured: expected.map((e) => e.skill.name) });
    return;
  }
  const missing: string[] = [];
  for (const { skill, name = skill.name, dir } of expected) {
    const found = report.loaded.filter((loaded) => loaded.name === name);
    const other = found.find((loaded) => dir !== undefined && loaded.path !== undefined && !sameFolder(dir, loaded.path));
    if (found.length === 0) missing.push(`"${skill.name}" was not loaded`);
    else if (other && !found.some((loaded) => loaded.path !== undefined && sameFolder(dir!, loaded.path))) {
      missing.push(`"${skill.name}" was loaded from ${other.path} instead of ${dir}`);
    }
  }
  if (missing.length > 0) {
    const problem = `the agent does not have every configured skill: ${missing.join("; ")}`;
    if (strict) throw new Error(problem);
    log.warn(problem);
  }
  const names = new Set(expected.map((e) => e.name ?? e.skill.name));
  const own = report.loaded.filter((loaded) => !names.has(loaded.name));
  log.info("skills loaded", {
    configured: expected.map((e) => e.skill.name),
    // Of the project, of the user running the server, or built into the agent.
    others: own.map((loaded) => (loaded.path ? `${loaded.name} (${loaded.path})` : loaded.name)),
  });
}

/** An agent reports the folder or the `SKILL.md` in it, with either kind of slash and any case of the drive letter. */
function sameFolder(dir: string, reported: string): boolean {
  const normal = (value: string) => {
    const full = path.resolve(value).replace(/[\\/]SKILL\.md$/i, "").replace(/\\/g, "/");
    return process.platform === "win32" ? full.toLowerCase() : full;
  };
  return normal(dir) === normal(reported);
}
