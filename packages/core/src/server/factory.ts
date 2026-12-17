/**
 * A2A Server Factory
 *
 * Creates, wires, and starts an Express-based A2A HTTP server with all
 * standard protocol routes. This module is the single entry point for
 * server bootstrapping across all wrapper projects, ensuring consistent
 * route registration, middleware ordering, and lifecycle management.
 *
 * Ported from `a2a-copilot/src/server/index.ts` and
 * `a2a-opencode/src/server/index.ts` with the following changes for
 * core-package reuse:
 *
 * 1. Accepts a generic `executorFactory` callback instead of importing a
 *    concrete executor class — the core package has zero knowledge of any
 *    specific backend.
 * 2. Supports an optional {@link ServerOptions.registerRoutes} hook so that
 *    wrapper projects can mount custom routes (e.g. `/context`, `/mcp/status`)
 *    before the server starts listening.
 * 3. The `A2A-Version` response header value is configurable via
 *    {@link ServerOptions.protocolVersion} (default `"1.0"`).
 * 4. Wrapper-specific routes (context API, MCP status) are **not** included —
 *    those belong in each wrapper's `registerRoutes` hook.
 * 5. Supports an optional {@link ServerOptions.onListening} hook so that
 *    wrapper projects can restore their own branded startup banner without
 *    duplicating the Express bootstrap.
 *
 * ### A2A v1.0 backward compatibility
 *
 * `/a2a/jsonrpc` and `/a2a/rest` are mounted with `legacyCompat: { enabled: true }`,
 * which lets the SDK's `compat/v0_3` layer transparently translate v0.3-shaped
 * JSON-RPC method calls / REST requests to v1.0 and back — this requires no
 * custom code here, only that the agent card declares a mirrored v0.3
 * interface per binding (see `buildAgentCardForUrls` in `agent-card.ts`,
 * via `duplicateInterfacesForLegacy`).
 *
 * `/.well-known/agent-card.json`, however, is **not** served via the SDK's
 * `agentCardHandler()` convenience: that helper's `AgentCardProvider` is a
 * zero-argument `() => Promise<AgentCard>` with no access to the incoming
 * request, so it cannot reproduce this repo's per-request dynamic
 * `Host`/`X-Forwarded-Proto` URL rewriting (needed for reverse-proxy
 * deployments). Instead, `serveAgentCard` below builds the card by hand per
 * request, using `A2A-Version` header negotiation (defaulting to `"0.3"`
 * when absent, matching the SDK's own documented default) to decide between
 * the native v1.0 shape and a hand-built legacy v0.3 shape — the SDK's
 * internal v0.3 translator (`toCompatAgentCard`) isn't publicly exported, so
 * `buildLegacyAgentCard` in `agent-card.ts` fills that role instead. This is
 * an intentional, deliberate departure from the SDK's default pattern, not
 * an oversight.
 *
 * @module server/factory
 */

import type { KeyObject, JsonWebKey, webcrypto } from "node:crypto";
import express, { type Express, type RequestHandler } from "express";
import { AGENT_CARD_PATH, A2A_VERSION_HEADER, AgentCard } from "@a2a-js/sdk";
import type { AgentCardSignatureGenerator } from "@a2a-js/sdk";
import { generateAgentCardSignature } from "@a2a-js/sdk";
import { DefaultRequestHandler, InMemoryTaskStore } from "@a2a-js/sdk/server";
import type { TaskStore as SdkTaskStore } from "@a2a-js/sdk/server";
import {
  jsonRpcHandler,
  restHandler,
  UserBuilder,
} from "@a2a-js/sdk/server/express";

