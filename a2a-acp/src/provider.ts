/**
 * The ACP provider behind `@a2a-wrapper/core`'s provider contract. Core owns everything A2A. This file maps the
 * contract onto the pieces that know ACP: `sessions.ts` (child processes and their lifetime), `turn.ts` (one prompt)
 * and `translation.ts` / `permission.ts` / `input.ts` (what crosses between the two protocols).
 */
import { methods } from "@agentclientprotocol/sdk";
import {
  ABORT_FAILED_OUTCOME, agentId, createLogger, placeSkills, prepareWorkspace, PromptTimeoutError, RunObservability, SessionNotFoundError,
  type AbortOutcome, type CoreRequest, type CoreTaskRun, type EventTransport, type EventTransportFn,
  type ProviderExecutor, type TaskRunInfo,
} from "@a2a-wrapper/core";
import { DEFAULT_SKILLS_DIRECTORY, validateLaunchConfig, type AcpAgentConfig } from "./config.js";
import { promptFrom } from "./input.js";
import { SessionPool, within, type Session } from "./sessions.js";
import { createTurn, failureOf, finishOutput, runPrompt, type ActiveTurn } from "./turn.js";

const log = createLogger("acp");

/**
 * Where agents look for the skills of a project. Many read more than one of these, and would then have two skills under one
 * name. Which ones this agent reads is not known, so a different skill of the same name in any of them stops the start,
 * whether the project has it there or another agent.
 */
const PROJECT_SKILLS = [DEFAULT_SKILLS_DIRECTORY, ".claude/skills", ".github/skills", ".opencode/skills", ".kiro/skills", ".gemini/skills"];

/** A relative path as it is written in the list above, so that the same folder is recognised. */
const plainFolder = (folder: string): string => folder.split(/[\\/]+/).filter((segment) => segment && segment !== ".").join("/");

function positive(value: number | undefined, fallback: number, field: string, max = 2_147_483_647): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0 || value > max) throw new TypeError(`${field} must be an integer from 1 to ${max}.`);
  return value;
}

export interface AcpProviderOptions {
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
}

export class AcpProvider implements ProviderExecutor {
  private readonly config: AcpAgentConfig;
  private readonly sessions: SessionPool;
  /** Contexts whose bound session is gone. Their next completed turn tells the caller the history is not there. */
  private readonly lostSessions = new Set<string>();
  private readonly promptTimeoutMs: number;
  private readonly cancelGraceMs: number;

  constructor(config: AcpAgentConfig, private readonly options: AcpProviderOptions = {}) {
    // A copy, because `initialize` may fill in the working directory.
    this.config = { ...config, acp: { ...config.acp } };
    this.sessions = new SessionPool(this.config, {
      maxContexts: positive(config.session?.maxContexts, 4, "session.maxContexts"),
      idleTimeoutMs: positive(config.session?.idleTimeoutMs, 300_000, "session.idleTimeoutMs"),
      sessionTimeoutMs: positive(config.timeouts?.sessionTimeoutMs, 15_000, "timeouts.sessionTimeoutMs"),
    });
    this.promptTimeoutMs = positive(config.timeouts?.promptTimeoutMs, 600_000, "timeouts.promptTimeoutMs");
    this.cancelGraceMs = positive(config.timeouts?.cancelGraceMs, 1_500, "timeouts.cancelGraceMs", 2_000);
  }

  info() {
    return { id: "acp", displayName: this.config.agentCard.name, inputModes: ["text/plain"], outputModes: ["text/plain"] };
  }

  async initialize(): Promise<void> {
    const { acp, workspace, configDir, interactions } = this.config;
    const prepared = await prepareWorkspace({ workspace, configDir, directory: acp.workingDirectory });
    // A program can name the folder in the block alone. For a config file, the loader has copied it already.
    if (!acp.workingDirectory && prepared?.directory) acp.workingDirectory = prepared.directory;
    await validateLaunchConfig(acp);
    const folder = plainFolder(acp.skillsDirectory ?? DEFAULT_SKILLS_DIRECTORY);
    // Also without a block: it may have had one, and then its skills go. A project with nothing of ours is only read.
    await placeSkills(prepared ?? { directory: acp.workingDirectory, skills: [] }, {
      folder, mayRead: PROJECT_SKILLS.filter((other) => other !== folder), agent: agentId("a2a-acp", this.config),
    });
    if (!prepared) return;
    this.sessions.workspace = prepared;
    const withScripts = prepared.skills.filter((skill) => skill.hasScripts).map((skill) => skill.name);
    if (withScripts.length > 0 && interactions?.mode === "auto" && !interactions.autoAnswer?.some((rule) => !("decline" in rule.answer))) {
      log.warn('these skills have scripts, and interactions.mode "auto" refuses every command the agent asks about. Set it to "ask" or "allow-all", or add a rule to interactions.autoAnswer', { skills: withScripts });
    }
  }

