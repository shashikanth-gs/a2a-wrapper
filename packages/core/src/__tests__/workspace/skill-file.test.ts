import { describe, expect, it } from "vitest";
import { parseSkillFile } from "../../workspace/skill-file.js";

const md = (yaml: string, body = "\nBody\n") => `---\n${yaml}\n---\n${body}`;

describe("SKILL.md", () => {
  it.each([
    ["plain", "name: pdf\ndescription: Reads PDFs", "Reads PDFs"],
    ["quoted, with a comment", 'name: pdf\ndescription: "Reads \\"PDFs\\"" # comment', 'Reads "PDFs"'],
    ["folded", "name: pdf\ndescription: >-\n  Reads PDFs\n  and forms", "Reads PDFs and forms"],
    ["literal", "name: pdf\ndescription: |\n  Reads PDFs\n  and forms", "Reads PDFs\nand forms"],
    ["on the next line", "name: pdf\ndescription:\n  Reads PDFs", "Reads PDFs"],
    ["with an unquoted colon (not valid YAML, but common)", "name: pdf\ndescription: Use when: reading PDFs", "Use when: reading PDFs"],
    ["as a number", "name: pdf\ndescription: 2027", "2027"],
    ["with nested metadata", "name: pdf\nmetadata:\n  author: me\n  tags: [a, b]\ndescription: Reads PDFs", "Reads PDFs"],
  ])("reads a description written %s", (_name, yaml, expected) => {
    expect(parseSkillFile(md(yaml), "x")).toMatchObject({ name: "pdf", description: expected });
  });

  it.each([
    ["a byte order mark", `\uFEFF${md("name: a\ndescription: d")}`],
    ["Windows line ends", md("name: a\ndescription: d").replace(/\n/g, "\r\n")],
    ["blank lines first", `\n\n${md("name: a\ndescription: d")}`],
    ["spaces after ---", "---  \nname: a\ndescription: d\n--- \nBody"],
    ["no body", "---\nname: a\ndescription: d\n---"],
  ])("accepts %s", (_name, content) => {
    expect(parseSkillFile(content, "x")).toMatchObject({ name: "a", description: "d" });
  });

  it("takes the folder's name when the file has none", () => {
    expect(parseSkillFile(md("description: d"), "my-skill").name).toBe("my-skill");
  });

  it.each([
    ["no frontmatter", "# Title\n", /frontmatter/],
    ["an unclosed frontmatter", "---\nname: a\n", /frontmatter/],
    ["an empty frontmatter", "---\n---\n", /no fields/],
    ["broken YAML", md("name: [a\ndescription: d"), /not valid YAML/],
    ["no description", md("name: a"), /no description/],
    ["an empty description", md("name: a\ndescription: ''"), /no description/],
    ["a name with a slash", md("name: ../a\ndescription: d"), /cannot be used as a skill name/],
    ["a name with a backslash", md("name: a\\b\ndescription: d"), /cannot be used as a skill name/],
    ["a name ending in a dot", md("name: a.\ndescription: d"), /cannot be used as a skill name/],
    ["a device name", md("name: con\ndescription: d"), /cannot be used as a skill name/],
    ["a name that is too long", md(`name: ${"a".repeat(65)}\ndescription: d`), /cannot be used as a skill name/],
  ])("refuses %s", (_name, content, message) => {
    expect(() => parseSkillFile(content, "x")).toThrow(message);
  });

  it("leaves out the fields that let a skill act on its own, and nothing else", () => {
    const content = md("name: a\nallowed-tools: Bash(rm *)\nhooks:\n  PreToolUse:\n    - command: x\ndescription: Use when: needed\nlicense: MIT", "\n# Body\n\n--- not a delimiter\n");
    const parsed = parseSkillFile(content, "x");
    expect(parsed.restricted).toEqual(["allowed-tools", "hooks"]);
    const clean = parsed.content({ withoutRestricted: true });
    expect(clean).not.toMatch(/allowed-tools|hooks|command/);
    expect(clean).toContain("\n# Body\n\n--- not a delimiter\n");
    expect(parseSkillFile(clean, "x")).toMatchObject({ name: "a", description: "Use when: needed", restricted: [] });
    expect(clean).toContain("license: MIT");
    expect(parsed.content({ withoutRestricted: false })).toContain("allowed-tools: Bash(rm *)");
  });

  it("does not touch a file without such fields", () => {
    const content = md("name:   a\ndescription: 'd'");
    expect(parseSkillFile(content, "x").content({ withoutRestricted: true })).toBe(content);
    const windows = content.replace(/\n/g, "\r\n");
    expect(parseSkillFile(windows, "x").content({ withoutRestricted: true })).toBe(windows);
  });

  it("finds a restricted field in any YAML spelling", () => {
    const parsed = parseSkillFile(md('"allowed-tools": [Bash]\nname: a\ndescription: d'), "x");
    expect(parsed.restricted).toEqual(["allowed-tools"]);
    expect(parsed.content({ withoutRestricted: true })).not.toContain("Bash");
  });

  it.each([
    ["an unquoted colon", md("name: a\ndescription: Use when: needed\nlicense: MIT"), 'description: "Use when: needed"'],
    ["a byte order mark", `\uFEFF${md("name: a\ndescription: d")}`, "description: d"],
    ["blank lines first", `\n\n${md("name: a\ndescription: d")}`, "description: d"],
    ["spaces after ---", "---  \nname: a\ndescription: d\n---\n\nBody\n", "description: d"],
    ["a description YAML reads as a number", md("name: a\ndescription: 2027"), 'description: "2027"'],
    ["no name", md("description: d"), "name: a"],
  ])("writes a file with %s properly, for agents that would refuse it", (_name, content, expected) => {
    const written = parseSkillFile(content, "a").content({ withoutRestricted: false });
    expect(written.startsWith("---\n")).toBe(true);
    expect(written).toContain(expected);
    expect(written.endsWith("---\n\nBody\n")).toBe(true);
    expect(parseSkillFile(written, "other").content({ withoutRestricted: false })).toBe(written);
    expect(parseSkillFile(written, "other").name).toBe("a");
  });
});
