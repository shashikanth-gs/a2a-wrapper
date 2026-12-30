/** `a2a-claude models`: what Claude Code offers with the sign-in of the turns. */
import { describe, expect, it } from "vitest";
import type { AccountInfo, ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import type { QueryOptionsLike } from "../claude/client-factory.js";
import { listClaudeModels, type OpenClaude } from "../claude/models.js";
import { resolveConfig } from "../config/loader.js";
import type { AgentConfig } from "../config/types.js";

const rows = [
  { value: "default", resolvedModel: "claude-opus-9", displayName: "Default (recommended)", description: "" },
  { value: "sonnet", resolvedModel: "claude-sonnet-9", displayName: "Sonnet 9", description: "Fast." },
  { value: "claude-old-1", resolvedModel: "claude-old-1", displayName: "Old 1", description: "" },
] as ModelInfo[];

function claude(account: AccountInfo, supportedModels = async () => rows) {
  const seen: { options?: QueryOptionsLike } = {};
  const open: OpenClaude = (options) => {
    seen.options = options;
    return { supportedModels, accountInfo: async () => account };
  };
  return { open, seen };
}
const config = (claudeConfig: Partial<AgentConfig["claude"]> = {}, more: Partial<AgentConfig> = {}) =>
  resolveConfig(undefined, { ...more, claude: claudeConfig } as Partial<AgentConfig>);

describe("listClaudeModels", () => {
  it("lists the models, with what a moving name stands for, and the default", async () => {
    const { open } = claude({ apiProvider: "firstParty", subscriptionType: "Max" });
    expect(await listClaudeModels(config(), undefined, open)).toEqual({
      models: [
        { id: "default", name: "Default (recommended)", resolvesTo: "claude-opus-9" }, // core leaves this one out
        { id: "sonnet", name: "Sonnet 9", description: "Fast.", resolvesTo: "claude-sonnet-9" },
        { id: "claude-old-1", name: "Old 1" },
      ],
      default: "claude-opus-9",
    });
  });

  it("does not pass on the list of a Claude Code that is signed out", async () => {
    await expect(listClaudeModels(config(), undefined, claude({ tokenSource: "none", apiProvider: "firstParty" }).open))
      .rejects.toMatchObject({ code: "signed-out" });
  });

  it.each<[string, AccountInfo]>([
    ["an API key", { tokenSource: "none", apiKeySource: "ANTHROPIC_API_KEY", apiProvider: "firstParty" }],
    ["a token", { tokenSource: "CLAUDE_CODE_OAUTH_TOKEN", apiProvider: "firstParty" }],
    ["Bedrock, which signs in elsewhere", { tokenSource: "none", apiProvider: "bedrock" }],
  ])("%s is a sign-in", async (_, account) => {
    expect((await listClaudeModels(config(), undefined, claude(account).open)).models).toHaveLength(3);
  });

  it("starts the program of the turns, without their tools, rights or a saved session, and stops it", async () => {
    const { open, seen } = claude({ subscriptionType: "Max" });
    await listClaudeModels(
      config(
        { executablePathOverride: "/opt/claude", model: "claude-old-1", permissionMode: "bypassPermissions", dangerouslyAllowBypassPermissions: true },
        { mcp: { files: { type: "stdio", command: "never-start-this" } } } as Partial<AgentConfig>,
      ),
      undefined,
      open,
    );
    expect(seen.options).toMatchObject({ pathToClaudeCodeExecutable: "/opt/claude", permissionMode: "default", persistSession: false });
    expect(seen.options!.mcpServers).toBeUndefined();
    expect(seen.options!.allowDangerouslySkipPermissions).toBeUndefined();
    expect(seen.options!.model).toBeUndefined();
    expect(seen.options!.abortController!.signal.aborted).toBe(true);
  });

  it("stops it as well when the time is up", async () => {
    const { open, seen } = claude({}, () => new Promise(() => {}));
    const late = new AbortController();
    void listClaudeModels(config(), late.signal, open);
    late.abort();
    expect(seen.options!.abortController!.signal.aborted).toBe(true);
  });
});
