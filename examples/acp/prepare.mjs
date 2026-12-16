import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

const profiles = ["copilot", "kiro", "antigravity", "opencode"];

try {
  const { positionals: [profile, workspace, output, extra], values } = parseArgs({
    allowPositionals: true,
    options: { command: { type: "string" } },
  });
  if (!profiles.includes(profile) || !workspace || !output || extra !== undefined) {
    throw new Error(`Usage: node examples/acp/prepare.mjs <${profiles.join("|")}> <workspace> <output.json> [--command <executable>]`);
  }

  const workingDirectory = await realpath(workspace);
  if (!(await stat(workingDirectory)).isDirectory()) throw new Error("The workspace must be a directory.");
  if (values.command !== undefined && !values.command.trim()) throw new Error("--command must name an executable.");
  const template = new URL(`../../a2a-acp/agents/${profile}/config.json`, import.meta.url);
  const config = JSON.parse(await readFile(template, "utf8"));
  config.acp.workingDirectory = workingDirectory;
  if (values.command) config.acp.command = values.command;

  await writeFile(output, JSON.stringify(config, null, 2) + "\n", { flag: "wx" });
  console.log(`Wrote ${output}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
