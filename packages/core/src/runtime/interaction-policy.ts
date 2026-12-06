/**
 * @module runtime/interaction-policy
 *
 * Whether a person is asked, and for how long. "Auto-answer" means an interaction is
 * answered by policy instead of by a person. Today every wrapper does this silently
 * (Copilot approves everything, OpenCode replies `always`); core makes it explicit and keeps
 * today's behaviour as the default, so nothing changes until an operator opts in.
 *
 * - `mode: "auto"` (default): core asks nobody. A provider that still calls `run.ask` gets
 *   `{outcome: "unavailable"}` (a denial, D5) and nothing is published or stored. Providers keep
 *   their native permission configuration.
 * - `mode: "allow-all"` ("no permissions, accept everything, nobody is ever asked"): core never presents an
 *   interaction. `autoAnswer` rules are tried first, in order (an explicit `decline` rule is the fine-grained control on top
 *   of allow-all); a permission or confirm interaction no rule answers is answered `allow_once` by core; anything else
 *   (a question, a form, a sign-in) is `unavailable` / `policy-allow-all` because there is nobody to answer it. Each wrapper
 *   translates the mode into whatever its backend needs (no permission prompts at all, where the backend allows it).
 * - `mode: "ask"`: an unmatched interaction goes to the A2A client (`input-required`, or
 *   `auth-required` for an auth interaction) and parks the run. `autoAnswer` rules are tried first,
 *   in order; the first match answers without a person.
 *
 * Expiry (ask mode): an unanswered interaction expires after `timeoutMs` (default 10 minutes;
 * 30 for `auth`, where a person signs in on another device). It then resolves `expired`
 * and, per `onTimeout`, the task fails (`"fail"`, default) or the provider just sees the
 * denial and goes on (`"deny"`).
 *
 * `by` of a policy answer is {@link POLICY_CALLER}. `authorize()` (the choke point of
 * decision 3) is for people replying; the policy is the operator's own configuration.
 *
 * @see docs/design/core-data-model.md section 3.9
 */

import {
  type CoreCaller,
  type CoreInteraction,
  type CoreInteractionResult,
  type InteractionOption,
} from "../model/index.js";

/** Who a policy answer is recorded as. */
export const POLICY_CALLER: Readonly<CoreCaller> = Object.freeze({ id: "policy", kind: "service" });

/** Default expiry of permission, confirm, question and form interactions. */
export const DEFAULT_INTERACTION_TIMEOUT_MS = 10 * 60_000;
/** Default expiry of an auth interaction. */
export const DEFAULT_AUTH_TIMEOUT_MS = 30 * 60_000;
/** The longest a timer is armed for (setTimeout overflows at 2^31 - 1 ms). */
export const MAX_TIMER_MS = 2 ** 31 - 1;

/** What an auto-answer rule matches. Every field given must match; an empty match matches everything. */
export interface AutoAnswerMatch {
  kind?: string | readonly string[];
  /** `subject.risk` */
  risk?: string | readonly string[];
  /** `subject.tool` */
  tool?: string | readonly string[];
  /** `subject.action` */
  action?: string | readonly string[];
  /** `subject.mcpServer`: the configured MCP server name, the same on every provider (`tool` is provider-native). */
  mcpServer?: string | readonly string[];
  /** `subject.mcpTool`: the tool's own name on its MCP server, the same on every provider. */
  mcpTool?: string | readonly string[];
}

/** What a matching rule answers: the first option of this `kind`, or the option with this id, or a decline. */
export type AutoAnswer =
  | { kind: string; optionId?: undefined; decline?: undefined }
  | { optionId: string; kind?: undefined; decline?: undefined }
  | { decline: true; kind?: undefined; optionId?: undefined };

export interface AutoAnswerRule {
  match: AutoAnswerMatch;
  answer: AutoAnswer;
}

/** The values of `interactions.mode`. */
export const INTERACTION_MODES = Object.freeze(["auto", "ask", "allow-all"] as const);
export type InteractionMode = (typeof INTERACTION_MODES)[number];

