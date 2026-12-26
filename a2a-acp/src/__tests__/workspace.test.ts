/** The `workspace` block: what the agent is started with, given and asked, and what is written into the workspace. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProviderTestServer, stateName } from "@a2a-wrapper/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAgentConfig, type AcpAgentConfig } from "../config.js";
import { AcpProcess } from "../connection.js";
import { AcpProvider } from "../provider.js";

const agent = fileURLToPath(new URL("./fixtures/recording-agent.mjs", import.meta.url));
const skillMd = (name: string, description = `About ${name}.`) => `---\nname: ${name}\ndescription: ${description}\n---\n\nBody.\n`;

let root: string;
let workspace: string;
let providers: AcpProvider[];
let logged: string[];

function write(dir: string, files: Record<string, string>): string {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "acp-workspace-test-")));
  workspace = write(join(root, "project"), { "AGENTS.md": "project rules\n" });
  write(root, { "base.md": "OUR TEXT\n", "skills/pdf/SKILL.md": skillMd("pdf"), "skills/pdf/extra.md": "extra" });
  vi.stubEnv("A2A_WRAPPER_HOME", join(root, "home"));
  providers = [];
  logged = [];
  for (const method of ["log", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => { logged.push(String(line)); });
  }
});

afterEach(async () => {
  await Promise.all(providers.map((provider) => provider.shutdown()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const block = { directory: "./project", instructions: "./base.md", skills: ["./skills/pdf"] };
const acp = (flags: string[] = [], more: Partial<AcpAgentConfig["acp"]> = {}) =>
  ({ command: process.execPath, args: [agent, join(root, "record.jsonl"), ...flags], ...more });

/** Write a config file, load it as the command does, and start the provider. */
async function start(config: Record<string, unknown>) {
  write(root, { "agent.json": JSON.stringify({ agentCard: { name: "Test" }, ...config }) });
  const provider = new AcpProvider(loadAgentConfig(join(root, "agent.json")));
  providers.push(provider);
  await provider.initialize();
  return createProviderTestServer(provider, { registry: { interactionPolicy: { mode: "ask" } } });
}

