/**
 * The `workspace` block for Copilot. Nothing is written into the workspace: the instructions become part of the system
 * message and the skills are folders named in the session options, both in `buildSessionOptions`.
 *
 * Copilot loads the project's instruction files by itself, except when `systemPromptMode: "replace"` takes the place of
 * its system message. It never loads the project's skills here: that needs `enableConfigDiscovery`, which would also turn
 * on the agents of the repository. So the project's skill folders are named next to the configured ones.
 */

import path from "node:path";
import {
  besideConfigured,
  findProjectSkills,
  matchAutoAnswer,
  readProjectInstructions,
  resolveInteractionPolicy,
  type PreparedSkill,
  type PreparedWorkspace,
  type SkillReport,
} from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { permissionInteraction, permissionResult, rejection } from "./interactions.js";
import { sessionHooks } from "./session-options.js";
import type { CopilotClientLike } from "./types.js";

/** The instruction files Copilot reads, in the workspace and in the folders above it up to the root of the repository. */
const INSTRUCTION_FILES = [".github/copilot-instructions.md", "AGENTS.md", "CLAUDE.md"];
/** Where Copilot looks for a project's skills, in its order. */
const SKILL_FOLDERS = [".github/skills", ".agents/skills", ".claude/skills"];

/** The project's skills that go next to the configured ones, as the project is now. Throws when a name is taken twice. */
export async function readProjectSkills(prepared: PreparedWorkspace): Promise<PreparedSkill[]> {
  if (!prepared.includeProject) return [];
  return besideConfigured(prepared.skills, await findProjectSkills(prepared, SKILL_FOLDERS));
}

/** The text of the project's instruction files, for a session where Copilot leaves them out. */
export async function readProjectText(prepared: PreparedWorkspace): Promise<string | undefined> {
  if (!prepared.includeProject || !prepared.directory) return undefined;
  const files = await readProjectInstructions(prepared.directory, INSTRUCTION_FILES);
  return files.length > 0 ? files.map(({ file, text }) => `From ${file}:\n\n${text.trim()}`).join("\n\n") : undefined;
}

/**
 * Which skills a session with these folders has. Asked of a session that is deleted again, without a sign-in or a model
 * call. The runtime can also list skills without a session, but that list prefers the personal skills of the user running
 * the server, which the sessions here do not get.
 *
 * `problems` is what the runtime says about the `SKILL.md` files it does not accept. It is stricter than core: it wants a
 * description of at most 1024 characters and frontmatter that is valid YAML as it stands.
 */
export async function loadedSkills(client: CopilotClientLike, directories: string[], workingDirectory: string | undefined, timeoutMs = 15_000): Promise<{ report: SkillReport; problems: string[] }> {
  const unavailable = (reason: string) => ({ report: { unavailable: reason }, problems: [] });
  const ask = async (): Promise<{ report: SkillReport; problems: string[] }> => {
    const session = await client.createSession({
      ...(workingDirectory ? { workingDirectory } : {}),
      skills: { directories },
      hooks: sessionHooks(),
      permissions: { onRequest: async () => rejection() },
    });
    try {
      const skills = session.rpc?.skills;
      if (!skills?.list) return unavailable("this Copilot runtime cannot list them");
      const loaded = (await skills.list()).skills.filter((skill) => skill.enabled !== false).map(({ name, path: file }) => ({ name, ...(file ? { path: file } : {}) }));
      // The list leaves a refused skill out without a word. A folder is named after its skill, so this finds them.
      const complete = directories.every((dir) => loaded.some((skill) => skill.name === path.basename(dir)));
      const problems = complete ? [] : (await skills.reload?.().catch(() => undefined))?.errors ?? [];
      return { report: { loaded }, problems };
    } finally {
      await session.disconnect().catch(() => {});
      await client.deleteSession?.(session.sessionId).catch(() => {});
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ReturnType<typeof unavailable>>((resolve) => {
    timer = setTimeout(() => resolve(unavailable(`no answer from Copilot within ${timeoutMs} ms`)), timeoutMs);
  });
  try {
    return await Promise.race([ask().catch((e) => unavailable((e as Error)?.message ?? String(e))), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Does an `autoAnswer` rule refuse shell commands, and with them every script of a skill? */
export function refusesScripts(interactions: AgentConfig["interactions"]): boolean {
  if (!interactions?.autoAnswer?.length) return false;
  const policy = resolveInteractionPolicy({ mode: interactions.mode ?? "auto", autoAnswer: interactions.autoAnswer as never });
  const answer = matchAutoAnswer(policy, permissionInteraction({ kind: "shell" }) as never);
  return answer !== undefined && permissionResult(answer, true).kind === "reject";
}
