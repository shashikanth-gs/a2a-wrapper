/**
 * A2A Server Bootstrap — a2a-antigravity
 *
 * Thin wrapper around `@a2a-wrapper/core`'s `createProviderServer`. All A2A protocol wiring (agent card, JSON-RPC/REST
 * transports, version negotiation, the run runtime) lives in core — this file only supplies the Antigravity provider, the
 * mapping of the session config onto the run runtime, and the startup banner.
 */

import { createRequire } from "node:module";
import { createProviderServer, buildAgentCard } from "@a2a-wrapper/core";
import type { InteractionPolicy, ProviderServerHandle, RunStore, TaskStore, EventTransport, EventTransportFn } from "@a2a-wrapper/core";

import type { AgentConfig } from "../config/types.js";
import { AntigravityProvider } from "../antigravity/provider.js";
import { logger } from "../utils/logger.js";

const log = logger.child("server");
const { name: WRAPPER_SDK, version: WRAPPER_SDK_VERSION } = createRequire(import.meta.url)(
  "../../package.json",
) as { name: string; version: string };

export interface ServerHandle extends ProviderServerHandle {
  provider: AntigravityProvider;
}

/** Programmatic options (not configuration): things a file cannot express. */
export interface AntigravityServerOptions {
  /**
   * Where context bindings (contextId to Antigravity conversation) and run records live. The default is in memory: a restart
   * then forgets which conversation belongs to a context. Pass a persistent `RunStore` (and set `antigravity.saveDir`, where the
   * SDK keeps its conversations) to resume conversations across restarts.
   */
  runStore?: RunStore;
  /**
   * Where A2A tasks (status, history, artifacts: what `tasks/get` and `tasks/list` read) are stored. The default is in memory.
   * Pass a persistent `TaskStore` to keep them across restarts; work in flight is still lost.
   */
  taskStore?: TaskStore;
  /** Custom sideband event transport (Kafka, Redis, ...). */
  eventTransport?: EventTransport | EventTransportFn;
}

type RunRegistryOptionsOf = NonNullable<NonNullable<Parameters<typeof createProviderServer>[2]>["registry"]>;

/**
 * The run runtime's options for a config: interaction policy (what the operator set; core fills the defaults), session
 * lifetime (hard maximum age, optional idle expiry), store.
 *
 * `session.ttl` is the maximum age of a context's conversation, measured from its creation and never extended by use, exactly
 * as before: it is `bindingMaxAgeMs`; `ttl <= 0` means a context never reuses a conversation (the provider binds nothing). The
 * optional `session.idleTtl` is a separate idle expiry (`bindingTtlMs`). `reuseByContext: false` binds nothing either.
 */
export function registryOptionsOf(config: Required<AgentConfig>, runStore?: RunStore): RunRegistryOptionsOf {
  const ttl = config.session.ttl ?? 3_600_000;
  const idle = config.session.idleTtl;
  return {
    ...(config.interactions ? { interactionPolicy: config.interactions as Partial<InteractionPolicy> } : {}),
    ...(config.session.reuseByContext !== false && ttl > 0 ? { bindingMaxAgeMs: ttl } : {}),
    ...(idle !== undefined && idle > 0 ? { bindingTtlMs: idle } : {}),
    ...(runStore ? { store: runStore } : {}),
  };
}

/**
 * Create, wire, and start the A2A server.
 * Returns a handle that can be used to shut down.
 */
export async function createA2AServer(config: Required<AgentConfig>, options: AntigravityServerOptions = {}): Promise<ServerHandle> {
  const provider = new AntigravityProvider(config, { ...(options.eventTransport ? { eventTransport: options.eventTransport } : {}) });
  const handle = await createProviderServer<Required<AgentConfig>>(config, provider, {
    protocolVersion: "1.0",
    wrapperName: WRAPPER_SDK,
    wrapperVersion: WRAPPER_SDK_VERSION,
    ...(options.eventTransport ? { eventTransport: options.eventTransport } : {}),
    registry: registryOptionsOf(config, options.runStore),
    ...(options.taskStore ? { taskStore: options.taskStore } : {}),
    onListening: ({ port, hostname, advertiseHost, advertiseProtocol }) => {
      log.info("A2A server started", {
        bind: hostname,
        port,
        agent: config.agentCard.name,
        authMode: config.antigravity.provider?.authMode ?? "sdkDefault",
      });
      console.log(`
╔══════════════════════════════════════════════════════════════╗
║               Antigravity A2A Server                         ║
╠══════════════════════════════════════════════════════════════╣
║  Agent:         ${config.agentCard.name}
║  Auth Mode:     ${config.antigravity.provider?.authMode ?? "sdkDefault"}
║  Workspace:     ${config.antigravity.workingDirectory ?? config.antigravity.workspaces?.[0] ?? "(SDK default)"}
║  Agent Card:    ${advertiseProtocol}://${advertiseHost}:${port}/.well-known/agent-card.json
║  JSON-RPC:      ${advertiseProtocol}://${advertiseHost}:${port}/a2a/jsonrpc
║  REST API:      ${advertiseProtocol}://${advertiseHost}:${port}/a2a/rest
║  Health:        ${advertiseProtocol}://${advertiseHost}:${port}/health
╚══════════════════════════════════════════════════════════════╝
    `);
    },
  });

  // The old background sweep closed contexts idle for longer than `ttl`; core never schedules the binding GC, so the wrapper
  // does (a swept binding releases its open session).
  const ttl = config.session.ttl ?? 3_600_000;
  const interval = config.session.cleanupInterval ?? 300_000;
  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  if (config.session.reuseByContext !== false && ttl > 0 && interval > 0) {
    sweepTimer = setInterval(() => {
      handle.registry.sweepBindings({ olderThanMs: ttl }).catch((e: unknown) => {
        log.warn("Binding sweep failed", { error: e instanceof Error ? e.message : String(e) });
      });
    }, interval);
    sweepTimer.unref?.();
  } else if (ttl > 0) {
    log.info("Session cleanup sweep disabled — expired contexts are only reclaimed when they are next used", {
      ttl,
      cleanupInterval: interval,
    });
  }

  return {
    ...handle,
    provider,
    async shutdown() {
      if (sweepTimer) clearInterval(sweepTimer);
      await handle.shutdown();
      log.info("Server shut down");
    },
  };
}

export { buildAgentCard };
