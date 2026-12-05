import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { REPO_ROOT } from "./source-scan.js";

/**
 * Emits every package's declaration files in memory (no `dist/` needed, nothing
 * written to disk) and walks them symbol by symbol, so a guard can ask "does
 * this public export reach a type of `@a2a-js/sdk`?".
 */

const SDK_PATH = "/node_modules/@a2a-js/sdk/";

const slash = (p: string): string => resolve(p).split("\\").join("/");
const key = (p: string): string => (ts.sys.useCaseSensitiveFileNames ? slash(p) : slash(p).toLowerCase());

/** Emitted (or injected) declaration text, keyed by absolute path. */
export type VirtualFiles = Map<string, string>;

function parseConfig(pkgDir: string): ts.ParsedCommandLine {
  const configPath = join(REPO_ROOT, pkgDir, "tsconfig.json");
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config, ts.sys, join(REPO_ROOT, pkgDir), undefined, configPath);
}

/** A compiler host that serves `files` in front of the real file system. */
function virtualHost(options: ts.CompilerOptions, files: VirtualFiles): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
  const dirs = new Set<string>();
  for (const path of files.keys()) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  }
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  host.fileExists = (f) => files.has(key(f)) || fileExists.call(host, f);
  host.readFile = (f) => files.get(key(f)) ?? readFile.call(host, f);
  host.directoryExists = (d) => dirs.has(key(d)) || (directoryExists?.call(host, d) ?? ts.sys.directoryExists(d));
  host.getSourceFile = (f, version, ...rest) => {
    const text = files.get(key(f));
    return text === undefined
      ? getSourceFile.call(host, f, version, ...rest)
      : ts.createSourceFile(f, text, version, true);
  };
  return host;
}

/**
 * Emit the declarations of `pkgDir` into `files` (under its `dist/`). Packages
 * that depend on another one must be emitted after it.
 */
export function emitDeclarations(pkgDir: string, files: VirtualFiles): string[] {
  const parsed = parseConfig(pkgDir);
  const options: ts.CompilerOptions = {
    ...parsed.options,
    declaration: true,
    emitDeclarationOnly: true,
    declarationMap: false,
    sourceMap: false,
    noEmit: false,
  };
  const program = ts.createProgram(parsed.fileNames, options, virtualHost(options, files));
  const emitted: string[] = [];
  const result = program.emit(undefined, (fileName, text) => {
    files.set(key(fileName), text);
    emitted.push(slash(fileName));
  });
  const errors = [...ts.getPreEmitDiagnostics(program), ...result.diagnostics];
  if (errors.length > 0) {
    const first = errors.slice(0, 5).map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
    throw new Error(`declaration emit of ${pkgDir} failed: ${first.join("; ")}`);
  }
  return emitted;
}

/**
 * Every public export of `entries` whose declaration reaches an SDK type,
 * directly or through other declarations of this repository. Each result reads
 * `<export> (<entry>) -> <SDK reference> in <declaring file>`.
 */
export function findSdkLeaks(entries: string[], files: VirtualFiles): string[] {
  const options = parseConfig("packages/core").options;
  const program = ts.createProgram(entries, options, virtualHost(options, files));
  const checker = program.getTypeChecker();
  const repo = key(REPO_ROOT) + "/";
  const rel = (f: string): string => slash(f).slice(repo.length);
  const isSdk = (f: string): boolean => slash(f).includes(SDK_PATH);
  const isOurs = (f: string): boolean => key(f).startsWith(repo) && !slash(f).includes("/node_modules/");
  const unalias = (s: ts.Symbol): ts.Symbol =>
    s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s;
  const leaks = new Set<string>();

  for (const entry of entries) {
    const source = program.getSourceFile(entry);
    if (!source) throw new Error(`entry point not found: ${entry}`);
    const moduleSymbol = checker.getSymbolAtLocation(source);
    if (!moduleSymbol) continue; // a script such as cli.d.ts exports nothing

    // `export * from "<sdk>"` and `export { X } from "<sdk>"` are caught here as well as below.
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      const seen = new Set<ts.Node>();
      const report = (what: string, from: ts.Node): void => {
        leaks.add(`${exported.name} (${rel(entry)}) -> ${what} in ${rel(from.getSourceFile().fileName)}`);
      };
      const follow = (symbol: ts.Symbol, from: ts.Node): void => {
        for (const declaration of unalias(symbol).declarations ?? []) {
          const file = declaration.getSourceFile().fileName;
          if (isSdk(file)) report(unalias(symbol).name, from);
          else if (isOurs(file)) visit(declaration);
        }
      };
      const visit = (node: ts.Node): void => {
        if (seen.has(node)) return;
        seen.add(node);
        if (ts.isImportTypeNode(node)) {
          const arg = node.argument;
          if (ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal) && arg.literal.text.startsWith("@a2a-js/sdk")) {
            report(`import("${arg.literal.text}")`, node);
          }
        }
        if (ts.isIdentifier(node)) {
          const symbol = checker.getSymbolAtLocation(node);
          if (symbol) follow(symbol, node);
        }
        // Members of an imported module reached as `import("./x")` or `typeof import("./x")`.
        ts.forEachChild(node, visit);
      };
      const declarations = exported.declarations ?? [];
      follow(exported, declarations[0] ?? source);
    }
  }
  return [...leaks].sort();
}

/** The declaration file behind one `exports` subpath (or `types`) of a package. */
export function entryDts(pkgDir: string, dtsPath: string): string {
  const full = slash(join(REPO_ROOT, pkgDir, dtsPath));
  if (!dtsPath.endsWith(".d.ts")) throw new Error(`not a declaration entry: ${full}`);
  return full;
}

export const packageExists = (pkgDir: string): boolean => existsSync(join(REPO_ROOT, pkgDir, "package.json"));
