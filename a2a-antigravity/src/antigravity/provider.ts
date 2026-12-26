/**
 * Antigravity provider: the Google Antigravity SDK (through the private Python bridge) behind `@a2a-wrapper/core`'s provider
 * contract.
 *
 * Core owns everything A2A: the task lifecycle, cancel ordering, the queue, the per-context lane (turns of one context run
 * one after the other) and the persisted `contextId` to conversation binding. This file only knows Antigravity:
 *
 * - `run` opens (or reuses) an SDK session on the bridge: a new conversation, or `request.session.ref` resumed (needs
 *   `antigravity.saveDir`, the conversation is a file there), and drives one turn ({@link AntigravityTurn}). The SDK assigns the
 *   conversation id during the first message; the turn binds it with `run.bind` before the first output.
 * - A bound conversation keeps its SDK session (an `Agent` and its harness process) open between messages, in `live`, so the
 *   next turn does not spawn a harness again; `release` closes it.
 * - `abort` sends the SDK's halt request through the bridge and confirms when the turn has ended.
 * - There is no `steer`: core queues a message that arrives at a running task and says so.
 * - By default nothing is asked of a person: the tool policy (`antigravity.policies`) decides and denies silently. With
 *   `interactions` (mode `ask`, or rules) the bridge holds every tool call that could act until `run.ask` answers it, and in
 *   ask mode enables the model's `ask_question` (`bridge.py` has the precedence with the configured policies).
 * - `abortOrphan`, `probeSession` and `release` serve context bindings and the restart sweep.
 * - What the `workspace` config block adds (instructions, skills) goes into the config of each SDK session
 *   ({@link SessionWorkspace}).
 */

import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import {
  RunObservability,
  SESSION_NOT_FOUND,
  bootstrapSubAgents,
  logAllowAll,
  prepareWorkspace,
  type AbortOutcome,
  type AbortReason,
  type CoreRequest,
  type CoreTaskRun,
  type EventTransport,
  type EventTransportFn,
  type OrphanInfo,
  type ProviderExecutor,
  type ProviderInfo,
  type SessionProbe,
  type SessionRef,
  type SynthesizedMcpDescriptor,
  type TaskRunInfo,
} from "@a2a-wrapper/core";

