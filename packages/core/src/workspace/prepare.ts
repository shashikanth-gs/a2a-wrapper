/**
 * From the config block to checked instructions and complete skill folders. Knows nothing about any agent.
 *
 * @module workspace/prepare
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../utils/logger.js";
import type { MemoryConfig } from "../memory/types.js";
import { effectiveBlock } from "./config.js";
import { hashContent, hashEach, isInside, isManifest, readFolder, readPlainFile, type SkillEntry } from "./files.js";
import { CommitTree, fetchCommit, parseRepository } from "./git.js";
import { isAdded, isPlacedSkill } from "./placement.js";
import { parseSkillFile } from "./skill-file.js";
import { defaultStateDir, store } from "./store.js";
import type { GitSkillSource, PreparedSkill, PreparedWorkspace, SkillSource, WorkspaceConfig } from "./types.js";

const log = createLogger("a2a-core").child("workspace");

const MAX_INSTRUCTIONS_BYTES = 1024 * 1024;

export interface PrepareOptions {
  /** `config.workspace`: the block, or the path of a JSON file with one. */
  workspace?: string | WorkspaceConfig;
  /** `config.memory`, the deprecated block. */
  memory?: MemoryConfig;
  /** The folder relative paths start from. */
  configDir?: string;
  /** The workspace folder in the wrapper's own setting. It wins over `workspace.directory`: a flag or variable may have set it. */
  directory?: string;
  /** Where to keep copies. Default: see {@link defaultStateDir}. */
  stateDir?: string;
  /** Do not require the workspace folder to exist: an image is built before its workspace is mounted. */
  allowMissingDirectory?: boolean;
  /** Create the folder for the deprecated `memory` block, for a wrapper that has always done that. */
  createForMemory?: boolean;
  /** Where in the workspace earlier versions of the wrapper wrote the instructions of `memory`. */
  formerInstructions?: string;
}

/** Copy one skill and check it on the way. */
export async function takeSkill(entries: SkillEntry[], folder: string, source: SkillSource, stateDir: string): Promise<PreparedSkill> {
  // Where the file system does not tell cases apart, `skill.md` is found too.
  const file = entries.find((entry) => entry.path === "SKILL.md") ?? entries.find((entry) => entry.path.toLowerCase() === "skill.md");
  if (file) file.path = "SKILL.md";
  if (!file) throw new Error("it has no SKILL.md");
  // What the operator wrote into the config is the operator's word. What a repository or the project says is not.
  const trusted = source.kind === "local" && !untrustedConfig();
  const parsed = parseSkillFile(file.content.toString("utf8"), folder, { fillIn: source.kind === "project" });
  const copy = entries
    // Some agents look for skills inside of skills. Nobody configured those, and nobody checked them.
    .filter((entry) => trusted || entry === file || !isManifest(entry.path))
    .map((entry) => (entry === file ? { ...entry, content: Buffer.from(parsed.content({ trusted })) } : entry));
  if (source.kind !== "project" && copy.length !== entries.length) log.warn(`skill "${parsed.name}": other SKILL.md files inside it are left out. Name their folders in "path" to use them`);
  return {
    name: parsed.name,
    description: parsed.description,
    dir: await store(stateDir, "skills", parsed.name, copy),
    source,
    hash: hashContent(entries),
    files: hashEach(entries.filter((entry) => !isAdded(entry.path))),
    hasScripts: entries.some((entry) => entry.executable || entry.path.startsWith("scripts/")),
    ...(trusted && parsed.allowedTools !== undefined ? { allowedTools: parsed.allowedTools } : {}),
    removedFields: trusted ? [] : parsed.restricted,
  };
}

/** The skill folders a path stands for: itself, or the skills directly in it. */
export async function findSkillFolders(dir: string): Promise<string[]> {
  if (await isFile(path.join(dir, "SKILL.md"))) return [dir];
  const names = await fs.readdir(dir);
  const found: string[] = [];
  for (const name of names.sort()) {
    if (!name.startsWith(".") && (await isFile(path.join(dir, name, "SKILL.md")))) found.push(path.join(dir, name));
  }
  return found;
}

const isFile = (file: string): Promise<boolean> => fs.stat(file).then((s) => s.isFile(), () => false);
const isDirectory = (dir: string): Promise<boolean> => fs.stat(dir).then((s) => s.isDirectory(), () => false);