import type { AgentCardConfig } from "../config/types.js";
import type { EventTransport, EventTransportFn } from "../events/transport.js";
import { RunEventBusManager } from "../a2a/bus-manager.js";
import { OrphanGuardTaskStore, endTaskInStore } from "../a2a/orphan-task-store.js";
import { OrphanAwareRequestHandler } from "../a2a/orphan-request-handler.js";
import { createStorePublisherFactory } from "../a2a/store-publisher.js";
import { toSdkTaskStore } from "../a2a/task-store-adapter.js";
import { CoreExecutor } from "../a2a/core-executor.js";
import type { ProviderExecutor } from "../model/index.js";
import { RunRegistry, type RunRegistryOptions } from "../runtime/run-registry.js";
import type { TaskStore } from "../runtime/task-store.js";
import { InMemoryRunStore } from "../runtime/run-store.js";
import { instrumentExecutor } from "../telemetry/instrument.js";
import { noteRequestMethods } from "../telemetry/context.js";
import { PEER_HEADER } from "../telemetry/propagation.js";
import type { OtelConfig } from "../telemetry/types.js";
import { createLogger } from "../utils/logger.js";
import { createHostGuard } from "./host-guard.js";
import { buildSdkAgentCard, buildAgentCardForUrls, buildLegacyAgentCard } from "./agent-card.js";
import type { BuildAgentCardInput } from "./agent-card.js";

const log = createLogger("server");

/** A JWS header (RFC 7515). */
export interface JwsHeader {
  alg?: string;
  kid?: string;
  typ?: string;
  [parameter: string]: unknown;
}

/** How to sign the agent card (JWS, RFC 7515). */
export interface AgentCardSigningOptions {
  /** Private key used to sign the card: a `CryptoKey`, a Node `KeyObject` or a JWK. Passed through to `jose`. */
  privateKey: webcrypto.CryptoKey | KeyObject | JsonWebKey;
  /** Protected JWS header. `alg` is required to sign; verifiers also require `kid` and `typ`. */
  protectedHeader: JwsHeader & { alg: string };
  /** Optional unprotected JWS header. */
  header?: JwsHeader;
}

/**
 * Resolves `AgentCardConfig.signing` (env-var-indirected JWK + key metadata)
 * into {@link AgentCardSigningOptions}, or `undefined` when signing isn't
 * enabled/configured. The private key material is never read from the
 * config file itself — only from the environment variable it names.
 *
 * @internal
 */
function resolveAgentCardSigningFromConfig(
  signing: AgentCardConfig["signing"],
): AgentCardSigningOptions | undefined {
  if (!signing?.enabled) return undefined;
  const raw = process.env[signing.privateKeyJwkEnvVar];
  if (!raw) {
    throw new Error(
      `agentCard.signing is enabled but env var "${signing.privateKeyJwkEnvVar}" is not set.`,
    );
  }
  return {
    privateKey: JSON.parse(raw),
    protectedHeader: { alg: signing.algorithm, kid: signing.keyId, typ: "JWT" },
  };
}

// ─── A2AExecutor Interface ──────────────────────────────────────────────────

/**
 * Full executor contract used by the server factory and OTel instrumentation.
 *
 * Re-exported from {@link ../executor/types.js} so factory typing stays aligned
 * with `execute` / `cancelTask` (required for Hook A span wrapping).
 */
export type { A2AExecutor } from "../executor/types.js";
import type { A2AExecutor } from "../executor/types.js";

// ─── ServerOptions ──────────────────────────────────────────────────────────

/** The options {@link createA2AServer} and {@link createProviderServer} share. */
export interface CommonServerOptions {
  /**
   * Where A2A tasks (status, history, artifacts: what `tasks/get` and `tasks/list` read) are stored. Absent: in memory,
   * lost on restart. Pass a persistent {@link TaskStore} to keep them. Work in flight does not survive a restart either way.
   */
  taskStore?: TaskStore;

  /**
   * A2A protocol version advertised in the `A2A-Version` response header.
   *
   * This value is sent on **every** HTTP response so that clients can
   * detect the server's protocol level. It's purely informational — it
   * doesn't affect request/response translation, which is instead driven
   * per-request by the caller's own `A2A-Version` header (see the
   * module-level doc comment).
   *
   * @default "1.0"
   */
  protocolVersion?: string;

