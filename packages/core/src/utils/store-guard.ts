/**
 * @module utils/store-guard
 *
 * Calls into an injected store (`TaskStore`, `RunStore`). A database error names hosts, users, sometimes passwords, and
 * the A2A SDK sends error messages to the client: so the original is logged here (credentials masked) and the caller gets
 * a fixed message.
 */

import { createLogger } from "./logger.js";

const log = createLogger("store");

/** The message of `error` with the credentials of connection strings and `password=` style pairs masked. */
export function sanitizedMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, "$1***@")
    .replace(/\b(password|passwd|pwd|secret|token|apikey|api_key|accountkey|sharedaccesskey)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s;&,]+)/gi, "$1$2***");
}

/**
 * Run one store operation. A failure (or no answer within `timeoutMs`) is logged and rethrown as `publicMessage` only.
 * A timed-out operation is abandoned, not canceled: it may still complete later.
 */
export async function callStore<T>(publicMessage: string, operation: string, call: () => Promise<T>, timeoutMs?: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pending = call();
    if (timeoutMs === undefined) return await pending;
    return await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } catch (e) {
    log.error(`${publicMessage}: ${operation} failed`, { error: sanitizedMessage(e) });
    throw new Error(publicMessage);
  } finally {
    clearTimeout(timer);
  }
}
