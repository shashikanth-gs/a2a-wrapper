/**
 * `a2a-opencode models`: the models of the OpenCode server the agent uses, by the names `opencode.model` takes
 * (`provider/model`).
 *
 * That server may not be running yet. With the default address the `opencode` program of this machine is asked in its place:
 * it reads the same sign-ins and settings. With an address of your own it is not, as the server may be on another machine.
 */

import { execFile } from "node:child_process";
import { NoModelsError, findProgram, type ListedModel, type ModelCatalog } from "@a2a-wrapper/core";
import { DEFAULTS } from "../config/defaults.js";
import type { AgentConfig } from "../config/types.js";
import { createBackend } from "./backend-factory.js";

const PROBE_TIMEOUT_MS = 5_000;
/** Below core's limit for the whole command, so that the message names the program. */
const PROGRAM_TIMEOUT_MS = 20_000;

/** Test seam: stdout of `opencode <args>`, or `undefined` when there is no such program. */
export type RunOpenCode = (args: string[]) => Promise<string | undefined>;

export async function listOpenCodeModels(config: Required<AgentConfig>, signal?: AbortSignal, run?: RunOpenCode): Promise<ModelCatalog> {
  const { baseUrl = DEFAULTS.opencode.baseUrl!, apiVersion, projectDirectory, username, password } = config.opencode;

  if (await answers(baseUrl)) {
    const backend = await createBackend({ baseUrl, apiVersion, defaultDirectory: projectDirectory, username, password });
    try {
      return { models: await backend.modelList() };
    } finally {
      backend.cleanup();
    }
  }
  if (baseUrl !== DEFAULTS.opencode.baseUrl) {
    throw new NoModelsError("unreachable", `There is no OpenCode server at ${baseUrl} (opencode.baseUrl).`);
  }

  const opencode = run ?? ((args) => runOpenCode(args, projectDirectory || undefined, signal));
  const version = await opencode(["--version"]);
  if (version === undefined) {
    throw new NoModelsError("unreachable", `There is no OpenCode server at ${baseUrl}, and no \`opencode\` in the PATH to ask. Install OpenCode, or start \`opencode serve\`.`);
  }
  // Without --standalone 2.x starts a server in the background and leaves it there. 1.x has neither.
  const major = Number(/(\d+)\.\d+/.exec(version)?.[1] ?? 1);
  return { models: parseModels((await opencode(major >= 2 ? ["models", "--standalone"] : ["models"])) ?? "") };
}

/** `opencode models` prints one `provider/model` a line. A model may have slashes of its own. */
export function parseModels(stdout: string): ListedModel[] {
  return stdout
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[^\s/]+\/\S+$/.test(line))
    .map((id) => ({ id }));
}

/** Is there a server, whatever it says? */
async function answers(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(baseUrl, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    await res.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

function runOpenCode(args: string[], cwd: string | undefined, signal?: AbortSignal): Promise<string | undefined> {
  // On Windows it may be the npm shim, opencode.cmd, which needs a shell. The arguments are constants.
  const shell = process.platform === "win32";
  if (shell && findProgram("opencode", { scripts: true }) === undefined) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    execFile(
      // With a shell it is one line: Node warns about arguments next to it.
      shell ? ["opencode", ...args].join(" ") : "opencode",
      shell ? [] : args,
      {
        cwd, shell, signal, timeout: PROGRAM_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
        // The folder is the project, and `cmd` would take an `opencode` from there before the one in the PATH.
        env: { ...process.env, NO_COLOR: "1", NoDefaultCurrentDirectoryInExePath: "1" },
      },
      (err, stdout) => {
        if (!err) resolve(String(stdout));
        else if ((err as NodeJS.ErrnoException).code === "ENOENT") resolve(undefined);
        else reject(new NoModelsError("failed", `\`opencode ${args.join(" ")}\` failed: ${err.message.trim().split(/\r?\n/)[0]}`, { cause: err }));
      },
    );
  });
}