  /**
   * Optional Signed Agent Card support (A2A v1.0). When provided, the
   * native v1.0 agent card served at `/.well-known/agent-card.json` is
   * signed with a JWS (RFC 7515) via the SDK's `generateAgentCardSignature`,
   * populating `AgentCard.signatures`. Off by default — unsigned cards have
   * `signatures: []`.
   *
   * Legacy v0.3-shaped cards (served to callers without a v1.0
   * `A2A-Version` header) are never signed — `signatures` is a v1.0-only
   * concept.
   */
  agentCardSigning?: AgentCardSigningOptions;

  /**
   * Hook invoked once the HTTP server is listening, after
   * `app.listen(port, hostname)` returns. Use this to print a wrapper's own
   * branded startup banner instead of duplicating the Express bootstrap.
   */
  onListening?: (info: { port: number; hostname: string; advertiseHost: string; advertiseProtocol: string }) => void;

  /**
   * Custom event transport for sideband observability events.
   *
   * When provided, this transport is used instead of the built-in transports
   * configured via `config.events`. Accepts either an object implementing
   * {@link EventTransport} or a plain async function.
   *
   * This is the primary extension point for custom sinks (Kafka, Redis, DB):
   *
   * ```typescript
   * createA2AServer(config, executorFactory, {
   *   eventTransport: async (event) => {
   *     await kafkaProducer.send({ topic: "traces", messages: [{ value: JSON.stringify(event) }] });
   *   },
   * });
   * ```
   *
   * The transport is passed through to executors via the {@link ServerHandle}.
   * Executors call `resolveTransport(config.events, bus, taskId, contextId, customTransport)`
   * inside their `execute()` method to get the final transport for each request.
   */
  eventTransport?: EventTransport | EventTransportFn;

  /**
   * Wrapper package name for OTel resource/span attributes (e.g. `"a2a-copilot"`).
   */
  wrapperName?: string;

  /**
   * Wrapper package version for OTel attributes.
   */
  wrapperVersion?: string;
}

/**
 * Optional customization hooks for the A2A server.
 *
 * Callers pass these options to {@link createA2AServer} to inject
 * custom routes and override protocol-level defaults without modifying the
 * core server wiring.
 */
export interface ServerOptions extends CommonServerOptions {
  /**
   * Hook invoked after standard routes are registered but **before** the
   * server starts listening. Use this to mount wrapper-specific endpoints
   * (e.g. `/context`, `/context/build`, `/mcp/status`).
   *
   * @param app      - The Express application instance.
   * @param executor - The initialized executor, available for route handlers
   *                   that need to delegate to the backend.
   */
  registerRoutes?: (app: Express, executor: A2AExecutor) => void;

  /**
   * Opt in to the core-owned run runtime for this server. When set, the factory
   * (a) hands the SDK an event bus manager that keeps a task's bus alive while the
   * registry has a live run for it (`settleByTaskId`), (b) wraps the task store so a
   * `CANCELED` the SDK writes itself for a task with no bus (SDK 1.3 never calls the
   * executor then) reaches `abortOrphan`, and (c) runs the startup sweep over
   * non-terminal run records. The executor returned by `executorFactory` is expected
   * to be a `CoreExecutor` over this same registry.
   *
   * Absent (the default): none of this is wired and the server behaves exactly as
   * before, so wrappers on `TaskRunRegistry` are unaffected.
   */
  runRegistry?: RunRegistry;

  /** With {@link ServerOptions.runRegistry}: run the startup sweep before listening. @default true */
  sweepOnStart?: boolean;
}

// ─── ServerHandle ───────────────────────────────────────────────────────────

/** What every server handle offers: the Express app, the HTTP server and `shutdown`. */
export interface BaseServerHandle {
  /** The Express application instance with all routes registered. */
  app: Express;

  /** The Node.js HTTP server returned by `app.listen()`. */
  server: ReturnType<Express["listen"]>;

