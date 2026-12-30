/**
 * @module codex/models
 *
 * `a2a-codex models`: the models Codex lists for the account that runs the turns.
 */

import { NoModelsError, type ListedModel, type ModelCatalog } from "@a2a-wrapper/core";
import type { AgentConfig } from "../config/types.js";
import { codexProgram, fallbackApiKey } from "./client-factory.js";
import { listedModels } from "./model-resolver.js";
import { runCodex } from "./program.js";

/** Below core's limit for the whole command, so that the message names the program. */
const TIMEOUT_MS = 20_000;

/** Test seam: stdout of `codex <args>`, rejecting when it fails. */
export type RunCodex = (args: string[], env: Record<string, string>) => Promise<string>;

export async function listCodexModels(config: Required<AgentConfig>, signal?: AbortSignal, run?: RunCodex): Promise<ModelCatalog> {
  const { baseUrl, codexPathOverride, configOverrides } = config.codex;
  if (baseUrl || configOverrides?.["model_provider"]) {
    throw new NoModelsError(
      "unsupported",
      `Codex only knows the models of OpenAI, and this agent uses another server (codex.${baseUrl ? "baseUrl" : "configOverrides.model_provider"}). Set codex.model to a model that server has.`,
    );
  }

  const codexPath = codexProgram(codexPathOverride);
  const codex: RunCodex = run ?? ((args, env) => runCodex(args, { codexPath, timeoutMs: TIMEOUT_MS, env, signal }));

  // The key a turn would get (see `createCodexClient`).
  const apiKey = fallbackApiKey();
  const env: Record<string, string> = apiKey ? { CODEX_API_KEY: apiKey } : {};
  const hasKey = apiKey !== undefined || !!process.env["CODEX_API_KEY"]?.trim();

  // Signed out, Codex lists the models it was built with, which are not those of any account: ask for the login as well.
  const [catalog, login] = await Promise.allSettled([
    codex(["debug", "models"], env),
    hasKey ? Promise.resolve("") : codex(["login", "status"], env),
  ]);
  if (catalog.status === "rejected") {
    throw new NoModelsError("failed", `Codex did not list its models: ${firstLine(catalog.reason)}`, { cause: catalog.reason });
  }
  if (login.status === "rejected") {
    throw new NoModelsError("signed-out", "Codex is not signed in. Run `codex login`, or set OPENAI_API_KEY.");
  }

  let models: ListedModel[];
  try {
    models = listedModels(JSON.parse(catalog.value)).map((m) => ({
      id: m.slug,
      ...(typeof m.display_name === "string" && m.display_name ? { name: m.display_name } : {}),
      ...(typeof m.description === "string" && m.description ? { description: m.description } : {}),
    }));
  } catch (e) {
    throw new NoModelsError("failed", "Codex answered with something that is not a list of models.", { cause: e });
  }
  // `auto` takes the first one (see `resolveCodexModel`).
  return { models, default: models[0]?.id };
}

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).trim().split(/\r?\n/)[0]!;
