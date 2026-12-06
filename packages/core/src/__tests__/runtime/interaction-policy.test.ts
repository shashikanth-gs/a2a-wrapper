import { describe, expect, it, vi } from "vitest";
import {
  ALLOW_ALL_WARNING,
  allowAllAnswer,
  assertNoAllowAllConflict,
  isAllowAll,
  isApprovingRule,
  nonApprovingRuleConflicts,
  logAllowAll,
  matchAutoAnswer,
  normalizeMcpName,
  parseInteractionMode,
  resolveInteractionPolicy,
} from "../../runtime/interaction-policy.js";
import { ACTION_RISK } from "../../model/interaction.js";

const perm = (kinds: string[]) =>
  ({ kind: "permission", id: "i", title: "t", options: kinds.map((k, n) => ({ id: `o${n}`, label: k, kind: k })) }) as any;

describe("interactions.mode allow-all (policy)", () => {
  it("is a valid mode, the default stays auto", () => {
    expect(resolveInteractionPolicy({ mode: "allow-all" }).mode).toBe("allow-all");
    expect(resolveInteractionPolicy().mode).toBe("auto");
    expect(() => resolveInteractionPolicy({ mode: "yolo" as any })).toThrow(/allow-all/);
  });

  it("parseInteractionMode: flag/env values", () => {
    expect(parseInteractionMode(undefined)).toBeUndefined();
    expect(parseInteractionMode("")).toBeUndefined();
    expect(parseInteractionMode("allow-all")).toBe("allow-all");
    expect(parseInteractionMode("ask")).toBe("ask");
    expect(() => parseInteractionMode("nope", "--interactions")).toThrow(/--interactions must be one of "auto", "ask", "allow-all"/);
  });

  it("allowAllAnswer: allow_once, else allow_always, never for a question or a permission without approving option", () => {
    expect(allowAllAnswer(perm(["reject_once", "allow_once", "allow_always"]))).toMatchObject({ outcome: "selected", optionId: "o1", by: { id: "policy" } });
    expect(allowAllAnswer(perm(["reject_once", "allow_always"]))).toMatchObject({ optionId: "o1" });
    expect(allowAllAnswer(perm(["reject_once", "reject_always"]))).toBeUndefined();
    expect(allowAllAnswer({ kind: "question", id: "q", title: "t", questions: [] } as any)).toBeUndefined();
  });

  it("assertNoAllowAllConflict names every conflicting setting and value", () => {
    expect(() => assertNoAllowAllConflict([])).not.toThrow();
    expect(() =>
      assertNoAllowAllConflict([
        { setting: "a.b", value: "plan", expected: "bypassPermissions" },
        { setting: "a.c", value: false, expected: "true" },
      ]),
    ).toThrow(/interactions\.mode "allow-all".*\n.*a\.b is "plan", allow-all needs bypassPermissions\n.*a\.c is false/);
  });

  it("logAllowAll: a loud warning and the effective access", () => {
    const log = { info: vi.fn(), warn: vi.fn() };
    logAllowAll(log, "x=y");
    expect(log.warn).toHaveBeenCalledWith(ALLOW_ALL_WARNING);
    expect(ALLOW_ALL_WARNING).toMatch(/container or VM/);
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("x=y"));
  });
});

describe("allow-all helpers", () => {
  it("isAllowAll reads interactions.mode", () => {
    expect(isAllowAll({ interactions: { mode: "allow-all" } })).toBe(true);
    expect(isAllowAll({ interactions: { mode: "ask" } })).toBe(false);
    expect(isAllowAll({})).toBe(false);
  });

  it("isApprovingRule: only an explicit approval counts", () => {
    const rule = (answer: any) => ({ match: {}, answer });
    expect(isApprovingRule(rule({ kind: "allow_once" }))).toBe(true);
    expect(isApprovingRule(rule({ kind: "allow_always" }))).toBe(true);
    expect(isApprovingRule(rule({ optionId: "approved" }))).toBe(true);
    expect(isApprovingRule(rule({ decline: true }))).toBe(false);
    expect(isApprovingRule(rule({ kind: "reject_once" }))).toBe(false);
    expect(isApprovingRule(rule({ kind: "reject_always" }))).toBe(false);
    expect(isApprovingRule(rule({ kind: "whatever" }))).toBe(false);
    expect(isApprovingRule(rule({ optionId: "deny" }))).toBe(false);
    expect(isApprovingRule(rule({ optionId: "denied-allow" }))).toBe(false);
    expect(isApprovingRule(rule({ optionId: "o1" }))).toBe(false);
  });

  it("nonApprovingRuleConflicts names each refused rule and the alternative", () => {
    const c = nonApprovingRuleConflicts(
      [{ match: {}, answer: { kind: "allow_once" } }, { match: {}, answer: { kind: "reject_once" } }, { match: {}, answer: { decline: true } }],
      "x.disallowedTools",
    );
    expect(c.map((x) => x.setting)).toEqual(["interactions.autoAnswer[1]", "interactions.autoAnswer[2]"]);
    expect(c[0]!.expected).toMatch(/x\.disallowedTools/);
    expect(nonApprovingRuleConflicts(undefined, "x")).toEqual([]);
  });
});