import type { AgentConfig, McpStdioServerConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import { applyAllowAll, describeAllowAll, isAllowAll } from "./allow-all.js";
import { ANTIGRAVITY_BACKEND_PATHS } from "./backend-paths.js";
import { BridgeClient, BridgeRequestFailed, type BridgeLike } from "./bridge-client.js";
import { conversationFileExists, isConversationId } from "./conversation.js";
import { sanitizeMessage } from "./event-mapper.js";
import { toAntigravityMcpEntry, validateMcpServers } from "./mcp-adapter.js";
import { AntigravityTurn, failureCode } from "./turn.js";
import { SessionWorkspace, commandsBlockedBy } from "./workspace.js";

const log = logger.child("provider");
const { version: PACKAGE_VERSION } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** What the session ref in a context binding means (the SDK conversation id). Bump only if a stored ref or meta of the old shape cannot be resumed. */
export const SESSION_FORMAT = "1";

/** Options for tests and embedding; production code passes none. */
export interface AntigravityProviderOptions {
  /** Replaces the real bridge to the Python SDK (tests). */
  bridgeFactory?: (config: Required<AgentConfig>) => BridgeLike;
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
}

export class AntigravityProvider implements ProviderExecutor {
  private readonly config: Required<AgentConfig>;
  private bridge: BridgeLike | null = null;
  /** Set when the config has a `workspace` block (or `memory`). */
  private workspace?: SessionWorkspace;
  /** taskId to the turn running for it (abort). */
  private readonly turns = new Map<string, AntigravityTurn>();
  /** contextId to the open bridge session of its bound conversation. */
  private readonly live = new Map<string, { ref: string; sessionId: string }>();
  /** Bridge sessions with a running turn; `true` once `release` asked for one to be closed when its turn is over. */
  private readonly busy = new Map<string, boolean>();
  private initializing: Promise<void> | null = null;
  private initialized = false;
  /** Optional custom event transport supplied via programmatic API. */
  public customTransport?: EventTransport | EventTransportFn;

  constructor(config: Required<AgentConfig>, private readonly options: AntigravityProviderOptions = {}) {
    // `allow-all` is translated here (policies allowAll, no questions); a contradicting setting is refused before anything starts.
    this.config = applyAllowAll(config);
    if (options.eventTransport) this.customTransport = options.eventTransport;
  }

  // ─── ProviderExecutor: identity and lifecycle ─────────────────────────────

  info(): ProviderInfo {
    return {
      id: "antigravity",
      displayName: "Google Antigravity",
      version: PACKAGE_VERSION,
      sessionFormat: SESSION_FORMAT,
      inputModes: ["text/plain"],
      outputModes: ["text/plain"],
    };
  }

  /**
   * Bind a context to its conversation and resume it on the next message? `session.reuseByContext: false` and `session.ttl <= 0`
   * have always meant "every task starts a new conversation". With `antigravity.conversationId` every new session resumes that
   * one conversation, shared by all contexts: there is nothing per context to bind (and releasing one context's binding
   * must not touch another's session), so each turn opens its own session on it.
   */
  private get reuseSessions(): boolean {
    if (this.config.antigravity.conversationId) return false;
    return this.config.session.reuseByContext !== false && (this.config.session.ttl ?? 3_600_000) > 0;
  }

  initialize(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    this.initializing ??= this.doInitialize().then(
      () => {
        this.initialized = true;
      },
      (e) => {
        this.initializing = null;
        throw e;
      },
    );
    return this.initializing;
  }

  private async doInitialize(): Promise<void> {
    this.validateConfig();

    await this.loadWorkspaceBlock();
    const workspaceDir = this.primaryWorkspace();

    // Validate user-supplied MCP servers BEFORE the bridge entry is merged, so the internally generated reserved
    // "a2a-subagents" key is not rejected while user-supplied conflicts still are.
    validateMcpServers(this.config.mcp ?? {});

    if (this.config.subAgents?.agents?.length) {
      const existingMcpKeys = new Set(Object.keys(this.config.mcp ?? {}));
      const result = await bootstrapSubAgents({
        subAgents: this.config.subAgents,
        workspaceDir,
        parentLogLevel: this.config.logging.level ?? "info",
        existingMcpKeys,
      });
      this.config.mcp = {
        ...(this.config.mcp ?? {}),
        [result.descriptor.key]: this.toAntigravityMcpEntry(result.descriptor),
      };
    }

    const bridge = this.options.bridgeFactory ? this.options.bridgeFactory(this.config) : new BridgeClient(this.config);
    await bridge.start();
    this.bridge = bridge;
    log.info("Provider initialized", {
      workspaceDir: workspaceDir ?? "(sdk default)",
      authMode: this.config.antigravity.provider?.authMode ?? "sdkDefault",
      interactions: this.config.interactions?.mode ?? "auto",
    });
    if (isAllowAll(this.config)) logAllowAll(log, describeAllowAll(this.config));
  }

  async shutdown(): Promise<void> {
    // A turn still running was told to stop by core (reason `shutdown`); make sure nothing keeps generating.
    await Promise.all([...this.turns.values()].map((t) => t.abort().catch(() => {})));
    this.turns.clear();
    this.live.clear();
    this.busy.clear();
    await this.bridge?.shutdown(); // closes every open session
    this.bridge = null;
    this.initialized = false;
    this.initializing = null;
    log.info("Provider shut down");
  }

  // ─── ProviderExecutor: a turn ─────────────────────────────────────────────

  async run(req: CoreRequest, run: CoreTaskRun): Promise<void> {
    try {
      await this.initialize();
    } catch (err) {
      await this.failEarly(req, run, err);
      return;
    }
    run.progress("Processing request...");

    const opened = await this.openSession(req, run);
    if (opened === "failed") return; // already reported
    const { sessionId, resumeRef } = opened;
    if (run.signal.aborted) {
      // Canceled while the session was opening: the turn does not start.
      if (opened.live) this.finishSession(req.contextId, sessionId);
      else this.closeQuietly(sessionId);
      return;
    }
    if (!this.busy.has(sessionId)) this.busy.set(sessionId, false);
    const turn = new AntigravityTurn({
      config: this.config,
      bridge: this.bridge!,
      sessionId,
      request: req,
      run,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      ...(resumeRef ? { resumeRef } : {}),
      bindSession: this.reuseSessions,
    });
    this.turns.set(req.taskId, turn);
    try {
      await turn.run();
    } finally {
      if (this.turns.get(req.taskId) === turn) this.turns.delete(req.taskId);
      this.settleSession(req.contextId, turn, sessionId, resumeRef);
    }
  }

  /**
   * The bridge session of a turn: the live one of the context's conversation, that conversation resumed from disk
   * (`request.session`), or a new one. `session-not-found` (reported before anything is published, so core runs the turn again
   * on a fresh conversation) when the ref cannot be a conversation of this wrapper or the SDK does not have it.
   */
  private async openSession(
    req: CoreRequest,
    run: CoreTaskRun,
  ): Promise<{ sessionId: string; resumeRef?: string; live: boolean } | "failed"> {
    const bridge = this.bridge!;
    const ref = this.reuseSessions ? req.session?.ref : undefined;
    try {
      if (ref) {
        // The SDK would reject a conversation id of another shape; check it here and keep the answer uniform.
        if (!isConversationId(ref)) {
          run.fail({ message: "Antigravity has no such conversation", code: SESSION_NOT_FOUND });
          return "failed";
        }
        const open = this.live.get(req.contextId);
        if (open && open.ref === ref && bridge.hasSession(open.sessionId)) {
          log.info("Reusing Antigravity session", { contextId: req.contextId });
          this.busy.set(open.sessionId, false); // from here on `release` must not close it under this turn
          return { sessionId: open.sessionId, resumeRef: ref, live: true };
        }
        this.dropContext(req.contextId);
        const sessionId = `ag-${randomUUID()}`;
        log.info("Resuming Antigravity conversation", { contextId: req.contextId });
        const settings = await this.workspace?.settings();
        const opened = await bridge.openSession(sessionId, { conversationId: ref, ...(settings ? { settings } : {}) });
        if (opened.conversationId && opened.conversationId !== ref) {
          // Not the conversation that was asked for: say so before the prompt is sent to it.
          log.warn("Antigravity opened another conversation than the one to resume", { contextId: req.contextId });
          this.closeQuietly(sessionId);
          run.fail({ message: "Antigravity has no such conversation", code: SESSION_NOT_FOUND });
          return "failed";
        }
        return { sessionId, resumeRef: ref, live: false };
      }
      const sessionId = `ag-${randomUUID()}`;
      log.info("Starting Antigravity session", { contextId: req.contextId });
      const settings = await this.workspace?.settings();
      await bridge.openSession(sessionId, settings ? { settings } : {});
      return { sessionId, live: false };
    } catch (err) {
      if (ref && err instanceof BridgeRequestFailed && err.code === SESSION_NOT_FOUND_BRIDGE) {
        // Reported before anything was published: core forgets the binding and runs this turn again on a fresh conversation.
        log.warn("Antigravity has no such conversation", { contextId: req.contextId });
        run.fail({ message: "Antigravity has no such conversation", code: SESSION_NOT_FOUND });
        return "failed";
      }
      await this.failEarly(req, run, err);
      return "failed";
    }
  }

  /** After a turn: keep the session open for the context's next message, or close it (nothing is bound to it). */
  private settleSession(contextId: string, turn: AntigravityTurn, sessionId: string, resumeRef: string | undefined): void {
    if (this.finishSession(contextId, sessionId)) return;
    const ref = turn.conversationId ?? resumeRef;
    const open = this.live.get(contextId);
    if (ref && turn.keepSession && !turn.discardSession) {
      if (open && open.sessionId !== sessionId) this.closeQuietly(open.sessionId);
      this.live.set(contextId, { ref, sessionId });
      return;
    }
    if (open?.sessionId === sessionId) this.live.delete(contextId);
    this.closeQuietly(sessionId);
  }

  /** The turn on this session is over. Closes it (and returns `true`) if it was released while the turn ran. */
  private finishSession(contextId: string, sessionId: string): boolean {
    const released = this.busy.get(sessionId) === true;
    this.busy.delete(sessionId);
    if (!released) return false;
    if (this.live.get(contextId)?.sessionId === sessionId) this.live.delete(contextId);
    this.closeQuietly(sessionId);
    return true;
  }

  private dropContext(contextId: string): void {
    const open = this.live.get(contextId);
    if (!open) return;
    this.live.delete(contextId);
    this.closeQuietly(open.sessionId);
  }

  /** Is this conversation open in a session of the current bridge? */
  private isOpen(ref: string): boolean {
    return [...this.live.values()].some((open) => open.ref === ref && this.bridge?.hasSession(open.sessionId));
  }

  private closeQuietly(sessionId: string): void {
    this.bridge?.closeSession(sessionId).catch((e: unknown) => {
      log.warn("Failed to close Antigravity session", { error: e instanceof Error ? e.message : String(e) });
    });
  }

  /** The provider could not start (configuration, the bridge, the SDK): the failure the caller has always seen. */
  private async failEarly(req: CoreRequest, run: CoreTaskRun, error: unknown): Promise<void> {
    if (run.signal.aborted) return;
    const bridgeCode = error instanceof BridgeRequestFailed ? error.code : undefined;
    const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
    log.error("Provider outer error", { taskId: req.taskId, error: message });
    const obs = new RunObservability({
      agentName: this.config.agentCard.name,
      backend: "antigravity",
      request: req,
      run,
      events: this.config.events,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      warn: (m, d) => log.warn(m, d as Record<string, unknown> | undefined),
    });
    await obs.error(message).catch(() => {});
    run.fail({ message, code: failureCode(bridgeCode, message) });
  }

  // ─── ProviderExecutor: stop, sessions ─────────────────────────────────────

  /**
   * Stop the turn: the SDK's halt request through the bridge. Confirmed when the turn has ended; the conversation stays and
   * takes the next message. A turn that did not end after the halt request leaves a session that may still be generating:
   * `discard`.
   */
  async abort(info: TaskRunInfo, _reason: AbortReason): Promise<AbortOutcome> {
    const turn = this.turns.get(info.taskId);
    // Still opening the session: nothing was sent, and the turn does not start once its signal is aborted.
    if (!turn) return { stopped: "confirmed", session: "reusable" };
    return turn.abort();
  }

  /**
   * A task the store thinks is active but that has no live run (the process restarted, or core lost it). The bridge, its SDK
   * sessions and their harness processes die with this process, so after a restart there is nothing to stop; a bridge of THIS
   * process is asked to halt the task in case it runs (it ignores a task it does not know). Whether the conversation can take
   * the next message: only when it is kept on disk (`antigravity.saveDir`) or still open in this process.
   */
  async abortOrphan(info: OrphanInfo): Promise<AbortOutcome> {
    await this.bridge?.cancel(info.taskId).catch(() => {});
    const ref = info.session?.ref;
    const resumable = Boolean(this.config.antigravity.saveDir) || (ref !== undefined && this.isOpen(ref));
    return { stopped: "confirmed", session: resumable ? "reusable" : "discard" };
  }

  /**
   * The conversation is gone for core (expired, forgotten, discarded): close its open session, if any. A session with a running
   * turn is never closed under it; it is closed when that turn is over. The file in `saveDir` stays.
   */
  async release(session: Pick<SessionRef, "ref">): Promise<void> {
    for (const [contextId, open] of this.live) {
      if (open.ref !== session.ref) continue;
      if (this.busy.has(open.sessionId)) {
        this.busy.set(open.sessionId, true);
        continue;
      }
      this.live.delete(contextId);
      await this.bridge?.closeSession(open.sessionId).catch((e: unknown) => {
        log.warn("Failed to close Antigravity session", { error: e instanceof Error ? e.message : String(e) });
      });
    }
  }

  /**
   * Does the conversation still exist? Open in this process: alive. Else, with a configured `saveDir`, its file is there:
   * alive; the file missing does not prove the SDK lost it (the layout is the SDK's), so `unknown`. Without a `saveDir` a
   * conversation lives in a temporary directory of the Python process that created it: not open here means gone.
   */
  async probeSession(session: SessionRef): Promise<SessionProbe> {
    if (!isConversationId(session.ref)) return "gone";
    if (this.isOpen(session.ref)) return "alive";
    const saveDir = this.config.antigravity.saveDir;
    if (!saveDir) return "gone";
    return conversationFileExists(saveDir, session.ref) ? "alive" : "unknown";
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private validateConfig(): void {
    const ag = this.config.antigravity;
    const workspaces = [...(ag.workspaces ?? [])];
    if (ag.workingDirectory) workspaces.push(ag.workingDirectory);
    for (const workspace of workspaces) {
      if (!existsSync(workspace)) {
        throw new Error(`Antigravity workspace does not exist: "${workspace}"`);
      }
      if (!statSync(workspace).isDirectory()) {
        throw new Error(`Antigravity workspace is not a directory: "${workspace}"`);
      }
    }

    const provider = ag.provider;
    if (provider?.authMode === "adc" && (!provider.project || !provider.location)) {
      throw new Error(
        'antigravity.provider.authMode "adc" requires provider.project and provider.location.',
      );
    }

    const capabilities = ag.capabilities;
    if (capabilities?.enabledTools && capabilities.disabledTools) {
      throw new Error(
        "antigravity.capabilities cannot set both enabledTools and disabledTools.",
      );
    }

    if (ag.policies?.mode === "custom" && !ag.policies.rules?.length) {
      throw new Error(
        'antigravity.policies.mode "custom" requires at least one rule.',
      );
    }

    // Not a start-up error, but every message will fail: the SDK can only resume a fixed conversation that is on disk.
    if (ag.conversationId && !ag.saveDir) {
      log.warn(
        "antigravity.conversationId is set without antigravity.saveDir: every message will fail (\"cannot resume\"). " +
        "Set saveDir to the directory that holds the conversation.",
      );
    }
  }

  /** Resolve the `workspace` block. Whatever it names that is missing or not usable stops the start. */
  private async loadWorkspaceBlock(): Promise<void> {
    const prepared = await prepareWorkspace({
      workspace: this.config.workspace,
      memory: this.config.memory,
      configDir: this.config.configDir,
      directory: this.primaryWorkspace(),
      formerInstructions: ANTIGRAVITY_BACKEND_PATHS.instructionsPath,
    });
    if (!prepared) return;
    if (prepared.directory && !this.primaryWorkspace()) {
      this.config.antigravity = { ...this.config.antigravity, workingDirectory: prepared.directory };
    }
    const workspace = new SessionWorkspace(prepared, this.config.antigravity);
    await workspace.settings(true);
    this.workspace = workspace;

    const scripts = workspace.skills().filter((skill) => skill.hasScripts).map((skill) => skill.name);
    const fix = scripts.length > 0 ? commandsBlockedBy(this.config) : undefined;
    if (fix) log.warn(`The agent may not run commands, so it cannot run the scripts of its skills. To allow it, ${fix}.`, { skills: scripts });
  }

  private primaryWorkspace(): string | undefined {
    return this.config.antigravity.workingDirectory
      ?? this.config.antigravity.workspaces?.[0];
  }

  private toAntigravityMcpEntry(descriptor: SynthesizedMcpDescriptor): McpStdioServerConfig {
    return toAntigravityMcpEntry(descriptor);
  }
}

/** The bridge's code for "the SDK has no such conversation" (an `open_session` error). */
const SESSION_NOT_FOUND_BRIDGE = "SESSION_NOT_FOUND";