  /**
   * Custom event transport supplied via {@link ServerOptions.eventTransport}.
   * Executors pass this to `resolveTransport()` so the custom transport
   * takes priority over config-driven built-in transports.
   *
   * `undefined` when no custom transport was provided — `resolveTransport()`
   * will fall back to the config-driven transport (A2A sideband by default).
   */
  eventTransport?: EventTransport | EventTransportFn;

  /**
   * Gracefully shut down the server and executor.
   *
   * Closes the HTTP server so no new connections are accepted, then
   * calls `executor.shutdown()` for backend cleanup.
   */
  shutdown(): Promise<void>;
}

/** Handle returned by {@link createA2AServer}: the {@link BaseServerHandle} plus the executor. */
export interface ServerHandle extends BaseServerHandle {
  /** The initialized backend executor. */
  executor: A2AExecutor;
}

// ─── createA2AServer ────────────────────────────────────────────────────────

/**
 * Create, wire, and start an A2A-compliant Express server.
 *
 * This function is the primary entry point for all wrapper projects. It:
 *
 * 1. Instantiates the backend executor via the supplied `executorFactory`.
 * 2. Builds the static agent card from resolved configuration.
 * 3. Creates the A2A SDK request handler with the task store (`taskStore`, in memory by default).
 * 4. Mounts middleware and standard routes:
 *    - `A2A-Version` response header on every response.
 *    - `GET /health` — health check endpoint.
 *    - `GET /.well-known/agent-card.json` — dynamic agent card with URL
 *      rewriting for reverse proxy compatibility.
 *    - Legacy agent card paths (`.well-known/agent.json`,
 *      `.well-known/agent-json`).
 *    - `POST /a2a/jsonrpc` — JSON-RPC transport.
 *    - `/a2a/rest` — REST transport.
 * 5. Invokes the optional `registerRoutes` hook for wrapper-specific routes.
 * 6. Starts listening on the configured hostname and port.
 * 7. Returns a {@link ServerHandle} for lifecycle management.
 *
 * @typeParam T - The full configuration type. Only structurally required to
 *   provide `agentCard` and `server` sections (see {@link BuildAgentCardInput}) —
 *   deliberately *not* constrained to core's `BaseAgentConfig`, since every
 *   wrapper project names its backend-specific config section differently
 *   (`claude`, `codex`, `antigravity`, ...) rather than a generic `backend`
 *   field. The generic parameter ensures the `executorFactory` receives the
 *   same fully-resolved config type that the wrapper project defined.
 *
 * @param config          - Fully resolved configuration with all fields populated.
 * @param executorFactory - Factory function that creates the backend-specific
 *                          executor from the resolved config. The server factory
 *                          calls `executor.initialize()` before registering routes.
 * @param options         - Optional server customization (protocol version,
 *                          custom route hooks).
 * @returns A promise resolving to a {@link ServerHandle} once the server is
 *   listening and ready to accept requests.
 *
 * @example
 * ```typescript
 * import { createA2AServer } from "@a2a-wrapper/core/legacy";
 * import { MyExecutor } from "./my-executor.js";
 *
 * const handle = await createA2AServer(
 *   resolvedConfig,
 *   (cfg) => new MyExecutor(cfg),
 *   {
 *     protocolVersion: "1.0",
 *     registerRoutes: (app, executor) => {
 *       app.get("/custom", (_req, res) => res.json({ ok: true }));
 *     },
 *   },
 * );
 *
 * // Graceful shutdown on SIGTERM
 * process.on("SIGTERM", () => handle.shutdown());
 * ```
 */
