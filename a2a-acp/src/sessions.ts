/**
 * The live ACP sessions: one child process per A2A context. This owns their lifetime (start, idle expiry, eviction,
 * retirement and its retries); what happens during a prompt is in `turn.ts`.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { client, methods, type ClientConnection, type SessionNotification } from "@agentclientprotocol/sdk";
import { confirmSkills, createLogger, type PreparedWorkspace } from "@a2a-wrapper/core";
import { AcpProcess } from "./connection.js";
import { DEFAULT_SKILLS_DIRECTORY, type AcpAgentConfig } from "./config.js";
import { answerPermission } from "./permission.js";
import { publishUpdate } from "./translation.js";
import type { ActiveTurn } from "./turn.js";

const log = createLogger("acp");
const CLEANUP_RETRY_MS = { first: 500, max: 30_000 };

export class DeadlineError extends Error {}

export async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([work, delay(ms, undefined, { signal: timer.signal }).then(() => {
      throw new DeadlineError();
    })]);
  } finally {
    timer.abort();
  }
}

export interface Session {
  readonly contextId: string;
  /** What core persists for the context. Opaque; resolves to this object while the child lives. */
  readonly ref: string;
  readonly startupStop: AbortController;
  startup?: Promise<void>;
  process?: AcpProcess;
  connection?: ClientConnection;
  sessionId?: string;
  canClose?: boolean;
  /** The operator's instructions, while they still have to go in front of a prompt: this agent takes no system prompt. */
  instructions?: string;
  /** Names of the slash commands the agent published last. Most agents list their skills among them. */
  commands?: string[];
  /** Set once the agent had a whole turn, so that it had the time to publish its commands. */
  answered?: boolean;
  active?: ActiveTurn;
  idleTimer?: NodeJS.Timeout;
  /** Order of last use, for choosing which idle session to give up. */
  lastUsed: number;
  retirement?: Promise<void>;
  /** Set while the last cleanup attempt has failed and another one is scheduled. */
  cleanupRetry?: { timer: NodeJS.Timeout; delayMs: number };
}

export interface SessionLimits {
  maxContexts: number;
  idleTimeoutMs: number;
  sessionTimeoutMs: number;
}

/** Agents show the skill `pdf` as `pdf`, `/pdf`, `$pdf` or `skill:pdf`. */
const skillName = (command: string): string => command.replace(/^[/$]?(?:skill:)?/, "");

export class SessionPool {
  /** What every session gets from the `workspace` block of the config. */
  workspace?: PreparedWorkspace;
  private skillsReported = false;
  private noListReported = false;
  private readonly sessions = new Map<string, Session>();
  private uses = 0;
  private closed = false;

  constructor(private readonly config: AcpAgentConfig, private readonly limits: SessionLimits) {}

  get stopping(): boolean {
    return this.closed;
  }

  get(contextId: string): Session | undefined {
    return this.sessions.get(contextId);
  }

  byRef(ref: string): Session | undefined {
    return [...this.sessions.values()].find((session) => session.ref === ref);
  }

  /** A new, not yet started session for the context, or `undefined` when no capacity can be freed. */
  async create(contextId: string): Promise<Session | undefined> {
    if (this.sessions.size >= this.limits.maxContexts) {
      const [idle] = [...this.sessions.values()]
        .filter((session) => session.idleTimer && !session.active && !session.retirement)
        .sort((a, b) => a.lastUsed - b.lastUsed);
      if (idle) await this.retire(idle).catch(() => {});
    }
    if (this.sessions.size >= this.limits.maxContexts || this.closed) return undefined;
    const session: Session = { contextId, ref: randomUUID(), startupStop: new AbortController(), lastUsed: 0 };
    this.sessions.set(contextId, session);
    return session;
  }

  claim(session: Session, turn: ActiveTurn): void {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
    session.lastUsed = ++this.uses;
    session.active = turn;
  }

  markIdle(session: Session): void {
    if (!session.active?.run.signal.aborted) session.answered = true;
    this.reportSkills(session);
    session.active = undefined;
    session.idleTimer = setTimeout(() => { void this.retire(session).catch(() => {}); }, this.limits.idleTimeoutMs);
    session.idleTimer.unref();
  }

  /** Start the child and open its ACP session. */
  open(session: Session): Promise<void> {
    return session.startup = this.start(session);
  }

