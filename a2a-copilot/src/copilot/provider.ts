/**
 * Copilot provider: the GitHub Copilot SDK behind `@a2a-wrapper/core`'s provider contract.
 *
 * Core owns everything A2A: the task lifecycle, cancel ordering, the queue, steering delivery, interactions (input-required)
 * and the persisted `contextId` to session binding. This file only knows Copilot:
 *
 * - `run` opens (or resumes) a Copilot session, binds its id with `run.bind` before any output, and drives one turn
 *   ({@link CopilotTurn}).
 * - `steer` sends the message with Copilot's native `mode: "immediate"` and reports honestly what happened.
 * - `abort` calls `session.abort()`; on `cancel` it also flushes Copilot's queue, on `interrupt` it keeps it.
 * - Permission requests and `ask_user` questions go through `run.ask`. On the default interaction policy nobody is
 *   asked and every permission is approved, as it always was; with `interactions.mode: "ask"` they reach the A2A client.
 * - `release`, `probeSession` and `abortOrphan` serve context bindings and the restart sweep.
 */

import { createRequire } from "node:module";
import { readFile as fsReadFile } from "node:fs/promises";
import { join } from "node:path";
import { CopilotClient, approveAll, RuntimeConnection, type CopilotClientOptions } from "@microsoft/copilot-sdk";
import {
  ABORT_FAILED_OUTCOME,
  RunObservability,
  SESSION_NOT_FOUND,
  SessionNotFoundError,
  bootstrapSubAgents,
  confirmSkills,
  logAllowAll,
  matchAutoAnswer,
  resolveInteractionPolicy,
  type InteractionMode,
  buildCopilotTelemetryOptions,
  createCopilotTraceContextProvider,
  prepareWorkspace,
  shouldPropagateCopilotTraceContext,
  type AbortOutcome,
  type AbortReason,
  type CoreMessage,
  type CoreRequest,
  type CoreTaskRun,
  type EventTransport,
  type EventTransportFn,
  type OrphanInfo,
  type PreparedSkill,
  type PreparedWorkspace,
  type ProviderExecutor,
  type ProviderInfo,
  type SessionProbe,
  type SessionRef,
  type SteerOutcome,
  type SynthesizedMcpDescriptor,
  type TaskRunInfo,
  WELL_KNOWN_PATHS,
} from "@a2a-wrapper/core";

import type { AgentConfig, McpStdioServerConfig } from "../config/types.js";
import { logger } from "../utils/logger.js";
import {
  nobodyWasAsked,
  permissionInteraction,
  permissionResult,
  questionAnswer,
  questionInteraction,
  rejection,
  UNAVAILABLE_FEEDBACK,
  type CopilotPermissionRequest,
  type CopilotUserInputRequest,
} from "./interactions.js";
import { McpEvidenceHooks } from "./mcp-hooks.js";
import { buildByokOptions, buildMcpServers, buildSessionOptions, replacesSystemMessage, resumeRoutingOptions, sessionHooks, type SessionWorkspace } from "./session-options.js";
import { loadedSkills, readProjectSkills, readProjectText, refusesScripts } from "./workspace.js";
import { parseCliUrl } from "./cli-url.js";
import { CopilotTurn, describeFailure } from "./turn.js";
import type { CopilotClientLike, CopilotSession } from "./types.js";

const log = logger.child("provider");
const { version: PACKAGE_VERSION } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** What the session ref in a context binding means. Bump only if a stored ref or meta of the old shape cannot be resumed. */
export const SESSION_FORMAT = "1";

/** Options for tests and embedding; production code passes none. */
export interface CopilotProviderOptions {
  /** Replaces the real `CopilotClient` (tests). */
  clientFactory?: (config: Required<AgentConfig>) => CopilotClientLike;
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
}

/** A live Copilot session and what is running on it. */
interface SessionEntry {
  session: CopilotSession;
  hooks: McpEvidenceHooks;
  /** The turn running on the session now: permission requests are asked through it. */
  current?: CopilotTurn;
  lastUsed: number;
  /** `autoAnswer` rules exist for this session (the pre-tool hook leaves the decision to the permission handler): never approve by default. */
  hasRules?: boolean;
}

/** Does this error say the runtime has no such session? */
export function isSessionNotFound(error: unknown): boolean {
  const msg = ((error as Error)?.message ?? String(error)).toLowerCase();
  // the runtime says: "Failed to load session events: Session not found: <id>"
  return /session not found|no such session|unknown session|session .*does not exist/.test(msg);
}