  async run(request: CoreRequest, run: CoreTaskRun): Promise<void> {
    const input = promptFrom(request.input);
    if ("refused" in input) {
      run.reject({ code: "invalid_request", message: input.refused });
      return;
    }

    if (run.signal.aborted) return;
    let session = this.sessions.get(run.contextId);
    if (session && !request.session && !session.active && !session.retirement) {
      // Core decides who may resume a context. With no session handed over (expired, deleted, or the binding could
      // not be read) this turn must not see the old conversation, so the live session is retired first.
      await this.sessions.retire(session).catch(() => {});
      if (run.signal.aborted) return;
      session = this.sessions.get(run.contextId);
    }
    if (this.sessions.stopping || session?.retirement || session?.active) {
      run.fail({ code: "unavailable", retryable: true, message: "The ACP context is still closing or busy." });
      return;
    }
    if (request.session && (session?.ref !== request.session.ref || session.connection?.signal.aborted)) {
      this.lostSessions.add(run.contextId);
      throw new SessionNotFoundError();
    }

    const fresh = session === undefined;
    if (!session) {
      session = await this.sessions.create(run.contextId);
      if (run.signal.aborted) {
        if (session) await this.sessions.retire(session).catch(() => {});
        return;
      }
      if (!session) {
        run.fail({ code: "unavailable", retryable: true, message: "ACP child process capacity is full." });
        return;
      }
    }

    const turn = createTurn(request, run, this.promptTimeoutMs, this.config.features?.emitFileContents === true);
    this.sessions.claim(session, turn);
    const observability = new RunObservability({
      agentName: this.config.agentCard.name,
      backend: "acp",
      request,
      run,
      events: this.config.events,
      ...(this.options.eventTransport ? { customTransport: this.options.eventTransport } : {}),
    });

    try {
      if (fresh) {
        await this.sessions.open(session);
        if (run.signal.aborted) return;
        if (await run.bind({ ref: session.ref }) !== "stored") {
          await this.sessions.retire(session);
          if (!run.signal.aborted) run.fail({ code: "unavailable", retryable: true, message: "Could not bind the ACP session." });
          return;
        }
      }
      if (run.signal.aborted) return;
      await runPrompt(turn, session, input.prompt, {
        fresh,
        sessionReset: () => this.lostSessions.delete(run.contextId),
        observability,
      });
    } catch (error) {
      if (run.signal.aborted) return;
      finishOutput(turn);
      // A timed-out prompt is stopped before the context lane is released. Anything else ends the session.
      if (error instanceof PromptTimeoutError) await this.stopTurn(session, turn);
      else await this.sessions.retire(session).catch(() => {});
      const failure = failureOf(error, turn, this.promptTimeoutMs);
      void observability.error(failure.message);
      run.fail(failure);
    } finally {
      turn.permissionStop.abort();
      if (!run.signal.aborted && session.active === turn && !session.retirement) this.sessions.markIdle(session);
    }
  }

  async abort(info: TaskRunInfo): Promise<AbortOutcome> {
    const session = this.sessions.get(info.contextId);
    if (!session) return { stopped: "confirmed", session: "discard" };
    if (session.retirement) {
      await session.retirement.catch(() => {});
      return ABORT_FAILED_OUTCOME;
    }
    if (session.active?.run.turnId !== info.turnId) return ABORT_FAILED_OUTCOME;
    return this.stopTurn(session, session.active);
  }

  private stopTurn(session: Session, turn: ActiveTurn): Promise<AbortOutcome> {
    return turn.stop ??= this.cancelTurn(session, turn);
  }

  private async cancelTurn(session: Session, turn: ActiveTurn): Promise<AbortOutcome> {
    turn.permissionStop.abort();
    const { connection, sessionId } = session;
    if (!turn.prompt || !connection || !sessionId) {
      await this.sessions.retire(session).catch(() => {});
      return { stopped: "confirmed", session: "discard" };
    }

    try {
      const response = await within((async () => {
        await connection.agent.notify(methods.agent.session.cancel, { sessionId });
        const result = await turn.prompt!;
        await Promise.allSettled([...turn.pending]);
        return result;
      })(), this.cancelGraceMs);
      if (response.stopReason === "cancelled" && !connection.signal.aborted && !this.sessions.stopping && !session.retirement) {
        // A caller's canceled run has no further provider work. A timed-out run
        // keeps its lane until it publishes the timeout failure in run().
        if (turn.run.signal.aborted) this.sessions.markIdle(session);
        return { stopped: "confirmed", session: "reusable" };
      }
    } catch {
      // Closing the connection does not prove that the backend stopped.
    }
    await this.sessions.retire(session).catch(() => {});
    return ABORT_FAILED_OUTCOME;
  }

  async release({ ref }: { ref: string }): Promise<void> {
    const session = this.sessions.byRef(ref);
    if (session) await this.sessions.retire(session);
  }

  shutdown(): Promise<void> {
    return this.sessions.shutdown();
  }
}