/**
 * Parse an `interactions.mode` given as a flag (`--interactions`) or an environment variable (`INTERACTIONS_MODE`).
 * Returns `undefined` for an unset or empty value; throws `TypeError` naming the accepted values for anything else.
 */
export function parseInteractionMode(value: string | undefined, source = "interactions.mode"): InteractionMode | undefined {
  if (value === undefined || value === "") return undefined;
  if ((INTERACTION_MODES as readonly string[]).includes(value)) return value as InteractionMode;
  throw new TypeError(`${source} must be one of ${INTERACTION_MODES.map((m) => `"${m}"`).join(", ")}, got "${value}"`);
}

/** Whether a config's `interactions.mode` is `allow-all`. The one place this is decided; every wrapper uses it. */
export const isAllowAll = (config: { interactions?: { mode?: string } | undefined }): boolean => config.interactions?.mode === "allow-all";

const DENY_LIKE = /reject|den(y|ied)|declin|cancel|abort|refus|block|forbid|^no$|^n$/i;
const APPROVE_LIKE = /allow|approv|accept|grant|^yes$|^y$|^ok$/i;

/**
 * Whether an auto-answer rule clearly approves: `answer.kind` of an `allow_*` option kind, or an `answer.optionId` that reads as
 * an approval and not as a denial. A decline, a `reject_*` kind, a deny-like option id and anything unrecognisable are not approvals.
 */
export function isApprovingRule(rule: AutoAnswerRule): boolean {
  const a = rule.answer as { kind?: string; optionId?: string; decline?: boolean };
  if (a.decline) return false;
  if (typeof a.kind === "string") return a.kind.startsWith("allow_");
  if (typeof a.optionId === "string") return !DENY_LIKE.test(a.optionId) && APPROVE_LIKE.test(a.optionId);
  return false;
}

/**
 * For a backend that cannot ask under `allow-all` (so a rule can only ever say "yes"): one {@link AllowAllConflict} per
 * `autoAnswer` rule that is not an explicit approval. A rule that cannot be honoured is refused, never silently ignored.
 * `hint` says what to use instead (for example `claude.disallowedTools`).
 */
export function nonApprovingRuleConflicts(
  rules: readonly AutoAnswerRule[] | undefined,
  hint: string,
): AllowAllConflict[] {
  const out: AllowAllConflict[] = [];
  (rules ?? []).forEach((r, i) => {
    if (isApprovingRule(r)) return;
    out.push({
      setting: `interactions.autoAnswer[${i}]`,
      value: r.answer,
      expected: `an explicit approval (kind "allow_once"/"allow_always" or an approving optionId): this backend never asks under allow-all, so a rule cannot deny; use ${hint}`,
    });
  });
  return out;
}

export interface InteractionPolicy {
  mode: InteractionMode;
  /** Expiry of every kind but `auth`. Default 10 minutes. */
  timeoutMs?: number;
  /** Expiry of `auth`. Default 30 minutes. */
  authTimeoutMs?: number;
  /** What an expiry does to the task. Default `"fail"`. */
  onTimeout: "fail" | "deny";
  /** Tried first in every mode, first match wins (in `allow-all` an explicit decline rule is the fine-grained control). Only option-based interactions (permission, confirm) can be auto-answered. */
  autoAnswer: readonly AutoAnswerRule[];
}

export const DEFAULT_INTERACTION_POLICY: Readonly<InteractionPolicy> = Object.freeze({
  mode: "auto",
  onTimeout: "fail",
  autoAnswer: Object.freeze([]) as readonly AutoAnswerRule[],
});

