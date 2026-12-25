/**
 * The `workspace` config block and what core makes of it.
 *
 * The block has one shape for every wrapper. Core resolves it (reads the instructions, fetches and checks the skills,
 * makes complete copies of them) into a {@link PreparedWorkspace}; a wrapper only says how its agent gets the result.
 *
 * Everything here ADDS to the project in the workspace: its own instruction files and skills stay active and are never
 * overwritten.
 *
 * @module workspace/types
 */

/** Skills from a Git repository. */
export interface GitSkillSource {
  /** Repository URL: `https://`, `ssh://` or `git@host:owner/repo`. Supports `${ENV_VAR}`. */
  git: string;
  /**
   * A tag, a branch or a full commit id. Without it, the latest commit of the default branch. A tag, a branch and the
   * default are looked up again at every start; a commit never changes. The log always names the commit that was used.
   */
  ref?: string;
  /**
   * A skill folder in the repository, or a folder that contains skill folders; one or several. Without it: the
   * repository itself if it is a skill, else the skills in its `skills` folder, else those in its top-level folders.
   */
  path?: string | string[];
}

/** Instructions written in the config itself. */
export interface InlineInstructions {
  text: string;
}

/** What the agent works in and what it is given. The same shape for every wrapper. */
export interface WorkspaceConfig {
  /** The folder the agent works in. Relative paths start from the config file's folder. Supports `${ENV_VAR}`. */
  directory?: string;
  /**
   * Base instructions for the agent: the path of a markdown file, or `{ "text": "..." }`. Added to the agent's own prompt
   * and to the project's own instruction files, never replacing them.
   */
  instructions?: string | InlineInstructions;
  /**
   * Skills the agent gets, next to the ones the project has. A string is a local skill folder, or a folder that contains
   * skill folders. An object is skills from a Git repository.
   */
  skills?: Array<string | GitSkillSource>;
}

/** Where a skill came from. */
export type SkillSource =
  | { kind: "local"; path: string }
  | { kind: "git"; url: string; path: string; ref?: string; commit: string }
  | { kind: "project"; path: string };

/** A checked skill, copied completely into a folder the wrapper owns (or, for a project skill, where the project has it). */
export interface PreparedSkill {
  /** The skill's name, which is also the name of its folder. */
  name: string;
  description: string;
  /** Absolute path of the skill's folder. */
  dir: string;
  source: SkillSource;
  /** Hash over all files of the skill as they came from the source. */
  hash: string;
  /** Hash of its `SKILL.md` alone: tells the same skill from a different one with the same name. */
  manifestHash: string;
  /** The skill ships files the agent may want to run (a `scripts` folder or an executable file). */
  hasScripts: boolean;
  /** Frontmatter fields left out of the copy because the source is not the operator's own (see `RESTRICTED_FIELDS`). */
  removedFields: string[];
}

/** The `workspace` block after core is done with it. */
export interface PreparedWorkspace {
  /** Absolute path of the workspace, when one is configured. */
  directory?: string;
  /** The text of the instructions, when there are any. */
  instructions?: string;
  skills: PreparedSkill[];
  /**
   * Whether the wrapper has to see to it that the project's own instruction files and skills are active. False only for
   * the deprecated `memory` block, which never did that.
   */
  includeProject: boolean;
  /** The folder the wrapper keeps its copies in. */
  stateDir: string;
}

/** A skill an agent reported as loaded. */
export interface LoadedSkill {
  name: string;
  /** Where the agent loaded it from, when it says so. */
  path?: string;
}
