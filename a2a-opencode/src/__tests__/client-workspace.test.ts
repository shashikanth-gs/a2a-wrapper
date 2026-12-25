/**
 * What the two OpenCode clients do for the `workspace` block: list a folder's skills, make a 1.x server read them again, and keep
 * instructions with a 2.x session. The SDKs are replaced by recorders, so no server is needed.
 */

import { describe, expect, it, vi } from "vitest";
import { isSessionNotFound } from "../opencode/backend.js";
import { OpenCodeClientWrapper } from "../opencode/client.js";
import { OpenCodeClientV2 } from "../opencode/client-v2.js";

const v1 = (sdk: Record<string, any>) => Object.assign(new OpenCodeClientWrapper({ baseUrl: "http://127.0.0.1:1", defaultDirectory: "/ws" }) as any, { sdk }) as OpenCodeClientWrapper;
const v2 = (sdk: Record<string, any>) => Object.assign(new OpenCodeClientV2({ baseUrl: "http://127.0.0.1:1", defaultDirectory: "/ws" }) as any, { sdk }) as OpenCodeClientV2;
const response = { status: 200 };

describe("1.x", () => {
  it("lists the skills of the folder, within a time limit", async () => {
    const skills = vi.fn(async (_input: unknown, _options: unknown) => ({ data: [{ name: "a", location: "/ws/.agents/skills/a/SKILL.md", description: "d", content: "x" }], response }));
    expect(await v1({ app: { skills } }).skillList()).toEqual({ skills: [{ name: "a", path: "/ws/.agents/skills/a/SKILL.md", description: "d", content: "x" }], complete: true });
    expect(skills).toHaveBeenCalledWith({ directory: "/ws" }, { signal: expect.any(AbortSignal) });
  });

  it("a server without the route answers with a web page, which is not a list", async () => {
    await expect(v1({ app: { skills: async () => ({ data: "<!doctype html>", response }) } }).skillList()).rejects.toThrow(/does not list its skills/);
  });

  it("reads the folder again by disposing it, but not under sessions at work", async () => {
    const dispose = vi.fn(async () => ({ data: true, response }));
    const status = vi.fn(async () => ({ data: { ses_1: { type: "busy" } } as Record<string, unknown>, response }));
    const client = v1({ session: { status }, instance: { dispose } });
    await expect(client.skillReload()).rejects.toThrow(/restart the OpenCode server/);
    expect(dispose).not.toHaveBeenCalled();
    status.mockResolvedValue({ data: { ses_1: { type: "idle" } }, response });
    await client.skillReload();
    expect(dispose).toHaveBeenCalledWith({ directory: "/ws" }, { signal: expect.any(AbortSignal) });
  });
});

describe("2.x", () => {
  const session = (put: (input: unknown) => Promise<unknown>) => v2({ experimental: { session: { instructions: { entry: { put } } } } });
  const clientError = (reason: string, cause?: unknown) => Object.assign(new Error(reason), { name: "ClientError", reason, cause });

  it("lists the skills by id (the folder's name), which is what the model loads them by", async () => {
    const list = vi.fn(async (_input: unknown, _options: unknown) => ({ data: [{ id: "a", name: "A label", path: "C:\\ws\\a\\SKILL.md", content: "x" }] }));
    const plugin = { list: vi.fn(async () => ({ data: [{ id: "opencode.config.skill" }] })) };
    expect(await v2({ skill: { list }, plugin }).skillList("C:\\ws")).toEqual({ skills: [{ name: "a", path: "C:\\ws\\a\\SKILL.md" }], complete: true });
    expect(plugin.list.mock.invocationCallOrder[0]).toBeLessThan(list.mock.invocationCallOrder[0]!);
    expect(list).toHaveBeenCalledWith({ location: { directory: "C:\\ws" } }, { signal: expect.any(AbortSignal) });
  });

  it("the list is not complete while the server has no plugins, its own included", async () => {
    const none = { list: async () => ({ data: [] }) };
    expect(await v2({ skill: none, plugin: none }).skillList()).toEqual({ skills: [], complete: false });
  });

  it("a folder the server does not have has no skills; any other failure is one", async () => {
    const failing = (e: unknown) => v2({ skill: { list: async () => Promise.reject(e) }, plugin: { list: async () => Promise.reject(e) } });
    expect(await failing(Object.assign(new Error("Location not found"), { _tag: "LocationNotFoundError" })).skillList()).toEqual({ skills: [], complete: false });
    await expect(failing(clientError("Transport")).skillList()).rejects.toThrow(/Transport/);
  });

  it("keeps instructions with a session", async () => {
    const put = vi.fn(async () => undefined);
    expect(await session(put).sessionInstructions("ses_1", "text")).toBe(true);
    expect(put).toHaveBeenCalledWith({ sessionID: "ses_1", key: "a2a-workspace", value: "text" });
  });

  it("tells a server without that endpoint from a failure", async () => {
    const answer = (e: unknown) => session(async () => Promise.reject(e)).sessionInstructions("ses_1", "text");
    expect(await answer(clientError("UnsupportedContentType"))).toBe(false); // what 2.3.2 answers for an unknown route: 404 without a body
    expect(await answer(clientError("UnexpectedStatus", { status: 405 }))).toBe(false);
    await expect(answer(clientError("UnexpectedStatus", { status: 500 }))).rejects.toThrow();
    await expect(answer(clientError("Transport"))).rejects.toThrow();
    const gone = await answer(Object.assign(new Error("Session not found"), { _tag: "SessionNotFoundError" })).catch((e: unknown) => e);
    expect(isSessionNotFound(gone)).toBe(true);
  });
});
