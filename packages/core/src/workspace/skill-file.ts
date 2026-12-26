/**
 * Reading `SKILL.md`: YAML frontmatter with a name and a description, then markdown.
 *
 * @see https://agentskills.io/specification
 * @module workspace/skill-file
 */

import { parseDocument } from "yaml";

/**
 * Frontmatter that lets a skill act on its own: `allowed-tools` approves tools nobody was asked about, `hooks` runs
 * commands. It counts for a skill folder the operator wrote into the config, and is left out of the copy of a skill from a
 * Git repository or from the project, whose authors must not decide what this agent may do.
 */
const RESTRICTED = new Map([["allowedtools", "allowed-tools"], ["hooks", "hooks"]]);

/** The restricted field a key stands for, however it is written. */
const restrictedField = (key: string): string | undefined => RESTRICTED.get(key.toLowerCase().replace(/[^a-z]/g, ""));

export interface SkillFile {
  name: string;
  description: string;
  /** The restricted fields the file has. */
  restricted: string[];
  /** What it says in `allowed-tools`. */
  allowedTools?: string;
  /**
   * The file to give to an agent.
   *
   * With `trusted`, the very same text when it is in proper form; otherwise written again, because some agents refuse what is
   * only readable with some goodwill. Without `trusted`, the frontmatter is always written again from its plain data and has
   * no restricted field. The author's own YAML is never passed on then: parsers disagree about aliases, merge keys and line
   * ends, so what this one does not see, the agent's might.
   *
   * With `as`, under that name.
   */
  content(options: { trusted: boolean; as?: string }): string;
}

/** One path segment on every platform. The specification is narrower (lower case, digits, hyphens). */
const SAFE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_-])?$/;
/** Names Windows does not allow for a folder. */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

const isSafeName = (name: string): boolean => SAFE_NAME.test(name) && !RESERVED_NAME.test(name);

/** Far more than a name, a description and some fields need. Both steps that read it get slow with the square of its length. */
const MAX_FRONTMATTER = 16 * 1024;

/** Split a `SKILL.md` into frontmatter and body. A byte order mark and blank lines before the frontmatter are accepted. */
function split(content: string): { yaml: string; rest: string; clean: boolean } | undefined {
  const match = /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?=\r?\n|$)/.exec(content);
  return match ? { yaml: match[1] ?? "", rest: content.slice(match[0].length), clean: /^---\r?\n/.test(content) } : undefined;
}

/**
 * Parse the frontmatter. A colon in an unquoted one-line value (`description: Use when: ...`) is not valid YAML but common
 * in published skills, and some agents accept it, so such a value is quoted and the file is read again.
 */
function parseYaml(yaml: string): { data: unknown; repaired: boolean } {
  // `merge`: what a merge key (`<<`) brings in is a field like any other.
  const read = (text: string) => parseDocument(text, { merge: true });
  const doc = read(yaml);
  if (doc.errors.length === 0) return { data: doc.toJS(), repaired: false };
  const quoted = yaml.replace(/^([A-Za-z][\w-]*):[ \t]+(?!["'|>[{&*!\s])(.*\S)[ \t]*$/gm, (line, key: string, value: string) =>
    /:(?:\s|$)|\s#/.test(value) ? `${key}: ${JSON.stringify(value)}` : line);
  const retry = read(quoted);
  if (retry.errors.length === 0) return { data: retry.toJS(), repaired: true };
  throw new Error(`the frontmatter of SKILL.md is not valid YAML: ${doc.errors[0].message.split("\n")[0]}`);
}

/** JSON is YAML that every parser reads the same way: one line, everything quoted, no anchors, no comments. */
function toYaml(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** The first paragraph of the body, as one line. */
function firstParagraph(body: string): string {
  const paragraph = body.split(/\r?\n[ \t]*\r?\n/).map((p) => p.trim()).find((p) => p !== "" && !p.startsWith("#")) ?? "";
  return paragraph.replace(/\s+/g, " ").slice(0, 1024);
}

/**
 * Read a `SKILL.md`. Throws an `Error` that says what is wrong with it. `folder` names the skill when the file does not.
 *
 * With `fillIn`, a missing description or an unusable name is made up from the text and the folder, as agents do. That is for
 * skills of the project: they work without the wrapper, so they must go on working with it.
 */
export function parseSkillFile(content: string, folder: string, { fillIn = false }: { fillIn?: boolean } = {}): SkillFile {
  const parts = split(content);
  if (!parts && !fillIn) throw new Error("SKILL.md does not start with frontmatter (--- name and description ---)");
  if (parts && parts.yaml.length > MAX_FRONTMATTER) throw new Error("the frontmatter of SKILL.md is longer than 16 KiB");
  const { data, repaired } = parts ? parseYaml(parts.yaml) : { data: {}, repaired: true };
  const rest = parts?.rest ?? `\n${content}`;
  const empty = data === null || data === undefined;
  if (typeof data !== "object" && !empty || Array.isArray(data) || (empty && !fillIn)) throw new Error("the frontmatter of SKILL.md has no fields");
  const fields = (data ?? {}) as Record<string, unknown>;

  let name = fields.name === undefined || fields.name === null ? folder : String(fields.name).trim();
  if (!isSafeName(name) && fillIn) name = folder.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || name;
  if (!isSafeName(name)) throw new Error(`"${name}" cannot be used as a skill name: use up to 64 letters, digits and hyphens`);

  // YAML reads some texts as something else (a number, a date).
  let description = ["string", "number", "boolean"].includes(typeof fields.description) ? String(fields.description).trim() : "";
  if (!description && fillIn) description = firstParagraph(rest);
  // Agents choose a skill by its description, and most of them hide one that has none.
  if (!description) throw new Error("SKILL.md has no description");

  const restricted = [...new Set(Object.keys(fields).map(restrictedField).filter((field) => field !== undefined))];
  const tools = Object.entries(fields).find(([key]) => restrictedField(key) === "allowed-tools")?.[1];
  const proper = parts?.clean === true && !repaired && fields.name === name && typeof fields.description === "string" && fields.description.trim() !== "";
  return {
    name,
    description,
    restricted,
    ...(tools !== undefined && tools !== null ? { allowedTools: Array.isArray(tools) ? tools.join(" ") : String(tools) } : {}),
    content: ({ trusted, as }) => {
      if (trusted && proper && as === undefined) return content;
      const { name: _name, description: _description, ...others } = fields;
      const lines = Object.entries({ name: as ?? name, description, ...others })
        .filter(([key]) => trusted || restrictedField(key) === undefined)
        .filter(([key, value]) => value !== undefined && /^[A-Za-z][\w-]*$/.test(key))
        .map(([key, value]) => `${key}: ${toYaml(value)}`);
      return `---\n${lines.join("\n")}\n---${rest}`;
    },
  };
}
