/**
 * Bridge Client
 *
 * Owns the private Python subprocess and JSONL protocol plumbing.
 *
 * What the provider needs of a bridge is {@link BridgeLike}; {@link BridgeClient} is the real one (a Python process), tests
 * pass a scripted one.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { findProgram } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { isAllowAll, needsGate } from "./allow-all.js";
import { resolveBridgePath } from "./backend-paths.js";
import {
  BRIDGE_PROTOCOL_VERSION,
  parseBridgeMessage,
  type BridgeAck,
  type BridgeAnswer,
  type BridgeConfig,
  type BridgeMessage,
  type BridgeRequest,
  type BridgeRunEvent,
  type SessionSettings,
} from "./bridge-protocol.js";
import { logger } from "../utils/logger.js";
import { hasManagedPython, IMPORT_CHECK, managedPythonPath, pythonEnvironment } from "./python-setup.js";

const log = logger.child("bridge-client");

/** What the provider needs of the bridge to the Antigravity SDK. */
export interface BridgeLike {
  start(): Promise<void>;
  /**
   * Open an SDK session (an `Agent`): a new conversation, or `conversationId` resumed. `settings` go on top of the config, for
   * this session only. Resolves with the id the SDK already has, if any.
   */
  openSession(sessionId: string, options?: { conversationId?: string; settings?: SessionSettings }): Promise<{ conversationId?: string }>;
  /** Is this session open in the CURRENT bridge process? (A restarted bridge has none of the earlier ones.) */
  hasSession(sessionId: string): boolean;
  /**
   * One turn. `onEvent` receives the events of the run in order, one at a time (the next one is delivered when the previous
   * handler has settled), the terminal event last; the promise settles with the terminal event after its handler ran.
   */
  run(sessionId: string, taskId: string, prompt: string, onEvent: (event: BridgeRunEvent) => void | Promise<void>): Promise<BridgeRunEvent>;
  /** Halt a turn (the SDK's halt request). Idempotent; a task that is not running is ignored. */
  cancel(taskId: string): Promise<void>;
  /** Answer a `permission_request` or `question_request` of a running turn. Ignored when it no longer waits. */
  answer?(taskId: string, askId: string, answer: BridgeAnswer): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  shutdown(): Promise<void>;
}

/** A request the bridge answered with an error ack. `code` is the bridge's (for example `SESSION_NOT_FOUND`, `AUTH_ERROR`). */
export class BridgeRequestFailed extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(`${code}: ${message}`);
    this.name = "BridgeRequestFailed";
  }
}

interface PendingRequest {
  resolve(ack: BridgeAck): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveRun {
  onEvent(event: BridgeRunEvent): void | Promise<void>;
  /** Events are delivered one after the other through this chain. */
  chain: Promise<void>;
  /** A handler threw: nothing more is delivered, the run rejects. */
  broken: boolean;
  resolve(event: BridgeRunEvent): void;
  reject(error: Error): void;
}

const isTerminal = (e: BridgeMessage): boolean => e.kind === "completed" || e.kind === "canceled" || e.kind === "failed";

/** A line of the bridge's stdout that is not protocol, shortened for the log (it is unknown text: never log it whole). */
const snippet = (line: string): string => (line.length > 200 ? `${line.slice(0, 200)}... (${line.length} chars)` : line);

export class BridgeClient implements BridgeLike {
  private readonly config: Required<AgentConfig>;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingRequest>();
  private activeRuns = new Map<string, ActiveRun>();
  /** Runs whose `run` request is not sent yet; a cancel for one of them is held until it is. */
  private startingRuns = new Set<string>();
  private cancelWhenSent = new Set<string>();
  private sessions = new Set<string>();
  private started = false;
  private starting: Promise<void> | null = null;
  private shuttingDown = false;
  private closedProcesses = new WeakSet<ChildProcessWithoutNullStreams>();

  constructor(config: Required<AgentConfig>) {
    this.config = config;
  }

