#!/usr/bin/env node
/**
 * Keeps "this was not checked" disclaimers off the pages people and AI assistants read first.
 *
 *   npm run check:claims
 *
 * The README, the docs and the package READMEs state what a wrapper does and what CI proves. Something
 * that is not confirmed yet belongs in one place, docs/reference/compatibility.md, written as a fact about
 * behaviour ("credentials are passed through to the SDK"). A package README may also carry one
 * "Status of individual options" table. This script fails when one of the phrases below appears anywhere else.
 *
 * The patterns are about the project's own checking. A sentence about behaviour that happens to use the
 * same words ("the certificate is not verified when ...") passes; if one does not, put the marker
 * <!-- claims:allow --> on the same line.
 *
 * Every Markdown file the website publishes is covered (the site runs the same check on its build),
 * so an edit here cannot break only the site. See "Writing documentation" in CONTRIBUTING.md.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const DENY = [
  // "not tested", "not been tested", "not yet tested", "not verified live", "not yet verified"
  /\bnot\s+(?:(?:been|yet)\s+)*tested\b/i,
  /\bnot\s+(?:been\s+|yet\s+)+verified\b/i,
  /\bnot\s+verified\s+(?:live|yet|by\s+(?:us|this\s+project|the\s+project))\b/i,
  // "not verified" that ends the clause: "X; not verified.", "... | Not verified |"
  /\bnot\s+verified\s*(?:[.;,)|]|$)/i,
  /\b(?:has|have|was|were)\s+not\s+been\s+(?:run|exercised|observed)\b/i,
  /\buntested\b/i,
  /\bunverified\b/i,
];
export const ALLOW_MARKER = "claims:allow";

/** The one page where open items are listed. */
const ALLOW = new Set(["docs/reference/compatibility.md"]);
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".claude", "design"]);

function markdownUnder(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) markdownUnder(path, out);
    else if (name.endsWith(".md") && name !== "CHANGELOG.md") out.push(path);
  }
  return out;
}

const files = [
  ...["README.md", "CONTRIBUTING.md", "SECURITY.md"].map((name) => join(ROOT, name)),
  ...markdownUnder(join(ROOT, "docs")),
  ...markdownUnder(join(ROOT, "examples")),
  ...readdirSync(ROOT)
    .filter((name) => name.startsWith("a2a-"))
    .map((name) => join(ROOT, name, "README.md")),
  ...readdirSync(join(ROOT, "packages")).map((name) => join(ROOT, "packages", name, "README.md")),
];

const findings = [];
for (const file of files) {
  const name = relative(ROOT, file).replaceAll("\\", "/");
  if (ALLOW.has(name)) continue;
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(ALLOW_MARKER)) return;
    for (const pattern of DENY) {
      const match = line.match(pattern);
      if (match) findings.push(`${name}:${index + 1}: "${match[0]}"`);
    }
  });
}

if (findings.length > 0) {
  console.error("Self-undermining wording found. State what is true, or move the open item to");
  console.error('docs/reference/compatibility.md (see CONTRIBUTING.md, "Writing documentation"):\n');
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}
console.log(`check:claims: ${files.length} files, no disclaimer wording outside docs/reference/compatibility.md`);