export async function createA2AServer<T extends BuildAgentCardInput>(
  config: Required<T>,
  executorFactory: (config: Required<T>) => A2AExecutor,
  options?: ServerOptions,
): Promise<ServerHandle> {
  const { server: srv } = config;
  const port = srv.port ?? 3000;
  const hostname = srv.hostname ?? "0.0.0.0";
  const advertiseHost = srv.advertiseHost ?? "localhost";
  const advertiseProto = srv.advertiseProtocol ?? "http";
  const protocolVersion = options?.protocolVersion ?? "1.0";

  // ── 1. Executor ─────────────────────────────────────────────────────────
  const rawExecutor = executorFactory(config);
  const otelConfig = (config as { otel?: OtelConfig }).otel;
  const executor = instrumentExecutor(rawExecutor, {
    otel: otelConfig,
    wrapperName: options?.wrapperName,
    wrapperVersion: options?.wrapperVersion,
    protocolVersion: options?.protocolVersion ?? "1.0",
    agentName: config.agentCard.name,
  });
  await executor.initialize();

  // ── 2. Agent card (static, used for request-handler-internal version
  //      validation only — the /.well-known/agent-card.json route below
  //      rebuilds a fresh, per-request card with dynamic URLs) ────────────
  const agentCard = buildSdkAgentCard(config);

  // ── Signed Agent Card (optional) ─────────────────────────────────────────
  // A programmatic `options.agentCardSigning` override takes priority over
  // `config.agentCard.signing` (same override pattern as `eventTransport`).
  const signingOptions = options?.agentCardSigning ?? resolveAgentCardSigningFromConfig(config.agentCard.signing);
  const agentCardSignatureGenerator: AgentCardSignatureGenerator | undefined = signingOptions
    ? generateAgentCardSignature(
        signingOptions.privateKey as Parameters<typeof generateAgentCardSignature>[0],
        signingOptions.protectedHeader as Parameters<typeof generateAgentCardSignature>[1],
        signingOptions.header as Parameters<typeof generateAgentCardSignature>[2],
      )
    : undefined;

  // ── 3. A2A SDK request handler ──────────────────────────────────────────
  const runRegistry = options?.runRegistry;
  // Everything below that reads or writes tasks goes through this one object.
  const baseTaskStore: SdkTaskStore = options?.taskStore ? toSdkTaskStore(options.taskStore) : new InMemoryTaskStore();
  const guard = runRegistry ? new OrphanGuardTaskStore(baseTaskStore, runRegistry) : undefined;
  const taskStore: SdkTaskStore = guard ?? baseTaskStore;
  const handlerArgs: ConstructorParameters<typeof DefaultRequestHandler> = [
    agentCard,
    taskStore,
    executor as any, // executor satisfies AgentExecutor at runtime; cast avoids coupling core to SDK's full AgentExecutor shape
    runRegistry ? new RunEventBusManager(runRegistry) : undefined, // eventBusManager (SDK default unless the run runtime is opted in)
    undefined, // pushNotificationStore
    undefined, // pushNotificationSender
    undefined, // extendedAgentCardProvider
    agentCardSignatureGenerator,
  ];
  const requestHandler = guard ? new OrphanAwareRequestHandler(guard, ...handlerArgs) : new DefaultRequestHandler(...handlerArgs);
  // The request span records whether the caller sent or streamed (`a2a.method.name`).
  noteRequestMethods(requestHandler);

  // A run parked at input-required has no stream attached; what core does to it on its own (an expiry, a
  // withdrawal, the next queued interaction) is written to this store through the SDK's ResultManager.
  runRegistry?.setDetachedPublisher(createStorePublisherFactory(baseTaskStore));

  if (runRegistry && options?.sweepOnStart !== false) {
    await runRegistry.sweep({ endTask: endTaskInStore(baseTaskStore) });
  }

  // ── 4. Express app ──────────────────────────────────────────────────────
  const app = express();

  // Behind a gateway the real client is in X-Forwarded-For; Express only honours
  // it when told which proxies to trust (used by otel.propagation.trustedPeers).
  const trustProxy = (config as unknown as { server?: { trustProxy?: boolean | number | string | string[] } }).server
    ?.trustProxy;
  if (trustProxy !== undefined && trustProxy !== false) app.set("trust proxy", trustProxy);

  // Before every route, the wrappers' own included.
  app.use(createHostGuard({
    advertiseHost: srv.advertiseHost,
    allowedHosts: (srv as { allowedHosts?: string[] }).allowedHosts,
  }));

  // ── Caller address ──────────────────────────────────────────────────────
  // The A2A SDK hands handlers only the request headers, not the socket. Record
  // the caller's address in an internal header, **overwriting** any value the
  // client sent, so otel.propagation.trustedPeers can rely on it.
  app.use((req, _res, next) => {
    req.headers[PEER_HEADER] = req.ip || req.socket?.remoteAddress || "";
    next();
  });

  // ── A2A-Version response header middleware ──────────────────────────────
  // Every response includes the protocol version this server implements.
  // This is purely informational — request/response translation is driven
  // per-request by the caller's own A2A-Version header, not this value.
  app.use((_req, res, next) => {
    res.setHeader(A2A_VERSION_HEADER, protocolVersion);
    next();
  });

  // ── Health check ────────────────────────────────────────────────────────
  app.get("/health", (_req, res) => {
    res.json({ status: "healthy", agent: agentCard.name });
  });

  // ── Dynamic agent card handler ──────────────────────────────────────────
  // Rewrites endpoint URLs to match the caller's Host + x-forwarded-proto
  // headers so clients behind Docker / reverse proxies reach the correct
  // address for JSON-RPC / REST endpoints. Also negotiates between the
  // native v1.0 card shape and a legacy v0.3 shape based on the caller's
  // A2A-Version request header — see the module-level doc comment for why
  // this is hand-built rather than using the SDK's `agentCardHandler`.
  const serveAgentCard: RequestHandler = async (req, res) => {
    const host = req.headers.host || `${advertiseHost}:${port}`;
    const proto =
      (req.headers["x-forwarded-proto"] as string) || advertiseProto;
    const dynamicBase = `${proto}://${host}`;
    const jsonRpcUrl = `${dynamicBase}/a2a/jsonrpc`;
    const restUrl = `${dynamicBase}/a2a/rest`;

    const requestedVersion = (req.headers[A2A_VERSION_HEADER.toLowerCase()] as string) || "0.3";
    if (requestedVersion.startsWith("0.3")) {
      res.json(buildLegacyAgentCard(config.agentCard, jsonRpcUrl, restUrl));
      return;
    }

    // Normalize through the SDK's proto JSON round-trip before signing:
    // `generateAgentCardSignature` canonicalizes exactly the object it's
    // given, while `verifyAgentCardSignature` canonicalizes
    // `AgentCard.toJSON(AgentCard.fromJSON(card))` — without this
    // normalization step the two would sign/verify different byte payloads
    // whenever the hand-built card isn't already in that exact shape.
    // Unsigned cards retain per-request URL rewriting for local development
    // and proxy discovery. A signed card must never incorporate requester-
    // controlled Host / X-Forwarded-Proto values: doing so would let any
    // caller obtain a valid signature over attacker-selected endpoints.
    // Signed cards therefore use only the trusted advertiseHost/protocol
    // values from resolved server configuration.
    const cardToNormalize = agentCardSignatureGenerator
      ? agentCard
      : buildAgentCardForUrls(config.agentCard, jsonRpcUrl, restUrl);
    let card: AgentCard = AgentCard.toJSON(AgentCard.fromJSON(cardToNormalize)) as AgentCard;
    if (agentCardSignatureGenerator) {
      card = await agentCardSignatureGenerator(card);
    }
    res.json(card);
  };

  // Current A2A spec path
  app.get(`/${AGENT_CARD_PATH}`, serveAgentCard);

  // Legacy agent card paths for older A2A Inspector versions
  for (const p of [".well-known/agent.json", ".well-known/agent-json"]) {
    if (p !== AGENT_CARD_PATH) {
      app.get(`/${p}`, serveAgentCard);
    }
  }

  // ── A2A transports ──────────────────────────────────────────────────────
  // legacyCompat: v0.3-shaped JSON-RPC method names / REST requests are
  // transparently translated to v1.0 by the SDK, as long as the agent card
  // declares a mirrored v0.3 interface per binding (see agent-card.ts).
  // SDK >=1.2.1 selects the v0.3 JSON-RPC translator by an exact match on
  // A2A-Version "0.3" (older SDKs sniffed the body). Real v0.3 clients also
  // send "0.3.0"/"0.3.x"; fold those into "0.3" so they stay on the legacy path.
  const normalizeLegacyVersionHeader: RequestHandler = (req, _res, next) => {
    const v = req.header(A2A_VERSION_HEADER);
    if (v && /^0\.3(\.\d+)*$/.test(v.trim())) {
      req.headers[A2A_VERSION_HEADER.toLowerCase()] = "0.3";
    }
    next();
  };
  app.use("/a2a/jsonrpc", normalizeLegacyVersionHeader);
  app.use(
    "/a2a/jsonrpc",
    jsonRpcHandler({
      requestHandler,
      userBuilder: UserBuilder.noAuthentication,
      legacyCompat: { enabled: true },
    }),
  );
  app.use(
    "/a2a/rest",
    restHandler({
      requestHandler,
      userBuilder: UserBuilder.noAuthentication,
      legacyCompat: { enabled: true },
    }),
  );

  // ── 5. Wrapper-specific custom routes ───────────────────────────────────
  if (options?.registerRoutes) {
    options.registerRoutes(app, executor);
  }

  // ── 6. Start listening ──────────────────────────────────────────────────
  const httpServer = app.listen(port, hostname, () => {
    options?.onListening?.({ port, hostname, advertiseHost, advertiseProtocol: advertiseProto });
  });

  // ── 7. Return handle ───────────────────────────────────────────────────
  return {
    app,
    server: httpServer,
    executor,
    eventTransport: options?.eventTransport,
    async shutdown() {
      httpServer.close();
      await executor.shutdown();
    },
  };
}

