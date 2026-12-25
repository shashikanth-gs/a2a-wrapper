/**
 * `--fetch-skills`: get everything the `workspace` block names into the wrapper's folder and stop. For building an image
 * that then starts without a network.
 *
 * @module workspace/fetch
 */

import { describeSource, prepareWorkspace, type PrepareOptions } from "./prepare.js";

/** Fetch and check, and return the report to print. Throws like the server start would. */
export async function fetchSkills(options: PrepareOptions): Promise<string> {
  const prepared = await prepareWorkspace({ ...options, allowMissingDirectory: true });
  if (!prepared) return 'The config has no "workspace" block: nothing to fetch.';
  const lines = prepared.skills.map((skill) => `  ${skill.name}  ${describeSource(skill.source)}`);
  return [
    ...(prepared.instructions !== undefined ? ["Instructions: ok"] : []),
    lines.length > 0 ? `Skills in ${prepared.stateDir}:` : "No skills configured.",
    ...lines,
  ].join("\n");
}
