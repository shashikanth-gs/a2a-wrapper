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
 *
 * OpenCode's agents start from `*: allow` and the LAST matching rule wins, so a rule per name fails open for every name not listed (an
 * MCP server known only to the OpenCode server, a plugin or custom tool, anything a newer version adds). Under `ask` the ruleset therefore
 * starts with `*: ask` and allows by exception ({@link ASK_PERMISSIONS}). Tools that never ask at all (a custom or plugin tool that
 * does not call OpenCode's permission check) cannot be gated by any rule.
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

/** Bump when {@link ASK_PERMISSIONS} changes in a way an older session must not keep (stored in the binding, see `provider.ts`). */
export const ASK_RULES_VERSION = "2";

/**
 * The same list under `interactions.mode: "ask"`, failing closed: everything asks (`*`), then reads are allowed, then what has no side
 * effect and nothing to decide:
 *  - `read`, `glob`, `grep`, `list`: reading the project. `read` of `*.env` and `*.env.*` asks again, as OpenCode's own default does
 *    (the last matching rule wins, so the allow above it would otherwise hide it); `*.env.example` is allowed as there;
 *  - `todowrite`, `todoread`: the model's own task list;
 *  - `lsp`: code intelligence on the project, read only;
 *  - `skill`: loads a skill's instructions (a read; what the skill then does goes through the tools above);
 *  - `question`: the `question` tool, whose own question already goes to the client (`interactions`); asking permission first would
 *    ask twice (OpenCode's own agents allow it for the same reason).
 * Not allowed, so they ask: edit, shell, sub-agents (`task` on 1.x, `subagent` on 2.x), `webfetch`/`websearch`/`codesearch`,
 * `external_directory`, `doom_loop`, `plan_*`, `execute`-level and experimental tools, and every MCP tool (`<server>_<tool>`).
 * The `bash`/`task`/`webfetch`... entries repeat what `*` says on purpose: they are the names a reader looks for, and
 * `toV2Permissions` turns `bash`/`task` into the 2.x names.
 */
export const ASK_PERMISSIONS: PermissionRuleset = [
  { permission: "*",           pattern: "*",             action: "ask" },
  { permission: "read",        pattern: "*",             action: "allow" },
  { permission: "read",        pattern: "*.env",         action: "ask" },
  { permission: "read",        pattern: "*.env.*",       action: "ask" },
  { permission: "read",        pattern: "*.env.example", action: "allow" },
  { permission: "glob",        pattern: "*",             action: "allow" },
  { permission: "grep",        pattern: "*",             action: "allow" },
  { permission: "list",        pattern: "*",             action: "allow" },
  { permission: "todowrite",   pattern: "*",             action: "allow" },
  { permission: "todoread",    pattern: "*",             action: "allow" },
  { permission: "lsp",         pattern: "*",             action: "allow" },
  { permission: "skill",       pattern: "*",             action: "allow" },
  { permission: "question",    pattern: "*",             action: "allow" },
  { permission: "edit",        pattern: "*",             action: "ask" },
  { permission: "bash",        pattern: "*",             action: "ask" },
  { permission: "task",        pattern: "*",             action: "ask" },
  { permission: "webfetch",    pattern: "*",             action: "ask" },
  { permission: "websearch",   pattern: "*",             action: "ask" },
  { permission: "codesearch",  pattern: "*",             action: "ask" },
];

/** The name OpenCode gives an MCP server inside a tool's permission name: anything but `[A-Za-z0-9_-]` becomes `_`. */
export function mcpPermissionPrefix(server: string): string {
  return server.replace(/[^A-Za-z0-9_-]/g, "_");
}

/** Permission names OpenCode itself uses: never an MCP tool, whatever the MCP servers are called. */
const BUILTIN_NAMES = new Set([
  "read", "glob", "grep", "list", "ls", "edit", "write", "patch", "multiedit", "apply_patch", "bash", "shell", "task", "subagent",
  "webfetch", "websearch", "codesearch", "todowrite", "todoread", "lsp", "skill", "question", "execute", "mcp", "fetch",
  "external_directory", "doom_loop", "plan_enter", "plan_exit",
]);
const BUILTIN_PREFIXES = ["experimental_", "opencode_"];

/**
 * The server a permission name belongs to, when it is a tool of one of `servers` (`<server>_<tool>`); the longest matching
 * server wins (`a` and `a_b`). `undefined` for any other name, and for OpenCode's own names.
 */
export function mcpServerOf(permission: string, servers: Iterable<string> | undefined): { server: string; tool: string } | undefined {
  if (!servers || BUILTIN_NAMES.has(permission) || BUILTIN_PREFIXES.some((p) => permission.startsWith(p))) return undefined;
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

/** The ruleset for a new session: none (the server's own) when nothing should be decided up front. */
export function sessionPermissions(opts: { ask: boolean; autoApprove: boolean }): PermissionRuleset | undefined {
  if (opts.ask) return ASK_PERMISSIONS;
  return opts.autoApprove ? AUTO_ALLOW_PERMISSIONS : undefined;
}

/** These rules, and none of these skills. The last rule that matches counts, so they come last. */
export function withoutSkills(rules: PermissionRuleset | undefined, names: string[]): PermissionRuleset | undefined {
  return names.length === 0 ? rules : [...(rules ?? []), ...names.map((pattern) => ({ permission: "skill", pattern, action: "deny" as const }))];
}