export class CopilotProvider implements ProviderExecutor {
  private readonly config: Required<AgentConfig>;
  private client: CopilotClientLike | null = null;
  /** Live sessions by Copilot session id. Resuming a session that is not here is `resumeSession`. */
  private readonly live = new Map<string, SessionEntry>();
  /** taskId to the turn running for it (cancel, steering). */
  private readonly turns = new Map<string, CopilotTurn>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private initializing: Promise<void> | null = null;
  private initialized = false;
  /** The config's `workspace` block, resolved. Unset without one. */
  private prepared?: PreparedWorkspace;
  /** The project's own skills that sessions get next to the configured ones, as last seen. */
  private projectSkills: PreparedSkill[] = [];
  /** Optional custom event transport supplied via programmatic API. */
  public customTransport?: EventTransport | EventTransportFn;

  constructor(config: Required<AgentConfig>, private readonly options: CopilotProviderOptions = {}) {
    this.config = config;
    if (options.eventTransport) this.customTransport = options.eventTransport;
  }

  // ─── ProviderExecutor: identity and lifecycle ─────────────────────────────

  info(): ProviderInfo {
    return {
      id: "copilot",
      displayName: "GitHub Copilot",
      version: PACKAGE_VERSION,
      sessionFormat: SESSION_FORMAT,
      inputModes: ["text/plain"],
      outputModes: ["text/plain"],
    };
  }

  /** `ask`: permission requests and questions reach the A2A client. Otherwise the headless default. */
  private get askMode(): boolean {
    return this.config.interactions?.mode === "ask";
  }

  /** `allow-all`: nobody is asked and everything is accepted; an explicit `autoAnswer` decline still wins. */
  private get allowAllMode(): boolean {
    return this.config.interactions?.mode === "allow-all";
  }

  /** Reuse a Copilot session across the turns of a context? `session.ttl <= 0` has always meant "never reuse". */
  private get reuseSessions(): boolean {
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
    // The workspace block (and `memory`, its old name), before anything reads the workspace folder.
    this.prepared = await prepareWorkspace({
      workspace: this.config.workspace,
      memory: this.config.memory,
      configDir: this.config.configDir,
      directory: this.config.copilot.workspaceDirectory,
      createForMemory: true,
      formerInstructions: WELL_KNOWN_PATHS.copilot.instructionsPath,
    });
    if (this.prepared) {
      if (this.prepared.directory) this.config.copilot = { ...this.config.copilot, workspaceDirectory: this.prepared.directory };
      this.projectSkills = await readProjectSkills(this.prepared);
      const withScripts = [...this.prepared.skills, ...this.projectSkills].filter((skill) => skill.hasScripts).map((skill) => skill.name);
      if (withScripts.length > 0 && refusesScripts(this.config.interactions)) {
        log.warn("a rule in interactions.autoAnswer declines shell commands, so the scripts of these skills will not run. Change that rule to allow them", { skills: withScripts });
      }
    }

    // Sub-agents bootstrap — synthesize the a2a-mcp-skillmap MCP entry from the operator's `subAgents` config and merge it
    // into `this.config.mcp` before any MCP-using code (the Copilot client / sessions) reads it.
    if (this.config.subAgents?.agents?.length) {
      const existingMcpKeys = new Set(Object.keys(this.config.mcp ?? {}));
      const result = await bootstrapSubAgents({
        subAgents: this.config.subAgents,
        workspaceDir: this.config.copilot.workspaceDirectory || undefined,
        parentLogLevel: this.config.logging.level ?? "info",
        existingMcpKeys,
      });
      this.config.mcp = {
        ...(this.config.mcp ?? {}),
        [result.descriptor.key]: this.toCopilotMcpEntry(result.descriptor),
      };
    }

    this.client = this.options.clientFactory ? this.options.clientFactory(this.config) : this.createClient();
    try {
      await this.client.start();
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      const isNotFound = msg.includes("ENOENT") || msg.includes("not found") || msg.includes("spawn") || msg.includes("CLI not found");
      const isAuth = msg.toLowerCase().includes("auth") || msg.toLowerCase().includes("login") || msg.toLowerCase().includes("token") || msg.toLowerCase().includes("unauthorized");
      if (isNotFound) {
        throw new Error(
          "GitHub Copilot CLI not found. Reinstall @microsoft/copilot-sdk with its optional platform package.\n" +
          "Then authenticate with: gh auth login"
        );
      }
      if (isAuth) {
        throw new Error(
          "GitHub Copilot CLI is not authenticated. Run: gh auth login\n" +
          "Then verify with: gh copilot --version"
        );
      }
      throw new Error(`Failed to start GitHub Copilot CLI: ${msg}`);
    }
    log.info("Copilot client started", { cliUrl: this.config.copilot.cliUrl || "(auto-managed)" });
    await this.confirmConfiguredSkills(this.client);

    this.startCleanup();
    log.info("Provider initialized", {
      model: this.config.copilot.model,
      mcpServers: Object.keys(this.config.mcp || {}),
      interactions: this.askMode ? "ask" : this.allowAllMode ? "allow-all" : "auto",
    });
    if (this.allowAllMode) {
      const rules = this.config.interactions?.autoAnswer?.length ?? 0;
      logAllowAll(
        log,
        rules > 0
          ? `every permission request is approved, except what ${rules} autoAnswer rule(s) decline; ask_user is not offered`
          : "every permission request is approved (shell, file writes, URLs, MCP tools); ask_user is not offered",
      );
    }
  }

