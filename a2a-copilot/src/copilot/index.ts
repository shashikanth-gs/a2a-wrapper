/**
 * Copilot Module — Public API barrel
 *
 * Re-exports the Copilot provider for programmatic
 * use without importing subdirectory modules directly.
 */

export { CopilotProvider, SESSION_FORMAT, isSessionNotFound } from "./provider.js";
export type { CopilotProviderOptions } from "./provider.js";
export { CopilotTurn } from "./turn.js";
export type { CopilotClientLike, CopilotSession } from "./types.js";