async function localSkills(dir: string, stateDir: string, deprecated: boolean, workspace: string | undefined): Promise<PreparedSkill[]> {
  if (!(await isDirectory(dir))) throw new Error(`the skill folder "${dir}" does not exist`);
  const found = await findSkillFolders(dir);
  // The skills folder of this agent's own project may have copies in it that wrappers put there, for other agents.
  const real = (file: string) => fs.realpath(file).catch(() => file);
  const inProject = workspace !== undefined && isInside(await real(workspace), await real(dir));
  const placed = await Promise.all(found.map((folder) => inProject && folder !== dir && isPlacedSkill(folder)));
  const folders = found.filter((_, i) => !placed[i]);
  // `memory` took a part of the folder and followed its links. What it could use then, it can use now.
  const read = (folder: string) => readFolder(folder).catch((error: unknown) => {
    if (!deprecated || untrustedConfig()) throw error;
    return readFolder(folder, { asReleased: true });
  });
  if (found.length > 0 && folders.length === 0) throw new Error(`"${dir}" has only skills that a wrapper put there from the config of an agent: name the folder they come from`);
  if (folders.length === 0) throw new Error(`"${dir}" has no SKILL.md, and neither has any folder in it`);
  const out: PreparedSkill[] = [];
  for (const folder of folders) {
    try {
      out.push(await takeSkill(await read(folder), path.basename(folder), { kind: "local", path: folder }, stateDir));
    } catch (error) {
      throw new Error(`the skill "${folder}" cannot be used: ${(error as Error).message}`);
    }
  }
  return out;
}

/** `path` as written in the config, as a path inside the repository. */
function insideRepository(value: string): string {
  const normal = path.posix.normalize(value.replace(/\\/g, "/")).replace(/^\.?\/+|\/+$/g, "");
  if (normal === "." || normal === "") return "";
  if (normal === ".." || normal.startsWith("../") || /^[A-Za-z]:/.test(normal)) throw new Error(`the path "${value}" is not inside the repository`);
  return normal;
}

async function gitSkills(source: GitSkillSource, stateDir: string): Promise<PreparedSkill[]> {
  const { url } = parseRepository(source.git);
  const cached = await fetchCommit(source, stateDir);
  const tree = await CommitTree.open(cached);
  const at = `${url} at ${cached.commit.slice(0, 12)}`;

  let folders: string[];
  if (source.path === undefined) {
    folders = tree.isSkill("") ? [""] : tree.skillsIn("skills");
    if (folders.length === 0) folders = tree.skillsIn("");
    if (folders.length === 0) throw new Error(`no skills found in ${at}: name their folder with "path"`);
  } else {
    folders = [];
    for (const value of Array.isArray(source.path) ? source.path : [source.path]) {
      const folder = insideRepository(value);
      const found = tree.isSkill(folder) ? [folder] : tree.skillsIn(folder);
      if (found.length === 0) throw new Error(`"${value}" has no SKILL.md in ${at}, and neither has any folder in it`);
      folders.push(...found);
    }
  }

  const out: PreparedSkill[] = [];
  for (const folder of [...new Set(folders)]) {
    const fallback = path.posix.basename(folder || url).replace(/\.git$/, "");
    try {
      out.push(await takeSkill(await tree.read(folder), fallback,
        { kind: "git", url, path: folder, ...(source.ref !== undefined ? { ref: source.ref } : {}), commit: cached.commit }, stateDir));
    } catch (error) {
      throw new Error(`the skill "${folder || "/"}" in ${at} cannot be used: ${(error as Error).message}`);
    }
  }
  return out;
}

async function readInstructions(value: NonNullable<WorkspaceConfig["instructions"]>): Promise<string> {
  if (typeof value !== "string") return value.text;
  const stat = await fs.stat(value).catch(() => undefined);
  if (!stat?.isFile()) throw new Error(`the instructions file "${value}" does not exist`);
  if (stat.size > MAX_INSTRUCTIONS_BYTES) throw new Error(`the instructions file "${value}" is larger than 1 MiB`);
  const text = (await fs.readFile(value, "utf8")).replace(/^\uFEFF/, "");
  if (!text.trim()) throw new Error(`the instructions file "${value}" is empty`);
  return text;
}

/**
 * A program that starts agents for others, from configs somebody else wrote, says so with `A2A_UNTRUSTED_SKILLS`. It is a
 * variable and not a setting, because the config is what is not trusted.
 */
const untrustedConfig = (): boolean => !["", "0", "false"].includes((process.env["A2A_UNTRUSTED_SKILLS"] ?? "").trim().toLowerCase());

/**
 * Earlier versions wrote the instructions of `memory` over a file of the workspace, at every start. That copy is still there,
 * and agents read it as a file of the project. When the instructions change, the agent has the old and the new text.
 */
