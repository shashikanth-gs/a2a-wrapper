# a2a-acp

[![npm](https://img.shields.io/npm/v/a2a-acp.svg)](https://www.npmjs.com/package/a2a-acp)

A bridge from [A2A](https://a2a-protocol.org) (Agent2Agent) to any local coding agent that speaks the Agent Client Protocol (ACP). Point it at the CLI you already use, and any A2A client can call that agent. The bridge uses stable ACP v1 over stdio and the [official ACP TypeScript SDK](https://agentclientprotocol.github.io/typescript-sdk/).

Start with the [runnable examples](../examples/acp/) for **Copilot CLI**, **Kiro CLI**, **Antigravity CLI (`agy`)**, and **OpenCode**, or [see it work in five seconds](../examples/acp/#try-it-with-no-account) with no account and no agent installed. Copilot, OpenCode and Antigravity also have a native wrapper, a package made for that one agent; see [Choose a provider](../docs/getting-started/choose-a-provider.md#the-acp-bridge).

## Quick start

You need Node 20 or later and an ACP agent. This uses OpenCode; the command and arguments for the others are in the [examples](../examples/acp/).

Save this as `agent.json`, with `directory` set to the folder the agent should work in:

```json
{
  "agentCard": { "name": "OpenCode", "description": "OpenCode over A2A" },
  "workspace": { "directory": "/path/to/your/project" },
  "acp": {
    "command": "opencode",
    "args": ["acp"]
  }
}
```

Check that the agent answers the ACP handshake, then start the server:

```sh
npx a2a-acp --agent-json agent.json --check
npx a2a-acp --agent-json agent.json
```

It is now an A2A agent on `http://127.0.0.1:3050`:

```sh
curl -s http://127.0.0.1:3050/a2a/jsonrpc -H 'content-type: application/json' -d '{
  "jsonrpc": "2.0", "id": 1, "method": "message/send",
  "params": { "message": { "kind": "message", "messageId": "m1", "role": "user",
    "parts": [{ "kind": "text", "text": "What does this project do?" }] } }
}'
```

The check verifies the handshake and exits without creating a session or sending a prompt. Sign in using the agent's own CLI when required. A successful handshake can still be followed by an authentication error at session creation or prompt execution.

The [Copilot CLI sample](agents/copilot/config.json) shows the configuration for an installed agent. Replace the example workspace path before running it. The samples name the folder with `acp.workingDirectory`, an absolute path. `workspace.directory` does the same and can be relative to the config file.

For OpenCode, use the [OpenCode sample](agents/opencode/config.json) with a model configured in the workspace. Supply the names of any extra launch variables in `inheritEnv` and keep their values in the operator's environment. The bridge launches the configured executable directly. On Windows, a CLI installed with npm (a `.cmd` shim) works by name or by path. A name is looked up in the `PATH`, never in the workspace.

For Kiro, install the standalone CLI and run `kiro-cli login` before starting the bridge. The ACP handshake can succeed even when session creation still requires CLI sign-in. Use the [Kiro CLI sample](agents/kiro/config.json) for the tested V3 harness and untrusted workspace mode, which disables hooks during the smoke test. To use skills with Kiro, see [Kiro and skills](#kiro-and-skills). [Kiro ACP documentation](https://kiro.dev/docs/cli/acp/)

For Antigravity CLI, sign in to `agy` and use the [Antigravity CLI sample](agents/antigravity/config.json). This uses Google's native ACP subprocess. Antigravity's own permission policy can allow sandboxed commands before asking the ACP client, so select an action that requires approval when testing a denial. [Antigravity ACP documentation](https://antigravity.google/docs/cli/acp/) · [Agent permissions](https://antigravity.google/docs/agent-settings/)

The server defaults to `127.0.0.1:3050`. Optional settings include `session.maxContexts` (4), `session.idleTimeoutMs` (300000), `acp.initializeTimeoutMs` (10000), `timeouts.sessionTimeoutMs` (15000), `timeouts.promptTimeoutMs` (600000), and `timeouts.cancelGraceMs` (1500, maximum 2000).

The config also takes `events` and `otel`, as in the native wrappers, and `interactions`: the default mode is `ask`, and `auto` declines what no rule answers. `acp.authMethod` names an authentication method the agent advertises; the bridge calls ACP `authenticate` with it before opening a session.

## Workspace, instructions and skills

The `workspace` block names the folder the agent works in, base instructions for it, and skills. It has the same shape as in the native wrappers; the [guide](../docs/guides/workspace-and-skills.md) describes all of its settings.

```json
{
  "workspace": {
    "directory": "./project",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }
    ]
  }
}
```

Paths start from the folder of the config file. The block adds to the project in the folder. The agent reads the project's own `AGENTS.md`, `CLAUDE.md` and skills as it does without the bridge, and none of these files is changed.

| Part of the block | How the agent gets it |
| --- | --- |
| `directory` | The working directory of the agent's process and of its ACP sessions. It must exist |
| `instructions` | As the ACP `systemPrompt` of each session, if the agent offers that capability. Otherwise in front of the first message of each session, marked as instructions of the operator |
| `skills` | Copied into `.agents/skills` in the workspace before the agent starts |

Most ACP agents read `.agents/skills`, among them Copilot CLI, OpenCode, Codex, Antigravity CLI and Gemini CLI. For an agent that reads another folder, name it in `acp.skillsDirectory`. This is the setting for Claude:

```jsonc
{
  "acp": { "command": "claude-agent-acp", "skillsDirectory": ".claude/skills" }
}
```

What to know:

- **The copies stay out of Git.** Each copied skill has its own `.gitignore`, so `git status` does not show it. A skill you take out of the list is removed from the workspace at the next start. When you change `acp.skillsDirectory` or `workspace.directory`, the copies move along.
- **Same name in the project.** If the project has a different skill with the name of a configured one, the server does not start and names both. It looks in `.agents/skills`, `.claude/skills`, `.github/skills`, `.opencode/skills`, `.kiro/skills` and `.gemini/skills`, because many agents read more than one of them. In a Git repository it also looks in these folders above the workspace, up to the root of the repository.
- **Several agents in one folder.** Each agent gets its own instructions. Skills in `.agents/skills` are visible to every agent that reads this folder. A copy stays as long as one of the agents needs it. Two agents cannot use different skills with the same name in one workspace, also when their `acp.skillsDirectory` differs: the second one does not start.
- **Check.** ACP has no request that lists the loaded skills. Many agents publish them as slash commands. Once the agent has published its list, the log says which configured skills are on it, and warns about those that are missing. If there is no list after the first answer, the log says that too. The server runs in all cases, because some agents never list skills.
- **Scripts.** Loading a skill does not allow its scripts to run. The agent asks as for any other command, and the request goes to the A2A client. With `interactions.mode` set to `auto` nobody is asked, and the bridge logs a warning when a skill has scripts.
- **Instructions in front of the first message** are part of the conversation, so an agent that shortens a long conversation can shorten them too. A slash command works from the second message on.
- **Changes** to the block apply at the next start of the server.
- **Skills of the user.** The agent also loads what the user running the server has in their home folder.

`--fetch-skills` fetches and checks everything the block names, prints where each skill came from and exits. The workspace does not have to exist for it, so it can run while an image is built:

```sh
npx a2a-acp --agent-json agent.json --fetch-skills
```

### Kiro and skills

The Kiro sample starts with `--workspace-trust=untrusted`. According to [Kiro's documentation](https://kiro.dev/docs/permissions), Kiro loads no `AGENTS.md`, steering files or skills from an untrusted workspace. The `instructions` of the block still reach it, because they are part of the ACP session. To use the project's files and skills, remove that argument from `acp.args`. Kiro then also runs the hooks and MCP servers of the workspace, so do it only for a project you trust. A custom Kiro agent loads only the skills listed in its `resources`.

## What an A2A client receives

| The ACP agent sends | The A2A client receives |
| --- | --- |
| Message text | The `response` artifact, streamed. Messages with different `messageId`s are separated by a blank line |
| Image, audio, resource or resource link | A file part in an `attachment` artifact |
| Thinking | A `thought:` artifact, separate from the answer |
| Tool call | A `tool` event with name, kind, state, input, output and locations. Credential-like values are redacted |
| File edit | The path, in the tool event's locations. Set `features.emitFileContents` to also receive `diff` events with the contents |
| Plan | A `plan` event |
| Context usage and cost | A `usage` event, and the turn's cost on completion when the agent reports it in USD |
| A change of session mode | A `log` event with level `warn` |
| Permission request | `input-required`, showing the command, paths and proposed change of the tool call. Control and direction-changing characters are written out |

A caller can attach an `http` or `https` link to a message; it reaches the agent as a `resource_link`.

## Behavior and compatibility

- Text parts stream through per-turn artifacts. Follow-up tasks with the same context reuse the session while its child is live.
- ACP tool approval requests use A2A `input-required`. Reply with the same task and the selected interaction option. The prompt timeout does not run while a request waits for its reply. Agent-native tools and their local policy still apply. The working directory does not contain the agent's filesystem access.
- ACP `cancelled` confirms a stop if the connection is healthy. Other results discard the session. An unconfirmed retirement keeps its process slot and blocks replacement work on the same context. A cleanup that cannot confirm the child exited is retried. POSIX cleanup checks the owned process group. Windows cleanup terminates the process tree of a running child.
- Sessions are in memory. Expiry, an unconfirmed stop, process failure, and bridge restarts can remove conversation continuity. When a context continues on a new session because its previous one is gone, the completed task carries `sessionReset: true` in its metadata. Filesystem and terminal callbacks, MCP injection, file uploads (links are supported), native steering, and ACP v2 are outside this release.

| Agent tested on macOS | Streaming and stored text | Follow-up context | A2A permission denial | Cancellation |
| --- | --- | --- | --- | --- |
| Copilot CLI 1.0.80 (ACP handshake identity, existing account) | Passed | Passed | Passed | Returned `end_turn`; follow-up opened a new session |
| OpenCode 1.19.6 (deterministic local OpenAI-compatible model) | Passed | Passed | Passed | Returned `cancelled`; follow-up reused the session |
| Kiro CLI 3.11.0 (V3 harness, CLI sign-in) | Passed | Passed | Passed | Confirmed stop; follow-up reused the session |
| Antigravity CLI 1.5.32 (`agy acp`, cached CLI sign-in) | Passed | Passed | Passed for an edit to an existing test file outside the workspace | Confirmed stop; follow-up reused the session |

Run the opt-in smoke test from a clone of this repository, in a disposable workspace. Select the file probe if the CLI’s tool policy allows the harmless shell command without asking.

```sh
node a2a-acp/scripts/smoke.mjs /path/to/agent.json
node a2a-acp/scripts/smoke.mjs /path/to/agent.json --permission-probe file
```

It sends synthetic text, denies a shell command or test file edit, cancels a streamed response, and checks a follow-up through the normal A2A HTTP endpoint. The agent's model may use account credits. Automated CI uses a credential-free ACP fixture.

See the [configuration reference](../docs/reference/configuration.md#acp-bridge), [design notes](../docs/design/a2a-acp.md) and [deployment security guidance](../docs/guides/security.md).
