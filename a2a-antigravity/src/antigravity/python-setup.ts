import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { findProgram } from "@a2a-wrapper/core";

/**
 * The environment for Python. With `-c` and `-m`, it looks for modules in the current folder first. That can be a project whose
 * files nobody has checked, and any module in it with the right name would run. `PYTHONSAFEPATH` turns that off from 3.11, and
 * {@link SAFE_PATH} does it before. An empty entry in `PYTHONPATH` also means the current folder, and nobody wants it to.
 *
 * `script`: Python is started with a file, and finds the modules next to that.
 */
export function pythonEnvironment({ script = false }: { script?: boolean } = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of Object.keys(env).filter((key) => (platform() === "win32" ? key.toUpperCase() : key) === "PYTHONPATH")) {
    env[name] = env[name]!.split(delimiter).filter((entry) => entry.trim()).join(delimiter);
    if (!env[name]) delete env[name];
  }
  if (!script) env["PYTHONSAFEPATH"] = "1";
  return env;
}

/** Not enough by itself: Python 3.13 loads a module before it gets here. */
const SAFE_PATH = "import sys; sys.path[:] = [p for p in sys.path if p]; ";

/** Python code that fails when the SDK is not installed. */
export const IMPORT_CHECK = `${SAFE_PATH}import google.antigravity; print('google-antigravity ok')`;

/**
 * What `-m <module> <args>` does, without modules from the current folder. Settings with a relative path stay as they are.
 * Python has read `PYTHONSAFEPATH` by then. It is not for the programs that pip starts to build a package.
 */
export const runModule = (module: string, ...args: string[]): string[] =>
  ["-c", `${SAFE_PATH}import os; os.environ.pop('PYTHONSAFEPATH', None); import runpy; runpy.run_module(sys.argv.pop(1), run_name='__main__', alter_sys=True)`, module, ...args];

interface SetupOptions {
  python?: string;
  venvDir?: string;
  force?: boolean;
}

interface PythonRuntime {
  command: string;
  executable: string;
  version: string;
}

export class PythonSetupError extends Error {
  readonly remediation: string[];