/** Fill the defaults and validate. Throws `TypeError` on a malformed policy (a typo must not silently become "ask nobody"). */
export function resolveInteractionPolicy(input: Partial<InteractionPolicy> = {}): InteractionPolicy {
  const p: InteractionPolicy = { ...DEFAULT_INTERACTION_POLICY, ...input } as InteractionPolicy;
  if (!(INTERACTION_MODES as readonly unknown[]).includes(p.mode))
    throw new TypeError(`interactions.mode must be "auto", "ask" or "allow-all", got ${String(p.mode)}`);
  if (p.onTimeout !== "fail" && p.onTimeout !== "deny")
    throw new TypeError(`interactions.onTimeout must be "fail" or "deny", got ${String(p.onTimeout)}`);
  for (const [name, v] of [["timeoutMs", p.timeoutMs], ["authTimeoutMs", p.authTimeoutMs]] as const) {
    if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v <= 0))
      throw new TypeError(`interactions.${name} must be a positive number`);
  }
  if (!Array.isArray(p.autoAnswer)) throw new TypeError("interactions.autoAnswer must be an array");
  for (const r of p.autoAnswer) {
    const a = r?.answer as Partial<Record<"kind" | "optionId" | "decline", unknown>> | undefined;
    const set = a ? ["kind", "optionId", "decline"].filter((k) => a[k as "kind"] !== undefined).length : 0;
    if (!r || typeof r.match !== "object" || r.match === null || Array.isArray(r.match) || set !== 1)
      throw new TypeError("every autoAnswer rule needs a `match` object and exactly one of answer.kind, answer.optionId, answer.decline");
  }
  // A typo in a match key (`mcpserver`) would be an empty match, which matches everything: refuse it, naming the rule.
  p.autoAnswer.forEach((r, n) => {
    for (const [k, v] of Object.entries(r.match as Record<string, unknown>)) {
      if (!(MATCH_KEYS as readonly string[]).includes(k))
        throw new TypeError(`interactions.autoAnswer[${n}].match has an unknown key "${k}" (known: ${MATCH_KEYS.join(", ")})`);
      if (v === undefined) continue;
      if (!(typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"))))
        throw new TypeError(`interactions.autoAnswer[${n}].match.${k} must be a string or an array of strings`);
    }
  });
  return p;
}

/** Expiry of an interaction kind, in ms. */
export function timeoutFor(policy: InteractionPolicy, kind: string): number {
  return kind === "auth"
    ? (policy.authTimeoutMs ?? policy.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS)
    : (policy.timeoutMs ?? DEFAULT_INTERACTION_TIMEOUT_MS);
}

/**
 * A name as the providers write it into a tool name: every character outside `[A-Za-z0-9_-]` becomes `_` (Claude and OpenCode
 * do this to a server's name, `my.vault` becoming `my_vault`). `mcpServer` and `mcpTool` of a rule and of a subject are compared
 * after this, on both sides, so a rule written with the configured name matches whichever way a provider spells it.
 */
export const normalizeMcpName = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, "_");

const oneOf = (want: unknown, got: string | undefined, norm: (s: string) => string = (s) => s): boolean => {
  if (want === undefined) return true;
  if (typeof got !== "string") return false;
  if (typeof want === "string") return norm(want) === norm(got);
  return Array.isArray(want) && want.some((w) => typeof w === "string" && norm(w) === norm(got));
};

/** The keys of an auto-answer `match`. */
const MATCH_KEYS = ["kind", "risk", "tool", "action", "mcpServer", "mcpTool"] as const;

/**
 * The policy's answer to `interaction`, or `undefined` when no rule answers it (it then goes to
 * a person). Never approves by guesswork: a rule that asks for a kind the interaction does not
 * offer does not match, and an unknown option kind is only selected when the rule names exactly
 * that kind.
 */
