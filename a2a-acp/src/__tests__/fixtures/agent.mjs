import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const [mode, pidFile] = process.argv.slice(2);
writeFileSync(pidFile, String(process.pid));

if (mode === "hang") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
}

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  const request = JSON.parse(line);
  if (request.method !== "initialize") {
    if (mode === "exit") process.exit(2);
    continue;
  }
  if (mode === "hang") continue;
  if (mode === "stderr") process.stderr.write("stderr-fixture".repeat(32_768));
  const reportEnvironment = mode === "env" ? [
    process.env.ACP_FIXTURE_ALLOWED ?? "missing",
    process.env.ACP_FIXTURE_OTHER ?? "missing",
  ].join("/") : "fixture";
  process.stdout.write(JSON.stringify({
    jsonrpc: "2.0",
    id: request.id,
    result: {
      protocolVersion: mode === "incompatible" ? 2 : 1,
      agentInfo: { name: reportEnvironment, version: "1.0.0" },
      agentCapabilities: { loadSession: true },
      authMethods: [{ id: "fixture-login", name: "Log in" }],
    },
  }) + "\n");
}
