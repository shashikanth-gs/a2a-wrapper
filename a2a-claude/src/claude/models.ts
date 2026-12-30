/**
 * @module claude/models
 *
 * `a2a-claude models`: the models Claude Code offers with the sign-in and the settings the turns run with. It starts Claude
 * Code and asks; no message is sent, so it costs nothing.
 */

import { query, type AccountInfo, type ModelInfo, type Options } from "@anthropic-ai/claude-agent-sdk";
import { NoModelsError, type ListedModel, type ModelCatalog } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { buildQueryOptions, type QueryOptionsLike } from "./client-factory.js";

/** The part of the SDK's `Query` this needs. */
export interface ModelSource {
  supportedModels(): Promise<ModelInfo[]>;
  accountInfo(): Promise<AccountInfo>;
}

/** Test seam: start Claude Code with an input on which nothing is ever sent. */
export type OpenClaude = (options: QueryOptionsLike) => ModelSource;

const openClaude: OpenClaude = (options) => {
  const { signal } = options.abortController!;
  async function* silence(): AsyncGenerator<never> {
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
  }
  return query({ prompt: silence(), options: options as unknown as Options });
};

/** The program, sign-in and settings of a turn, without what only a turn needs: tools, plugins, a saved session. */
function listingOptions(config: Required<AgentConfig>, abortController: AbortController): QueryOptionsLike {
  const claude = { ...config.claude, model: "", fallbackModel: undefined, marketplaces: {}, enabledPlugins: {} };
  return {
    ...buildQueryOptions({ ...config, claude, mcp: {} }, { abortController }),
    permissionMode: "default",
    allowDangerouslySkipPermissions: undefined,
    persistSession: false,
  };
}

/** Claude Code lists models without a sign-in too, and then not those of an account. */
function isSignedOut({ apiProvider, tokenSource, apiKeySource }: AccountInfo): boolean {
  const none = (source: string | undefined) => !source || source === "none";
  // Bedrock, Vertex and the others sign in outside of Claude Code, which then cannot tell.
  return (apiProvider ?? "firstParty") === "firstParty" && tokenSource === "none" && none(apiKeySource);
}

export async function listClaudeModels(
  config: Required<AgentConfig>,
  signal?: AbortSignal,
  open: OpenClaude = openClaude,
): Promise<ModelCatalog> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const claude = open(listingOptions(config, abort));
    const [rows, account] = await Promise.all([claude.supportedModels(), claude.accountInfo()]);
    if (isSignedOut(account)) {
      throw new NoModelsError("signed-out", "Claude is not signed in. Run `claude` and sign in, or set ANTHROPIC_API_KEY.");
    }
    const models = rows.map((row): ListedModel => ({
      id: row.value,
      ...(row.displayName ? { name: row.displayName } : {}),
      ...(row.description ? { description: row.description } : {}),
      ...(row.resolvedModel && row.resolvedModel !== row.value ? { resolvesTo: row.resolvedModel } : {}),
    }));
    // The row `default` is what Claude Code takes when no model is set. Core leaves it out of the list.
    return { models, default: rows.find((row) => row.value === "default")?.resolvedModel };
  } finally {
    signal?.removeEventListener("abort", stop);
    stop();
  }
}
