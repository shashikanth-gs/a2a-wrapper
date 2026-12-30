/**
 * `a2a-copilot models`: the models Copilot offers the account that runs the turns.
 */

import { CopilotClient } from "@microsoft/copilot-sdk";
import { NoModelsError, type ModelCatalog } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { connectionOptions } from "./client-options.js";

/** The part of the SDK's client this needs. */
export interface CopilotModelSource {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  getAuthStatus(): Promise<{ isAuthenticated: boolean }>;
  listModels(): Promise<Array<{ id: string; name?: string; policy?: { state: string } }>>;
}

export async function listCopilotModels(
  config: Required<AgentConfig>,
  signal?: AbortSignal,
  createClient: () => CopilotModelSource = () => new CopilotClient(connectionOptions(config.copilot)),
): Promise<ModelCatalog> {
  if (config.copilot.provider) {
    throw new NoModelsError("unsupported", "This agent uses your own model provider (copilot.provider), and Copilot only lists its own models. Set copilot.model to a model that provider has.");
  }
  const client = createClient();
  const stop = () => void client.stop().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  try {
    try {
      await client.start();
    } catch (e) {
      const { cliUrl } = config.copilot;
      if (!cliUrl) throw e;
      throw new NoModelsError("unreachable", `There is no Copilot server at ${cliUrl} (copilot.cliUrl): ${(e as Error).message}`, { cause: e });
    }
    if (!(await client.getAuthStatus()).isAuthenticated) {
      throw new NoModelsError("signed-out", "GitHub Copilot is not signed in. Run `gh auth login`, or set GITHUB_TOKEN.");
    }
    const models = (await client.listModels())
      // Switched off by the policy of the organization: a turn with it is refused.
      .filter(({ policy }) => policy?.state !== "disabled")
      .map(({ id, name }) => ({ id, ...(name ? { name } : {}) }));
    if (models.length === 0) {
      throw new NoModelsError("empty", "GitHub Copilot lists no models for this account. Leave the model on \"auto\": Copilot then chooses one.");
    }
    return { models };
  } finally {
    signal?.removeEventListener("abort", stop);
    await client.stop().catch(() => {});
  }
}
