/**
 * Permission rulesets applied to the OpenCode sessions this wrapper creates.
 *
 * With the default policy (`features.autoApprovePermissions`, on) every tool the wrapper knows is allowed up front, as it always was,
 * so nothing asks. When the interaction policy is `ask`, the rules that would have allowed a tool with side effects ask instead
 * (reading stays allowed): OpenCode then raises `permission.asked` and the A2A client decides.
 *
 * What a rule names is OpenCode's own permission name for the tool, and OpenCode decides what a request is called:
 *  - built-in tools: `edit` (also write and patch), `bash` (`shell` on 2.x, see `toV2Permissions`), `task` (`subagent` on 2.x),
 *    `webfetch`, `websearch`, `codesearch`;
 *  - MCP tools, 1.x and 2.x alike: `<server>_<tool>`, the server name with every character outside `[A-Za-z0-9_-]` replaced by `_`
 *    (the 2.x code-mode `execute` tool asks per MCP tool it calls, under the same name). There is no `mcp` permission: OpenCode never
 *    asks for one, so a rule named `mcp` (or `fetch`) matches nothing and the tool falls through to the server's default, which allows.
 *    An MCP server is therefore covered by a `<server>_*` rule, one per server (see `mcpServerRules`).
 */

import type { PermissionRuleset } from "./types.js";

export const AUTO_ALLOW_PERMISSIONS: PermissionRuleset = [
  { permission: "read",  pattern: "*", action: "allow" },
  { permission: "edit",  pattern: "*", action: "allow" },
  { permission: "bash",  pattern: "*", action: "allow" },
  { permission: "glob",  pattern: "*", action: "allow" },
  { permission: "grep",  pattern: "*", action: "allow" },
  { permission: "list",  pattern: "*", action: "allow" },
  { permission: "task",  pattern: "*", action: "allow" },
  { permission: "mcp",   pattern: "*", action: "allow" },
  { permission: "fetch", pattern: "*", action: "allow" },
];

/** Tools that only read: allowed under `ask` too. */
const READ_ONLY = new Set(["read", "glob", "grep", "list"]);

/** OpenCode's permission names for fetching from the network. (`fetch` in {@link AUTO_ALLOW_PERMISSIONS} is not one of them.) */
const NETWORK_TOOLS = ["webfetch", "websearch", "codesearch"] as const;

/**
 * The same list under `interactions.mode: "ask"`: reads are allowed, everything with a side effect asks. The `mcp` and `fetch`
 * entries of the allow list name no OpenCode tool, so here the real names stand in their place; MCP servers are added per
 * session by {@link sessionPermissions}.
 */
export const ASK_PERMISSIONS: PermissionRuleset = [
  ...AUTO_ALLOW_PERMISSIONS
    .filter((r) => r.permission !== "mcp" && r.permission !== "fetch")
    .map((r) => (READ_ONLY.has(r.permission) ? r : { ...r, action: "ask" as const })),
  ...NETWORK_TOOLS.map((permission) => ({ permission, pattern: "*", action: "ask" as const })),
];

/** The name OpenCode gives an MCP server inside a tool's permission name: anything but `[A-Za-z0-9_-]` becomes `_`. */
export function mcpPermissionPrefix(server: string): string {
  return server.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** One rule per MCP server (`<server>_*`): every tool of the server takes `action`. Empty names are skipped. */
export function mcpServerRules(servers: Iterable<string>, action: "ask" | "allow"): PermissionRuleset {
  const prefixes = new Set<string>();
  for (const s of servers) if (typeof s === "string" && s !== "") prefixes.add(mcpPermissionPrefix(s));
  return [...prefixes].map((p) => ({ permission: `${p}_*`, pattern: "*", action }));
}

/**
 * The server a permission name belongs to, when it is a tool of one of `servers` (`<server>_<tool>`); the longest matching
 * server wins (`a` and `a_b`). `undefined` for any other name.
 */
export function mcpServerOf(permission: string, servers: Iterable<string> | undefined): { server: string; tool: string } | undefined {
  if (!servers) return undefined;
  let best: { server: string; tool: string } | undefined;
  for (const s of servers) {
    if (typeof s !== "string" || s === "") continue;
    const prefix = `${mcpPermissionPrefix(s)}_`;
    if (permission.startsWith(prefix) && permission.length > prefix.length && (!best || s.length > best.server.length)) {
      best = { server: s, tool: permission.slice(prefix.length) };
    }
  }
  return best;
}

/**
 * The ruleset for a new session: none (the server's own) when nothing should be decided up front. Under `ask`, `mcpServers` are the
 * MCP servers the session can reach (the wrapper's own and any the OpenCode server already has): each one asks.
 */
export function sessionPermissions(opts: { ask: boolean; autoApprove: boolean; mcpServers?: Iterable<string> }): PermissionRuleset | undefined {
  if (opts.ask) return [...ASK_PERMISSIONS, ...mcpServerRules(opts.mcpServers ?? [], "ask")];
  return opts.autoApprove ? AUTO_ALLOW_PERMISSIONS : undefined;
}