  start(): Promise<void> {
    if (this.started) return Promise.resolve();
    // Concurrent first calls share one start (two processes would be spawned otherwise).
    this.starting ??= this.doStart().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    const named = this.resolvePythonPath();
    const pythonPath = findProgram(named);
    if (pythonPath === undefined) {
      throw new Error(`Failed to start Python runtime "${named}": there is none in the PATH. Install Python and run "a2a-antigravity setup", or set antigravity.pythonPath / ANTIGRAVITY_PYTHON.`);
    }
    const bridgePath = resolveBridgePath(this.config.antigravity.bridgePath);
    await this.checkPythonRuntime(pythonPath);

    const proc = spawn(pythonPath, [bridgePath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: pythonEnvironment({ script: true }),
    });
    this.proc = proc;

    proc.on("error", (err) => {
      const msg = `Antigravity bridge process error: ${err.message}`;
      log.error(msg);
      this.markExited(proc, new Error(msg));
    });

    proc.on("exit", (code, signal) => {
      const msg = `Antigravity bridge exited (${code ?? "null"}, ${signal ?? "null"})`;
      if (this.shuttingDown) log.debug(msg);
      else log.warn(msg);
      this.markExited(proc, new Error(msg));
    });

    proc.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8").trim();
      if (text) log.debug(text);
    });

    const rl = createInterface({ input: proc.stdout });
    rl.on("line", (line) => this.handleLine(line));
    proc.on("close", () => {
      this.closedProcesses.add(proc);
      rl.close();
    });

