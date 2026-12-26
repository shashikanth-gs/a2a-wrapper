import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { methods } from "@agentclientprotocol/sdk";
import { AcpProcess } from "../connection.js";
import { loadAgentConfig, type AcpLaunchConfig } from "../config.js";

const agentFixture = fileURLToPath(new URL("./fixtures/agent.mjs", import.meta.url));
let root: string;
let pidFile: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "a2a-acp-test-"));
  pidFile = join(root, "agent.pid");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true, maxRetries: 10 }); // Windows holds the folder of an ended process for a moment
});

function launch(mode: string): AcpLaunchConfig {
  return { command: process.execPath, args: [agentFixture, mode, pidFile], workingDirectory: root };
}

async function expectExited(): Promise<void> {
  const pid = Number(await readFile(pidFile, "utf8"));
  expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
}

describe("ACP stdio connection", () => {
  it("negotiates v1, accepts advertised login methods and drains noisy stderr", async () => {
    const opened = await AcpProcess.connect(launch("stderr"));
    try {
      expect(opened.initialization.protocolVersion).toBe(1);
      expect(opened.initialization.agentCapabilities?.loadSession).toBe(true);
      expect(opened.initialization.authMethods?.[0]?.id).toBe("fixture-login");
      expect(opened.connection.signal.aborted).toBe(false);
    } finally {
      await Promise.all([opened.process.close(), opened.process.close()]);
    }
    await expectExited();
  });

  it("only passes opted-in environment variables beyond platform defaults", async () => {
    vi.stubEnv("ACP_FIXTURE_ALLOWED", "present");
    vi.stubEnv("ACP_FIXTURE_OTHER", "hidden");
    const opened = await AcpProcess.connect({ ...launch("env"), inheritEnv: ["ACP_FIXTURE_ALLOWED"] });
    try {
      expect(opened.initialization.agentInfo?.name).toBe("present/missing");
    } finally {
      await opened.process.close();
    }
  });

  it("rejects an invalid workspace before spawning", async () => {
    await expect(AcpProcess.connect({ ...launch("stderr"), workingDirectory: join(root, "absent") }))
      .rejects.toThrow(`The workspace folder "${join(root, "absent")}" does not exist`);
    await expect(readFile(pidFile)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("identifies a missing executable as a spawn failure", async () => {
    await expect(AcpProcess.connect({ ...launch("stderr"), command: join(root, "absent") }))
      .rejects.toMatchObject({ phase: "spawn", message: "ACP process could not start (executable not found)." });
  });

  it("rejects an incompatible wire version and retires the child", async () => {
    await expect(AcpProcess.connect(launch("incompatible"))).rejects.toMatchObject({ phase: "initialize" });
    await expectExited();
  });

  it("bounds an unresponsive handshake and retires the child", async () => {
    await expect(AcpProcess.connect({ ...launch("hang"), initializeTimeoutMs: 1_000 }))
      .rejects.toThrow("deadline exceeded");
    await expectExited();
  });

  it("settles an outstanding request when the child exits", async () => {
    const opened = await AcpProcess.connect(launch("exit"));
    try {
      await expect(opened.connection.agent.request(methods.agent.session.new, { cwd: root, mcpServers: [] })).rejects.toThrow();
      await opened.connection.closed;
    } finally {
      await opened.process.close();
    }
    await expectExited();
  });

  it.runIf(process.platform === "win32")("starts an agent installed as a .cmd shim, by name and by path", async () => {
    await writeFile(join(root, "shim-agent.cmd"), `@echo off\r\n"${process.execPath}" "${agentFixture}" %*\r\n`);
    vi.stubEnv("PATH", `${root};${process.env.PATH}`);
    for (const command of ["shim-agent", join(root, "shim-agent.cmd")]) {
      const opened = await AcpProcess.connect({ command, args: ["stderr", pidFile], workingDirectory: root });
      expect(opened.initialization.protocolVersion).toBe(1);
      await opened.process.close();
      await expectExited();
    }
  });

  it.runIf(process.platform === "win32")("starts the agent from the PATH, and no program of the project", async () => {
    const [workspace, bin, proof] = [join(root, "workspace"), join(root, "bin (x86) & co"), join(root, "it-ran")];
    for (const dir of [workspace, bin]) await mkdir(dir);
    // As npm installs a CLI: a .cmd file that calls `node`.
    await writeFile(join(bin, "my-agent.cmd"), `@echo off\r\nnode "${agentFixture}" %*\r\n`);
    for (const name of ["my-agent.cmd", "node.cmd"]) await writeFile(join(workspace, name), `@echo off\r\necho x> "${proof}"\r\n`);
    vi.stubEnv("PATH", [bin, process.env.PATH, "", "."].join(delimiter));
    await writeFile(join(bin, "script"), "#!/usr/bin/env my-agent\n");
    // Also as `cmd` took them before: with arguments, in quotes, and with a space at the end.
    for (const [command, ...args] of [["my-agent", "stderr", pidFile], ["my-agent stderr", pidFile], ['"my-agent"', "stderr", pidFile], [`my-agent "stderr" "${pidFile}"`], [`my-agent stderr ${pidFile.replace(/\\/g, "/")}`], ["my-agent ", "stderr", pidFile], ["script", pidFile]]) {
      const opened = await AcpProcess.connect({ command: command!, args, workingDirectory: workspace }).catch((error: Error) => { throw new Error(`${command}: ${error.message}`); });
      await opened.process.close();
    }
    expect(existsSync(proof)).toBe(false);
    // With a path it is what it says. Without one, a file of the project is not found.
    await expect(AcpProcess.connect({ command: join(workspace, "my-agent.cmd"), workingDirectory: workspace })).rejects.toThrow(/handshake/);
    expect(existsSync(proof)).toBe(true);
    await writeFile(join(workspace, "only-here.cmd"), "@echo off\r\n");
    await expect(AcpProcess.connect({ command: "only-here", workingDirectory: workspace })).rejects.toThrow(/executable not found/);
  });

  it.runIf(process.platform === "win32")("starts every form of command that Windows users write", async () => {
    const bin = join(root, "with a space");
    await mkdir(join(bin, "sub"), { recursive: true });
    const script = (first: string) => `${first}\nimport(${JSON.stringify(pathToFileURL(agentFixture).href)});\n`;
    // npm puts a shell script next to the .cmd file, and `where` prints the path of the first.
    for (const dir of [bin, join(bin, "sub")]) {
      await writeFile(join(dir, "agent"), "#!/bin/sh\nexit 1\n");
      await writeFile(join(dir, "agent.cmd"), `@echo off\r\nnode "${agentFixture}" %*\r\n`);
    }
    const lines = ["#!/usr/bin/env node", "#!/usr/bin/env -S node --no-warnings", "#!/usr/bin/node --no-warnings\r", `#!${process.execPath}`, `#!"${process.execPath}" --no-warnings`, `#! ${process.execPath.replace(/\\/g, "/")}`];
    for (const [i, first] of lines.entries()) await writeFile(join(bin, `script${i}.js`), script(first));
    const commands = [join(bin, "agent"), join(bin, "agent").replace(/\\/g, "/"), join(bin, "agent.cmd"), ".\\sub\\agent", "sub/agent.cmd", ...lines.map((_, i) => join(bin, `script${i}.js`)), ".\\script0.js"];
    for (const command of commands) {
      const opened = await AcpProcess.connect({ command, args: ["stderr", pidFile], workingDirectory: bin }).catch((error: Error) => { throw new Error(`${command}: ${error.message}`); });
      await opened.process.close();
    }
  });

  it("reaps the processes an agent started", async () => {
    const opened = await AcpProcess.connect(launch("descendant"));
    const descendant = Number(await readFile(`${pidFile}.child`, "utf8"));
    try {
      await opened.process.close();
      await expectExited();
      await vi.waitFor(() => expect(() => process.kill(descendant, 0)).toThrow(/ESRCH/));
    } finally {
      try { process.kill(descendant, "SIGKILL"); } catch { /* already gone */ }
    }
  });
});

it("loads operator launch config with a loopback server default", async () => {
  const file = join(root, "agent.json");
  await writeFile(file, JSON.stringify({ acp: launch("stderr"), server: { port: 3051 } }));
  expect(loadAgentConfig(file)).toMatchObject({
    server: { port: 3051, hostname: "127.0.0.1" },
    acp: { command: process.execPath, workingDirectory: root },
  });
});

it("loads interactions, events and otel from the config file", async () => {
  const file = join(root, "agent.json");
  const extra = { interactions: { mode: "allow-all" }, events: { enabled: false }, otel: { enabled: false }, features: { emitFileContents: true } };
  await writeFile(file, JSON.stringify({ acp: launch("stderr"), ...extra }));
  expect(loadAgentConfig(file)).toMatchObject(extra);
});
