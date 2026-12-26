/**
 * Codex provider: the OpenAI Codex exec SDK (`@openai/codex-sdk`) behind `@a2a-wrapper/core`'s provider contract.
 *
 * Core owns everything A2A: the task lifecycle, cancel ordering, the queue, the per-context lane (turns of one context run
 * one after the other) and the persisted `contextId` to thread binding. This file only knows Codex:
 *
 * - `run` opens the context's thread (`resumeThread(request.session.ref)` when core hands one over, else `startThread`), binds the
 *   thread id with `run.bind` as soon as the CLI reports it (before any output) and drives one turn ({@link CodexTurn}).
 * - `abort` kills the CLI process of the turn through the abort signal; the thread is a file on disk and stays resumable.
 * - There is no `steer` and nothing is asked of a person: the exec SDK has no channel to a running turn and runs with the
 *   approval policy `never`. Core queues a message that arrives at a running task and says so.
 * - `abortOrphan`, `probeSession` and `release` serve context bindings and the restart sweep.
 */

import { createRequire } from "node:module";
import { existsSync, statSync } from "node:fs";
import { lstat, mkdir, readFile as fsReadFile, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve as resolvePath } from "node:path";
import {
  RunObservability,
  SESSION_NOT_FOUND,
  SessionNotFoundError,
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
  type PreparedWorkspace,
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
import { CODEX_BACKEND_PATHS } from "./backend-paths.js";
import { codexProgram, createCodexClient } from "./client-factory.js";
import type { CodexClientLike, CodexThreadLike } from "./client-factory.js";
import { sanitizeMessage } from "./event-mapper.js";
import { toCodexMcpEntry, validateMcpServers } from "./mcp-adapter.js";
import { resolveCodexModel } from "./model-resolver.js";
import {
  buildThreadOptions,
  configuredWritableRoots,
  isThreadId,
  resumeDirs,
  threadExistsOnDisk,
  writableDirs,
} from "./thread-store.js";
import { CodexTurn, failureCode } from "./turn.js";
import { confirmWorkspaceSkills, fitInstructions, hideSkills, othersSkills, placeWorkspaceSkills, withWorkspace } from "./workspace.js";

const log = logger.child("provider");
const { version: PACKAGE_VERSION } = createRequire(import.meta.url)("../../package.json") as { version: string };

/** What the session ref in a context binding means (the Codex thread id). Bump only if a stored ref or meta of the old shape cannot be resumed. */
export const SESSION_FORMAT = "1";

/** Options for tests and embedding; production code passes none. */
export interface CodexProviderOptions {
  /** Replaces the real `Codex` client (tests). */
  clientFactory?: (config: Required<AgentConfig>) => CodexClientLike;
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
  /** Where Codex keeps its threads (`probeSession`). Default: `$CODEX_HOME` or `~/.codex`. */
  codexHome?: string;
}

export class CodexProvider implements ProviderExecutor {
  private readonly config: Required<AgentConfig>;
  private client: CodexClientLike | null = null;
  /** The `workspace` block after core is done with it. */
  private prepared: PreparedWorkspace | undefined;
  /** For a resume that must drop directories saved with the thread; built when first needed. */
  private resetClient: CodexClientLike | null = null;
  /** The skills of other agents that the clients were told to leave out. */
  private hidden: string[] = [];
  /** taskId to the turn running for it (abort). */
  private readonly turns = new Map<string, CodexTurn>();
  private initializing: Promise<void> | null = null;
  private initialized = false;
  /** Optional custom event transport supplied via programmatic API. */
  public customTransport?: EventTransport | EventTransportFn;

  constructor(config: Required<AgentConfig>, private readonly options: CodexProviderOptions = {}) {
    // `allow-all` is translated here (full access, never asks); a contradicting setting is refused before anything starts.
    this.config = applyAllowAll(config);
    if (options.eventTransport) this.customTransport = options.eventTransport;
  }

  // ─── ProviderExecutor: identity and lifecycle ─────────────────────────────

  info(): ProviderInfo {
    return {
      id: "codex",
      displayName: "OpenAI Codex",
      version: PACKAGE_VERSION,
      sessionFormat: SESSION_FORMAT,
      inputModes: ["text/plain"],
      outputModes: ["text/plain"],
    };
  }

  /**
   * Resume a context's thread on its next message? `session.reuseByContext: false` and `session.ttl <= 0` have always meant
   * "every task starts a new thread".
   */
  private get reuseThreads(): boolean {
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
    // 1. The `workspace` block (or the old `memory`): core reads the instructions and gets the skills.
    this.prepared = await prepareWorkspace({
      workspace: this.config.workspace,
      memory: this.config.memory,
      configDir: this.config.configDir,
      directory: this.config.codex.workingDirectory,
      formerInstructions: CODEX_BACKEND_PATHS.instructionsPath,
    });
    if (!this.config.codex.workingDirectory && this.prepared?.directory) this.config.codex.workingDirectory = this.prepared.directory;

    // 1b. Validate configuration
    this.validateConfig();

    // 2. Resolve `codex.model`: an explicit name is kept; "auto" (the default) picks the account's first listed model so a
    //     stale desktop-app default in ~/.codex/config.toml is never inherited.
    this.config.codex.codexPathOverride = codexProgram(this.config.codex.codexPathOverride);
    this.config.codex.model = await resolveCodexModel(this.config.codex.model, {
      codexPath: this.config.codex.codexPathOverride,
    });

    // 3. Validate user-supplied MCP servers BEFORE the bridge entry is merged, so the internally generated reserved
    //    "a2a-subagents" key is not rejected while user-supplied conflicts still are.
    validateMcpServers(this.config.mcp ?? {});

    // 4. Sub-agents bootstrap: synthesize the a2a-mcp-skillmap MCP entry and merge it into config.mcp before the client is
    //    constructed (MCP is baked in at SDK construction time and cannot be registered at runtime).
    if (this.config.subAgents?.agents?.length) {
      const existingMcpKeys = new Set(Object.keys(this.config.mcp ?? {}));
      const result = await bootstrapSubAgents({
        subAgents: this.config.subAgents,
        workspaceDir: this.config.codex.workingDirectory || undefined,
        parentLogLevel: this.config.logging.level ?? "info",
        existingMcpKeys,
      });
      this.config.mcp = {
        ...(this.config.mcp ?? {}),
        [result.descriptor.key]: this.toCodexMcpEntry(result.descriptor),
      };
    }

    // 5. Construct the Codex client (MCP config and the block's instructions baked in here), and see that Codex has the skills.
    if (this.prepared?.instructions !== undefined) this.prepared = await fitInstructions(this.config, this.prepared);
    this.hidden = [];
    let client = this.createClient(this.config);
    const placed = await placeWorkspaceSkills(this.config, this.prepared);
    this.hidden = await othersSkills(this.config, this.prepared);
    if (this.hidden.length > 0) client = this.createClient(this.config);
    if (this.prepared) await confirmWorkspaceSkills(client, hideSkills(withWorkspace(this.config, this.prepared), this.hidden), this.prepared, placed);
    this.client = client;
    log.info("Codex client constructed", {
      workingDirectory: this.config.codex.workingDirectory,
      sandboxMode: this.config.codex.sandboxMode,
      model: this.config.codex.model,
      mcpServers: Object.keys(this.config.mcp || {}),
    });
    if (isAllowAll(this.config)) logAllowAll(log, describeAllowAll(this.config));
    if (this.config.interactions?.mode === "ask") {
      log.warn('interactions.mode "ask" has no effect: Codex never asks anybody, so it runs as "auto" (codex.sandboxMode decides).');
    }
    log.info("Provider initialized");
  }

  async shutdown(): Promise<void> {
    // A turn still running was told to stop by core (reason `shutdown`); make sure no CLI process outlives the provider.
    await Promise.all([...this.turns.values()].map((t) => t.abort().catch(() => {})));
    this.turns.clear();
    this.client = null;
    this.resetClient = null;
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

    await this.hideOthersSkills();
    const opened = this.openThread(req);
    if (opened === "not-found") {
      // Reported before anything was published: core forgets the binding and runs this turn again on a fresh thread.
      run.fail({ message: `Codex has no thread ${req.session?.ref ?? ""}`.trim(), code: SESSION_NOT_FOUND });
      return;
    }
    const turn = new CodexTurn({
      config: this.config,
      thread: opened.thread,
      request: req,
      run,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      ...(opened.resumeRef ? { resumeRef: opened.resumeRef } : {}),
      ...(opened.dirs ? { dirs: opened.dirs } : {}),
      ...(opened.rebind ? { rebind: true } : {}),
      bindThread: this.reuseThreads,
    });
    this.turns.set(req.taskId, turn);
    try {
      await turn.run();
    } finally {
      if (this.turns.get(req.taskId) === turn) this.turns.delete(req.taskId);
    }
  }

  /**
   * The thread of a turn: the context's own, resumed (`request.session`), or a new one. The thread options (model, sandbox, approval
   * policy, network, directories, web search) are per run and are passed on resume too.
   */
  private openThread(
    req: CoreRequest,
  ): { thread: CodexThreadLike; resumeRef?: string; dirs?: string[]; rebind?: boolean } | "not-found" {
    const client = this.client;
    if (!client) throw new Error("Codex client is not started");
    const options = buildThreadOptions(this.config);
    const ref = this.reuseThreads ? req.session?.ref : undefined;
    if (ref) {
      // `codex exec resume <x>` takes anything that is not a thread id for a thread NAME or the prompt and starts another thread.
      if (!isThreadId(ref)) return "not-found";
      log.info("Resuming Codex thread", { contextId: req.contextId, threadId: ref });
      const saved = req.session?.meta?.["writableDirs"];
      const { reset, record } = resumeDirs(saved, writableDirs(this.config), options.sandboxMode ?? "workspace-write");
      return {
        thread: (reset ? this.writableRootsResetClient() : client).resumeThread(ref, options),
        resumeRef: ref,
        ...(record ? { dirs: record, rebind: JSON.stringify(record) !== JSON.stringify(saved) } : {}),
      };
    }
    log.info("Starting Codex thread", { contextId: req.contextId });
    return { thread: client.startThread(options), dirs: writableDirs(this.config) };
  }

  /** Other agents put skills into the workspace, and take them out, while this server runs. Each turn is a new Codex process. */
  private async hideOthersSkills(): Promise<void> {
    const dirs = await othersSkills(this.config, this.prepared);
    if (!this.client || dirs.join("\n") === this.hidden.join("\n")) return;
    const before = this.hidden;
    this.hidden = dirs;
    try {
      this.client = this.createClient(this.config);
    } catch (error) {
      this.hidden = before; // so that the next turn tries again
      throw error;
    }
    this.resetClient = null;
  }

  private createClient(config: Required<AgentConfig>): CodexClientLike {
    const given = hideSkills(withWorkspace(config, this.prepared), this.hidden);
    return this.options.clientFactory ? this.options.clientFactory(given) : createCodexClient(given);
  }

  /**
   * A client that passes `sandbox_workspace_write.writable_roots`, which makes `codex exec resume` replace the directories
   * saved with the thread by those of this run (`--add-dir`). The price: `writable_roots` of `~/.codex/config.toml` do not
   * apply to that turn, so it is used only when the thread may hold a directory the config no longer has.
   */
  private writableRootsResetClient(): CodexClientLike {
    const codex = this.config.codex;
    this.resetClient ??= this.createClient({
      ...this.config,
      codex: {
        ...codex,
        configOverrides: {
          ...codex.configOverrides,
          sandbox_workspace_write: {
            ...(codex.configOverrides?.sandbox_workspace_write as object | undefined),
            writable_roots: configuredWritableRoots(this.config),
          },
        },
      },
    });
    return this.resetClient;
  }

  /** The provider could not start (configuration, model resolution, client): the failure the caller has always seen. */
  private async failEarly(req: CoreRequest, run: CoreTaskRun, error: unknown): Promise<void> {
    if (run.signal.aborted) return;
    const message = sanitizeMessage(error instanceof Error ? error.message : String(error));
    log.error("Provider outer error", { taskId: req.taskId, error: message });
    const obs = new RunObservability({
      agentName: this.config.agentCard.name,
      backend: "codex",
      request: req,
      run,
      events: this.config.events,
      ...(this.customTransport ? { customTransport: this.customTransport } : {}),
      warn: (m, d) => log.warn(m, d as Record<string, unknown> | undefined),
    });
    await obs.error(message).catch(() => {});
    run.fail({ message, code: failureCode(message) });
  }

  // ─── ProviderExecutor: stop, sessions ─────────────────────────────────────

  /**
   * Stop the turn: abort its signal, which kills the CLI process. Confirmed when the turn's stream has ended. Whatever the
   * reason, the thread (a rollout file) stays and takes the next message.
   */
  async abort(info: TaskRunInfo, _reason: AbortReason): Promise<AbortOutcome> {
    const turn = this.turns.get(info.taskId);
    // Still opening the thread: nothing was sent, and the turn does not start once its signal is aborted.
    if (!turn) return { stopped: "confirmed", session: "reusable" };
    return turn.abort();
  }

  /**
   * A task the store thinks is active but that has no live run (the process restarted). Each turn is a CLI child process of this
   * wrapper and dies with it, and the thread is a file on disk: there is nothing to stop. (A child that survived a hard kill of
   * the wrapper cannot be found again; Codex gives no handle to it.)
   */
  async abortOrphan(_info: OrphanInfo): Promise<AbortOutcome> {
    return { stopped: "confirmed", session: "reusable" };
  }

  /** The thread is a file on disk: there is no in-process state to drop. */
  async release(_session: Pick<SessionRef, "ref">): Promise<void> {}

  /** Does the thread still exist? Cheap: its rollout file under `$CODEX_HOME/sessions`. `unknown` when the directory cannot be read. */
  async probeSession(session: SessionRef): Promise<SessionProbe> {
    try {
      const found = await threadExistsOnDisk(session.ref, this.options.codexHome);
      return found === undefined ? "unknown" : found ? "alive" : "gone";
    } catch {
      return "unknown";
    }
  }

  // ─── Context build (HTTP routes) ──────────────────────────────────────────

  async getContextContent(): Promise<string | null> {
    let contextPath: string | null;
    try {
      contextPath = await this.checkedContextPath();
    } catch (e) {
      // a path that leaves the workspace (also through a link) is never served
      log.warn("Context file not served", { error: (e as Error).message });
      return null;
    }
    if (!contextPath) return null;
    try {
      return await fsReadFile(contextPath, "utf-8");
    } catch {
      return null;
    }
  }

  async buildContext(prompt?: string): Promise<string> {
    await this.initialize();
    // Before the (paid) turn: a path that would be refused must not cost one.
    if (!(await this.checkedContextPath())) throw new Error("codex.workingDirectory is required to write the context file.");

    const codex = this.config.codex;
    const contextPrompt =
      prompt ||
      codex.contextPrompt ||
      "Explore this repository. Describe its purpose, major modules, entry points, " +
        "build commands, test commands, runtime dependencies, and key architectural constraints. Be concise.";

    await this.hideOthersSkills();
    // Use a read-only thread so context building never modifies the workspace
    const thread = this.client!.startThread({
      workingDirectory: codex.workingDirectory || undefined,
      sandboxMode: "read-only",
      // Explicit: CLI 0.172+ would otherwise take the approval policy of `~/.codex/config.toml`.
      approvalPolicy: "never",
      networkAccessEnabled: false,
      skipGitRepoCheck: codex.skipGitRepoCheck ?? false,
    });

    const result = await thread.run(contextPrompt);
    const response = result.finalResponse ?? "";
    // Codex ran read-only, so it cannot write the file: the wrapper does, or `GET /context` would never have it.
    if (!response.trim()) throw new Error("Codex returned no description; the context file was not written.");
    // Checked again: the turn took time, and the workspace may have changed under it.
    const contextPath = await this.checkedContextPath();
    if (!contextPath) throw new Error("codex.workingDirectory is required to write the context file.");
    await mkdir(dirname(contextPath), { recursive: true });
    await this.checkedContextPath();
    await writeFile(contextPath, response.endsWith("\n") ? response : `${response}\n`, "utf-8");
    log.info("Context file written", { path: contextPath, len: response.length });
    return response;
  }

  /** The context file's path, or null without a workspace. `codex.contextFile` must stay inside the workspace. */
  private contextPath(): string | null {
    const codex = this.config.codex;
    if (!codex.workingDirectory) return null;
    const root = resolvePath(codex.workingDirectory);
    const target = resolvePath(root, codex.contextFile ?? "context.md");
    const rel = relative(root, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
      throw new Error(`codex.contextFile must name a file inside the workspace, got "${codex.contextFile}".`);
    }
    return target;
  }

  /**
   * {@link contextPath}, and also refused when a link takes it out of the workspace: the file itself, or any directory on
   * the way to it, may be a symlink (or a Windows junction) that points elsewhere. What exists of the path is resolved
   * and must still be inside the resolved workspace.
   */
  private async checkedContextPath(): Promise<string | null> {
    const target = this.contextPath();
    if (!target) return null;
    const refuse = (): never => {
      throw new Error(`codex.contextFile must name a file inside the workspace, got "${this.config.codex.contextFile}" (it leaves the workspace through a link).`);
    };
    const root = await realpath(resolvePath(this.config.codex.workingDirectory!));
    // the deepest part of the path that exists (a dangling link exists as a link, and is refused)
    let existing = target;
    for (;;) {
      const stat = await lstat(existing).catch(() => null);
      if (stat) {
        if (stat.isSymbolicLink() && !(await realpath(existing).catch(() => null))) refuse();
        break;
      }
      const parent = dirname(existing);
      if (parent === existing) break;
      existing = parent;
    }
    const real = await realpath(existing);
    const rel = relative(root, real);
    if (rel.startsWith("..") || isAbsolute(rel)) refuse();
    return target;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private validateConfig(): void {
    const codex = this.config.codex;

    if (!codex.workingDirectory) {
      throw new Error("No workspace folder: set workspace.directory (or codex.workingDirectory) in config.json, or export WORKSPACE_DIR.");
    }

    const resolved = resolvePath(codex.workingDirectory);
    if (!existsSync(resolved)) {
      throw new Error(
        `The workspace folder "${resolved}" does not exist (workspace.directory or codex.workingDirectory). ` +
          "Ensure the path exists before starting the agent.",
      );
    }
    if (!statSync(resolved).isDirectory()) {
      throw new Error(`The workspace folder "${resolved}" is not a directory (workspace.directory or codex.workingDirectory).`);
    }

    // Not in the config type (and so not in the JSON schema): a hand-written config can still carry it.
    if ((codex.approvalPolicy as string | undefined) === "on-request") {
      throw new Error(
        'approvalPolicy "on-request" requires interactive human input, which is incompatible ' +
          'with headless A2A execution. Use "never" (default) for automated operation.',
      );
    }

    if ((codex.approvalPolicy as string | undefined) === "untrusted") {
      throw new Error('The Codex CLI no longer supports approvalPolicy "untrusted". Use "never" (default).');
    }

    const validSandboxModes = ["read-only", "workspace-write", "danger-full-access"];
    if (codex.sandboxMode && !validSandboxModes.includes(codex.sandboxMode)) {
      throw new Error(`Invalid sandboxMode "${codex.sandboxMode}". ` + `Supported values: ${validSandboxModes.join(", ")}.`);
    }

    if (codex.sandboxMode === "danger-full-access") {
      log.warn(
        "⚠️  sandboxMode is set to danger-full-access. " +
          "Codex has unrestricted filesystem and command access. " +
          "Only use this inside an isolated container or VM.",
      );
    }

    if (codex.networkAccessEnabled) {
      log.warn(
        "⚠️  networkAccessEnabled is true. " +
          "Codex has outbound network access. " +
          "Ensure this is intentional for your deployment.",
      );
    }
  }

  private toCodexMcpEntry(descriptor: SynthesizedMcpDescriptor): McpStdioServerConfig {
    return toCodexMcpEntry(descriptor);
  }
}
