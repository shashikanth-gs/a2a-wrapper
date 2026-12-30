/**
 * @module codex/program
 *
 * Runs the Codex program for something other than a turn (`debug models`, `login status`): the same program that runs the
 * turns. That is `codex.codexPathOverride` when it is set, and else the Codex that comes with the SDK. A `codex` in the PATH
 * is often another version, with other models, and in an image there is usually none.
 */

import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/** `bin/codex.js` of the Codex the SDK brings, or `undefined` when it cannot be found. */
export function bundledCodex(): string | undefined {
  // The SDK can only be imported, so `resolve` does not find it. Look for its folder where Node would.
  for (const dir of createRequire(import.meta.url).resolve.paths("@openai/codex-sdk") ?? []) {
    const sdk = join(dir, "@openai", "codex-sdk", "package.json");
    if (!existsSync(sdk)) continue;
    try {
      return createRequire(realpathSync(sdk)).resolve("@openai/codex/bin/codex.js");
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export interface RunCodexOptions {
  /** `codex.codexPathOverride`. */
  codexPath?: string;
  timeoutMs: number;
  /** Added to the environment. */
  env?: Record<string, string>;
  signal?: AbortSignal;
}

/** stdout of `codex <args>`. Rejects when the program cannot be started, fails or takes too long. The arguments must be constants. */
export function runCodex(args: string[], { codexPath, timeoutMs, env, signal }: RunCodexOptions): Promise<string> {
  const bundled = codexPath ? undefined : bundledCodex();
  const bin = codexPath || "codex";
  // On Windows the npm shim is codex.cmd, which cannot be spawned without a shell.
  // The arguments are constants; only the operator-configured path is interpolated.
  const shell = bundled === undefined && process.platform === "win32";
  // With a shell it is one line: Node warns about arguments next to it.
  const line = [/[^\w.:\\/-]/.test(bin) ? `"${bin}"` : bin, ...args].join(" ");
  return new Promise((resolve, reject) => {
    execFile(
      bundled !== undefined ? process.execPath : shell ? line : bin,
      bundled !== undefined ? [bundled, ...args] : shell ? [] : args,
      {
        timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, shell, signal,
        // The server is often started in the project, and `cmd` would take a `codex` from there before the one in the PATH.
        env: { ...process.env, ...env, NoDefaultCurrentDirectoryInExePath: "1" },
      },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
    );
  });
}
