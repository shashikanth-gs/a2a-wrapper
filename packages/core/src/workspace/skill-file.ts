/**
 * Reading `SKILL.md`: YAML frontmatter with a name and a description, then markdown.
 *
 * @see https://agentskills.io/specification
 * @module workspace/skill-file
 */

import { parseDocument, type Document } from "yaml";

/**
 * Frontmatter that lets a skill act on its own: `allowed-tools` approves tools nobody was asked about, `hooks` runs
 * commands. It counts for a skill folder the operator wrote into the config, and is left out of the copy of a skill from a
 * Git repository or from the project, whose authors must not decide what this agent may do.
 */
export const RESTRICTED_FIELDS = ["allowed-tools", "hooks"] as const;

export interface SkillFile {
  name: string;
  description: string;
  /** The restricted fields the file has. */
  restricted: string[];
  /**
   * The file to give to an agent, without its restricted fields if asked. The very same text when nothing has to change. A
   * file that is only readable with some goodwill (see {@link parseSkillFile}) is written properly, because some agents have
   * none and refuse it.
   */
  content(options: { withoutRestricted: boolean }): string;
}

/** One path segment on every platform. The specification is narrower (lower case, digits, hyphens). */
const SAFE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_-])?$/;
/** Names Windows does not allow for a folder. */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i;

/** Split a `SKILL.md` into frontmatter and body. A byte order mark and blank lines before the frontmatter are accepted. */
function split(content: string): { yaml: string; rest: string; clean: boolean } | undefined {
  const match = /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?=\r?\n|$)/.exec(content);
  return match ? { yaml: match[1] ?? "", rest: content.slice(match[0].length), clean: /^---\r?\n/.test(content) } : undefined;
}

/**
 * Parse the frontmatter. A colon in an unquoted one-line value (`description: Use when: ...`) is not valid YAML but common
 * in published skills, and some agents accept it, so such a value is quoted and the file is read again.
 */
function parseYaml(yaml: string): { doc: Document; repaired: boolean } {
  const doc = parseDocument(yaml);
  if (doc.errors.length === 0) return { doc, repaired: false };
  const quoted = yaml.replace(/^([A-Za-z][\w-]*):[ \t]+(?!["'|>[{&*!])(.*\S)[ \t]*$/gm, (line, key: string, value: string) =>
    /:(?:\s|$)|\s#/.test(value) ? `${key}: ${JSON.stringify(value)}` : line);
  const retry = parseDocument(quoted);
  return retry.errors.length === 0 ? { doc: retry, repaired: true } : { doc, repaired: false };
}

/** Read a `SKILL.md`. Throws an `Error` that says what is wrong with it. `folder` names the skill when the file does not. */
export function parseSkillFile(content: string, folder: string): SkillFile {
  const parts = split(content);
  if (!parts) throw new Error("SKILL.md does not start with frontmatter (--- name and description ---)");
  const { doc, repaired } = parseYaml(parts.yaml);
  if (doc.errors.length > 0) throw new Error(`the frontmatter of SKILL.md is not valid YAML: ${doc.errors[0].message.split("\n")[0]}`);
  const data: unknown = doc.toJS();
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("the frontmatter of SKILL.md has no fields");
  const fields = data as Record<string, unknown>;

  const name = fields.name === undefined || fields.name === null ? folder : String(fields.name).trim();
  if (!SAFE_NAME.test(name) || RESERVED_NAME.test(name)) {
    throw new Error(`"${name}" cannot be used as a skill name: use up to 64 letters, digits and hyphens`);
  }
  // YAML reads some texts as something else (a number, a date).
  const description = ["string", "number", "boolean"].includes(typeof fields.description) ? String(fields.description).trim() : "";
  // Agents choose a skill by its description, and most of them hide one that has none.
  if (!description) throw new Error("SKILL.md has no description");

  const restricted = RESTRICTED_FIELDS.filter((field) => field in fields);
  const proper = parts.clean && !repaired && fields.name === name && typeof fields.description === "string";
  return {
    name,
    description,
    restricted,
    content: ({ withoutRestricted }) => {
      const remove = withoutRestricted ? restricted : [];
      if (proper && remove.length === 0) return content;
      const copy = doc.clone() as Document;
      for (const field of remove) copy.delete(field);
      if (fields.name !== name) copy.set("name", name);
      if (typeof fields.description !== "string") copy.set("description", description);
      return `---\n${copy.toString({ lineWidth: 0 })}---${parts.rest}`;
    },
  };
}