// ─── createProviderServer ───────────────────────────────────────────────────

/** Options of {@link createProviderServer}: the common server options and the run runtime's. */
export interface ProviderServerOptions extends CommonServerOptions {
  /** Mount extra routes after the standard ones, **before** the server starts listening. */
  registerRoutes?: (app: Express) => void;

  /** Run the startup sweep over non-terminal run records before listening. @default true */
  sweepOnStart?: boolean;

  /**
   * Options of the run runtime (`RunRegistry`): the run store, interaction policy, authorizer, binding TTL, timeouts.
   * Everything but `provider`, which is the first argument.
   */
  registry?: Omit<RunRegistryOptions, "provider">;
}

/** What {@link createProviderServer} returns: the server and the run runtime it built. */
export interface ProviderServerHandle extends BaseServerHandle {
  /** The run runtime (cancel, steering, interactions, context bindings) over the provider. */
  registry: RunRegistry;
  /** The provider, as passed or built. */
  provider: ProviderExecutor;
}

/**
 * {@link createA2AServer} for a wrapper that implements {@link ProviderExecutor}: builds the run runtime over the
 * provider and serves it with the core executor. The wrapper never touches the A2A SDK, the event bus or the
 * executor contract; core owns cancel, steering, interactions and context binding for it.
 *
 * `provider` is the provider itself or a function that builds it from the resolved config (the factory then also
 * initialises it, like any executor).
 */
export async function createProviderServer<T extends BuildAgentCardInput>(
  config: Required<T>,
  provider: ProviderExecutor | ((config: Required<T>) => ProviderExecutor),
  options: ProviderServerOptions = {},
): Promise<ProviderServerHandle> {
  const built = typeof provider === "function" ? provider(config) : provider;
  const { registry: registryOptions, ...serverOptions } = options;
  if (options.taskStore && (!registryOptions?.store || registryOptions.store instanceof InMemoryRunStore)) {
    log.warn(
      "taskStore is set without a persistent run store (runStore): after a restart an interrupted task is only failed when a client next asks for it, and its backend run is not stopped",
    );
  }
  const registry = new RunRegistry({ ...(registryOptions ?? {}), provider: built });
  const handle = await createA2AServer(config, () => new CoreExecutor(registry), { ...serverOptions, runRegistry: registry });
  return { ...handle, registry, provider: built };
}
