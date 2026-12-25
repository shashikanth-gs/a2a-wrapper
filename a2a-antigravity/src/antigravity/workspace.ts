/**
 * The `workspace` config block (and the deprecated `memory` block) for Antigravity.
 *
 * The SDK reads no instruction file and looks for no skill by itself: an agent has what its config names. So everything goes
 * in there, and nothing is written into the workspace:
 *
 * - instructions into `system_instructions`, as the text that is appended to the SDK's own prompt (the form that replaces it
 *   would also remove what tells the model about its skills): `antigravity.systemInstructions`, then the project's
 *   `AGENTS.md` and `GEMINI.md` (from the root of its repository down to the workspace), then the block's.
 * - skills into `skills_paths`, one absolute path per skill: `antigravity.skillsPaths`, then the block's, then the project's.
 *
 * The SDK cannot be asked which skills it loaded. The log says what it was given.
 */

import { promises as fs, realpathSync } from "node:fs";
import path from "node:path";
import {
  besideConfigured,
  describeSource,
  findProjectSkills,
  joinInstructions,
  parseSkillManifest,
  prepareWorkspace,
  readProjectInstructions,
  type PreparedSkill,
  type PreparedWorkspace,
} from "@a2a-wrapper/core";
import type { AgentConfig, AntigravityConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import type { SessionSettings } from "./bridge-protocol.js";

const log = logger.child("workspace");

/** Where a project keeps them for Antigravity. */
const PROJECT_INSTRUCTIONS = ["AGENTS.md", "GEMINI.md"];
const PROJECT_SKILLS = [".agents/skills"];

export class SessionWorkspace {
  /** The project's skills when they last fitted next to the configured ones. */
  private projectSkills: PreparedSkill[] = [];
  /** The skills in `antigravity.skillsPaths`, as they were at start. */
  private operatorSkills: OperatorSkill[] = [];
  /** Project skills the log already said are left out. */
  private readonly leftOut = new Set<string>();
  /** What the log last said was handed over. */
  private reported = "";

  constructor(
    private readonly prepared: PreparedWorkspace,
    private readonly config: AntigravityConfig,
  ) {}

  /**
   * What a new or resumed SDK session gets. Read again for each one, because the project changes while the server runs. A
   * project skill that has the name of a different configured one stops the start; in a running server it is a warning, and
   * sessions go on with the project skills there were before.
   */
  async settings(atStart = false): Promise<SessionSettings> {
    const { directory, includeProject, instructions } = this.prepared;
    if (atStart) await this.readSkillsPaths();
    if (includeProject) await this.readProjectSkills(atStart);
    const project = includeProject && directory ? await readProjectInstructions(directory, PROJECT_INSTRUCTIONS) : [];

    const skillRoots = this.skills().map((skill) => skill.dir);
    const skillsPaths = [...(this.config.skillsPaths ?? []), ...skillRoots];
    const systemInstructions = joinInstructions(this.config.systemInstructions, ...project.map((p) => p.text), instructions);
    this.report([
      ...(this.config.systemInstructions?.trim() ? ["antigravity.systemInstructions"] : []),
      ...project.map((p) => p.file),
      ...(instructions ? [includeProject ? "workspace.instructions" : "memory.instructions"] : []),
    ]);
    return {
      antigravity: {
        // The block's folder is the one the agent works in; `antigravity.workspaces` can name more.
        ...(includeProject && directory
          ? { workspaces: [directory, ...(this.config.workspaces ?? []).filter((other) => path.relative(directory, other) !== "")] }
          : {}),
        ...(systemInstructions !== undefined ? { systemInstructions } : {}),
        ...(skillsPaths.length > 0 ? { skillsPaths } : {}),
      },
      skillRoots,
    };
  }

  /** The skills a session gets from the block and from the project. */
  skills(): PreparedSkill[] {
    return [...this.prepared.skills, ...this.projectSkills];
  }

  private async readProjectSkills(atStart: boolean): Promise<void> {
    const found = await findProjectSkills(this.prepared, PROJECT_SKILLS);
    try {
      const beside: PreparedSkill[] = [];
      for (const skill of besideConfigured(this.prepared.skills, found)) {
        if (!this.inSkillsPaths(skill) && !(await this.replacedByOperator(skill))) beside.push(skill);
      }
      this.projectSkills = beside;
    } catch (error) {
      if (atStart) throw error;
      log.warn(`${(error as Error).message} Until then sessions get the project skills there were before.`);
    }
  }

  /**
   * The SDK gets `antigravity.skillsPaths` as they are. When a different skill there has the name of a configured one, nobody
   * would know which of the two the agent uses.
   */
  private async readSkillsPaths(): Promise<void> {
    this.operatorSkills = await skillsAt(this.config.skillsPaths ?? []);
    for (const skill of this.prepared.skills) {
      const other = await this.differentOperatorSkill(skill);
      if (!other) continue;
      const problem = `two different skills are called "${skill.name}": ${other.dir} (antigravity.skillsPaths) and ` +
        `${describeSource(skill.source)}. Rename one of them, or remove one from the config.`;
      if (this.prepared.includeProject) throw new Error(problem);
      log.warn(problem);
    }
  }

  /** Whether the operator has a skill of this name in `antigravity.skillsPaths`. That one is used, and not the project's. */
  private async replacedByOperator(skill: PreparedSkill): Promise<boolean> {
    if (!this.operatorSkills.some((other) => hasName(other, skill))) return false;
    const other = await this.differentOperatorSkill(skill);
    const key = `${skill.source.path}\0${skill.hash}`;
    if (other && !this.leftOut.has(key)) {
      this.leftOut.add(key);
      log.warn(`The project's skill "${skill.name}" (${skill.source.path}) is left out: antigravity.skillsPaths has a different ` +
        `one with that name (${other.dir}).`);
    }
    return true;
  }

  private async differentOperatorSkill(skill: PreparedSkill): Promise<OperatorSkill | undefined> {
    for (const other of this.operatorSkills) {
      if (!hasName(other, skill)) continue;
      // Core reads it like a configured skill. One that it cannot read is not the same as one that it could.
      other.hash ??= prepareWorkspace({ workspace: { skills: [other.dir] }, stateDir: this.prepared.stateDir })
        .then((read) => read?.skills[0]?.hash, () => undefined);
      if ((await other.hash) !== skill.hash) return other;
    }
    return undefined;
  }

  /** `antigravity.skillsPaths` may already name the project's skills: a folder of skills, or one skill. */
  private inSkillsPaths(skill: PreparedSkill): boolean {
    return (this.config.skillsPaths ?? []).some((configured) => {
      const dir = realOr(path.resolve(configured));
      return path.relative(dir, skill.source.path) === "" || path.relative(dir, path.dirname(skill.source.path)) === "";
    });
  }

  private report(instructions: string[]): void {
    const given = {
      instructions,
      skills: this.prepared.skills.map((skill) => skill.name),
      projectSkills: this.projectSkills.map((skill) => skill.name),
      ...(this.config.skillsPaths?.length ? { "antigravity.skillsPaths": this.config.skillsPaths } : {}),
    };
    const text = JSON.stringify(given);
    if (text === this.reported) return;
    this.reported = text;
    log.info("Handed to the SDK for new sessions", given);
  }
}

/** A skill in `antigravity.skillsPaths`. */
interface OperatorSkill {
  dir: string;
  /** What the SDK may call it: the name of its folder, and the one in its `SKILL.md`. Lower case. */
  names: string[];
  /** The same as {@link PreparedSkill.hash}. Read when a name is used twice. */
  hash?: Promise<string | undefined>;
}

const hasName = (other: OperatorSkill, skill: PreparedSkill): boolean => other.names.includes(skill.name.toLowerCase());

/** The skills these paths stand for: each is a skill folder, or a folder of them. What is not there is left to the SDK. */
async function skillsAt(paths: string[]): Promise<OperatorSkill[]> {
  const out: OperatorSkill[] = [];
  const add = async (dir: string): Promise<boolean> => {
    const manifest = await fs.readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => undefined);
    if (manifest === undefined) return false;
    const { name } = parseSkillManifest(manifest).rawFrontmatter;
    out.push({ dir, names: [path.basename(dir), ...(typeof name === "string" ? [name] : [])].map((n) => n.toLowerCase()) });
    return true;
  };
  for (const configured of paths) {
    const root = path.resolve(configured);
    if (await add(root)) continue;
    for (const name of await fs.readdir(root).catch(() => [])) await add(path.join(root, name));
  }
  return out;
}

