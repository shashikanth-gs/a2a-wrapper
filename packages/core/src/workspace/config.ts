/**
 * Reading the `workspace` block (and the deprecated `memory` block) from an agent config.
 *
 * @module workspace/config
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { substituteEnvTokensInString } from "../utils/deep-merge.js";
import type { MemoryConfig } from "../memory/types.js";
import type { GitSkillSource, WorkspaceConfig } from "./types.js";

const FIELDS = ["directory", "instructions", "skills"];
const GIT_FIELDS = ["git", "ref", "path"];

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** A typo must not silently leave an agent without its instructions. `$comment` is allowed everywhere in our configs. */
function assertFields(value: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key) && key !== "$comment") throw new Error(`${where} has an unknown setting "${key}" (known: ${allowed.join(", ")})`);
  }
}

/** Check the shape of a block, whatever its paths point to. */
export function assertWorkspaceConfig(value: unknown, where = "workspace"): asserts value is WorkspaceConfig {
  if (!isObject(value)) throw new Error(`${where} must be an object, or the path of a JSON file with one`);
  assertFields(value, FIELDS, where);
  if (value.directory !== undefined && !isText(value.directory)) throw new Error(`${where}.directory must be a path`);
  if (value.instructions !== undefined && !isText(value.instructions)) {
    if (!isObject(value.instructions)) throw new Error(`${where}.instructions must be a path or { "text": "..." }`);
    assertFields(value.instructions, ["text"], `${where}.instructions`);
    if (!isText(value.instructions.text)) throw new Error(`${where}.instructions.text must be a text`);
  }
  if (value.skills === undefined) return;
  if (!Array.isArray(value.skills)) throw new Error(`${where}.skills must be a list`);
  value.skills.forEach((skill: unknown, i) => {
    const at = `${where}.skills[${i}]`;
    if (isText(skill)) return;
    if (!isObject(skill)) throw new Error(`${at} must be a path or { "git": "..." }`);
    assertFields(skill, GIT_FIELDS, at);
    if (!isText(skill.git)) throw new Error(`${at}.git must be a repository URL`);
    if (skill.ref !== undefined && !isText(skill.ref)) throw new Error(`${at}.ref must be a commit, tag or branch`);
    const paths = Array.isArray(skill.path) ? skill.path : skill.path === undefined ? [] : [skill.path];
    if (!paths.every(isText) || (Array.isArray(skill.path) && paths.length === 0)) throw new Error(`${at}.path must be a path or a list of paths`);
  });
}

const resolvePath = (value: string, base: string): string => path.resolve(base, substituteEnvTokensInString(value));

/** The block with absolute paths and its `${ENV_VAR}` tokens replaced. */
export function resolveWorkspaceConfig(value: unknown, configDir: string): WorkspaceConfig {
  let block = value;
  let base = configDir;
  let where = "workspace";
  if (typeof value === "string") {
    // One block for several agents: the paths in it start from the folder of that file.
    const file = resolvePath(value, configDir);
    where = `workspace (${file})`;
    base = path.dirname(file);
    try {
      block = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
      throw new Error(`could not read the shared workspace file "${file}": ${(error as Error).message}`);
    }
  }
  assertWorkspaceConfig(block, where);
  return {
    ...(block.directory !== undefined ? { directory: resolvePath(block.directory, base) } : {}),
    ...(block.instructions !== undefined
      ? { instructions: typeof block.instructions === "string" ? resolvePath(block.instructions, base) : { text: block.instructions.text } }
      : {}),
    ...(block.skills !== undefined
      ? {
        skills: block.skills.map((skill): string | GitSkillSource => typeof skill === "string"
          ? resolvePath(skill, base)
          : {
            git: substituteEnvTokensInString(skill.git),
            ...(skill.ref !== undefined ? { ref: substituteEnvTokensInString(skill.ref) } : {}),
            ...(skill.path !== undefined ? { path: Array.isArray(skill.path) ? skill.path.map(substituteEnvTokensInString) : substituteEnvTokensInString(skill.path) } : {}),
          }),
      }
      : {}),
  };
}

/**
 * For a wrapper's config loader: resolve the `workspace` block of a parsed config file and copy its directory into the
 * setting the wrapper has always had for it, so that its environment variable and command line flag still override it.
 * Returns the config to go on with; without a `workspace` block, the same one.
 *
 * @param section the wrapper's own section, and the setting in it that names the workspace folder
 */
export function applyWorkspaceBlock<T extends object>(fileConfig: T, configDir: string, section: { name: string; directoryKey: string }): T {
  const config = fileConfig as Record<string, unknown>;
  if (config.workspace === undefined) return fileConfig;
  if (config.memory !== undefined) {
    throw new Error('The config has both "workspace" and "memory". "memory" is the old name: move its instructions and skills into "workspace" and remove it.');
  }
  const workspace = resolveWorkspaceConfig(config.workspace, configDir);
  if (workspace.directory === undefined) return { ...config, workspace } as T;

  const own = isObject(config[section.name]) ? (config[section.name] as Record<string, unknown>) : {};
  const old = own[section.directoryKey];
  // The old setting is read as it always was, relative to where the server was started.
  if (isText(old) && path.relative(path.resolve(substituteEnvTokensInString(old)), workspace.directory) !== "") {
    throw new Error(`"workspace.directory" (${workspace.directory}) and "${section.name}.${section.directoryKey}" (${old}) name different folders. Keep only "workspace.directory".`);
  }
  return { ...config, workspace, [section.name]: { ...own, [section.directoryKey]: workspace.directory } } as T;
}

/** What `prepareWorkspace` works from: the block, or the deprecated one in the same shape. */
export function effectiveBlock(workspace: string | WorkspaceConfig | undefined, memory: MemoryConfig | undefined, configDir: string):
  { block: WorkspaceConfig; deprecated: boolean } | undefined {
  if (workspace !== undefined) {
    if (memory !== undefined) throw new Error('The config has both "workspace" and "memory". Use only "workspace".');
    return { block: resolveWorkspaceConfig(workspace, configDir), deprecated: false };
  }
  if (memory === undefined || memory === null) return undefined;
  const { instructions, skills } = memory;
  return {
    block: {
      ...(isText(instructions) ? { instructions: resolvePath(instructions, configDir) } : {}),
      ...(Array.isArray(skills) ? { skills: skills.filter(isText).map((skill) => resolvePath(skill, configDir)) } : {}),
    },
    deprecated: true,
  };
}
