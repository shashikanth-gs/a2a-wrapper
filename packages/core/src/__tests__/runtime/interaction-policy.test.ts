import { describe, expect, it, vi } from "vitest";
import {
  ALLOW_ALL_WARNING,
  allowAllAnswer,
  assertNoAllowAllConflict,
  isAllowAll,
  isApprovingRule,
  nonApprovingRuleConflicts,
  logAllowAll,
  parseInteractionMode,
  resolveInteractionPolicy,
} from "../../runtime/interaction-policy.js";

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