async function warnOfOldCopy(file: string, instructions: string, source: WorkspaceConfig["instructions"]): Promise<void> {
  const plain = (text: string) => text.replace(/\r\n/g, "\n").trim();
  const text = await readPlainFile(file).then((data) => data.toString("utf8"), () => undefined);
  if (text === undefined || plain(text) !== plain(instructions)) return;
  const [here, configured] = await Promise.all([file, typeof source === "string" ? source : ""].map((each) => fs.realpath(each).catch(() => each)));
  if (here === configured) return;
  log.warn(`${file} has the text of your instructions. An earlier version of the wrapper made this copy, and it is no longer updated. ` +
    "Agents read it as a file of the project, so they will have the old text next to the new one when you change your instructions. If the project's repository has its own text there, get that back, for example with \"git checkout\". Otherwise delete the file, if you did not write it yourself");
}

/** Say what was left out of a skill that is not the operator's own. */
export function reportRemoved(skill: PreparedSkill): void {
  if (skill.removedFields.length === 0) return;
  log.warn(`skill "${skill.name}": ${skill.removedFields.join(" and ")} in its SKILL.md left out, because ${skill.source.kind === "local" ? "A2A_UNTRUSTED_SKILLS is set" : "the skill is not from your config folder"}`, { from: describeSource(skill.source) });
}

/** One line for the log: where a skill came from, exact enough to get the same one again. */
export function describeSource(source: SkillSource): string {
  if (source.kind !== "git") return source.path;
  return `${source.url}${source.path ? ` (${source.path})` : ""} at ${source.commit}${source.ref !== undefined && source.ref !== source.commit ? ` (${source.ref})` : ""}`;
}

/**
 * Resolve the `workspace` block of a config. `undefined` when the config has none, and then a wrapper changes nothing.
 *
 * Anything that is missing or not usable is an error: a server must not run without what its operator configured. Only the
 * deprecated `memory` block still warns and goes on, as it always did.
 */
export async function prepareWorkspace(options: PrepareOptions): Promise<PreparedWorkspace | undefined> {
  const configDir = path.resolve(options.configDir ?? process.cwd());
  const effective = effectiveBlock(options.workspace, options.memory, configDir);
  if (!effective) return undefined;
  const { block, deprecated } = effective;
  if (deprecated) log.warn('"memory" is the old name for this setting: use "workspace" with the same "instructions" and "skills"');

  const orWarn = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    if (!deprecated) return work();
    try {
      return await work();
    } catch (error) {
      log.warn(`skipped: ${(error as Error).message}`);
      return undefined;
    }
  };

  const configured = options.directory || block.directory;
  const directory = configured ? path.resolve(configured) : undefined;
  if (directory !== undefined && !options.allowMissingDirectory && !(await isDirectory(directory))) {
    if (!deprecated) throw new Error(`the workspace folder "${directory}" does not exist`);
    if (options.createForMemory) await fs.mkdir(directory, { recursive: true });
  }

  const stateDir = path.resolve(options.stateDir ?? defaultStateDir());
  const instructions = block.instructions === undefined ? undefined : await orWarn(() => readInstructions(block.instructions!));

  const skills: PreparedSkill[] = [];
  for (const source of block.skills ?? []) {
    const found = await orWarn(() => (typeof source === "string" ? localSkills(source, stateDir, deprecated, directory) : gitSkills(source, stateDir)));
    for (const skill of found ?? []) {
      // Compared without case: Windows and macOS would put both into one folder.
      const twin = skills.find((other) => other.name.toLowerCase() === skill.name.toLowerCase());
      if (!twin) {
        skills.push(skill);
      } else if (twin.hash !== skill.hash) {
        const problem = `two different skills are called "${skill.name}": ${describeSource(twin.source)} and ${describeSource(skill.source)}`;
        if (!deprecated) throw new Error(problem);
        log.warn(`${problem}. The second one is used`);
        skills[skills.indexOf(twin)] = skill;
      }
    }
  }
  if (deprecated && instructions !== undefined && directory !== undefined && options.formerInstructions !== undefined) {
    await warnOfOldCopy(path.join(directory, options.formerInstructions), instructions, block.instructions);
  }
  for (const skill of skills) {
    log.info(`skill "${skill.name}" from ${describeSource(skill.source)}`);
    reportRemoved(skill);
  }
  return {
    ...(directory !== undefined ? { directory } : {}),
    ...(instructions !== undefined ? { instructions } : {}),
    skills,
    includeProject: !deprecated,
    stateDir,
  };
}