  /**
   * Does Copilot have every configured skill? If not, the start fails: the server must not run without them. With the
   * deprecated `memory` block it is a warning.
   */
  private async confirmConfiguredSkills(client: CopilotClientLike): Promise<void> {
    const { prepared } = this;
    if (!prepared || prepared.skills.length === 0) return;
    const { cliUrl, workspaceDirectory } = this.config.copilot;
    const { report, problems } = await loadedSkills(client, this.skillDirectories(prepared), workspaceDirectory);
    try {
      confirmSkills(prepared.skills.map((skill) => ({ skill, dir: skill.dir })), report, { strict: prepared.includeProject });
    } catch (e) {
      this.client = null;
      await client.stop().catch(() => {});
      const reasons = problems.filter((problem) => prepared.skills.some((skill) => problem.includes(skill.dir)));
      const why = reasons.length > 0 ? `. Copilot says: ${reasons.join("; ")}` : "";
      const where = cliUrl
        ? `. The Copilot server at ${cliUrl} reads the skills itself, so it has to see the folder ${prepared.stateDir} of this machine under the same path`
        : "";
      throw new Error((e as Error).message + why + where);
    }
    if (problems.length > 0) log.warn(`Copilot does not accept some of the ${prepared.includeProject ? "project's" : "configured"} skills`, { problems });
  }

  /**
   * What the `workspace` block adds to a session. Looked up for each one, because the project changes while the server runs.
   * A name clash that comes up then must not take a running agent down: it goes on with the project's skills as they were.
   */
  private async sessionWorkspace(): Promise<SessionWorkspace | undefined> {
    const { prepared } = this;
    if (!prepared) return undefined;
    try {
      this.projectSkills = await readProjectSkills(prepared);
    } catch (e) {
      log.warn("The project's skills were not updated", { error: (e as Error).message });
    }
    const ofProject = replacesSystemMessage(this.config.copilot) ? await readProjectText(prepared) : undefined;
    return {
      ...(prepared.instructions !== undefined ? { instructions: prepared.instructions } : {}),
      ...(ofProject !== undefined ? { projectInstructions: ofProject } : {}),
      skillDirectories: this.skillDirectories(prepared),
    };
  }

  /** The configured skills first, then the project's. */
  private skillDirectories(prepared: PreparedWorkspace): string[] {
    return [...prepared.skills, ...this.projectSkills].map((skill) => skill.dir);
  }

