/**
 * The request/response channel with a REAL bridge subprocess (fake SDK): which calls are held, what the configured policies
 * still decide, and that nothing stays waiting after a cancel.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createProviderTestServer, stateName, summarizeTask } from "@a2a-wrapper/core";
import { BridgeClient } from "../antigravity/bridge-client.js";
import { AntigravityProvider } from "../antigravity/provider.js";
import { registryOptionsOf } from "../server/index.js";
import type { AntigravityPolicyConfig, InteractionsConfig } from "../config/types.js";
import { until, useWorkspace } from "./helpers/harness.js";

const python = ["python3", "python"].find(
  (cmd) => spawnSync(cmd, ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"]).status === 0,
);

describe.skipIf(!python)("interactions through the real bridge, fake SDK", { timeout: 30_000 }, () => {
  const ctx = useWorkspace();
  const saved = { ...process.env };
  const providers: AntigravityProvider[] = [];
  let dir = "";
  let log = "";

  beforeAll(() => {
    process.env["PYTHONPATH"] = fileURLToPath(new URL("./helpers/fake-sdk", import.meta.url));
    process.env["A2A_ANTIGRAVITY_EXPLICIT_PYTHON"] = "1";
    process.env["PYTHONDONTWRITEBYTECODE"] = "1";
  });
  afterAll(() => {
    process.env = saved;
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "a2a-ag-ask-"));
    log = join(dir, "sdk.log");
    process.env["FAKE_SDK_LOG"] = log;
    ctx.config.antigravity.pythonPath = python!;
  });
  afterEach(async () => {
    await Promise.all(providers.splice(0).map((p) => p.shutdown()));
    rmSync(dir, { recursive: true, force: true });
  });

  const sdkLog = (): string[] => {
    try {
      return readFileSync(log, "utf-8").split(/\r?\n/).filter(Boolean);
    } catch {
      return [];
    }
  };
  const acted = () => sdkLog().filter((l) => /^(ran|blocked) /.test(l)).sort();

  function serve(interactions?: InteractionsConfig, policies?: AntigravityPolicyConfig) {
    if (interactions) ctx.config.interactions = interactions;
    if (policies) ctx.config.antigravity.policies = policies;
    const provider = new AntigravityProvider(ctx.config);
    providers.push(provider);
    return createProviderTestServer(provider, { registry: registryOptionsOf(ctx.config) });
  }
  /** The response without the fake SDK's trailing echo. */
  const reply = (task: unknown) => summarizeTask(task as never).artifacts.find((a) => a.name === "response")?.text?.replace(/turn [0-9]+: .*$/s, "");
  const response = async (server: ReturnType<typeof serve>, text: string) =>
    reply(await server.send({ text, contextId: "ctx" }));

  /** Rules answer everything: what was asked is what got `ran`, what a policy denied is `blocked`. */
  const allowAsked: InteractionsConfig = { autoAnswer: [{ match: {}, answer: { kind: "allow_once" } }] };
  const denyAsked: InteractionsConfig = { autoAnswer: [{ match: {}, answer: { decline: true } }] };

  it("default auto mode hands the SDK what it did before: run_command denied by its default, nothing asked", async () => {
    expect(await response(serve(), "tool run_command,create_file")).toBe("run_command=blocked;create_file=ran;");
  });

  it.each([undefined, { mode: "allowAll" } as const])("holds every acting tool, also under policies %o", async (policies) => {
    const text = await response(serve(denyAsked, policies), "tool run_command,create_file,invoke_subagent,generate_image,schedule");
    expect(text).not.toContain("=ran");
  });

  it("holds MCP tools, also one named like a read-only builtin", async () => {
    const server = serve(denyAsked);
    expect(await response(server, "tool view_file srv")).toBe("view_file=blocked;");
    expect(await response(server, "tool view_file")).toBe("view_file=ran;");
  });

  it("reads are asked about once they leave the workspace", async () => {
    expect(await response(serve(denyAsked), "tool view_file,list_directory,view_file^,find_file^")).toBe(
      "view_file=ran;list_directory=ran;view_file^=blocked;find_file^=blocked;",
    );
  });

  const inWs = () => join(ctx.config.antigravity.workspaces![0]!, "a");
  const outside = process.platform === "win32" ? "C:/Windows/win.ini" : "/etc/passwd";
  const uriPath = () => pathToFileURL(inWs()).pathname;

  it.each([
    ["a plain absolute path", () => ({ AbsolutePath: inWs() }), "ran"],
    ["a file URI", () => ({ AbsolutePath: pathToFileURL(inWs()).href }), "ran"],
    ["an upper-case localhost URI", () => ({ AbsolutePath: `FILE://localhost${uriPath()}` }), "ran"],
    ["a list inside", () => ({ SearchPaths: [inWs(), inWs()] }), "ran"],
    ["a single-slash URI outside", () => ({ AbsolutePath: `file:/${outside.replace(/^\//, "")}` }), "blocked"],
    ["an upper-case URI outside", () => ({ AbsolutePath: `FILE:///${outside.replace(/^\//, "")}` }), "blocked"],
    ["another host", () => ({ AbsolutePath: `file://evilhost${uriPath()}` }), "blocked"],
    ["another scheme", () => ({ AbsolutePath: `https://example.com${uriPath()}` }), "blocked"],
    ["a UNC path", () => ({ AbsolutePath: "//evilhost/share/a" }), "blocked"],
    ["a relative path", () => ({ AbsolutePath: "a" }), "blocked"],
    ["a list with one outside", () => ({ SearchPaths: [inWs(), outside] }), "blocked"],
    ["a second argument outside", () => ({ AbsolutePath: inWs(), DirectoryPath: outside }), "blocked"],
    ["a URI under another key", () => ({ AbsolutePath: inWs(), Other: ["file://evilhost/a"] }), "blocked"],
    ["no path", () => ({ Query: "x" }), "blocked"],
  ])("a read naming %s: %s", async (_name, args, outcome) => {
    ctx.config.antigravity.workspaces = [dir];
    process.env["FAKE_SDK_ARGS"] = JSON.stringify(args());
    try {
      expect(await response(serve(denyAsked), "tool view_file")).toBe(`view_file=${outcome};`);
    } finally {
      delete process.env["FAKE_SDK_ARGS"];
    }
  });

  it("with no configured workspace every read is asked about", async () => {
    delete ctx.config.antigravity.workspaces;
    delete ctx.config.antigravity.workingDirectory;
    process.env["FAKE_SDK_ARGS"] = JSON.stringify({ AbsolutePath: join(process.cwd(), "package.json") });
    try {
      expect(await response(serve(denyAsked), "tool view_file")).toBe("view_file=blocked;");
    } finally {
      delete process.env["FAKE_SDK_ARGS"];
    }
  });

  describe("the skills of the workspace block", () => {
    /** A tool call in a session that was given the skill in `<dir>/skills/demo`; what is asked about is denied. */
    async function call(tool: string, args: Record<string, unknown>, given = true): Promise<string> {
      ctx.config.interactions = denyAsked;
      process.env["FAKE_SDK_ARGS"] = JSON.stringify(args);
      const bridge = new BridgeClient(ctx.config);
      try {
        await bridge.openSession("s", given ? { settings: { antigravity: { skillsPaths: [skill()] }, skillRoots: [skill()] } } : {});
        let text = "";
        await bridge.run("s", "t", `tool ${tool}`, (e) => {
          if (e.kind === "text_delta") text += e.text;
          if (e.kind === "permission_request") return bridge.answer(e.taskId, e.askId, { approved: false });
        });
        return /=(ran|blocked);/.exec(text)![1];
      } finally {
        delete process.env["FAKE_SDK_ARGS"];
        await bridge.shutdown();
      }
    }
    const skill = () => join(dir, "skills", "demo");
    beforeEach(() => {
      for (const name of ["demo", "demo-other"]) {
        mkdirSync(join(dir, "skills", name), { recursive: true });
        writeFileSync(join(dir, "skills", name, "SKILL.md"), "x");
      }
    });

    it.each([
      ["view_file", "a file of the skill", () => ({ AbsolutePath: join(skill(), "SKILL.md") }), "ran"],
      ["view_file", "the same as a URI", () => ({ AbsolutePath: pathToFileURL(join(skill(), "SKILL.md")).href }), "ran"],
      ["list_directory", "the skill folder", () => ({ DirectoryPath: skill() }), "ran"],
      ["view_file", "a folder that only starts with the same name", () => ({ AbsolutePath: join(`${skill()}-other`, "SKILL.md") }), "blocked"],
      ["view_file", "a way out of the skill", () => ({ AbsolutePath: `${skill()}/../demo-other/SKILL.md` }), "blocked"],
      ["list_directory", "the folder above", () => ({ DirectoryPath: join(dir, "skills") }), "blocked"],
      ["create_file", "a write into the skill", () => ({ TargetFile: join(skill(), "new.md"), path: join(skill(), "new.md") }), "blocked"],
      ["run_command", "a script of the skill", () => ({ command_line: "x", path: skill() }), "blocked"],
      ["skill_lookup", "names", () => ({ operation: "OPERATION_LOOKUP_SKILLS", requested_skill_names: ["demo"] }), "ran"],
      ["skill_lookup", "no arguments", () => ({}), "ran"],
      ["skill_lookup", "a file of the skill", () => ({ requested: [join(skill(), "SKILL.md")] }), "ran"],
      ["skill_lookup", "a path outside in place of a name", () => ({ requested_skill_names: ["../../secret"] }), "blocked"],
      ["skill_lookup", "an absolute path outside", () => ({ file: outside }), "blocked"],
    ])("%s of %s: %s", async (tool, _name, args, outcome) => {
      expect(await call(tool, args())).toBe(outcome);
    });

    it("a link in the skill that leads out of it is asked about", async () => {
      symlinkSync(join(dir, "skills", "demo-other"), join(skill(), "link"), "junction");
      expect(await call("view_file", { AbsolutePath: join(skill(), "link", "SKILL.md") })).toBe("blocked");
    });

    it("without skills from the block both are asked about, as before", async () => {
      expect(await call("view_file", { AbsolutePath: join(skill(), "SKILL.md") }, false)).toBe("blocked");
      expect(await call("skill_lookup", { requested_skill_names: ["demo"] }, false)).toBe("blocked");
    });

    it("an MCP tool called skill_lookup is not the harness's", async () => {
      expect(await call("skill_lookup srv", { requested_skill_names: ["demo"] })).toBe("blocked");
    });
  });

  it("a request nobody answers is denied by the bridge's own backstop", { timeout: 30_000 }, async () => {
    ctx.config.interactions = { mode: "ask", timeoutMs: 100 };
    const bridge = new BridgeClient(ctx.config);
    try {
      await bridge.openSession("s");
      let text = "";
      await bridge.run("s", "t", "tool run_command", (e) => {
        if (e.kind === "text_delta") text += e.text;
      });
      expect(text).toContain("run_command=blocked;");
    } finally {
      await bridge.shutdown();
    }
  });

  it("a handler that throws does not leave later requests waiting", async () => {
    ctx.config.interactions = { mode: "ask" };
    const bridge = new BridgeClient(ctx.config);
    try {
      await bridge.openSession("s");
      const run = bridge.run("s", "t", "tool run_command,create_file", (e) => {
        if (e.kind === "permission_request") throw new Error("boom");
      });
      await expect(run).rejects.toThrow("boom");
      await until(() => acted().length === 2);
      expect(acted()).toEqual(["blocked create_file", "blocked run_command"]);
    } finally {
      await bridge.shutdown();
    }
  });

  it("an explicit deny stays a deny, whatever the client would allow", async () => {
    const server = serve(allowAsked, { mode: "custom", rules: [{ decision: "deny", tool: "run_command" }, { decision: "allow", tool: "create_file" }] });
    expect(await response(server, "tool run_command,create_file")).toBe("run_command=blocked;create_file=ran;");
  });

  it("an allow rule does not skip the question; a `*` deny denies what no rule exempts", async () => {
    const policies: AntigravityPolicyConfig = { mode: "custom", rules: [{ decision: "deny", tool: "*" }, { decision: "allow", tool: "create_file" }] };
    expect(await response(serve(denyAsked, policies), "tool create_file")).toBe("create_file=blocked;");
    expect(await response(serve(allowAsked, policies), "tool create_file,run_command,view_file")).toBe(
      "create_file=ran;run_command=blocked;view_file=blocked;",
    );
  });

  it("denyAll denies without asking", async () => {
    expect(await response(serve({ mode: "ask" }, { mode: "denyAll" }), "tool run_command,view_file")).toBe("run_command=blocked;view_file=blocked;");
  });

  it("an exact allow exempts an MCP tool from a server-wide deny, and is still asked", async () => {
    const policies: AntigravityPolicyConfig = { mode: "custom", rules: [{ decision: "deny", tool: "srv/*" }, { decision: "allow", tool: "srv/echo" }] };
    expect(await response(serve(allowAsked, policies), "tool echo,write srv")).toBe("echo=ran;write=blocked;");
  });

  const live = async (server: ReturnType<typeof serve>, text: string) => {
    const stream = server.startStream({ text, contextId: "ctx" });
    const { events } = await stream.done;
    const taskId = (events[0] as any).payload.value.id as string;
    return { events, taskId };
  };

  it("ask mode: nothing runs before the answer; the allow reply runs it", async () => {
    const server = serve({ mode: "ask" });
    const { events, taskId } = await live(server, "tool run_command");
    const dump = JSON.stringify(events);
    expect(dump).toContain("Use run_command");
    expect(acted()).toEqual([]);
    const code = /`1 ([A-Z0-9]{4})`/.exec(dump)![1];
    const done = await server.send({ text: `1 ${code}`, contextId: "ctx", taskId });
    expect(stateName(done.status.state)).toBe("completed");
    expect(acted()).toEqual(["ran run_command"]);
  });

  it("a cancel while waiting halts the turn, runs nothing and the conversation goes on", async () => {
    const server = serve({ mode: "ask" });
    const { taskId } = await live(server, "tool run_command");
    expect(stateName((await server.cancel(taskId)).status.state)).toBe("canceled");
    await until(() => sdkLog().includes("halt tool run_command"));
    expect(stateName((await server.send({ text: "echo again", contextId: "ctx" })).status.state)).toBe("completed");
    expect(sdkLog().filter((l) => l.startsWith("ran "))).toEqual([]);
  });

  it("a model question: the tool is enabled in ask mode and the answer reaches the SDK", async () => {
    const server = serve({ mode: "ask" });
    const { events, taskId } = await live(server, "question");
    const data = JSON.stringify(events);
    const interactionId = /"interactionId":"([^"]+)"/.exec(data)![1];
    const done = await server.send({
      contextId: "ctx",
      taskId,
      parts: [{ content: { $case: "data", value: { interactionId, answers: { q0: { optionIds: ["2"] } } } }, metadata: undefined, filename: "", mediaType: "application/json" }],
    } as never);
    expect(reply(done)).toBe("picked ['2'] ''");
    expect(sdkLog()).toContain("tools view_file,create_file,run_command,ask_question interactive");
  });

  it("an unanswered question is skipped (onTimeout deny)", async () => {
    const server = serve({ mode: "ask", timeoutMs: 50, onTimeout: "deny" });
    const { taskId } = await live(server, "question");
    await until(async () => stateName((await server.getTask(taskId)).status.state) === "completed", 10_000);
    expect(JSON.stringify(summarizeTask(await server.getTask(taskId)))).toContain("skipped cancelled=True");
  });

  it("rules alone do not enable questions", async () => {
    expect(await response(serve(allowAsked), "question")).toBe("no question hook");
  });
});
