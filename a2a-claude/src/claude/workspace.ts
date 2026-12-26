/**
 * The `workspace` block for Claude: what core prepared, as the parts a query is made of.
 *
 * - Instructions go into the system prompt.
 * - Skills go into one local plugin outside the workspace, so nothing is written there and `settingSources` is not involved.
 *   The model sees them as `workspace:<name>`.
 * - The project's own files stay active. With "project" in `claude.settingSources` Claude loads its own kind itself. Without it they are
 *   added here, because that setting would also run the repository's hooks and apply its environment settings: `CLAUDE.md`, its
 *   imports and `.claude/rules` by naming the workspace as an additional directory, the instruction files above the workspace as
 *   text, the project's skills through the plugin.
 */

import { access, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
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
/** Where projects keep skills: Claude's own folder, and the one that agents share. */
const CLAUDE_SKILLS = ".claude/skills";
const SHARED_SKILLS = ".agents/skills";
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
    /** An enabled marketplace plugin with the name of ours. Claude would load only one of them. */
    private readonly rival: string | undefined,
  ) {}

  /**
   * Throws when the project already has a different skill with the name of a configured one, and when a setting would take the
   * skills away again. The deprecated `memory` block has always started with such settings, so there it is a warning.
   */
  static async open(prepared: PreparedWorkspace, claude: ClaudeConfig): Promise<ClaudeWorkspace> {
    const rival = Object.entries(claude.enabledPlugins ?? {}).find(([key, enabled]) => enabled === true && key.slice(0, key.lastIndexOf("@")) === PLUGIN)?.[0];
    if (prepared.skills.length > 0 && claude.disallowedTools?.includes("Skill")) {
      const problem = 'claude.disallowedTools has "Skill", which turns off every skill, and the config has skills for Claude. Remove one of the two.';
      if (prepared.includeProject) throw new Error(problem);
      log.warn(problem);
    }
    if (prepared.skills.length > 0 && !prepared.includeProject && rival) log.warn(nameTaken(rival));

    const workspace = new ClaudeWorkspace(prepared, claude.settingSources?.includes("project") === true, rival);
    workspace.parts = await workspace.read();
    return workspace;
  }

  /** Whether a configured skill that Claude did not load stops the start. */
  get strict(): boolean {
    return this.prepared.includeProject;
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
    const skills = [...prepared.skills, ...(project ? await (native ? this.sharedSkills(project) : this.projectSkills()) : [])];
    if (skills.length > 0 && prepared.includeProject && this.rival) throw new Error(nameTaken(this.rival));
    const instructions = joinInstructions(...(project && !native ? await projectTexts(project) : []), prepared.instructions);
    return {
      ...(instructions !== undefined ? { instructions } : {}),
      ...(skills.length > 0 ? { pluginDir: await this.assemble(skills) } : {}),
      ...(project && !native ? { projectDir: project } : {}),
    };
  }

  /** All skills of the project, for a Claude that loads none of them itself. */
  private async projectSkills(): Promise<PreparedSkill[]> {
    return besideConfigured(this.prepared.skills, await findProjectSkills(this.prepared, [CLAUDE_SKILLS, SHARED_SKILLS]));
  }

  /**
   * The project's skills for a Claude that loads `.claude/skills` itself: those only in `.agents/skills`. Claude's own rules
   * decide about the others, so they are not read here, which would log what the wrapper does with them. Only the ones with the
   * name of a configured skill are: two different skills with one name are an error either way. Claude names them by their folder.
   */
  private async sharedSkills(project: string): Promise<PreparedSkill[]> {
    const { prepared } = this;
    await besideConfigured(prepared.skills, await findProjectSkills(prepared, prepared.skills.map((skill) => `${CLAUDE_SKILLS}/${skill.name}`)));
    const shared = await besideConfigured(prepared.skills, await findProjectSkills(prepared, [SHARED_SKILLS]));
    const start = await realpath(project);
    const known = await Promise.all(shared.map((skill) => hasOwnCopy(start, skill.source.path)));
    return shared.filter((_, i) => !known[i]);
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

const nameTaken = (plugin: string): string =>
  `the plugin "${plugin}" in claude.enabledPlugins cannot be used together with skills: the wrapper gives them to Claude as a plugin that is also called "${PLUGIN}", ` +
  "and Claude loads only one plugin of a name. Rename that plugin in its marketplace, or turn it off.";

/**
 * Whether Claude finds a skill of `.agents/skills` in `.claude/skills` too, in the same folder of the project or closer to the
 * workspace. Projects often link one to the other.
 */
async function hasOwnCopy(workspace: string, skillDir: string): Promise<boolean> {
  const base = dirname(dirname(dirname(skillDir)));
  for (let dir = workspace; ; dir = dirname(dir)) {
    if (await access(join(dir, CLAUDE_SKILLS, basename(skillDir), "SKILL.md")).then(() => true, () => false)) return true;
    if (dir === base || dir === dirname(dir)) return false;
  }
}

/**
 * The project's instruction files that Claude does not load from the workspace itself, from the root of the repository down: those
 * of the folders above the workspace, and `AGENTS.md` under Claude's own rule, only where there is no `CLAUDE.md`.
 */
async function projectTexts(project: string): Promise<string[]> {
  const files = await readProjectInstructions(project, ["CLAUDE.md", ".claude/CLAUDE.md", "AGENTS.md"]);
  /** Relative to the workspace, which itself is "". */
  const folderOf = (file: string): string => file.replace(/(\.claude\/)?(CLAUDE|AGENTS)\.md$/, "");
  const withClaudeMd = new Set(files.filter(({ file }) => file.endsWith("CLAUDE.md")).map(({ file }) => folderOf(file)));
  return files
    .filter(({ file }) => (file.endsWith("CLAUDE.md") ? folderOf(file) !== "" : !withClaudeMd.has(folderOf(file))))
    // Paths in a text from above start there, so the model has to know where it is from.
    .map(({ file, text }) => (folderOf(file) === "" ? text : `From ${file}:\n\n${text.trim()}`));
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