  /**
   * The real client. The runtime stays a child process of this one (or an external server): SDK 2 would otherwise load it
   * into this process, where a crash of the native runtime takes the A2A server with it.
   */
  private createClient(): CopilotClientLike {
    const { cliUrl, workspaceDirectory, githubToken } = this.config.copilot;
    const clientOpts: CopilotClientOptions = { mode: "coding-agent" };
    const observability: NonNullable<CopilotClientOptions["observability"]> = {};

    if (cliUrl) {
      // Connect to a pre-running CLI server (Docker, CI, remote)
      const { host, port } = parseCliUrl(cliUrl);
      clientOpts.runtime = RuntimeConnection.forTcp(host, port);
    } else {
      // Spawn the CLI binary managed by this process (default path); workingDirectory sets its cwd.
      clientOpts.runtime = RuntimeConnection.forSpawnedStdio(
        workspaceDirectory ? { workingDirectory: workspaceDirectory } : {},
      );
      // GitHub PAT for auth (required in Docker where `gh` CLI is unavailable)
      if (githubToken) clientOpts.github = { token: githubToken };
    }

    // Hook F — Copilot CLI OTel exporter + parent-link into a2a.task.execute.
    // `telemetry` configures a CLI this process spawns; the SDK refuses it for an external (`cliUrl`) server.
    const telemetry = buildCopilotTelemetryOptions(this.config.otel);
    if (telemetry) {
      if (cliUrl) {
        log.warn("otel.backend.copilot exporter settings are ignored with cliUrl: configure telemetry on that server");
      } else {
        observability.telemetry = telemetry;
        log.info("Copilot CLI OTel telemetry configured", {
          otlpEndpoint: telemetry.otlpEndpoint,
          exporterType: telemetry.exporterType,
        });
      }
    }
    if (shouldPropagateCopilotTraceContext(this.config.otel)) {
      observability.onGetTraceContext = createCopilotTraceContextProvider();
    }
    if (Object.keys(observability).length > 0) clientOpts.observability = observability;
    return new CopilotClient(clientOpts) as unknown as CopilotClientLike;
  }

