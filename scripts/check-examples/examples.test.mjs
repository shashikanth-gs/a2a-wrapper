/**
 * Guards against examples going stale. Offline; needs a built workspace (`npx turbo run build`).
 *
 *   npm run check:examples
 *
 *  - native example configs validate against their schemas and load through `resolveConfig`
 *  - ACP profiles generate configs accepted by the ACP loader
 *  - every ```json block in the READMEs and docs parses, and config blocks validate against a schema
 *    (output samples with elisions belong in ```jsonc blocks, which are not checked)
 *  - every ```ts / ```typescript block type-checks against the built packages. Names a snippet takes for granted
 *    are declared in an HTML comment right above the block: <!-- snippet-prelude: declare const x: number; -->
 *  - every `node <script>` and a2a-* CLI flag in a shell block exists
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const Ajv = require("ajv");
const addFormats = require("ajv-formats");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WRAPPERS = ["claude", "codex", "copilot", "opencode", "antigravity"];
const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const readJson = (file) => JSON.parse(read(file));
const rel = (file) => relative(ROOT, file).replaceAll("\\", "/");

function walk(dir, keep, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", ".git", ".claude", "workspace", "__tests__"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, keep, out);
    else if (keep(path)) out.push(path);
  }
  return out;
}

function validatorsFor(adapt = (schema) => schema) {
  return Object.fromEntries(
    WRAPPERS.map((name) => {
      const ajv = new Ajv({ allErrors: true, strict: false });
      addFormats(ajv);
      return [name, ajv.compile(adapt(readJson(join(ROOT, `a2a-${name}`, "schemas", "agent-config.schema.json"))))];
    }),
  );
}

const validators = validatorsFor();
/** For fragments: unknown keys and wrong types still fail, absent fields do not. */
const partialValidators = validatorsFor(function optional(node) {
  if (Array.isArray(node)) return node.map(optional);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).filter(([k, v]) => !(k === "required" && Array.isArray(v))).map(([k, v]) => [k, optional(v)]),
  );
});

/** Drop editor metadata the loaders ignore. */
function stripMeta(value) {
  if (Array.isArray(value)) return value.map(stripMeta);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).filter(([k]) => k !== "$comment" && k !== "$schema").map(([k, v]) => [k, stripMeta(v)]),
  );
}

/** Every key of an `mcp` map is a server name, so a `$comment` there is read as a server and some wrappers refuse it. */
function assertNoCommentServer(config, where) {
  assert.ok(!config?.mcp || !("$comment" in config.mcp), `${where}: "$comment" inside the mcp map`);
}

function schemaErrors(name, value, set = validators) {
  if (set[name](stripMeta(value))) return undefined;
  return set[name].errors.map((e) => `${e.instancePath || "/"} ${e.message} ${JSON.stringify(e.params)}`).join("; ");
}

// ─── Example agent configs ──────────────────────────────────────────────────

/** [file, wrappers that read it] */
function exampleConfigs() {
  const found = [];
  for (const name of WRAPPERS) {
    for (const file of walk(join(ROOT, `a2a-${name}`, "agents"), (f) => /config[^/\\]*\.json$/.test(f))) found.push([file, [name]]);
  }
  const examples = {
    "examples/copilot-quickstart/config.json": ["copilot"],
    "examples/a2a-subagents-scenario/parent/config.json": ["copilot", "opencode"],
    "examples/mock-ollama/agents/claude.json": ["claude"],
    "examples/mock-ollama/agents/copilot.json": ["copilot"],
    "examples/otel-stack/agent-otel.snippet.json": WRAPPERS,
  };
  for (const [file, names] of Object.entries(examples)) found.push([join(ROOT, file), names]);
  return found;
}

test("every JSON file under examples/ that is an agent config is covered", () => {
  const covered = new Set(exampleConfigs().map(([file]) => rel(file)));
  for (const file of walk(join(ROOT, "examples"), (f) => f.endsWith(".json") && !f.endsWith("package.json"))) {
    assert.ok(covered.has(rel(file)), `${rel(file)} is not listed in exampleConfigs()`);
  }
});

