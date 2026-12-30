/**
 * The `models` command, the same in every wrapper: `a2a-<name> models [--json]`.
 *
 * It says which models the agent can use now, without a server and without a turn. Providers add models all the time, so a
 * program that offers a choice of models (a UI, a script) asks for them here in place of keeping a list of its own.
 *
 * A wrapper gives the part that knows its provider, a {@link ListModels}. The arguments, the output, the time limit and the
 * exit code live here.
 *
 * @module cli/models
 */

import { isAutoModel } from "../config/model.js";

/** One model, by the name the wrapper's `model` setting takes. */
export interface ListedModel {
  /** What to write in the config, in `--model` or in the run options. */
  id: string;
  /** The provider's name for people. */
  name?: string;
  description?: string;
  /** For a name that moves with the provider's releases (`sonnet`): the model it stands for today. */
  resolvesTo?: string;
}

/** What a provider answered. */
export interface ModelCatalog {
  /** In the provider's own order, its best or newest first when it has one. */
  models: ListedModel[];
  /** The model that is used when none is set (`auto`), when the provider says which. */
  default?: string;
}

/** Why there is no list. */
export type NoModelsCode =
  /** The provider has no way to list models. Asking again will not help. */
  | "unsupported"
  /** Nobody is signed in and no key is set, so what the account can use is not known. */
  | "signed-out"
  /** The provider answered with no models. */
  | "empty"
  /** The server the config names does not answer. */
  | "unreachable"
  /** Anything else: a program that is not installed, a refused key, no answer in time. */
  | "failed";

/** Thrown by a {@link ListModels} that has no list to give. The message is for a person and says what to do. */
export class NoModelsError extends Error {
  constructor(readonly code: NoModelsCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NoModelsError";
  }
}

/** Asks the provider. `signal` is aborted when the time is up: stop what was started. */
export type ListModels = (signal: AbortSignal) => Promise<ModelCatalog>;

/** What `models --json` prints: one line on stdout, also when there is no list. */
export type ModelsReport = { schema: 1; agent: string; version: string } & (
  | ({ ok: true } & ModelCatalog)
  | { ok: false; code: NoModelsCode; message: string }
);

export interface ModelsCommandOptions {
  /** The wrapper's name and version, for the report. */
  agent: string;
  version: string;
  list: ListModels;
  /** Print a {@link ModelsReport}. @default whether `--json` is on the command line */
  json?: boolean;
  /** How long the provider may take. @default 30000 */
  timeoutMs?: number;
  /** Where the output goes (tests). */
  out?: (text: string) => Promise<void>;
  err?: (text: string) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** `true` when the command line is `a2a-<name> models ...`. */
export function isModelsCommand(argv: readonly string[] = process.argv): boolean {
  return argv[2] === "models";
}

/**
 * The catalog as every wrapper reports it: no model twice, no blank name, and not the names that mean "let the provider
 * choose" (`auto`, `default`): those work with every wrapper and are not a model.
 */
function tidy(catalog: ModelCatalog): ModelCatalog {
  const seen = new Set<string>();
  const models = catalog.models.filter(({ id }) => {
    if (isAutoModel(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return { models, ...(isAutoModel(catalog.default) ? {} : { default: catalog.default }) };
}

/** Ask the provider, within the time limit. Never throws: what went wrong is part of the report. */
export async function reportModels(options: Omit<ModelsCommandOptions, "json" | "out" | "err">): Promise<ModelsReport> {
  const head = { schema: 1, agent: options.agent, version: options.version } as const;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new NoModelsError("failed", `There was no answer within ${Math.round(timeoutMs / 1000)} seconds.`));
        abort.abort();
      }, timeoutMs);
    });
    const catalog = tidy(await Promise.race([options.list(abort.signal), late]));
    if (catalog.models.length === 0) {
      throw new NoModelsError("empty", "The provider listed no models. Leave the model on \"auto\" and the provider chooses.");
    }
    return { ...head, ok: true, ...catalog };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ...head, ok: false, code: e instanceof NoModelsError ? e.code : "failed", message };
  } finally {
    clearTimeout(timer);
  }
}

/** The report for a person: one model a line, what else there is to know after it. */
export function formatModels(catalog: ModelCatalog): string {
  const width = Math.max(...catalog.models.map((m) => m.id.length));
  const lines = catalog.models.map((m) => {
    const about = [
      m.name && m.name !== m.id ? m.name : undefined,
      m.resolvesTo && m.resolvesTo !== m.id ? `now ${m.resolvesTo}` : undefined,
    ].filter(Boolean).join(", ");
    return about ? `${m.id.padEnd(width)}  ${about}` : m.id;
  });
  lines.push("", catalog.default ? `With no model set ("auto"): ${catalog.default}` : "With no model set (\"auto\") the provider chooses.");
  return lines.join("\n");
}

/** Resolves when the text has left the process, so that an exit right after it cuts nothing off. */
const writeTo = (stream: NodeJS.WriteStream) => (text: string): Promise<void> =>
  new Promise((resolve) => { stream.write(text, () => resolve()); });

/**
 * Run the command and return the exit code: 0 with a list, 1 without.
 *
 * stdout has the report and nothing else. The wrappers log to stdout, so for as long as the provider is asked, what is logged
 * goes to stderr.
 */
export async function runModelsCommand(options: ModelsCommandOptions): Promise<0 | 1> {
  const out = options.out ?? writeTo(process.stdout);
  const err = options.err ?? writeTo(process.stderr);
  const json = options.json ?? process.argv.includes("--json");

  const { log, info, debug } = console;
  console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
  let report: ModelsReport;
  try {
    report = await reportModels(options);
  } finally {
    Object.assign(console, { log, info, debug });
  }

  if (json) await out(`${JSON.stringify(report)}\n`);
  else if (report.ok) await out(`${formatModels(report)}\n`);
  else await err(`${report.message}\n`);
  return report.ok ? 0 : 1;
}
