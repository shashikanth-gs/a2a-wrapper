/**
 * The `workspace` block for Claude: what core prepared, as the parts a query is made of.
 *
 * - Instructions go into the system prompt.
 * - Skills go into one local plugin outside the workspace, so nothing is written there and `settingSources` is not involved.
 *   The model sees them as `workspace:<name>`.
 * - The project's own files stay active. With "project" in `claude.settingSources` Claude loads its own kind itself. Without it they are
 *   added here, because that setting would also run the repository's hooks and apply its environment settings: `CLAUDE.md`, its
 *   imports and `.claude/rules` by naming the workspace as an additional directory, the project's skills through the plugin.
 */

import { readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  assembleSkills,
  besideConfigured,
  findProjectSkills,
  joinInstructions,
  readProjectInstructions,
  type LoadedSkill,
  type PreparedSkill,
  type PreparedWorkspace,
  type SkillReport,
} from "@a2a-wrapper/core";
import type { ClaudeConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import type { QueryLike } from "./client-factory.js";

const log = logger.child("workspace");

/** The plugin's name, which Claude puts in front of the name of every skill in it. */
const PLUGIN = "workspace";
const MANIFEST = JSON.stringify({ name: PLUGIN, version: "1.0.0", description: "Skills of this agent and of the project it works on." }, null, 2);
/** Where projects keep skills. */
const PROJECT_SKILLS = [".claude/skills", ".agents/skills"];
const CLAUDE_SKILLS = `${sep}${join(".claude", "skills")}${sep}`;
/** Claude normally answers within two seconds, also when it is not signed in. */
const ASK_TIMEOUT_MS = 30_000;

/** What the workspace adds to the options of one query. */
export interface WorkspaceParts {
  /** Text that goes after the operator's own prompt setting. */
  instructions?: string;
  /** The local plugin with the skills. */
  pluginDir?: string;
  /** The folder whose `CLAUDE.md` and rules have to be loaded. Not set when Claude does that itself. */
  projectDir?: string;
}

export class ClaudeWorkspace {
  /** As of the last time the project was read without a problem. */
  parts: WorkspaceParts = {};
  private plugin: { skills: string; dir: string } | undefined;

  private constructor(
    private readonly prepared: PreparedWorkspace,
    /** Claude loads the project's own files by itself. */
    private readonly native: boolean,
  ) {}

  /** Throws when the project already has a different skill with the name of a configured one. */
  static async open(prepared: PreparedWorkspace, settingSources: ClaudeConfig["settingSources"]): Promise<ClaudeWorkspace> {
    const workspace = new ClaudeWorkspace(prepared, settingSources?.includes("project") === true);
    workspace.parts = await workspace.read();
    return workspace;
  }

  /** The parts for the next query. The project is read again: it changes while the server runs. */
  async current(): Promise<WorkspaceParts> {
    try {
      this.parts = await this.read();
    } catch (error) {
      log.warn(`the project's files are used as they were before: ${(error as Error).message}`);
    }
    return this.parts;
  }

  /** The configured skills, as Claude names them and where it has to load them from: for `confirmSkills`. */
  expected(): Array<{ skill: PreparedSkill; name: string; dir: string }> {
    return this.prepared.skills.map((skill) => ({ skill, name: `${PLUGIN}:${skill.name}`, dir: join(this.parts.pluginDir ?? "", "skills", skill.name) }));
  }

  private async read(): Promise<WorkspaceParts> {
    const { prepared, native } = this;
    const project = prepared.includeProject ? prepared.directory : undefined;
    // Also when Claude loads the project's skills itself: two different skills with one name are an error either way.
    const projectSkills = project ? besideConfigured(prepared.skills, await findProjectSkills(prepared, PROJECT_SKILLS)) : [];
    // Of the project's skills Claude itself only knows those in `.claude/skills`.
    const missing = native ? projectSkills.filter((skill) => !skill.source.path.includes(CLAUDE_SKILLS)) : projectSkills;
    const skills = [...prepared.skills, ...missing];
    const instructions = joinInstructions(project && !native ? await agentsMd(project) : undefined, prepared.instructions);
    return {
      ...(instructions !== undefined ? { instructions } : {}),
      ...(skills.length > 0 ? { pluginDir: await this.assemble(skills) } : {}),
      ...(project && !native ? { projectDir: project } : {}),
    };
  }

  /** The plugin with these skills. Only put together when they change: the folder of a copy is named after its content. */
  private async assemble(skills: PreparedSkill[]): Promise<string> {
    const key = skills.map((skill) => skill.dir).join("\n");
    if (this.plugin?.skills !== key) {
      const dir = await assembleSkills(this.prepared.stateDir, PLUGIN, skills, { ".claude-plugin/plugin.json": MANIFEST });
      // The real path: a permission rule for a path with a link in it would not cover the files behind the link.
      this.plugin = { skills: key, dir: await realpath(dir) };
    }
    return this.plugin.dir;
  }
}

/** The project's `AGENTS.md`, under Claude's own rule: only when the project has no `CLAUDE.md`. */
async function agentsMd(project: string): Promise<string | undefined> {
  const claudeMd = await readProjectInstructions(project, ["CLAUDE.md", ".claude/CLAUDE.md"]);
  return claudeMd.length > 0 ? undefined : (await readProjectInstructions(project, ["AGENTS.md"]))[0]?.text;
}

/** Permission to read the files next to a `SKILL.md`: the plugin is outside the workspace. `//` starts an absolute path. */
export function readRule(dir: string): string {
  const path = dir
    .replace(/\\/g, "/")
    .replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
    .replace(/[[\]*?]/g, "\\$&");
  return `Read(/${path}/**)`;
}

/** Only a person may start this skill, by its command: Claude does not tell the model about it. */
async function isManual(skill: PreparedSkill): Promise<boolean> {
  return /^disable-model-invocation:[ \t]*["']?true\b/im.test(await readFile(join(skill.dir, "SKILL.md"), "utf8"));
}

/**
 * Ask Claude which skills it has. `open` starts a query that has no message yet, so this calls no model. Never throws: what
 * goes wrong is the reason why Claude could not be asked.
 */
export async function askForSkills(open: () => QueryLike, configured: PreparedSkill[], timeoutMs = ASK_TIMEOUT_MS): Promise<SkillReport> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const query = open();
    if (!query.getContextUsage || !query.supportedCommands) return { unavailable: "this Claude client has no call for it" };
    const [usage, commands] = await Promise.race([
      Promise.all([query.getContextUsage({ detail: "summary" }), query.supportedCommands()]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs / 1000} seconds`)), timeoutMs);
      }),
    ]);
    // What the model sees. `skills` is left out when that is none.
    const loaded: LoadedSkill[] = (usage.skills?.skillFrontmatter ?? []).map(({ name, path }) => ({ name, ...(path ? { path } : {}) }));
    // The commands also have what the model does not see, so they only count for a skill that is meant to be one.
    for (const skill of configured) {
      const name = `${PLUGIN}:${skill.name}`;
      if (commands.some((command) => command.name === name) && (await isManual(skill))) loaded.push({ name });
    }
    return { loaded };
  } catch (error) {
    return { unavailable: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