function realOr(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/**
 * The setting that has to change before the agent can run the scripts of a skill, or `undefined` when it may run commands, or
 * when a person or a rule decides about each one.
 */
export function commandsBlockedBy(config: Pick<AgentConfig, "antigravity" | "interactions">): string | undefined {
  const { capabilities, policies } = config.antigravity ?? {};
  if (capabilities?.enabledTools && !capabilities.enabledTools.includes("run_command")) {
    return 'add "run_command" to antigravity.capabilities.enabledTools';
  }
  if (capabilities?.disabledTools?.includes("run_command")) return 'remove "run_command" from antigravity.capabilities.disabledTools';

  // The SDK's order: a rule for the tool itself before `*`, and deny before allow.
  const mode = policies?.mode ?? "sdkDefault";
  const has = (decision: string, tool: string): boolean =>
    mode === "custom" && (policies?.rules ?? []).some((rule) => rule.decision === decision && rule.tool === tool);
  if (has("deny", "run_command")) return 'remove the "deny" rule for "run_command" from antigravity.policies.rules';
  if (has("allow", "run_command")) return undefined;
  if (has("deny", "*")) return 'add an "allow" rule for "run_command" to antigravity.policies.rules';
  const allow = 'set antigravity.policies to mode "custom" with an "allow" rule for "run_command"';
  if (mode === "denyAll") return allow;
  const decided = config.interactions?.mode === "ask" || (config.interactions?.autoAnswer?.length ?? 0) > 0;
  return mode === "sdkDefault" && !decided ? `${allow}, or interactions.mode to "ask"` : undefined;
}