for (const profile of readdirSync(join(ROOT, "a2a-acp", "agents"), { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  test(`ACP profile ${profile.name} prepares a valid config`, async () => {
    const { loadAgentConfig, validateLaunchConfig } = await import(
      pathToFileURL(join(ROOT, "a2a-acp", "dist", "config.js")).href
    );
    const scratch = mkdtempSync(join(tmpdir(), "a2a-acp-example-"));
    try {
      const output = join(scratch, "agent.json");
      const template = readJson(join(ROOT, "a2a-acp", "agents", profile.name, "config.json"));
      execFileSync(process.execPath, [
        join(ROOT, "examples", "acp", "prepare.mjs"), profile.name, scratch, output,
      ]);
      const config = loadAgentConfig(output);
      await validateLaunchConfig(config.acp);
      assert.deepEqual(config.acp, { ...template.acp, workingDirectory: realpathSync(scratch) });
      assert.equal(config.agentCard.name, template.agentCard.name);
      assert.equal(config.server.hostname, "127.0.0.1");
      assert.equal(config.server.port, 3050);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

for (const [file, names] of exampleConfigs()) {
  for (const name of names) {
    test(`${rel(file)} is a valid a2a-${name} config`, async () => {
      const config = readJson(file);
      assertNoCommentServer(config, rel(file));
      // The OTel snippet is a block to paste into a config, not a config.
      const set = file.endsWith(".snippet.json") ? partialValidators : validators;
      assert.equal(schemaErrors(name, config, set), undefined);
      const { resolveConfig } = await import(pathToFileURL(join(ROOT, `a2a-${name}`, "dist", "config", "loader.js")).href);
      const resolved = resolveConfig(file);
      if (config.server?.port && !process.env.PORT) assert.equal(resolved.server.port, config.server.port);
    });
  }
}

// ─── Markdown code blocks ───────────────────────────────────────────────────

const DOCS = walk(ROOT, (f) => f.endsWith(".md")).filter(
  (f) => !/^(\.changeset|\.github|docs\/design)\/|CHANGELOG\.md$/.test(rel(f)),
);

function blocks(languages) {
  const found = [];
  for (const file of DOCS) {
    const lines = read(file).split("\n");
    let open;
    lines.forEach((line, i) => {
      const fence = line.match(/^\s*```(\S*)/);
      if (!fence) return;
      if (!open) {
        open = { lang: fence[1], start: i, indent: line.indexOf("`") };
        return;
      }
      if (languages.includes(open.lang)) {
        const before = lines.slice(0, open.start).join("\n").match(/<!--\s*snippet-prelude:((?:(?!-->)[\s\S])*)-->\s*$/);
        found.push({
          file,
          where: `${rel(file)}:${open.start + 1}`,
          code: lines.slice(open.start + 1, i).map((l) => l.slice(open.indent)).join("\n"),
          prelude: before ? before[1].trim() : "",
        });
      }
      open = undefined;
    });
  }
  return found;
}

const CONFIG_KEYS = new Set(WRAPPERS.flatMap((n) => Object.keys(validators[n].schema.definitions.AgentConfig.properties)));

test("JSON blocks in READMEs and docs parse and validate", () => {
  const failures = [];
  for (const { file, where, code } of blocks(["json"])) {
    let value;
    try {
      // A fragment such as `"mcp": { ... }` is the inside of an object.
      value = JSON.parse(/^\s*"/.test(code) ? `{${code}}` : code);
    } catch (error) {
      failures.push(`${where}: ${error.message}`);
      continue;
    }
    // Core reads server.trustProxy, but no wrapper schema declares it yet.
    delete value?.server?.trustProxy;
    const keys = Object.keys(value ?? {});
    if (!keys.length || !keys.every((k) => CONFIG_KEYS.has(k) || k === "$schema" || k === "$comment")) continue;
    assertNoCommentServer(value, where);
    const own = rel(file).match(/^a2a-(\w+)\//)?.[1];
    // Outside a wrapper's own README, the block must suit at least one wrapper.
    const errors = (own && own in partialValidators ? [own] : WRAPPERS).map((n) => [n, schemaErrors(n, value, partialValidators)]);
    if (errors.every(([, e]) => e)) failures.push(`${where}: ${errors[0][0]}: ${errors[0][1]}`);
  }
  assert.deepEqual(failures, []);
});

test("TypeScript blocks in READMEs and docs type-check against the built packages", () => {
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    moduleDetection: ts.ModuleDetectionKind.Force,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["node"],
  };
  const snippets = new Map(
    blocks(["ts", "typescript"]).map((block, i) => [
      `${ROOT.replaceAll("\\", "/")}/__doc_snippet_${i}__.mts`,
      { ...block, source: `${block.prelude}\n${block.code}\n` },
    ]),
  );
  assert.ok(snippets.size > 10, "no snippets found");
  // The OpenTelemetry SDK is an optional peer the host app installs; core's own types are what is under test.
  const optionalPeers = `${ROOT.replaceAll("\\", "/")}/__optional_peers__.d.ts`;
  const stubs = {
    "@opentelemetry/sdk-node": "export declare class NodeSDK { constructor(o: { traceExporter: unknown }); start(): void; shutdown(): Promise<void>; }",
    "@opentelemetry/exporter-trace-otlp-http": "export declare class OTLPTraceExporter { constructor(o?: { url?: string }); }",
  };
  const peerStubs = Object.entries(stubs)
    .filter(([name]) => !ts.resolveModuleName(name, join(ROOT, "x.mts"), options, ts.sys).resolvedModule)
    .map(([name, body]) => `declare module "${name}" { ${body.replaceAll("export declare", "export")} }`)
    .join("\n");
  snippets.set(optionalPeers, { where: "optional peer stubs", source: peerStubs });
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile } = host;
  const find = (file) => snippets.get(file.replaceAll("\\", "/"));
  host.fileExists = (file) => Boolean(find(file)) || fileExists(file);
  host.readFile = (file) => find(file)?.source ?? readFile(file);
  const program = ts.createProgram([...snippets.keys()], options, host);
  const failures = ts.getPreEmitDiagnostics(program).map((d) => {
    const where = (d.file && find(d.file.fileName)?.where) ?? d.file?.fileName ?? "";
    return `${where}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
  });
  assert.deepEqual(failures, []);
});

test("scripts and CLI flags named in shell blocks exist", () => {
  const help = Object.fromEntries(
    WRAPPERS.map((n) => [n, execFileSync(process.execPath, [join(ROOT, `a2a-${n}`, "dist", "cli.js"), "--help"], { encoding: "utf8" })]),
  );
  const failures = [];
  for (const { file, where, code } of blocks(["bash", "sh", "powershell"])) {
    for (const line of code.replace(/\\\n\s*/g, " ").split("\n")) {
      const command = line.replace(/(^|\s)#.*$/, "");
      const script = command.match(/(?:^|[;&|]\s*|[A-Z_]+=\S*\s+)node\s+([\w./-]+\.(?:mjs|js))\b/)?.[1];
      // dist/ paths are build output; the directory a command runs in is the doc's, the repo root or its package.
      if (script && !script.includes("dist/")) {
        if (![dirname(file), ROOT].some((base) => existsSync(join(base, script)))) failures.push(`${where}: no script ${script}`);
      }
      const cli = command.match(/(?:^|\s)(?:npx\s+)?a2a-(claude|codex|copilot|opencode|antigravity)(?=\s+-|\s+setup)(.*)$/);
      if (!cli || /\bdocker\b|\bnpm\b/.test(command)) continue;
      for (const flag of cli[2].match(/(?<=\s)--[a-z][\w-]*/g) ?? []) {
        if (!help[cli[1]].includes(flag)) failures.push(`${where}: a2a-${cli[1]} has no ${flag}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});