  private async start(session: Session): Promise<void> {
    const app = client({ name: "a2a-acp" })
      .onNotification(methods.client.session.update, ({ params }) => this.update(session, params))
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) => {
        const turn = session.active;
        if (!turn || params.sessionId !== session.sessionId || session.retirement) return { outcome: { outcome: "cancelled" } };
        const reply = answerPermission(turn, params, signal).finally(() => turn.pending.delete(reply));
        turn.pending.add(reply);
        return reply;
      });
    const opened = await AcpProcess.connect(this.config.acp, app, session.startupStop.signal, (child) => { session.process = child; });
    session.connection = opened.connection;
    const { close, systemPrompt } = opened.initialization.agentCapabilities?.sessionCapabilities ?? {};
    session.canClose = Boolean(close);
    const instructions = this.workspace?.instructions;
    // Only for an agent that offers it. Others accept the field too, and ignore it without a word.
    if (!systemPrompt) session.instructions = instructions;
    const signal = AbortSignal.any([session.startupStop.signal, AbortSignal.timeout(this.limits.sessionTimeoutMs)]);
    try {
      const result = await opened.connection.agent.request(methods.agent.session.new, {
        cwd: this.config.acp.workingDirectory!, mcpServers: [],
        ...(instructions && systemPrompt ? { systemPrompt: { mode: "append", content: [{ type: "text", text: instructions }] } } : {}),
      }, { cancellationSignal: signal, stopWaitingOnCancel: true });
      session.sessionId = result.sessionId;
    } catch (error) {
      if (signal.aborted && !session.startupStop.signal.aborted) throw new DeadlineError();
      throw error;
    }
    void opened.connection.closed.then(() => {
      if (!session.active && !session.retirement) void this.retire(session).catch(() => {});
    });
  }

  private update(session: Session, params: SessionNotification): void {
    if (params.update.sessionUpdate === "available_commands_update") {
      // Belongs to the session and not to a turn, and can arrive before the answer that names the session.
      if (session.sessionId !== undefined && params.sessionId !== session.sessionId) return;
      session.commands = params.update.availableCommands.map((command) => skillName(command.name));
      this.reportSkills(session);
      return;
    }
    const turn = session.active;
    if (!turn || turn.run.signal.aborted || turn.permissionStop.signal.aborted || params.sessionId !== session.sessionId) return;
    publishUpdate(turn, params.update);
  }

  /**
   * Log once whether the agent has the configured skills. ACP v1 has no request for that, only the list of commands, which
   * can arrive late and be sent again with more in it. So until the agent has answered once, only a complete list says
   * something. That there is no list is said once too, and the report still comes when a session gets one.
   */
  private reportSkills(session: Session): void {
    const skills = this.workspace?.skills ?? [];
    if (this.skillsReported || skills.length === 0) return;
    const { commands, answered } = session;
    if (!commands) {
      if (!answered || this.noListReported) return;
      this.noListReported = true;
      confirmSkills(skills.map((skill) => ({ skill })), { unavailable: "it has published no list of commands so far" });
      return;
    }
    const names = skills.map((skill) => skill.name);
    const missing = names.filter((name) => !commands.includes(name));
    if (missing.length > 0 && !answered) return;
    this.skillsReported = true;
    const listed = names.filter((name) => !missing.includes(name));
    if (listed.length > 0) log.info("skills the agent lists", { skills: listed });
    // Not an error: some agents never list skills, or leave out those that only the model may use.
    if (missing.length > 0) {
      log.warn("the agent does not list these configured skills. If it does not use them either, check that it reads the folder they are in", {
        skills: missing, folder: this.config.acp.skillsDirectory ?? DEFAULT_SKILLS_DIRECTORY,
      });
    }
  }

  retire(session: Session): Promise<void> {
    if (!session.retirement) {
      session.retirement = this.close(session);
      session.retirement.then(() => { session.cleanupRetry = undefined; }, (error: unknown) => this.scheduleRetry(session, error));
    }
    return session.retirement;
  }

  /** The session stays reserved until its child is confirmed gone, so a failed attempt must be tried again. */
  private scheduleRetry(session: Session, error: unknown): void {
    if (this.closed) return;
    const delayMs = Math.min(session.cleanupRetry ? session.cleanupRetry.delayMs * 2 : CLEANUP_RETRY_MS.first, CLEANUP_RETRY_MS.max);
    log.warn("ACP child cleanup failed; retrying", {
      contextId: session.contextId, retryInMs: delayMs, error: error instanceof Error ? error.message : String(error),
    });
    const timer = setTimeout(() => {
      session.retirement = undefined;
      void this.retire(session).catch(() => {});
    }, delayMs);
    timer.unref();
    session.cleanupRetry = { timer, delayMs };
  }

  private async close(session: Session): Promise<void> {
    clearTimeout(session.idleTimer);
    session.idleTimer = undefined;
    session.active?.permissionStop.abort();
    session.startupStop.abort();
    await session.startup?.catch(() => {});

    if (session.canClose && session.connection && !session.connection.signal.aborted && session.sessionId && !session.active?.prompt) {
      await within(session.connection.agent.request(methods.agent.session.close, { sessionId: session.sessionId }), 250).catch(() => {});
    }
    await session.process?.close();
    if (this.sessions.get(session.contextId) === session) this.sessions.delete(session.contextId);
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    const results = await Promise.allSettled([...this.sessions.values()].map(async (session) => {
      clearTimeout(session.cleanupRetry?.timer);
      // One more attempt for a child whose earlier cleanup failed or fails now.
      await this.retire(session).catch(() => {
        session.retirement = undefined;
        return this.retire(session);
      });
    }));
    if (results.some((result) => result.status === "rejected")) throw new Error("Some ACP child exits could not be confirmed.");
  }
}