  async shutdown(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const [id, entry] of [...this.live.entries()]) {
      try {
        await entry.session.disconnect();
      } catch {
        /* best effort */
      }
      this.live.delete(id);
    }
    if (this.client) {
      await this.client.stop();
      this.client = null;
    }
    this.initialized = false;
    this.initializing = null;
    log.info("Provider shut down");
  }

  // ─── Sessions ─────────────────────────────────────────────────────────────

  /**
   * Get the session for a turn: the live one, a resumed one (`request.session`), or a new one. A session the runtime does
   * not know is `SessionNotFoundError`, which core answers by forgetting the binding and running the turn once more fresh.
   */
  private async openSession(req: CoreRequest): Promise<{ entry: SessionEntry; reused: boolean }> {
    const ref = this.reuseSessions ? req.session?.ref : undefined;
    if (ref) {
      const live = this.live.get(ref);
      if (live) {
        live.lastUsed = Date.now();
        log.debug("Reusing session", { contextId: req.contextId, sessionId: ref });
        return { entry: live, reused: true };
      }
      try {
        const entry = await this.openEntry("resume", ref, req.interactionMode, req.autoAnswerRules);
        log.info("Session resumed", { contextId: req.contextId, sessionId: ref });
        return { entry, reused: true };
      } catch (e) {
        if (isSessionNotFound(e)) throw new SessionNotFoundError(`Copilot has no session ${ref}`);
        throw e;
      }
    }
    return { entry: await this.openEntry("create", undefined, req.interactionMode, req.autoAnswerRules), reused: false };
  }

  private async openEntry(how: "create", id?: undefined, interactionMode?: InteractionMode, autoAnswerRules?: number): Promise<SessionEntry>;
  private async openEntry(how: "resume", id: string, interactionMode?: InteractionMode, autoAnswerRules?: number): Promise<SessionEntry>;
  private async openEntry(how: "create" | "resume", id?: string, interactionMode?: InteractionMode, autoAnswerRules?: number): Promise<SessionEntry> {
    const client = this.client;
    if (!client) throw new Error("Copilot client is not started");
    // Hooks and handlers belong to the session; they reach the running turn through `entry.current`.
    // Whether the pre-tool hook may approve a call itself (nobody is asked) is the RUNTIME's interaction policy (what core
    // reports on the request), not this provider's own configuration: an embedder can build the runtime with another policy.
    // Without a request (re-opening a session to probe or abort it) or without a declared policy, the provider's own mode stands.
    const asks = interactionMode !== undefined ? interactionMode === "ask" : this.askMode;
    // With `autoAnswer` rules (in `auto` and `allow-all` alike) the pre-tool hook must not answer `allow` itself: it leaves the
    // decision to the permission handler, which core answers (rules first, so a decline is honoured; then `allow_once` under
    // `allow-all`, or the headless approval when nobody is asked under `auto`). Without rules the hook keeps approving.
    // Whether rules exist is the runtime's policy too (core reports their number on the request); the provider's own list is only the
    // fallback when there is no request.
    const hasRules = (autoAnswerRules ?? this.config.interactions?.autoAnswer?.length ?? 0) > 0;
    const entry: SessionEntry = {
      session: undefined as unknown as CopilotSession,
      hooks: new McpEvidenceHooks(!(asks || hasRules)),
      hasRules,
      lastUsed: Date.now(),
    };
    const opts = buildSessionOptions(this.config, await this.sessionWorkspace());
    if (how === "resume") {
      const routing = resumeRoutingOptions(this.config.copilot);
      if (routing.github) opts.github = { ...(opts.github as object), ...routing.github };
      if (routing.inference) opts.inference = { ...(opts.inference as object), ...routing.inference };
    } else if (this.prepared?.includeProject) {
      // The runtime reads the project's instruction files once and keeps them for every later session. A new conversation
      // gets them as they are now, like the project's skills.
      opts.instructions = { refreshCustomInstructions: true };
    }
    opts.hooks = sessionHooks(entry.hooks.getHooks());
    opts.permissions = {
      onRequest: (request: CopilotPermissionRequest, invocation: unknown) => this.onPermission(entry, request, invocation),
    };
    // `ask_user` is only offered to the model when somebody can answer it.
    if (this.askMode) {
      opts.interaction = { onUserInputRequest: (request: CopilotUserInputRequest) => this.onUserInput(entry, request) };
    }

    log.info(how === "create" ? "Creating Copilot session" : "Resuming Copilot session", {
      model: opts.model,
      mcpServers: Object.keys((opts.mcp as { servers?: Record<string, unknown> } | undefined)?.servers ?? {}),
    });
    entry.session = how === "create" ? await client.createSession(opts) : await client.resumeSession(id!, opts);
    const sessionId = entry.session.sessionId ?? `session-${Date.now()}`;
    this.live.set(sessionId, entry);
    log.info("Session ready", { sessionId });
    return entry;
  }

  /** A Copilot permission request: ask through the running turn, or fall back to the headless default. */
  private async onPermission(entry: SessionEntry, request: CopilotPermissionRequest, invocation: unknown): Promise<any> {
    const turn = entry.current;
    const approve = () => approveAll(request as never, invocation as never);
    if (!turn) {
      if (this.askMode) return { kind: "user-not-available" };
      // No running turn, so nobody to ask through: the provider's own rules still apply (a decline is never skipped), in `auto` too.
      if ((this.config.interactions?.autoAnswer?.length ?? 0) > 0) {
        const answered = matchAutoAnswer(resolveInteractionPolicy({ mode: this.allowAllMode ? "allow-all" : "auto", autoAnswer: this.config.interactions?.autoAnswer as never }), permissionInteraction(request) as never);
        if (answered) return permissionResult(answered, true);
      }
      return approve();
    }
    try {
      const result = await turn.ask(permissionInteraction(request) as never);
      // Core says nobody is asked (policy `auto`, no rule answered) and this wrapper is headless too: approve, exactly as
      // before. An invalid request or an internal failure denies, and so does everything under `ask`.
      // With rules every call comes through here, so "nobody could be asked" must not turn into an approval when the
      // runtime has no interactions to evaluate them (`interactions-disabled`): a decline rule could not be applied. Fail closed.
      if (!this.askMode && nobodyWasAsked(result)) return entry.hasRules && result.outcome === "unavailable" && result.code === "interactions-disabled" ? rejection(UNAVAILABLE_FEEDBACK) : approve();
      return permissionResult(result, !this.askMode);
    } catch (e) {
      log.warn("Permission request failed", { error: (e as Error).message });
      // With rules a failure must not approve what a decline rule might have denied; without rules the headless default stands.
      return this.askMode || entry.hasRules ? rejection() : approve();
    }
  }

  /** An `ask_user` question (offered only in ask mode). */
  private async onUserInput(entry: SessionEntry, request: CopilotUserInputRequest): Promise<{ answer: string; wasFreeform: boolean }> {
    const turn = entry.current;
    if (!turn) throw new Error("no running task to ask");
    const result = await turn.ask(questionInteraction(request));
    const answer = questionAnswer(result, request);
    if (!answer) throw new Error("the question was not answered");
    return answer;
  }

  private startCleanup(): void {
    const interval = this.config.session.cleanupInterval ?? 300_000;
    if (interval <= 0) return;
    this.cleanupTimer = setInterval(() => {
      const ttl = this.config.session.ttl ?? 3_600_000;
      const now = Date.now();
      for (const [id, entry] of this.live.entries()) {
        if (entry.current || now - entry.lastUsed <= ttl) continue;
        // Only the in-process handle goes: the session stays on disk and the context binding resumes it on the next turn.
        log.info("Releasing idle session handle", { sessionId: id });
        entry.session.disconnect().catch(() => {});
        this.live.delete(id);
      }
    }, interval);
    this.cleanupTimer.unref?.();
  }

  // ─── ProviderExecutor: a turn ─────────────────────────────────────────────

  async run(req: CoreRequest, run: CoreTaskRun): Promise<void> {
    await this.initialize();
    run.progress("Processing request...");

    let opened: { entry: SessionEntry; reused: boolean };
    try {
      opened = await this.openSession(req);
    } catch (error) {
      if (error instanceof SessionNotFoundError) {
        // Reported before anything was published: core forgets the binding and runs this turn again with a fresh session.
        run.fail({ message: error.message, code: SESSION_NOT_FOUND });
        return;
      }
      await this.failEarly(req, run, error);
      return;
    }
    const { entry, reused } = opened;
    const sessionId = entry.session.sessionId;

    // Persist contextId -> session before the first output, so a restart mid-turn can resume it.
    if (this.reuseSessions && req.session?.ref !== sessionId) {
      run.bind({ ref: sessionId, ...(this.config.copilot.model ? { meta: { model: this.config.copilot.model } } : {}) });
    }

    const turn = new CopilotTurn({
      config: this.config,
      session: entry.session,
      hooks: entry.hooks,
      request: req,
      run,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      interactions: this.askMode ? "ask" : this.allowAllMode ? "allow-all" : "auto",
      ...(this.config.timeouts.steerAck !== undefined ? { steerAckMs: this.config.timeouts.steerAck } : {}),
      reused,
    });
    entry.current = turn;
    this.turns.set(req.taskId, turn);
    try {
      await turn.run();
    } finally {
      if (entry.current === turn) entry.current = undefined;
      if (this.turns.get(req.taskId) === turn) this.turns.delete(req.taskId);
      entry.lastUsed = Date.now();
      if (!this.reuseSessions) {
        // Nothing will resume it: release the SDK handle (the data stays on disk).
        this.live.delete(sessionId);
        entry.session.disconnect().catch(() => {});
      }
    }
  }

  /** The session could not be opened: the same failure the caller has always seen, with the lifecycle pair a collector expects. */
  private async failEarly(req: CoreRequest, run: CoreTaskRun, error: unknown): Promise<void> {
    if (run.signal.aborted) return;
    const obs = new RunObservability({
      agentName: this.config.agentCard.name,
      backend: "copilot",
      request: req,
      run,
      events: this.config.events,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      trackUsage: this.config.features.trackUsage === true,
      warn: (m, d) => log.warn(m, d as Record<string, unknown> | undefined),
    });
    const { message, code } = describeFailure(error, this.config.copilot.cliUrl);
    log.error("Execution failed", { taskId: req.taskId, error: (error as Error)?.message ?? String(error) });
    void obs.start();
    await obs.error(message);
    run.fail({ message, code });
  }

  // ─── ProviderExecutor: steering, stop, sessions ───────────────────────────

  async steer(run: CoreTaskRun, message: CoreMessage): Promise<SteerOutcome> {
    const turn = this.turns.get(run.taskId);
    if (!turn) return { state: "rejected", reason: "no-active-turn" };
    return turn.steer(message);
  }

  async abort(info: TaskRunInfo, reason: AbortReason): Promise<AbortOutcome> {
    const turn = this.turns.get(info.taskId);
    // Still opening the session: nothing was sent, and `run` does not send once its signal is aborted.
    if (!turn) return { stopped: "confirmed", session: "reusable" };
    return turn.abort(reason);
  }

  /**
   * A task the store thinks is active but that has no live run (the process restarted). A runtime this process spawned died
   * with it, so there is nothing running. With an external runtime (`cliUrl`) the session may still be working: resume it
   * and abort.
   */
  async abortOrphan(info: OrphanInfo): Promise<AbortOutcome> {
    const ref = info.session?.ref;
    if (!this.config.copilot.cliUrl || !ref || !this.client) return { stopped: "confirmed", session: "reusable" };
    try {
      await this.initialize();
      const entry = this.live.get(ref) ?? (await this.openEntry("resume", ref));
      await entry.session.abort();
      return { stopped: "confirmed", session: "reusable" };
    } catch (e) {
      log.warn("Aborting an orphaned session failed", { sessionId: ref, error: (e as Error).message });
      return { ...ABORT_FAILED_OUTCOME };
    }
  }

  /** Core discarded the session (a failed abort, a TTL): drop the in-process handle. The data stays on disk. */
  async release(session: Pick<SessionRef, "ref">): Promise<void> {
    const entry = this.live.get(session.ref);
    this.live.delete(session.ref);
    if (!entry) return;
    try {
      await entry.session.disconnect();
    } catch (e) {
      log.warn("Session disconnect failed", { sessionId: session.ref, error: (e as Error).message });
    }
  }

  /** Does the runtime still have this session? Cheap: the live handle, else the runtime's own session list. */
  async probeSession(session: SessionRef): Promise<SessionProbe> {
    if (this.live.has(session.ref)) return "alive";
    const get = this.client?.getSessionMetadata;
    if (!get) return "unknown";
    try {
      return (await get.call(this.client, session.ref)) ? "alive" : "gone";
    } catch {
      return "unknown";
    }
  }

  // ─── Context build (HTTP routes) ──────────────────────────────────────────

  /**
   * Build (or refresh) the domain context file by sending a prompt via Copilot SDK.
   * Returns the assistant's response text.
   */
  async buildContext(prompt?: string): Promise<string> {
    await this.initialize();

    const copilotCfg = this.config.copilot;
    const contextFile = copilotCfg.contextFile || "context.md";
    const contextPrompt = prompt || copilotCfg.contextPrompt;
    if (!contextPrompt) {
      throw new Error("No context prompt provided and no default contextPrompt configured");
    }

    // Create a dedicated session for context building
    const opts: Record<string, unknown> = {};
    if (copilotCfg.model) opts.model = copilotCfg.model;

    // Include MCP servers for tool access during context building
    const mcpServers = buildMcpServers(this.config.mcp);
    if (mcpServers) opts.mcp = { servers: mcpServers };

    // Auto-approve MCP tool permissions for headless context building
    opts.permissions = { onRequest: approveAll };
    opts.hooks = sessionHooks();

    // The workspace block as well. This session has no prompt of its own, so Copilot adds the project's instruction files.
    const { systemMessage, skills } = buildSessionOptions({ ...this.config, copilot: {} }, await this.sessionWorkspace());
    if (systemMessage) opts.systemMessage = systemMessage;
    if (skills) opts.skills = skills;
    // As for every new conversation: see `openEntry`.
    if (this.prepared?.includeProject) opts.instructions = { refreshCustomInstructions: true };

    // Custom LLM provider (BYOK) — must be forwarded here too since buildContext creates its own session directly.
    Object.assign(opts, buildByokOptions(copilotCfg));

    const session = await this.client!.createSession(opts);
    const sessionId = session.sessionId ?? "context-build";

    log.info("Building context", { sessionId, contextFile });

    const response = await session.sendAndWait({ prompt: contextPrompt });
    const responseText = (response as any)?.data?.content ?? "";

    await session.disconnect();

    log.info("Context build complete", { sessionId, responseLen: responseText.length });
    return responseText;
  }

  /**
   * Read the context file from the workspace directory.
   * Returns the file content or null if it doesn't exist.
   */
  async getContextContent(): Promise<string | null> {
    const copilotCfg = this.config.copilot;
    const contextFile = copilotCfg.contextFile || "context.md";
    const workspaceDir = copilotCfg.workspaceDirectory || undefined;

    if (!workspaceDir) {
      log.warn("No workspace directory configured, cannot read context file");
      return null;
    }

    const filePath = join(workspaceDir, contextFile);
    try {
      return await fsReadFile(filePath, "utf-8");
    } catch {
      return null;
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /**
   * Translate a wrapper-agnostic {@link SynthesizedMcpDescriptor} into the stdio MCP entry shape consumed by the Copilot
   * SDK / this wrapper's resolved `mcp` map, merged under `descriptor.key` (the reserved `a2a-subagents` key).
   */
  private toCopilotMcpEntry(descriptor: SynthesizedMcpDescriptor): McpStdioServerConfig {
    return {
      type: "stdio",
      command: descriptor.command,
      args: descriptor.args,
      env: descriptor.env,
      enabled: true,
    };
  }
}
