import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { Readable, Writable } from "node:stream";
import {
  client, methods, ndJsonStream, PROTOCOL_VERSION,
  type ClientApp, type ClientConnection, type InitializeResponse,
} from "@agentclientprotocol/sdk";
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

/** Owns one child and its ACP connection. The caller owns the session lifecycle. */
export class AcpProcess {
  private connection?: ClientConnection;
  private closing?: Promise<void>;
  private readonly exited: Promise<void>;
  private stderrBytes = 0;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.exited = new Promise((resolve) => {
      child.once("exit", () => resolve());
      child.on("error", () => {
        if (child.pid === undefined) resolve();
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

  static async connect(config: AcpLaunchConfig, app: ClientApp = client({ name: "a2a-acp" })): Promise<{
    process: AcpProcess;
    connection: ClientConnection;
    initialization: InitializeResponse;
  }> {
    await validateLaunchConfig(config);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(config.command, [...(config.args ?? [])], {
        cwd: config.workingDirectory,
        env: childEnvironment(config.inheritEnv),
        shell: false,
        windowsHide: true,
        stdio: "pipe",
      });
    } catch {
      throw new AcpConnectionError("spawn", "ACP process could not start (invalid launch options).");
    }
    const process = new AcpProcess(child);
    const deadline = AbortSignal.timeout(config.initializeTimeoutMs ?? 10_000);
    try {
      await once(child, "spawn", { signal: deadline }).catch((error: NodeJS.ErrnoException) => {
        const reason = deadline.aborted ? "startup deadline exceeded" : (error.code === "ENOENT" ? "executable not found" : "launch failed");
        throw new AcpConnectionError("spawn", `ACP process could not start (${reason}).`);
      });
      const connection = app.connect(ndJsonStream(
        Writable.toWeb(child.stdin),
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
      ));
      process.connection = connection;
      const initialization = await connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {},
        clientInfo: { name: "a2a-acp", version: "0.1.0" },
      }, { cancellationSignal: deadline, stopWaitingOnCancel: true });
      if (initialization.protocolVersion !== PROTOCOL_VERSION) {
        throw new AcpConnectionError("initialize", "The agent did not negotiate ACP v1.");
      }
      // An initialized connection can still advertise login methods.
      return { process, connection, initialization };
    } catch (error) {
      await process.close();
      if (error instanceof AcpConnectionError) throw error;
      const reason = deadline.aborted ? "deadline exceeded" : "connection closed or invalid handshake";
      throw new AcpConnectionError("initialize", `ACP initialization failed (${reason}, ${process.stderrBytes} stderr bytes).`);
    }
  }

  close(): Promise<void> {
    return this.closing ??= this.stop();
  }

  private async stop(): Promise<void> {
    this.connection?.close();
    this.child.stdin.end();
    if (await exitsWithin(this.exited, 250)) return;
    this.child.kill("SIGTERM");
    if (await exitsWithin(this.exited, 750)) return;
    this.child.kill("SIGKILL");
    if (await exitsWithin(this.exited, 750)) return;
    throw new AcpConnectionError("cleanup", "ACP child process exit could not be confirmed.");
  }
}
