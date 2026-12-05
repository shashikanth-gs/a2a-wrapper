/**
 * @module a2a/provider-test-server
 *
 * The public, SDK-free face of the provider test harness (see {@link ./test-server.js}): what a wrapper's tests need to
 * serve a provider through the real request handler. The SDK objects behind it are opaque here; code that wants them
 * uses `@a2a-wrapper/core/legacy`.
 */

import type { ProviderExecutor } from "../model/index.js";
import type { RunStore } from "../runtime/run-store.js";
import type { RunRegistry, RunRegistryOptions } from "../runtime/run-registry.js";
import { createSdkProviderTestServer, type LiveStream, type StreamResult, type TestMessageInit } from "./test-server.js";

/** The task store behind a test server. Opaque: hand it to a second server to simulate a restart. */
export type TestTaskStore = object;

export interface TestServerOptions {
  /** Share a task store between two servers to simulate a restart. */
  taskStore?: TestTaskStore;
  /** Owner of the call: an authenticated user name; absent is anonymous. */
  user?: string;
}

export interface TestServer {
  readonly taskStore: TestTaskStore;
  /** Blocking `message/send`: the Task or Message the server returns. */
  send(init: TestMessageInit): Promise<any>;
  /** `message/stream`, started and not awaited. */
  startStream(init: TestMessageInit): LiveStream;
  /** `message/stream` run to its end. */
  stream(init: TestMessageInit): Promise<StreamResult>;
  /** `tasks/cancel`. */
  cancel(taskId: string): Promise<any>;
  /** The stored task (what `tasks/get` returns), or `undefined`. */
  getTask(taskId: string): Promise<any | undefined>;
}

/** What {@link createProviderTestServer} adds: the run runtime it built. */
export interface ProviderTestServer extends TestServer {
  readonly registry: RunRegistry;
  readonly runStore: RunStore;
  readonly provider: ProviderExecutor;
}

/**
 * Serve a provider the way `createProviderServer` does (run runtime, core executor, core bus manager, orphan guard),
 * without HTTP. Pass `runStore` (as `registry.store`) and `taskStore` of an earlier server to simulate a process restart
 * over the same stores. Not for production code.
 */
export function createProviderTestServer(
  provider: ProviderExecutor,
  options: TestServerOptions & { registry?: Omit<RunRegistryOptions, "provider"> } = {},
): ProviderTestServer {
  return createSdkProviderTestServer(provider, options as Parameters<typeof createSdkProviderTestServer>[1]);
}