export function matchAutoAnswer(policy: InteractionPolicy, interaction: CoreInteraction): CoreInteractionResult | undefined {
  const i = interaction as { kind: string; options?: readonly InteractionOption[]; subject?: { risk?: string; tool?: string; action?: string; mcpServer?: string; mcpTool?: string } };
  for (const rule of policy.autoAnswer) {
    const m = (rule.match ?? {}) as AutoAnswerMatch;
    if (!oneOf(m.kind, i.kind) || !oneOf(m.risk, i.subject?.risk) || !oneOf(m.tool, i.subject?.tool) || !oneOf(m.action, i.subject?.action) ||
      !oneOf(m.mcpServer, i.subject?.mcpServer, normalizeMcpName) || !oneOf(m.mcpTool, i.subject?.mcpTool, normalizeMcpName)) continue;
    if (rule.answer.decline) {
      if (i.kind === "permission" || i.kind === "confirm") {
        const reject = i.options?.find((o) => o.kind === "reject_once" && !o.interrupts) ?? i.options?.find((o) => o.kind === "reject_once");
        if (reject) return { outcome: "selected", optionId: reject.id, by: { ...POLICY_CALLER } };
      }
      return { outcome: "declined", by: { ...POLICY_CALLER } };
    }
    if (!i.options?.length) continue;
    const option =
      rule.answer.optionId !== undefined
        ? i.options.find((o) => o.id === rule.answer.optionId)
        : i.options.find((o) => o.kind === rule.answer.kind);
    if (!option) continue;
    return { outcome: "selected", optionId: option.id, by: { ...POLICY_CALLER } };
  }
  return undefined;
}

/**
 * The answer of `allow-all` to an interaction no rule answered: `allow_once` of a permission or confirm interaction (the
 * first approving option when `allow_once` is not offered). `undefined` for a question, a form, a sign-in, or an interaction
 * without an approving option: nobody can answer those, so the run sees `unavailable`.
 */
export function allowAllAnswer(interaction: CoreInteraction): CoreInteractionResult | undefined {
  const i = interaction as { kind: string; options?: readonly InteractionOption[] };
  if (i.kind !== "permission" && i.kind !== "confirm") return undefined;
  const option = i.options?.find((o) => o.kind === "allow_once") ?? i.options?.find((o) => o.kind === "allow_always");
  return option ? { outcome: "selected", optionId: option.id, by: { ...POLICY_CALLER } } : undefined;
}

/** The loud start-up warning of `interactions.mode: "allow-all"`. */
export const ALLOW_ALL_WARNING =
  'interactions.mode is "allow-all": NO permission is asked, everything the agent tries is accepted (shell commands, file writes, ' +
  "network, MCP tools). Use it only inside a container or VM you can throw away; never on a machine with data or credentials you care about.";

/** The part of a wrapper's logger these helpers need. */
export interface AllowAllLog {
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
}

/**
 * Start-up log of a wrapper: the effective access it translated `allow-all` into, and the loud warning. Call only when the
 * mode is `allow-all`. `effective` is provider-specific text (for example `sandboxMode=danger-full-access, approvalPolicy=never`).
 */
export function logAllowAll(log: AllowAllLog, effective: string): void {
  log.warn(ALLOW_ALL_WARNING);
  log.info(`allow-all: effective access: ${effective}`);
}

/** One explicit provider setting that cannot be combined with `interactions.mode: "allow-all"`. */
export interface AllowAllConflict {
  /** The setting, for example `claude.permissionMode`. */
  setting: string;
  /** The value the operator gave it. */
  value: unknown;
  /** What allow-all needs instead, for example `bypassPermissions (or unset)`. */
  expected: string;
}

/**
 * Refuse a configuration that sets a provider option contradicting `interactions.mode: "allow-all"`: throws an `Error` naming
 * both settings and each conflicting value. Never picks one silently. Does nothing for an empty list.
 */
export function assertNoAllowAllConflict(conflicts: readonly AllowAllConflict[]): void {
  if (conflicts.length === 0) return;
  const lines = conflicts.map((c) => `  - ${c.setting} is ${JSON.stringify(c.value)}, allow-all needs ${c.expected}`);
  throw new Error(
    `interactions.mode "allow-all" contradicts explicit provider settings:\n${lines.join("\n")}\n` +
      'Remove those settings (allow-all sets them), or use another interactions.mode.',
  );
}
