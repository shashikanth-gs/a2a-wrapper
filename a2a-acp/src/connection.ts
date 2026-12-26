import { execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import spawn from "cross-spawn";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import {
  client, methods, ndJsonStream, PROTOCOL_VERSION,
  type ClientApp, type ClientConnection, type InitializeResponse,
} from "@agentclientprotocol/sdk";
import { findProgram, isProgram } from "@a2a-wrapper/core";
import { childEnvironment, validateLaunchConfig, type AcpLaunchConfig } from "./config.js";

export class AcpConnectionError extends Error {
  constructor(readonly phase: "spawn" | "initialize" | "cleanup", message: string) {
    super(message);
    this.name = "AcpConnectionError";
  }
}

function exitsWithin(exit: Promise<void>, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    void exit.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/** The configured `acp.authMethod` could not be used. */
export class AcpAuthError extends Error {}

/**
 * The program to start, and what goes in front of its arguments.
 *
 * On Windows nothing may be left for Windows or cross-spawn to look up: both would look in the workspace first. So a command
 * becomes a full path here, and so does the interpreter that the first line of a script names.
 */
function resolveCommand(command: string, workspace: string, env: NodeJS.ProcessEnv): { program?: string; first: string[] } {
  if (process.platform !== "win32") return { program: command, first: [] };
  const lookUp = (name: string) => (/[\\/:]/.test(name) ? withExtension(resolve(workspace, name), env) : findProgram(name, { env, scripts: true }));
  let program = lookUp(command);
  let first: string[] = [];
  // Not as documented, but `cmd` has always taken `agent --config "./a b.json"` apart. A slash in there makes no path of it.
  const [word = "", ...rest] = (command.match(/(?:"[^"]*"?|[^\s"])+/g) ?? []).map((part) => part.replaceAll('"', ""));
  if (program === undefined || (!/[\\/:]/.test(word) && !isProgram(program))) {
    program = lookUp(word);
    first = rest;
  }
  // The interpreter of a script can be a script, too. Not without end.
  for (let depth = 0; program !== undefined && depth < 5; depth++) {
    const [interpreter, ...options] = firstLineOf(program);
    if (interpreter === undefined) break;
    first = [...options, program, ...first];
    program = lookUp(interpreter);
  }
  return { program, first };
}

/** npm puts `agent` (a shell script), `agent.cmd` and `agent.ps1` side by side. A path to the first one means the second. */
function withExtension(file: string, env: NodeJS.ProcessEnv): string {
  if (basename(file).includes(".")) return file;
  const extensions = Object.entries(env).find(([key]) => key.toUpperCase() === "PATHEXT")?.[1] || ".COM;.EXE;.BAT;.CMD";
  return extensions.split(";").filter(Boolean).map((extension) => file + extension).find(isProgram) ?? file;
}

/** `["node"]` for a script that begins with `#!/usr/bin/env node`: the interpreter and its options. Empty for anything else. */
function firstLineOf(program: string): string[] {
  if (/\.(?:exe|com)$/i.test(program)) return [];
  const start = Buffer.alloc(512);
  try {
    const file = openSync(program, "r");
    try {
      readSync(file, start, 0, start.length, 0);
    } finally {
      closeSync(file);
    }
  } catch {
    return [];
  }
  const line = /^#![ \t]*([^\r\n\0]+)/.exec(start.toString("utf8"))?.[1]?.trim();
  if (!line) return [];
  // A Windows path can have spaces in it.
  const [, windows, more = ""] = /^"?([a-z]:[\\/].*?\.exe)"?(?:[ \t]+(.*))?$/i.exec(line) ?? [];
  if (windows !== undefined) return [windows, ...more.split(/[ \t]+/).filter(Boolean)];
  const [first, ...options] = line.split(/[ \t]+/);
  const name = first!.split("/").pop()!;
  if (name !== "env") return [name, ...options];
  return options[0] === "-S" ? options.slice(1) : options;
}

/**
 * Kill a Windows process and everything it started. Windows has no process groups and finds descendants through their
 * parent, so this only works while the parent is still alive.
 */
function killWindowsTree(pid: number): Promise<void> {
  const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  return new Promise((resolve) => {
    // A failure (already exited, access denied) is left to the exit check and the signals that follow.
    execFile(taskkill, ["/pid", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5_000 }, () => resolve());
  });
}