interface Entry { method: string; params: any; skills: string[] }
const record = (): Entry[] => readFileSync(join(root, "record.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const sessions = () => record().filter((entry) => entry.method === "session/new").map((entry) => entry.params);
const prompts = () => record().filter((entry) => entry.method === "session/prompt")
  .map((entry) => entry.params.prompt.map((part: any) => part.text) as string[]);
const lines = (text: string) => logged.filter((line) => line.includes(text));

describe("without the block", () => {
  it("sends the agent what it always did and writes nothing", async () => {
    const server = await start({ acp: { ...acp(["--system-prompt", "--commands=x"]), workingDirectory: workspace } });
    expect(stateName((await server.send({ text: "hello" })).status.state)).toBe("completed");
    expect(sessions()).toEqual([{ cwd: workspace, mcpServers: [] }]);
    expect(prompts()).toEqual([["hello"]]);
    expect(readdirSync(workspace)).toEqual(["AGENTS.md"]);
    expect(existsSync(join(root, "home"))).toBe(false);
    expect(lines("skill")).toEqual([]);
  });

  it("still requires an absolute folder in acp.workingDirectory", async () => {
    await expect(start({ acp: acp() })).rejects.toThrow("No workspace folder: set workspace.directory");
    await expect(start({ acp: { ...acp(), workingDirectory: "project" } })).rejects.toThrow("acp.workingDirectory must be an absolute path");
  });
});

describe("a workspace folder that cannot be used", () => {
  const missing = () => `folder "${join(root, "nope")}" does not exist`;

  it("is named in the error with its full path, also by --check, which only connects", async () => {
    await expect(start({ workspace: { directory: "./nope" }, acp: acp() })).rejects.toThrow(missing());
    await expect(AcpProcess.connect(loadAgentConfig(join(root, "agent.json")).acp)).rejects.toThrow(missing());
    await expect(start({ acp: { ...acp(), workingDirectory: join(root, "nope") } })).rejects.toThrow(missing());
  });

  it("is asked for when the block has none", async () => {
    await expect(start({ workspace: { skills: ["./skills/pdf"] }, acp: acp() })).rejects.toThrow("No workspace folder: set workspace.directory");
  });
});

describe("loadAgentConfig", () => {
  const load = (config: Record<string, unknown>) => loadAgentConfig(join(write(root, { "agent.json": JSON.stringify(config) }), "agent.json"));

  it("resolves the block from the folder of the config file and uses its directory", () => {
    const config = load({ workspace: block, acp: acp() });
    expect(config.acp.workingDirectory).toBe(workspace);
    expect(config.workspace).toEqual({ directory: workspace, instructions: join(root, "base.md"), skills: [join(root, "skills", "pdf")] });
    expect(config.configDir).toBe(root);
  });

  it("reads a block from a file of its own", () => {
    write(root, { "shared/workspace.json": JSON.stringify({ directory: "../project" }) });
    expect(load({ workspace: "./shared/workspace.json", acp: acp() }).acp.workingDirectory).toBe(workspace);
  });

  it("refuses two different folders", () => {
    expect(() => load({ workspace: block, acp: { ...acp(), workingDirectory: root } })).toThrow("name different folders");
  });

  it("has no memory block: says so once and goes on without it", () => {
    const memory = { instructions: "./base.md", skills: ["./skills/pdf"] };
    expect(load({ memory, workspace: { directory: "./project" }, acp: acp() })).toMatchObject({ workspace: { directory: workspace } });
    expect(lines('"memory" is not a setting of a2a-acp')).toEqual([expect.stringMatching(/\[WARN\].*use "workspace"/)]);
    expect(load({ memory, acp: acp() })).not.toHaveProperty("memory");
  });
});

describe("instructions", () => {
  const instructed = { workspace: { directory: "./project", instructions: "./base.md" } };

  it("are the system prompt of every session when the agent offers that, and the prompt stays as it is", async () => {
    const server = await start({ ...instructed, acp: acp(["--system-prompt"]) });
    await server.send({ contextId: "a", text: "first" });
    await server.send({ contextId: "b", text: "second" });
    const systemPrompt = { mode: "append", content: [{ type: "text", text: "OUR TEXT\n" }] };
    expect(sessions()).toEqual([{ cwd: workspace, mcpServers: [], systemPrompt }, { cwd: workspace, mcpServers: [], systemPrompt }]);
    expect(prompts()).toEqual([["first"], ["second"]]);
  });

  it("go in front of the first message of each session when the agent does not, and the field is not sent", async () => {
    const server = await start({ ...instructed, acp: acp() });
    await server.send({ contextId: "a", text: "first" });
    await server.send({ contextId: "a", text: "second" });
    await server.send({ contextId: "b", text: "third" });
    expect(sessions()).toEqual([{ cwd: workspace, mcpServers: [] }, { cwd: workspace, mcpServers: [] }]);
    const [first, second, third] = prompts();
    expect(first).toHaveLength(2);
    expect(first[0]).toContain("<instructions>\nOUR TEXT\n</instructions>");
    expect(first[1]).toBe("first");
    expect(second).toEqual(["second"]);
    expect(third).toEqual([first[0], "third"]);
  });

  it("are sent again after a prompt the agent may have left out of the conversation", async () => {
    const server = await start({ ...instructed, acp: acp() });
    await server.send({ contextId: "a", text: "refuse this" });
    const live = server.startStream({ contextId: "a", text: "wait" });
    await vi.waitFor(() => expect(live.events.some((event) => event.payload.$case === "artifactUpdate")).toBe(true));
    await server.cancel(live.events.find((event) => event.payload.$case === "task").payload.value.id);
    await live.done;
    await server.send({ contextId: "a", text: "third" });
    await server.send({ contextId: "a", text: "fourth" });
    expect(sessions()).toHaveLength(1);
    expect(prompts().map((prompt) => prompt.length)).toEqual([2, 2, 2, 1]);
  });

  it("leave the project's own file alone and write none", async () => {
    await (await start({ ...instructed, acp: acp() })).send({ text: "hello" });
    expect(readdirSync(workspace)).toEqual(["AGENTS.md"]);
    expect(readFileSync(join(workspace, "AGENTS.md"), "utf8")).toBe("project rules\n");
  });
});

describe("skills", () => {
  const placed = (folder = ".agents/skills") => (existsSync(join(workspace, folder)) ? readdirSync(join(workspace, folder)).sort() : []);

  it("are complete in .agents/skills before the agent starts", async () => {
    const server = await start({ workspace: block, acp: acp() });
    expect(readFileSync(join(workspace, ".agents/skills/pdf/extra.md"), "utf8")).toBe("extra");
    expect(existsSync(join(root, "record.jsonl"))).toBe(false);
    await server.send({ text: "hello" });
    expect(record()[0].skills).toEqual(["pdf"]);
  });

  it("go where acp.skillsDirectory says", async () => {
    await start({ workspace: block, acp: acp([], { skillsDirectory: ".claude/skills" }) });
    expect(placed(".claude/skills")).toEqual(["pdf"]);
    expect(placed()).toEqual([]);
  });

  it.each(["", ".", "..", "../other", "a/../../b", "/etc", "\\\\server\\share", "C:\\skills", "C:skills", 5])(
    "acp.skillsDirectory has to stay in the workspace (%s)", async (skillsDirectory) => {
      await expect(start({ workspace: block, acp: acp([], { skillsDirectory: skillsDirectory as string }) })).rejects.toThrow("acp.skillsDirectory");
      expect(readdirSync(workspace)).toEqual(["AGENTS.md"]);
    });

  it("stop the start when one is missing or cannot be used", async () => {
    await expect(start({ workspace: { ...block, skills: ["./skills/none"] }, acp: acp() })).rejects.toThrow("does not exist");
    write(root, { "skills/broken/SKILL.md": "no frontmatter" });
    await expect(start({ workspace: { ...block, skills: ["./skills/broken"] }, acp: acp() })).rejects.toThrow("cannot be used");
    expect(placed()).toEqual([]);
  });

  it("stop the start when the project has a different one of the same name", async () => {
    write(workspace, { ".agents/skills/pdf/SKILL.md": skillMd("pdf", "The project's own.") });
    await expect(start({ workspace: block, acp: acp() })).rejects.toThrow('the project already has a different skill called "pdf"');
    expect(readFileSync(join(workspace, ".agents/skills/pdf/SKILL.md"), "utf8")).toBe(skillMd("pdf", "The project's own."));
  });

  it("stop the start also for a different one in another folder that agents read, but not for the same one", async () => {
    write(workspace, { ".claude/skills/pdf/SKILL.md": skillMd("pdf"), ".claude/skills/pdf/extra.md": "extra" });
    await start({ workspace: block, acp: acp() });
    expect(placed()).toEqual(["pdf"]);
    write(workspace, { ".claude/skills/pdf/SKILL.md": skillMd("pdf", "The project's own.") });
    await expect(start({ workspace: block, acp: acp() })).rejects.toThrow('the project already has a different skill called "pdf"');
  });

  it("stop the start when another agent has a different one in another folder, whichever of the two is first", async () => {
    write(root, { "other/pdf/SKILL.md": skillMd("pdf", "Of the other agent.") });
    const other = { ...block, skills: ["./other/pdf"] };
    const agents = ([skills, claude]: [typeof block, boolean]) => ({
      agentCard: { name: claude ? "Claude" : "Copilot" }, workspace: skills, acp: acp([], claude ? { skillsDirectory: ".claude/skills" } : {}),
    });
    await start(agents([block, false]));
    await expect(start(agents([other, true]))).rejects.toThrow('another agent in this shared workspace uses a different skill called "pdf" (a2a-acp "Copilot"');
    expect(placed(".claude/skills")).toEqual([]);
    // The same skill is fine, and then nobody can bring a different one from the other side either.
    await start(agents([block, true]));
    expect(placed(".claude/skills")).toEqual(["pdf"]);
    await start({ ...agents([block, false]), workspace: { ...block, skills: undefined } });
    await expect(start(agents([other, false]))).rejects.toThrow('(a2a-acp "Claude"');
  });

  it.each([".claude/skills", "./.claude\\skills/", "agent/skills"])("move along when acp.skillsDirectory changes (%s)", async (skillsDirectory) => {
    await start({ workspace: block, acp: acp() });
    await start({ workspace: block, acp: acp([], { skillsDirectory }) });
    expect([placed(), placed(skillsDirectory.replace("\\", "/"))]).toEqual([[], ["pdf"]]);
    await start({ workspace: block, acp: acp([], { skillsDirectory }) });
    expect(lines("changed since the last start")).toEqual([]);
    await start({ workspace: { ...block, skills: undefined }, acp: acp() });
    expect(placed(skillsDirectory.replace("\\", "/"))).toEqual([]);
  });

  it("are taken out again when the config no longer has them, and those of the project stay", async () => {
    write(workspace, { ".agents/skills/own/SKILL.md": skillMd("own") });
    await start({ workspace: block, acp: acp() });
    expect(placed()).toEqual(["own", "pdf"]);
    await start({ workspace: { ...block, skills: undefined }, acp: acp() });
    expect(placed()).toEqual(["own"]);
  });

  it("log a warning when they have scripts and nobody can approve a command", async () => {
    write(root, { "skills/pdf/scripts/run.sh": "echo\n" });
    const warned = async (interactions?: object) => {
      logged = [];
      await start({ workspace: block, acp: acp(), ...(interactions ? { interactions } : {}) });
      return lines("have scripts").length;
    };
    expect(await warned({ mode: "auto" })).toBe(1);
    expect(await warned({ mode: "auto", autoAnswer: [{ match: { action: "delete" }, answer: { decline: true } }] })).toBe(1);
    expect(await warned({ mode: "auto", autoAnswer: [{ match: {}, answer: { kind: "allow_once" } }] })).toBe(0);
    expect(await warned({ mode: "ask" })).toBe(0);
    expect(await warned()).toBe(0);
  });
});

describe("the report of what the agent has", () => {
  const two = { ...block, skills: ["./skills"] };
  beforeEach(() => { write(root, { "skills/docx/SKILL.md": skillMd("docx") }); });

  it.each(["pdf,docx,init", "/pdf,/docx", "$pdf,$docx", "skill:pdf,/skill:docx"])("knows the ways agents write a skill (%s)", async (commands) => {
    await (await start({ workspace: two, acp: acp([`--commands=${commands}`]) })).send({ text: "hello" });
    expect(lines("skills the agent lists")).toEqual([expect.stringContaining('{"skills":["docx","pdf"]}')]);
    expect(lines("does not list")).toEqual([]);
  });

  it("waits for the rest of a list that comes in parts", async () => {
    await (await start({ workspace: two, acp: acp(["--commands=pdf", "--later=docx"]) })).send({ text: "hello" });
    expect(lines("skills the agent lists")).toHaveLength(1);
    expect(lines("does not list")).toEqual([]);
  });

  it("names what the agent does not list, once, and the task goes on", async () => {
    const server = await start({ workspace: two, acp: acp(["--commands=init,pdf"]) });
    for (const contextId of ["a", "a", "b"]) {
      expect(stateName((await server.send({ contextId, text: "hello" })).status.state)).toBe("completed");
    }
    expect(lines("skills the agent lists")).toEqual([expect.stringContaining('{"skills":["pdf"]}')]);
    expect(lines("does not list")).toEqual([expect.stringMatching(/\[WARN\].*"skills":\["docx"\],"folder":"\.agents\/skills"/)]);
  });

  const noList = "could not check which skills the agent loaded";

  it("says once that it could not check when the agent publishes no list", async () => {
    const server = await start({ workspace: two, acp: acp() });
    await server.send({ contextId: "a", text: "hello" });
    await server.send({ contextId: "b", text: "hello" });
    expect(lines(noList)).toHaveLength(1);
  });

  it.each([["pdf,docx", 0], ["pdf", 1]])("still comes when the list does, after the first answer (%s)", async (commands, warnings) => {
    const server = await start({ workspace: two, acp: acp([`--commands=${commands}`, "--when-told"]) });
    await server.send({ contextId: "a", text: "hello" });
    expect(lines(noList)).toHaveLength(1);
    write(root, { "record.jsonl.publish": "" });
    await vi.waitFor(() => expect(lines("skills the agent lists")).toHaveLength(1));
    await server.send({ contextId: "a", text: "hello" });
    expect(lines("skills the agent lists")).toHaveLength(1);
    expect(lines("does not list")).toHaveLength(warnings);
    expect(lines(noList)).toHaveLength(1);
  });

  it("does not come from a canceled message, which may have been too short for a list", async () => {
    const server = await start({ workspace: two, acp: acp(["--commands=pdf", "--when-told"]) });
    const canceled = async () => {
      const live = server.startStream({ contextId: "a", text: "wait" });
      await vi.waitFor(() => expect(live.events.some((event) => event.payload.$case === "artifactUpdate")).toBe(true));
      await server.cancel(live.events.find((event) => event.payload.$case === "task").payload.value.id);
      await live.done;
    };
    await canceled();
    expect(lines(noList)).toEqual([]);
    write(root, { "record.jsonl.publish": "" });
    await canceled();
    expect(lines("does not list")).toEqual([]);
    await server.send({ contextId: "a", text: "hello" });
    expect(sessions()).toHaveLength(1);
    await vi.waitFor(() => expect(lines("does not list")).toEqual([expect.stringContaining('"skills":["docx"]')]));
    expect(lines(noList)).toEqual([]);
  });
});

it("lets a program name the folder in the block alone", async () => {
  const provider = new AcpProvider({ agentCard: { name: "Program", description: "x" }, server: {}, workspace: { ...block }, configDir: root, acp: acp() });
  providers.push(provider);
  await provider.initialize();
  await createProviderTestServer(provider).send({ text: "hello" });
  expect(sessions()[0].cwd).toBe(workspace);
});
