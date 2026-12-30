/**
 * How this wrapper reaches the Copilot runtime, for the turns and for the list of models alike.
 */

import { RuntimeConnection, type CopilotClientOptions } from "@microsoft/copilot-sdk";
import type { AgentConfig } from "../config/types.js";
import { parseCliUrl } from "./cli-url.js";

/**
 * The runtime stays a child process of this one (or an external server): SDK 2 would otherwise load it into this process,
 * where a crash of the native runtime takes the A2A server with it.
 */
export function connectionOptions({ cliUrl, workspaceDirectory, githubToken }: Required<AgentConfig>["copilot"]): CopilotClientOptions {
  const options: CopilotClientOptions = { mode: "coding-agent" };
  if (cliUrl) {
    // Connect to a pre-running CLI server (Docker, CI, remote)
    const { host, port } = parseCliUrl(cliUrl);
    options.runtime = RuntimeConnection.forTcp(host, port);
  } else {
    // Spawn the CLI binary managed by this process (default path); workingDirectory sets its cwd.
    options.runtime = RuntimeConnection.forSpawnedStdio(workspaceDirectory ? { workingDirectory: workspaceDirectory } : {});
    // GitHub PAT for auth (required in Docker where `gh` CLI is unavailable)
    if (githubToken) options.github = { token: githubToken };
  }
  return options;
}