    try {
      await this.sendAndWait({
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        id: randomUUID(),
        command: "initialize",
        config: this.buildBridgeConfig(),
      });
    } catch (err) {
      // The handshake failed (no SDK in this Python, a bridge of another protocol version): do not leave the process behind.
      this.markExited(proc, err as Error);
      try {
        proc.kill();
      } catch {
        // already gone
      }
      throw err;
    }
    this.started = true;
  }

  private resolvePythonPath(): string {
    const configured = this.config.antigravity.pythonPath;
    const explicit = Boolean(process.env["ANTIGRAVITY_PYTHON"])
      || process.env["A2A_ANTIGRAVITY_EXPLICIT_PYTHON"] === "1"
      || (Boolean(configured) && configured !== "python3");

    if (explicit) return configured ?? "python3";

    if (hasManagedPython()) {
      const managed = managedPythonPath();
      log.debug("Using managed Antigravity Python environment", { pythonPath: managed });
      return managed;
    }

    return configured ?? "python3";
  }

  private checkPythonRuntime(pythonPath: string): Promise<void> {
    const timeoutMs = this.config.timeouts.bridgeStartup ?? 30_000;
    return new Promise<void>((resolve, reject) => {
      const child = spawn(
        pythonPath,
        ["-c", IMPORT_CHECK],
        { stdio: ["ignore", "pipe", "pipe"], env: pythonEnvironment() },
      );
      let stderr = "";
      let stdout = "";
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(
          new Error(
            `Python runtime check timed out after ${timeoutMs}ms. ` +
            `Set antigravity.pythonPath/ANTIGRAVITY_PYTHON to a Python environment ` +
            `where google-antigravity is installed, or run "a2a-antigravity setup" ` +
            `to create the managed environment.`,
          ),
        );
      }, timeoutMs);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `Failed to start Python runtime "${pythonPath}": ${err.message}. ` +
            `Install Python, run "a2a-antigravity setup", or set ` +
            `antigravity.pythonPath/ANTIGRAVITY_PYTHON.`,
          ),
        );
      });
      child.on("exit", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          log.debug("Python runtime check passed", { pythonPath, output: stdout.trim() });
          resolve();
          return;
        }
        reject(
          new Error(
            `Python runtime "${pythonPath}" cannot import google-antigravity ` +
            `(exit ${code ?? "null"}, signal ${signal ?? "null"}). ` +
            `Run "a2a-antigravity setup" to create the managed Python environment, ` +
            `or install it manually with: ${pythonPath} -m pip install google-antigravity. ` +
            `${stderr.trim() ? `stderr: ${stderr.trim()}` : ""}`,
          ),
        );
      });
    });
  }

  async openSession(sessionId: string, options: { conversationId?: string; settings?: SessionSettings } = {}): Promise<{ conversationId?: string }> {
    await this.start();
    const ack = await this.sendAndWait({
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      id: randomUUID(),
      command: "open_session",
      sessionId,
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
      config: this.buildBridgeConfig(options.settings),
    });
    this.sessions.add(sessionId);
    return ack.conversationId ? { conversationId: ack.conversationId } : {};
  }

  hasSession(sessionId: string): boolean {
    return this.proc !== null && this.sessions.has(sessionId);
  }

  async run(
    sessionId: string,
    taskId: string,
    prompt: string,
    onEvent: (event: BridgeRunEvent) => void | Promise<void>,
  ): Promise<BridgeRunEvent> {
    this.startingRuns.add(taskId);
    try {
      await this.start();
    } catch (err) {
      this.startingRuns.delete(taskId);
      this.cancelWhenSent.delete(taskId);
      throw err;
    }
    const requestId = randomUUID();

    const terminal = new Promise<BridgeRunEvent>((resolve, reject) => {
      this.activeRuns.set(taskId, { onEvent, chain: Promise.resolve(), broken: false, resolve, reject });
    });
    // A failure before the terminal event is awaited below must not be an unhandled rejection of `terminal`.
    terminal.catch(() => undefined);
    this.startingRuns.delete(taskId);

    try {
      await this.sendAndWait({
        protocolVersion: BRIDGE_PROTOCOL_VERSION,
        id: requestId,
        command: "run",
        taskId,
        sessionId,
        prompt,
      });
    } catch (err) {
      this.activeRuns.delete(taskId);
      this.cancelWhenSent.delete(taskId);
      throw err;
    }
    // A cancel that came while the run request was on its way is sent now (after it, so the bridge knows the task).
    if (this.cancelWhenSent.delete(taskId)) void this.sendCancel(taskId).catch(() => undefined);
    return terminal;
  }

  async cancel(taskId: string): Promise<void> {
    if (this.startingRuns.has(taskId)) {
      this.cancelWhenSent.add(taskId);
      return;
    }
    if (!this.proc) return; // no bridge, nothing runs
    await this.sendCancel(taskId);
  }

  private async sendCancel(taskId: string): Promise<void> {
    await this.sendAndWait({
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      id: randomUUID(),
      command: "cancel",
      taskId,
    });
  }

  async answer(taskId: string, askId: string, answer: BridgeAnswer): Promise<void> {
    if (!this.proc) return; // the bridge is gone, and what it was holding with it
    await this.sendAndWait({
      ...answer,
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      id: randomUUID(),
      command: "answer",
      taskId,
      askId,
    });
  }

  async closeSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
    if (!this.proc) return;
    await this.sendAndWait({
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      id: randomUUID(),
      command: "close_session",
      sessionId,
    });
  }

  async shutdown(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;

    this.shuttingDown = true;
    this.rejectAll(new Error("Antigravity bridge is shutting down"));

    try {
      if (proc.stdin.writable) {
        await this.sendAndWait({
          protocolVersion: BRIDGE_PROTOCOL_VERSION,
          id: randomUUID(),
          command: "shutdown",
        });
      }
    } catch {
      // Process may have already exited; shutdown stays best-effort.
    }

    try {
      if (proc.stdin.writable) proc.stdin.end();
    } catch {
      // Best-effort EOF so the Python read loop can exit naturally.
    }

    try {
      await this.waitForClose(proc, 5_000);
    } catch {
      log.warn("Antigravity bridge did not exit after shutdown request; sending SIGTERM");
      proc.kill("SIGTERM");
      try {
        await this.waitForClose(proc, 2_000);
      } catch {
        log.warn("Antigravity bridge did not exit after SIGTERM; sending SIGKILL");
        proc.kill("SIGKILL");
        await this.waitForClose(proc, 1_000).catch(() => undefined);
      }
    } finally {
      if (this.proc === proc) this.proc = null;
      this.started = false;
      this.shuttingDown = false;
      this.sessions.clear();
    }
  }

  private buildBridgeConfig(settings?: SessionSettings): BridgeConfig {
    return {
      antigravity: { ...this.config.antigravity, ...settings?.antigravity },
      ...(settings?.skillRoots.length ? { skillRoots: settings.skillRoots } : {}),
      mcp: this.config.mcp,
      logLevel: this.config.logging.level,
      ...this.interactionsForBridge(),
    };
  }

  /** Only when something can answer: otherwise the SDK's policies apply exactly as configured. */
  private interactionsForBridge(): Pick<BridgeConfig, "interactions"> {
    const i = this.config.interactions;
    const ask = i?.mode === "ask";
    // allow-all asks nobody and enables no question, but holds the tool calls that explicit deny rules or autoAnswer rules could decline.
    if (!ask && (isAllowAll(this.config) ? !needsGate(this.config) : (i?.autoAnswer?.length ?? 0) === 0)) return {};
    // Core expires a request after `timeoutMs` (default 10 minutes); the backstop leaves it a margin to say so.
    const timeoutMs = i?.timeoutMs ?? 600_000;
    const askTimeoutMs = timeoutMs + Math.max(5_000, Math.min(60_000, timeoutMs));
    return { interactions: { permissions: true, questions: ask, askTimeoutMs } };
  }

  private sendAndWait(request: BridgeRequest): Promise<BridgeAck> {
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.reject(new Error("Antigravity bridge is not running"));
    }

    const proc = this.proc;
    const timeoutMs = this.config.timeouts.bridgeStartup ?? 30_000;
    return new Promise<BridgeAck>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        reject(new Error(`Antigravity bridge request timed out: ${request.command}`));
      }, timeoutMs);
      this.pending.set(request.id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify(request)}\n`, "utf8", (err) => {
        if (!err) return;
        clearTimeout(timer);
        this.pending.delete(request.id);
        reject(new Error(`Failed to write bridge request ${request.command}: ${err.message}`));
      });
    });
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    let msg: BridgeMessage;
    try {
      msg = parseBridgeMessage(line);
    } catch (err) {
      // Not protocol (something wrote to the bridge's stdout, or the line is damaged): skip it, never stop reading.
      log.warn("Invalid bridge message", { error: (err as Error).message, line: snippet(line) });
      return;
    }

    if (msg.kind === "ack") {
      const pending = this.pending.get(msg.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(msg.requestId);
      if (msg.ok) pending.resolve(msg);
      else pending.reject(new BridgeRequestFailed(msg.code, msg.message, msg.details));
      return;
    }

    if ("taskId" in msg && msg.taskId) {
      const active = this.activeRuns.get(msg.taskId);
      if (!active || active.broken) {
        // Nobody is there to ask: the bridge must not wait.
        this.denyIfAsked(msg);
        return;
      }
      const terminal = isTerminal(msg);
      if (terminal) this.activeRuns.delete(msg.taskId);
      const event = msg;
      // One event at a time, in order: a handler may await (a binding is stored before the first output is published).
      active.chain = active.chain
        .then(() => (active.broken ? this.denyIfAsked(event) : active.onEvent(event)))
        .then(
          () => {
            if (terminal && !active.broken) active.resolve(event);
          },
          (err: unknown) => {
            active.broken = true;
            this.denyIfAsked(event);
            active.reject(err instanceof Error ? err : new Error(String(err)));
          },
        );
      return;
    }

    if (msg.kind === "log") {
      const data = msg.data ?? {};
      if (msg.level === "error") log.error(msg.message, data);
      else if (msg.level === "warn") log.warn(msg.message, data);
      else if (msg.level === "debug") log.debug(msg.message, data);
      else log.info(msg.message, data);
      return;
    }

    if (msg.kind === "failed") {
      // A failure of the bridge itself (a request it could not parse): it belongs to no task.
      log.error("Bridge reported an error", { code: msg.code, message: snippet(msg.message) });
    }
  }

  private denyIfAsked(event: BridgeRunEvent): void {
    if (event.kind !== "permission_request" && event.kind !== "question_request") return;
    void this.answer(event.taskId, event.askId, { approved: false }).catch(() => undefined);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    for (const run of this.activeRuns.values()) {
      // After the events already received were delivered.
      run.chain = run.chain.then(() => run.reject(error));
    }
    this.activeRuns.clear();
    this.startingRuns.clear();
    this.cancelWhenSent.clear();
  }

  private markExited(proc: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.proc !== proc) return;
    this.proc = null;
    this.started = false;
    this.sessions.clear();
    this.rejectAll(error);
  }

  private waitForClose(proc: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<void> {
    if (this.closedProcesses.has(proc)) return Promise.resolve();

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting ${timeoutMs}ms for Antigravity bridge to exit`));
      }, timeoutMs);

      const onClose = (): void => {
        cleanup();
        resolve();
      };

      const cleanup = (): void => {
        clearTimeout(timer);
        proc.off("close", onClose);
      };

      proc.once("close", onClose);
    });
  }
}