/** Owns one child and its ACP connection. The caller owns the session lifecycle. */
export class AcpProcess {
  private connection?: ClientConnection;
  private closing?: Promise<void>;
  private readonly exited: Promise<void>;
  private stderrBytes = 0;
  private notFound = false;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.exited = new Promise((resolve) => {
      child.once("exit", () => resolve());
      child.on("error", (error: NodeJS.ErrnoException) => {
        // On Windows a command that does not exist is reported after cmd.exe has run, in place of the exit event.
        this.notFound ||= error.code === "ENOENT";
        if (child.pid === undefined || this.notFound) resolve();
        this.connection?.close(new Error("ACP child process failed."));
      });
    });
    child.once("exit", () => this.connection?.close(new Error("ACP child process exited.")));
    child.stdin.on("error", () => this.connection?.close(new Error("ACP stdin closed.")));
    // Drain stderr without retaining child-controlled text or credentials.
    child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBytes = Math.min(this.stderrBytes + chunk.length, Number.MAX_SAFE_INTEGER);
    });
  }

  static async connect(
    config: AcpLaunchConfig,
    app: ClientApp = client({ name: "a2a-acp" }),
    signal?: AbortSignal,
    onSpawn?: (process: AcpProcess) => void,
  ): Promise<{
    process: AcpProcess;
    connection: ClientConnection;
    initialization: InitializeResponse;
  }> {
    await validateLaunchConfig(config);
    signal?.throwIfAborted();
    let child: ChildProcessWithoutNullStreams;
    const env = childEnvironment(config.inheritEnv);
    const { program, first } = resolveCommand(config.command, config.workingDirectory!, env);
    if (program === undefined) throw new AcpConnectionError("spawn", "ACP process could not start (executable not found).");
    try {
      // cross-spawn starts an executable directly, and on Windows can also start the .cmd shim npm installs for a CLI.
      child = spawn(program, [...first, ...(config.args ?? [])], {
        cwd: config.workingDirectory,
        env,
        detached: process.platform !== "win32",
        windowsHide: true,
        stdio: "pipe",
      }) as ChildProcessWithoutNullStreams;
    } catch {
      throw new AcpConnectionError("spawn", "ACP process could not start (invalid launch options).");
    }
    const owned = new AcpProcess(child);
    const deadline = AbortSignal.timeout(config.initializeTimeoutMs ?? 10_000);
    const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    try {
      onSpawn?.(owned);
      await once(child, "spawn", { signal: cancellation }).catch((error: NodeJS.ErrnoException) => {
        const reason = deadline.aborted ? "startup deadline exceeded" : (error.code === "ENOENT" ? "executable not found" : "launch failed");
        throw new AcpConnectionError("spawn", `ACP process could not start (${reason}).`);
      });
      const connection = app.connect(ndJsonStream(
        Writable.toWeb(child.stdin),
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
      ));
      owned.connection = connection;
      const initialization = await connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {},
        clientInfo: { name: "a2a-acp", version: "0.1.0" },
      }, { cancellationSignal: cancellation, stopWaitingOnCancel: true });
      if (initialization.protocolVersion !== PROTOCOL_VERSION) {
        throw new AcpConnectionError("initialize", "The agent did not negotiate ACP v1.");
      }
      // An initialized connection can still advertise login methods. One is used only when the operator names it.
      if (config.authMethod !== undefined) {
        const offered = (initialization.authMethods ?? []).map((method) => method.id);
        if (!offered.includes(config.authMethod)) {
          throw new AcpAuthError(`acp.authMethod "${config.authMethod}" is not offered by the agent. It offers: ${offered.join(", ") || "none"}.`);
        }
        await connection.agent.request(methods.agent.authenticate, { methodId: config.authMethod }, {
          cancellationSignal: cancellation, stopWaitingOnCancel: true,
        }).catch(() => {
          throw new AcpAuthError(`The ACP agent did not accept the authentication method "${config.authMethod}". Sign in with the agent CLI and retry.`);
        });
      }
      return { process: owned, connection, initialization };
    } catch (error) {
      await owned.close();
      if (error instanceof AcpConnectionError || error instanceof AcpAuthError) throw error;
      if (owned.notFound) throw new AcpConnectionError("spawn", "ACP process could not start (executable not found).");
      const reason = deadline.aborted ? "deadline exceeded" : "connection closed or invalid handshake";
      throw new AcpConnectionError("initialize", `ACP initialization failed (${reason}, ${owned.stderrBytes} stderr bytes).`);
    }
  }

  close(): Promise<void> {
    // A failed attempt is not cached: the owner calls again to retry.
    return this.closing ??= this.stop().catch((error: unknown) => {
      this.closing = undefined;
      throw error;
    });
  }

  private async stop(): Promise<void> {
    this.connection?.close();
    const { pid, exitCode, signalCode } = this.child;
    if (process.platform === "win32" && pid !== undefined && exitCode === null && signalCode === null) {
      // Before stdin closes: once the agent exits, its descendants can no longer be found.
      await killWindowsTree(pid);
    }
    this.child.stdin.end();
    if (await this.stoppedWithin(250)) return;
    this.signal("SIGTERM");
    if (await this.stoppedWithin(750)) return;
    this.signal("SIGKILL");
    if (await this.stoppedWithin(750)) return;
    throw new AcpConnectionError("cleanup", "ACP child process exit could not be confirmed.");
  }

  private async stoppedWithin(ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    if (!await exitsWithin(this.exited, ms)) return false;
    const pid = this.child.pid;
    if (process.platform === "win32" || pid === undefined) return true;
    do {
      if (!this.signalGroup(pid, 0)) return true;
      await delay(Math.min(25, Math.max(0, deadline - Date.now())));
    } while (Date.now() < deadline);
    return false;
  }

  private signal(signal: NodeJS.Signals): void {
    const pid = this.child.pid;
    if (process.platform !== "win32" && pid !== undefined) this.signalGroup(pid, signal);
    else this.child.kill(signal);
  }

  private signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
    try {
      process.kill(-pid, signal);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw new AcpConnectionError("cleanup", "Could not verify or signal the ACP child process group.");
    }
  }
}