describe("autoAnswer match on the MCP subject (mcpServer / mcpTool)", () => {
  const ask = (subject: Record<string, unknown>) =>
    ({
      kind: "permission",
      id: "i",
      title: "t",
      subject,
      options: [
        { id: "allow", label: "Allow", kind: "allow_once" },
        { id: "reject", label: "Deny", kind: "reject_once" },
      ],
    }) as any;
  const policy = (match: Record<string, unknown>) =>
    resolveInteractionPolicy({ mode: "auto", autoAnswer: [{ match: match as any, answer: { decline: true } }] });

  it("one rule matches the same server whatever the provider-native tool name", () => {
    const p = policy({ action: "mcp", mcpServer: "vault" });
    for (const tool of ["vault/get_secret", "mcp__vault__get_secret", "vault_get_secret"]) {
      expect(matchAutoAnswer(p, ask({ tool, action: "mcp", mcpServer: "vault", mcpTool: "get_secret" }))).toMatchObject({ outcome: "selected", optionId: "reject" });
    }
  });

  it("does not match another server, nor a subject without an MCP server", () => {
    const p = policy({ mcpServer: "vault" });
    expect(matchAutoAnswer(p, ask({ action: "mcp", mcpServer: "docs", mcpTool: "x" }))).toBeUndefined();
    expect(matchAutoAnswer(p, ask({ action: "execute", tool: "vault" }))).toBeUndefined();
  });

  it("mcpTool and lists work, and combine with mcpServer", () => {
    const p = policy({ mcpServer: ["vault", "kms"], mcpTool: "get_secret" });
    expect(matchAutoAnswer(p, ask({ mcpServer: "kms", mcpTool: "get_secret" }))).toBeDefined();
    expect(matchAutoAnswer(p, ask({ mcpServer: "kms", mcpTool: "list" }))).toBeUndefined();
    expect(matchAutoAnswer(p, ask({ mcpServer: "docs", mcpTool: "get_secret" }))).toBeUndefined();
  });
});

describe("ACTION_RISK", () => {
  it("is the one risk label per action", () => {
    expect(ACTION_RISK).toEqual({ read: "low", fetch: "medium", mcp: "medium", execute: "high", edit: "high", subagent: "high", schedule: "high" });
  });
});

describe("autoAnswer match validation and name normalisation", () => {
  const rule = (match: unknown) => ({ match: match as never, answer: { decline: true as const } });
  it("refuses an unknown match key, naming the rule (a typo would match everything)", () => {
    expect(() => resolveInteractionPolicy({ autoAnswer: [rule({}), rule({ mcpserver: "vault" })] })).toThrow(/autoAnswer\[1\]\.match has an unknown key "mcpserver"/);
  });
  it("refuses a value that is not a string or an array of strings", () => {
    for (const v of [1, true, null, {}, [1], ["a", 2]])
      expect(() => resolveInteractionPolicy({ autoAnswer: [rule({ tool: v })] }), JSON.stringify(v)).toThrow(/autoAnswer\[0\]\.match\.tool must be a string or an array of strings/);
    expect(() => resolveInteractionPolicy({ autoAnswer: [rule([])] })).toThrow(/match/);
    expect(resolveInteractionPolicy({ autoAnswer: [rule({ tool: ["a"], risk: "low", mcpServer: undefined })] }).autoAnswer).toHaveLength(1);
  });
  it("matchAutoAnswer never throws on a bad value, it just does not match", () => {
    const p = { mode: "auto", onTimeout: "fail", autoAnswer: [rule({ tool: { includes: 1 } }), rule({ mcpServer: 5 }), rule(null)] } as never;
    const i = { kind: "permission", id: "i", title: "t", subject: { tool: "x", mcpServer: "v" }, options: [{ id: "r", label: "r", kind: "reject_once" }] } as never;
    expect(() => matchAutoAnswer(p, i)).not.toThrow();
  });
  it("mcpServer and mcpTool compare after normalising both sides, so my.vault matches my_vault", () => {
    expect(normalizeMcpName("my.vault tool")).toBe("my_vault_tool");
    const p = resolveInteractionPolicy({ autoAnswer: [rule({ mcpServer: "my.vault", mcpTool: ["get secret"] })] });
    const ask = (s: Record<string, unknown>) => ({ kind: "permission", id: "i", title: "t", subject: s, options: [{ id: "r", label: "r", kind: "reject_once" }] }) as never;
    expect(matchAutoAnswer(p, ask({ action: "mcp", mcpServer: "my_vault", mcpTool: "get_secret" }))).toBeDefined();
    expect(matchAutoAnswer(p, ask({ action: "mcp", mcpServer: "my.vault", mcpTool: "get secret" }))).toBeDefined();
    expect(matchAutoAnswer(p, ask({ action: "mcp", mcpServer: "myXvault", mcpTool: "get_secret" }))).toBeUndefined();
  });
});