  constructor(message: string, remediation: string[] = [], options?: { cause?: unknown }) {
    super(message);
    this.name = "PythonSetupError";
    this.remediation = remediation;
    if (options?.cause) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PACKAGE_ROOT = resolve(__dirname, "../..");
const REQUIREMENTS_PATH = join(PACKAGE_ROOT, "requirements.txt");

/** The wrapper's own directory for the managed environment (per user, per platform). */
export function defaultHomeDir(): string {
  if (platform() === "win32") {
    const base = process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData", "Local");
    return join(base, "a2a-antigravity");
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Caches", "a2a-antigravity");
  }
  const base = process.env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache");
  return join(base, "a2a-antigravity");
}

/** Where `setup --venv-dir` records the directory it used, so a later server start finds that venv. */
function locationFile(home: string): string {
  return join(home, "venv-location");
}

/**
 * Remember (or forget) where `setup` put the venv. A custom directory is written to `<home>/venv-location`; a setup into
 * the default directory removes that file again. Never throws: failing to record only means the server needs
 * `A2A_ANTIGRAVITY_VENV`, as before.
 */
export function recordSetupLocation(venvDir: string, home = defaultHomeDir()): void {
  const file = locationFile(home);
  try {
    if (resolve(venvDir) === resolve(home, "venv")) {
      rmSync(file, { force: true });
      return;
    }
    mkdirSync(home, { recursive: true });
    writeFileSync(file, `${resolve(venvDir)}
`, "utf-8");
  } catch {
    // best effort
  }
}

function recordedLocation(home: string): string | undefined {
  try {
    const dir = readFileSync(locationFile(home), "utf-8").trim();
    return dir && existsSync(managedPythonPath(dir)) ? dir : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The managed venv directory, most specific first: `A2A_ANTIGRAVITY_VENV` (the exact directory), then
 * `A2A_ANTIGRAVITY_HOME` (`<home>/venv`), then the directory a `setup --venv-dir` recorded (while that venv exists), then the
 * default `<home>/venv`.
 */
export function managedVenvDir(home = defaultHomeDir()): string {
  if (process.env["A2A_ANTIGRAVITY_VENV"]) {
    return resolve(process.env["A2A_ANTIGRAVITY_VENV"]);
  }

  if (process.env["A2A_ANTIGRAVITY_HOME"]) {
    return resolve(process.env["A2A_ANTIGRAVITY_HOME"], "venv");
  }

  return recordedLocation(home) ?? join(home, "venv");
}

export function managedPythonPath(venvDir = managedVenvDir()): string {
  return platform() === "win32"
    ? join(venvDir, "Scripts", "python.exe")
    : join(venvDir, "bin", "python");
}

export function hasManagedPython(): boolean {
  const pythonPath = managedPythonPath();
  if (!existsSync(pythonPath)) return false;
  try {
    accessSync(pythonPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function setupPythonEnvironment(options: SetupOptions = {}): Promise<string> {
  const runtime = await resolvePythonRuntime(options.python);
  const venvDir = resolve(options.venvDir ?? managedVenvDir());
  const venvPython = managedPythonPath(venvDir);

  if (options.force && existsSync(venvDir)) {
    console.log(`Removing existing managed Python environment: ${venvDir}`);
    rmSync(venvDir, { recursive: true, force: true });
  }

  if (!existsSync(venvPython)) {
    mkdirSync(dirname(venvDir), { recursive: true });
    console.log(`Creating managed Python environment: ${venvDir}`);
    await run(runtime.command, runModule("venv", venvDir), {
      step: "create managed Python virtual environment",
      remediation: [
        "Install Python's venv support for your platform, then rerun `a2a-antigravity setup --force`.",
        "On Debian/Ubuntu this is usually `sudo apt install python3-venv`.",
        "You can also pass a known-good interpreter with `a2a-antigravity setup --python /path/to/python3`.",
      ],
    });
  } else {
    console.log(`Using existing managed Python environment: ${venvDir}`);
  }

  console.log("Upgrading pip in managed Python environment...");
  await run(venvPython, runModule("pip", "install", "--upgrade", "pip"), {
    step: "upgrade pip in managed Python environment",
    remediation: [
      "Check network access to PyPI and any corporate proxy or certificate settings.",
      "If the venv is corrupted, rerun `a2a-antigravity setup --force`.",
    ],
  });

  console.log(`Installing Python requirements from ${REQUIREMENTS_PATH}...`);
  await run(venvPython, runModule("pip", "install", "-r", REQUIREMENTS_PATH), {
    step: "install Antigravity Python requirements",
    remediation: [
      "Check network access to PyPI and confirm the `google-antigravity` wheel supports this OS, CPU, and Python version.",
      "Try a different Python interpreter with `a2a-antigravity setup --python /path/to/python3 --force`.",
      `If you manage Python yourself, install requirements with: ${venvPython} -m pip install -r ${REQUIREMENTS_PATH}`,
    ],
  });

  await run(venvPython, ["-c", IMPORT_CHECK], {
    step: "verify google-antigravity import",
    remediation: [
      "Rerun `a2a-antigravity setup --force` to rebuild the managed environment.",
      "If the import still fails, use `ANTIGRAVITY_PYTHON=/path/to/python` with an environment where `google-antigravity` is installed.",
    ],
  });
  // Only an explicit --venv-dir (or a setup back into the default place) changes what a later start looks for; a
  // directory that came from A2A_ANTIGRAVITY_VENV / A2A_ANTIGRAVITY_HOME is found through that variable.
  if (options.venvDir) recordSetupLocation(venvDir);
  else if (!process.env["A2A_ANTIGRAVITY_VENV"] && !process.env["A2A_ANTIGRAVITY_HOME"]) recordSetupLocation(venvDir);
  console.log(`Managed Python ready: ${venvPython}`);
  return venvPython;
}

async function resolvePythonRuntime(preferred?: string): Promise<PythonRuntime> {
  const versionedPythonCommands = [
    "python3.14",
    "python3.13",
    "python3.12",
    "python3.11",
    "python3.10",
  ];
  const commonPythonPaths = platform() === "win32"
    ? []
    : [
        "/opt/homebrew/bin/python3",
        "/opt/homebrew/bin/python3.14",
        "/opt/homebrew/bin/python3.13",
        "/opt/homebrew/bin/python3.12",
        "/opt/homebrew/bin/python3.11",
        "/opt/homebrew/bin/python3.10",
        "/usr/local/bin/python3",
        "/usr/local/bin/python3.14",
        "/usr/local/bin/python3.13",
        "/usr/local/bin/python3.12",
        "/usr/local/bin/python3.11",
        "/usr/local/bin/python3.10",
      ];
  const candidates = preferred
    ? [preferred]
    : [
        process.env["PYTHON"],
        ...versionedPythonCommands,
        platform() === "win32" ? "python" : "python3",
        "python",
        ...commonPythonPaths,
      ].filter((value): value is string => Boolean(value));

  const seen = new Set<string>();
  const failures: string[] = [];
  for (const command of candidates) {
    if (seen.has(command)) continue;
    seen.add(command);
    try {
      const program = findProgram(command);
      if (program === undefined) throw new Error("not in the PATH");
      const probe = await capture(program, [
        "-c",
        "import sys; print(sys.executable); print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')",
      ]);
      const [executable = program, version = "unknown"] = probe.stdout.trim().split(/\r?\n/);
      const [majorRaw, minorRaw] = version.split(".");
      const major = Number(majorRaw);
      const minor = Number(minorRaw);
      if (major > 3 || (major === 3 && minor >= 10)) {
        return { command: program, executable, version };
      }
      const msg = `Skipping Python ${version} at ${executable}; google-antigravity requires Python >= 3.10.`;
      failures.push(msg);
      console.warn(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`${command}: ${msg}`);
      // Try the next candidate.
    }
  }

  throw new PythonSetupError(
    preferred
      ? `The requested Python runtime is not usable: ${preferred}`
      : "Could not find a usable Python >= 3.10 runtime. Install Python 3.10+ or pass --python <path>.",
    [
      "Install Python 3.10 or newer.",
      "Rerun setup with `a2a-antigravity setup --python /path/to/python3`.",
      ...(failures.length ? [`Python candidates checked: ${failures.join("; ")}`] : []),
    ],
  );
}

function run(
  command: string,
  args: string[],
  context: { step: string; remediation?: string[] },
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: pythonEnvironment() });
    child.on("error", (err) => {
      reject(new PythonSetupError(
        `Failed to ${context.step}: could not start ${command}: ${err.message}`,
        context.remediation,
        { cause: err },
      ));
    });
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(new PythonSetupError(
        `Failed to ${context.step}: ${command} ${(args.length > 2 ? ["-m", ...args.slice(2)] : args).join(" ")} exited with code ${code ?? "null"}${signal ? `, signal ${signal}` : ""}.`,
        context.remediation,
      ));
    });
  });
}

function capture(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: pythonEnvironment() });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      reject(new Error(`${command} ${args.join(" ")} failed (exit ${code ?? "null"}, signal ${signal ?? "null"}): ${stderr}`));
    });
  });
}
