# a2a-codex

[![npm version](https://img.shields.io/npm/v/a2a-codex.svg)](https://www.npmjs.com/package/a2a-codex)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**: the same A2A server for GitHub Copilot, Claude, OpenCode, Codex and Antigravity. [Quickstart](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/quickstart.md) · [Choose a provider](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/choose-a-provider.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Security](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 1.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

OpenAI Codex is a production-grade software engineering agent. It handles repository navigation, multi-step planning, shell command execution, file editing, and sandbox isolation — all the plumbing you'd spend months building from scratch.

**a2a-codex** exposes it as a standalone, interoperable agent via the [A2A protocol](https://a2a-protocol.org). Drop a JSON config file in, get a fully spec-compliant A2A server out. Any orchestrator that speaks A2A can discover and call it — no Codex-specific integration code required.

> **The pattern:** MCP is the vertical rail — how agents access tools. A2A is the horizontal rail — how agents talk to each other. This library adds the horizontal rail to OpenAI Codex.

**Features:**
- Native [A2A v1.0](https://a2a-protocol.org) protocol, backward compatible with v0.3.x clients — Agent Card, JSON-RPC, REST, streaming
- Powered by `@openai/codex-sdk` `^0.174.0` (the exec SDK: one `codex exec` process per turn) — any model your account lists (`a2a-codex models`); default `auto`
- Repository sandboxing — `read-only`, `workspace-write`, `danger-full-access` modes
- MCP tool support — stdio and Streamable HTTP transports
- Multi-turn context continuity — each A2A `contextId` maps to a Codex thread that is resumed by id on the next message
- Cancellation that kills the running Codex process; `queue` and `interrupt` for a message sent to a running task (no `steer`)
- No approval or question flow: a task never goes to `input-required` (see [Approval policy](#approval-policy))
- Multi-agent delegation via A2A sub-agents
- Sideband events — reasoning summaries, command events, file-change events
- Token usage per task in the `x-usage` metadata of the completed status (tokens only; Codex reports no cost)
- Optional OpenTelemetry spans, with passthrough to Codex's own `[otel]` settings
- JSON config file with layered overrides (JSON → env vars → CLI flags)
- A Dockerfile with corporate proxy CA support (see [Docker](#docker))
- TypeScript source with full type declarations
- Requires Node.js 20 or later

> Using a coding CLI that speaks the Agent Client Protocol instead? [`a2a-acp`](../a2a-acp/README.md) serves it over A2A in the same way, including permission prompts.

## Quick Start

**Option A — OpenAI API key:**

```bash
npm install -g a2a-codex

export OPENAI_API_KEY=sk-...
export WORKSPACE_DIR=/path/to/your/repo
# the example config ships inside the package
a2a-codex --config "$(npm root -g)/a2a-codex/agents/example/config.json"
```

**Option B — ChatGPT subscription (no API key needed):**

If you have a ChatGPT Plus or Pro subscription and have already run `codex login` locally, the Codex CLI reads credentials from `~/.codex/auth.json` automatically — no `OPENAI_API_KEY` required. The model defaults to `auto`: the wrapper picks the first model Codex lists for your account (the same list as [`a2a-codex models`](#list-the-models)), so a stale model pinned by the desktop app in `~/.codex/config.toml` is never used. To pin one yourself:

```bash
export WORKSPACE_DIR=/path/to/your/repo
export CODEX_MODEL="a-model-id"   # optional; list them with: a2a-codex models
a2a-codex --config "$(npm root -g)/a2a-codex/agents/example/config.json"
```

The agent card is available at `http://localhost:3020/.well-known/agent-card.json`.

Notes:

- A config file is optional: `a2a-codex --workspace /path/to/your/repo` runs with the built-in defaults.
- Which credentials are used: `CODEX_API_KEY` if set, otherwise a saved `codex login`, otherwise `OPENAI_API_KEY`. The wrapper checks this at startup. If you keep the login in the OS credential store (`cli_auth_credentials_store = "keyring"` or `"auto"`), `OPENAI_API_KEY` is not passed on.
- `codex login` needs the Codex CLI on your `PATH` (`npm install -g @openai/codex`). The SDK brings its own copy for running turns, but a global install of `a2a-codex` does not put it on `PATH`.
- The server has no authentication of its own. Bind it to a trusted interface or put it behind a gateway.

### Use a custom gateway

Set `codex.baseUrl` to the API root, leaving off the `/responses` path. For example, save this as `gateway.json` for [A2Agent](https://a2agent.me/):

```json
{
  "codex": { "baseUrl": "https://api.a2agent.me/v1" }
}
```

Changing the URL leaves credential selection unchanged. Use a separate `CODEX_HOME` with no saved login. Set `A2AGENT_API_KEY` to a dedicated gateway key and `A2AGENT_MODEL` to a model ID the gateway serves through the Responses API. Run the following in a subshell to keep your usual Codex settings intact:

```bash
(
  unset CODEX_API_KEY
  export CODEX_HOME="$HOME/.codex-a2agent"
  mkdir -p "$CODEX_HOME" || exit 1
  export OPENAI_API_KEY="${A2AGENT_API_KEY:?Set A2AGENT_API_KEY}"
  export CODEX_MODEL="${A2AGENT_MODEL:?Set A2AGENT_MODEL}"
  BIND_HOST=127.0.0.1 a2a-codex --config gateway.json --workspace /path/to/your/repo
)
```

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install a2a-codex` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install a2a-codex@canary` | Every merge to `main` that passes CI |

Canary builds publish automatically after each merge, tagged like `a2a-codex@<next version>-canary-<timestamp>`. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-codex` always resolves to the latest stable release regardless of how many canaries have shipped since.

## Architecture

```
A2A Client (Orchestrator / Inspector / curl)
  │
  │  JSON-RPC or REST over HTTP
  ▼
Express Server  (a2a-codex)
  │  ├─ /.well-known/agent-card.json  → Agent Card (also /.well-known/agent.json)
  │  ├─ /a2a/jsonrpc                  → JSON-RPC  (message/send, message/stream, …)
  │  ├─ /a2a/rest                     → REST handler
  │  ├─ /context                      → Read context.md
  │  ├─ /context/build                → Trigger context discovery
  │  └─ /health                       → Health check
  ▼
@a2a-wrapper/core  (everything A2A: task lifecycle, cancel, queue, contextId → Codex thread binding)
  │  ProviderExecutor contract
  ▼
CodexProvider
  ├─ CodexTurn       (one turn: ThreadEvent → artifacts, trace events, usage)
  ├─ EventMapper     (ThreadEvent → A2A sideband events)
  └─ @openai/codex-sdk
       └─ Codex Thread (sandboxed repository operations; a rollout file on disk, resumable by id)
```

Core owns the A2A protocol and `@a2a-js/sdk`; this package only knows the Codex SDK and CLI.

## Required Environment Variables

| Variable | Required | Description |
|---|---|---|
| `OPENAI_API_KEY` | No* | OpenAI API key. Used when there is no `CODEX_API_KEY` and no saved `codex login` |
| `WORKSPACE_DIR` | Yes* | Absolute path to the Git repository Codex will operate in |
| `CODEX_MODEL` | No** | Pin a model; default `auto` = first model your account lists (`a2a-codex models`) |
| `LOG_LEVEL` | No | `debug` \| `info` \| `warn` \| `error` (default: `info`) |
| `PORT` | No | A2A server port (default: from config, fallback `3020`) |
| `BIND_HOST` | No | Bind address (default: from config, fallback `0.0.0.0`). `HOSTNAME` is still read when it holds an IP address or `localhost`; a machine or container name in it (Docker and many shells set one) is ignored |
| `ADVERTISE_HOST` | No | Hostname embedded in agent card URLs (default: `localhost`) |
| `AGENT_NAME`, `AGENT_DESCRIPTION` | No | Override `agentCard.name` / `agentCard.description`. Each sets only its own field |
| `STREAM_ARTIFACTS` | No | Set `"true"` to stream artifact chunks; any other non-empty value forces buffered (default: buffered) |
| `INTERACTIONS_MODE` | No | `auto` (default) or `allow-all` (see `allow-all` below); `ask` runs as `auto`; any other value is ignored |
| `A2A_EVENTS_TRANSPORT`, `A2A_EVENTS_HTTP_URL` | No | Override `events.transport` (`a2a` \| `http` \| `both`) and `events.httpUrl` |
| `CODEX_HOME` | No | Codex's own home directory (default `~/.codex`): credentials, the model cache and the thread files. Read by the Codex CLI and by the wrapper |
| `CODEX_CA_CERTIFICATE` | No | Path to a CA certificate PEM file. Read by the Codex CLI, not by the wrapper |

\* Authentication requires either `OPENAI_API_KEY` or credentials from `codex login`. `WORKSPACE_DIR` can instead be set via `codex.workingDirectory` or `--workspace`; the directory must exist, or the server exits at startup.

\** `auto` (also unset, empty or `default`) resolves at startup from the list of the Codex that runs the turns (the one that comes with the SDK, or `codex.codexPathOverride`), falling back to Codex's model cache (`<CODEX_HOME>/models_cache.json`), then to Codex's own default if neither is available. The first listed model is the account's top-priority one, which may be the most capable and most expensive; pin a cheaper one if needed.

## Configuration Reference

All settings live in a single JSON config file. Priority order: **built-in defaults ← config file ← environment variables ← CLI flags**.

### Minimal config

```json
{
  "agentCard": {
    "name": "My Codex Agent",
    "description": "Repository-scoped software engineering agent"
  },
  "server": { "port": 3020 },
  "codex": {
    "workingDirectory": "${WORKSPACE_DIR}"
  }
}
```

### Full config reference

> `agentCard.protocolVersion` below is optional and kept only for backward
> compatibility with older config files — the server negotiates A2A v1.0 vs.
> v0.3.x automatically per request and no longer reads this field. See
> [Protocol Versions](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#protocol-versions) for how
> negotiation works.

```json
{
  "agentCard": {
    "name": "Codex Workspace Engineer",
    "description": "...",
    "version": "1.0.0",
    "protocolVersion": "0.3.0",
    "streaming": true,
    "defaultInputModes": ["text"],
    "defaultOutputModes": ["text"],
    "skills": [
      {
        "id": "workspace-engineering",
        "name": "Workspace Engineering",
        "description": "Inspect, modify, and validate code within the configured repository.",
        "tags": ["code", "repository", "tests", "refactoring"]
      }
    ]
  },

  "server": {
    "port": 3020,
    "hostname": "0.0.0.0",
    "advertiseHost": "localhost",
    "advertiseProtocol": "http"
  },

  "codex": {
    "workingDirectory": "${WORKSPACE_DIR}",
    "model": "${CODEX_MODEL}",
    "sandboxMode": "workspace-write",
    "approvalPolicy": "never",
    "networkAccessEnabled": false,
    "webSearchMode": "disabled",
    "skipGitRepoCheck": false,
    "additionalDirectories": [],
    "developerInstructions": "Operate only within the configured workspace.",
    "baseUrl": "https://api.openai.com/v1",
    "contextFile": "context.md",
    "contextPrompt": "Explore this repository…"
  },

  "events": {
    "enabled": true,
    "transport": "a2a"
  },

  "session": {
    "reuseByContext": true,
    "ttl": 3600000,
    "idleTtl": 1800000,
    "cleanupInterval": 300000
  },

  "features": {
    "streamArtifactChunks": false,
    "emitReasoningSummaries": true,
    "emitCommandEvents": true,
    "emitFileChangeEvents": true
  },

  "timeouts": {
    "prompt": 600000
  },

  "logging": {
    "level": "info"
  }
}
```

Notes on the keys above, and keys not shown:

- `codex.model`: unset, empty, `auto` and `default` all mean `auto` (the default). An unset `${CODEX_MODEL}` is treated as unset.
- `codex.developerInstructions` is passed to Codex as its `developer_instructions` config override (a key of the Codex CLI in the pinned SDK). A blank value is ignored, and `codex.configOverrides.developer_instructions` wins when both are set. The instructions of the [`workspace` block](#workspace-instructions-and-skills) are added after them.
- `timeouts.prompt` is accepted but not applied (see Known Limitations). `session.titlePrefix` is accepted and unused.
- `session.idleTtl` has no default (the value above is only an example). `session.ttl` defaults to 1 hour, `session.cleanupInterval` to 5 minutes.
- `codex.networkAccessEnabled` is Codex's `sandbox_workspace_write.network_access`, so it applies to the `workspace-write` sandbox. The wrapper logs a warning when it is `true`.
- `codex.webSearchMode`: `disabled` (default), `cached` or `live`.
- `codex.codexPathOverride`: path of the Codex CLI binary to use instead of the one bundled with the SDK.
- `codex.configOverrides`: an object passed to the Codex CLI as `--config key=value` overrides.
- `events`: where sideband events go. `transport` is `a2a` (default: trace artifacts on the task), `http` (POST to `httpUrl`, with `httpHeaders` and `httpTimeout`) or `both`.
- `${VAR}` substitution is applied to `codex.workingDirectory`, `codex.model`, `codex.additionalDirectories`, MCP `args`, `env` and `headers`, sub-agent auth tokens, and `events.httpUrl` / `events.httpHeaders`. Other strings are used as written.
- `workspace`, `mcp` and `subAgents` are described in their own sections below. `workspace.directory` can take the place of `codex.workingDirectory`. `otel` (optional OpenTelemetry; `otel.backend.codex` is merged into Codex's own `[otel]` configuration) is described in [the Observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md).
- The JSON Schema of the file is [`schemas/agent-config.schema.json`](schemas/agent-config.schema.json). The loader itself does not validate against it: unknown keys are ignored.

### Sandbox modes

| Mode | File access | When to use |
|---|---|---|
| `read-only` | No writes | Code review, repository analysis |
| `workspace-write` | Writes within `workingDirectory` only (default) | General engineering tasks |
| `danger-full-access` | Unrestricted | Only inside an isolated container or VM |

> **Security note:** Never use `danger-full-access` outside a fully isolated environment. The wrapper logs a warning on startup if this mode is set.

### Approval policy

| Policy | Behaviour |
|---|---|
| `never` | Codex never asks (default — the setting meant for headless A2A). What the sandbox does not allow fails inside Codex |
| `on-failure` | Deprecated. Passed to Codex as `never`, which is how `codex exec` has always run it |
| `untrusted` | **Rejected at startup**: the Codex CLI no longer supports it |
| `on-request` | **Rejected at startup** — interactive approvals are incompatible with headless A2A execution |

### `allow-all`

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) is one setting for "no permissions, everything accepted":

> **Use it only inside a container or VM you can throw away.** The wrapper logs a loud warning and one line with the effective access at start-up.

| What it sets | |
|---|---|
| `codex.sandboxMode` | `"danger-full-access"` |
| `codex.approvalPolicy` | `"never"` |
| `codex.networkAccessEnabled` | `true` |
| MCP servers | `defaultToolsApprovalMode: "approve"` for every enabled server that does not set it (under `never` an unapproved MCP tool call fails) |

The Docker image config (`agents/docker/config.json`) sets `interactions.mode: "allow-all"` and also keeps the three codex settings explicit, so `INTERACTIONS_MODE=auto` or `ask` in the container still runs with full access (Codex's own sandbox cannot start in Docker). The other shipped configs leave `sandboxMode` and `networkAccessEnabled` unset (their defaults) so `INTERACTIONS_MODE=allow-all` works with them; `agents/read-only-reviewer` restricts access on purpose and is refused. Refused at start-up: an explicit `sandboxMode` other than `danger-full-access` (`read-only`, and also an explicit `workspace-write`), `networkAccessEnabled: false`, an MCP `defaultToolsApprovalMode` / `toolApprovalModes` other than `approve`, and any `autoAnswer` rule that is not an explicit approval (a decline or `reject_*` rule: nothing could honour it). `interactions.mode: "ask"` has no effect (Codex never asks) and runs as `auto`, with a warning.

**Apart from that there are no approvals and no questions to answer.** a2a-codex drives Codex through the exec SDK (`@openai/codex-sdk`, one `codex exec` process per turn), which has no channel for asking a person: Codex runs with the approval policy above, and a tool call it cannot run unapproved fails inside Codex. So, unlike a2a-copilot, a2a-claude and a2a-opencode, `interactions` only has `auto` and `allow-all` and a task never goes to `input-required`. (For MCP tools that need approval under `never`, see `defaultToolsApprovalMode` in the MCP section.) Interactive approvals would need Codex's app-server protocol, which is experimental and not used for turns.

## Workspace, instructions and skills

The `workspace` block names the folder Codex works in, base instructions for it, and skills. It has the same shape in every wrapper. The [guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md) describes all of its settings.

```json
{
  "workspace": {
    "directory": "./my-repo",
    "instructions": "./instructions/base.md",
    "skills": [
      "./skills/code-review",
      { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }
    ]
  }
}
```

Paths start from the folder of the config file.

| Part of the block | How Codex gets it |
|---|---|
| `directory` | As `codex.workingDirectory`. `WORKSPACE_DIR` and `--workspace` still override it |
| `instructions` | As `developer_instructions`, after the text of `codex.developerInstructions` |
| `skills` | Copied into `<workspace>/.agents/skills/<name>`, where Codex looks for them |

**The project's own files stay active.** Codex reads `AGENTS.md`, `.agents/skills` and `.codex/skills` in the workspace and in the folders above it up to the root of the Git repository. The wrapper does not change any of them. If one of these folders has a different skill with the name of a configured one, the server does not start and names both. If it has the same skill, that copy is used.

```
your-repo/
├── AGENTS.md                          ← the project's instructions
└── .agents/
    └── skills/
        ├── test-generation/           ← a skill of the project
        │   └── SKILL.md
        └── code-review/               ← copied from the config
            ├── SKILL.md
            ├── .gitignore             ← keeps the copy out of git status
            └── .a2a-wrapper.json      ← says which agents need it
```

What to know:

- **Check at start.** The wrapper asks Codex which skills it loaded (`skills/list` of `codex app-server`, without a login or a model call). If a configured skill is missing, the server does not start. The log also lists the other skills Codex found, with their folders. If Codex gives no answer, the log has a warning and the server starts.
- **Skills of the user.** Codex also loads skills from the home folder of the user running the server (`~/.agents/skills` and `$CODEX_HOME/skills`), and the ones it brings along.
- **Sharing a folder.** Several agents can use one workspace. Each has its own instructions and skills, also when two agents have different skills with the same name. The skills of other agents in `.agents/skills` are switched off for each turn (`skills.config`). A skill you take out of the config is removed at the next start, unless another agent needs it. The same happens when you delete the whole block.
- **Length of the instructions.** Codex gets them on its command line. On Windows there is room for about 30,000 characters in all, where a quote counts as 4 and a line break as 2. On Linux and macOS it is 128 KiB. With longer instructions the server does not start.
- **Changes.** A running server keeps the instructions and skills it started with. Codex keeps the instructions of a conversation when it resumes it, so changed instructions apply to new conversations.
- **Skill descriptions.** With skills in the config, the wrapper passes `features.omit_skill_descriptions=false`, so that the model sees what a skill is for and not only its name. A value in `codex.configOverrides.features` wins.
- **Scripts.** Scripts of a skill run as any other command, inside `codex.sandboxMode`: in `read-only` they cannot write files. On Windows Codex refuses to run them until its [Windows sandbox](https://developers.openai.com/codex/windows) is set up (`windows.sandbox` in Codex's `config.toml` or in `codex.configOverrides`), except with `danger-full-access`. The wrapper logs a warning when that affects a configured skill.

`--fetch-skills` fetches and checks everything the block names, prints where each skill came from and exits. The workspace does not have to exist for it, so it can run while an image is built:

```bash
a2a-codex --config config.json --fetch-skills
```

### The old `memory` block

`memory` is the old name for the instructions and skills of this block. It still works. A missing file, or a skill that Codex did not load, is only a warning with it. Its skills overwrite a folder of the same name in `.agents/skills` of the workspace, with a warning. Instructions that are too long for the command line replace the text of `AGENTS.md` in the workspace. Codex reads the first 32 KiB of that file, unless `project_doc_max_bytes` in `codex.configOverrides` is higher.

Earlier versions copied the instructions and skills into the workspace. Delete what is left of that:

- `AGENTS.md`, if its text is that of your instructions file. Otherwise Codex gets the text twice.
- When you move to `workspace`: the folder `.agents/skills/<name>` of each configured skill, if it has no `.a2a-wrapper.json` in it. With `workspace`, the server does not start while the old copy differs from the configured skill.

## MCP Support Matrix

| Transport | Supported | Notes |
|---|---|---|
| `stdio` | Yes | Started by the Codex CLI, not by the wrapper; `args` and `env` support `${VAR}` substitution (`command` does not) |
| `http` (Streamable HTTP) | Yes | `headers` support `${VAR}` substitution for auth tokens (`url` does not) |
| `sse` | **No** | SSE-only MCP servers are not supported; the server exits at startup with an error. Use `http` or `stdio` instead |

MCP configuration is baked at SDK construction time. All MCP servers must be declared in `config.json` before the agent starts — runtime registration is not possible. The server name `a2a-subagents` is reserved for the sub-agent bridge.

Per-server options: `enabled` (set `false` to skip a server), `toolTimeoutSec`, `defaultToolsApprovalMode` and `toolApprovalModes`; for `stdio` also `startupTimeoutSec`, `enabledTools` and `disabledTools`.

Codex cannot prompt here, so an MCP tool that is not pre-approved fails with `MCP tool call requires approval, but approval policy is never`. Set `defaultToolsApprovalMode: "approve"` on the server, or `toolApprovalModes: { "<tool>": "approve" }` per tool (values: `auto`, `prompt`, `writes`, `approve`).

```json
{
  "mcp": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "${WORKSPACE_DIR}"],
      "defaultToolsApprovalMode": "approve"
    },
    "linear": {
      "type": "http",
      "url": "https://mcp.linear.app/mcp",
      "headers": { "Authorization": "Bearer ${LINEAR_API_KEY}" }
    }
  }
}
```

## Sub-Agent Delegation

Any `a2a-codex` agent can delegate to other A2A agents. Declare them under `subAgents` — the wrapper bootstraps [`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) as a stdio MCP server and makes each remote skill available as a Codex tool.

```json
{
  "subAgents": {
    "agents": [
      {
        "name": "security",
        "agentCardUrl": "http://localhost:3010/.well-known/agent-card.json"
      },
      {
        "name": "test-engineer",
        "agentCardUrl": "http://localhost:3011/.well-known/agent-card.json"
      }
    ],
    "options": {
      "responseMode": "artifact",
      "probeTimeoutMs": 5000,
      "syncBudgetMs": 30000
    }
  }
}
```

The Codex LLM sees `security__<skillId>` and `test-engineer__<skillId>` tools. MCP calls targeting the `a2a-subagents` server are enriched with `delegation: true` in sideband events for observability.

The bridge is started as `npx -y a2a-mcp-skillmap@1.0.1` (the version is pinned in core), so `npx` and access to the npm registry are needed the first time. Its tools are pre-approved automatically, `task_reply` included, so the model can answer a sub-agent's request for input without a person. At startup the wrapper probes each agent card; a sub-agent that does not answer is logged as a warning and does not stop the server. Each agent may also set `auth` (`{ "mode": "bearer", "token": "${TOKEN}" }` or `{ "mode": "api_key", "token": "...", "headerName": "..." }`) and `endpointUrlOverride`.

See `agents/multi-agent/config.json` for a bundled lead-engineer example.

## Sideband Event Mapping

A2A sideband events are emitted through `AgentEventEmitter` for the Codex `ThreadEvent`s below. With the default `events.transport: "a2a"` each one is a trace artifact on the task (`trace.lifecycle`, `trace.thinking`, `trace.mcp.start`, `trace.mcp`, `trace.decision`). Use them for observability, tracing, and orchestration.

| Codex event / item | A2A sideband event | Notes |
|---|---|---|
| `turn.started` | `agent_started` | |
| `reasoning` item | `thinking` | Text summary only — raw reasoning never exposed; controlled by `emitReasoningSummaries` |
| `command_execution` item | `tool_call_start` + `tool_call_end` | `toolKind: "shell"`; command truncated at 500 chars, output at 10,000 chars; controlled by `emitCommandEvents` |
| `file_change` item | `decision` | Path and operation kind only — file contents never emitted; controlled by `emitFileChangeEvents` |
| `mcp_tool_call` → `a2a-subagents` | `tool_call_start` + `tool_call_end` | Enriched with `toolKind: "a2a_subagent"`, `delegation: true` |
| `mcp_tool_call` → other servers | `tool_call_start` + `tool_call_end` | `toolKind: "mcp"`, with `server` and `tool` |
| `todo_list` item | `decision` | Codex's internal planning list |
| `web_search` item | `tool_call_start` | The query; only when `webSearchMode` is not `disabled` |
| `turn.completed` | `agent_finished` | Its `usage` is Codex's own reading, a running total of the whole thread; `taskUsage` is what this task spent (the same figures as `x-usage`). The task then completes, and the completed status carries what the task spent as `x-usage` (and `urn:a2a-wrapper:usage:v1`) |
| `turn.failed` | `agent_error` | Sanitized error message. The task **fails** with that message and a `code` (`auth`, `rate_limit`, `unavailable` or `backend`) |
| `error` (event or item) | `agent_error` | Sanitized error message |

`x-usage` holds token counts (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens`), `llmCalls` and `model`. `cost` is always `null`: Codex reports none.

## Buffered vs Streaming Artifacts

By default, `a2a-codex` buffers the full response and publishes a single artifact at completion. This is compatible with the A2A Inspector and most orchestrators.

Set `features.streamArtifactChunks: true` (or `STREAM_ARTIFACTS=true`) to stream delta chunks as the model generates them. Use this only if your client handles `append: true` artifact updates correctly.

## Conversations and restarts

Messages that carry the same `contextId` continue the same Codex **thread**. The thread id (from the `thread.started` event, before any output) is bound to the `contextId` by core (`run.bind`) and the next message resumes it with the SDK's `resumeThread(id, options)`, so the model remembers earlier turns. The thread options (model, sandbox, approval policy, network, web search, additional directories) are per run and are passed on resume too. Turns of one context run one after the other (core's per-context lane); a message for a context that is busy waits for it.

A thread Codex no longer has (`codex exec resume` answers `no rollout found for thread id ...`, or the rollout file is gone) is not an error: core forgets the binding and runs the same turn once more on a fresh thread. This is reported only while the thread is being opened, before the turn publishes anything.

### What survives a restart

- Core ships only an in-memory `RunStore` (the record of which Codex thread belongs to which `contextId`). The `a2a-codex` CLI
  offers no persistent one, so **when run from the CLI nothing resumes after a restart**: the next message on a `contextId`
  starts a new Codex thread.
- Resume works only when you embed the wrapper and pass your own persistent `runStore` (an implementation of core's
  `RunStore` interface), and only while the context's binding has not expired (see the `session` settings):

  <!-- snippet-prelude: declare const MyPersistentRunStore: new () => NonNullable<NonNullable<Parameters<typeof import("a2a-codex").createA2AServer>[1]>["runStore"]>; -->
  ```typescript
  import { createA2AServer, resolveConfig } from "a2a-codex";

  const handle = await createA2AServer(resolveConfig("agent.json"), { runStore: new MyPersistentRunStore() });
  ```
- The A2A task store (what `tasks/get` and `tasks/list` read) is in memory unless you also pass your own `taskStore` (core's
  `TaskStore` interface, see the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
  taskStore })`. Task status, history and artifacts then survive a restart. Pass both: with a `taskStore` alone, a task the
  restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped. The CLI
  cannot configure either. One server process per task store.
- In-flight tasks do not survive a restart either way: the running turn is lost.
- A built-in persistent store is tracked in [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69).

- `session.reuseByContext: false` (or `session.ttl <= 0`) gives every task its own thread and binds nothing.
- `session.ttl` (default 1 hour) is the **maximum age** of a context's thread, as it always was: a context resumes its thread only while the thread is younger than `ttl`, however recently it was used; after that the next message starts a new thread.
- `session.idleTtl` (unset by default) is an optional **idle** expiry, measured from the last use of the context.
- `session.cleanupInterval` (default 5 minutes) is how often the wrapper forgets the bindings of contexts idle for longer than `ttl`. The threads stay on disk.
- Core's start-up validation of bindings (`validateBindingsOnStart`) is off, and neither the config file nor `createA2AServer` can turn it on. The provider does implement the check it needs (`probeSession`: it looks for the thread's rollout file under `$CODEX_HOME/sessions`, `~/.codex/sessions` by default, and says "unknown" when that directory cannot be read), for code that builds core's `RunRegistry` itself.

## A message for a running task: queue and interrupt

Send a second message to a task that is still running and choose what it means with the message metadata `urn:a2a-wrapper:delivery:v1`:

| Delivery | What happens in a2a-codex |
|---|---|
| `queue` (default) | The message waits (in core) and runs as the next turn of the same task, on the same thread. |
| `steer` | **Not supported by the exec SDK**: the running `codex exec` process cannot be talked to. Core says so honestly (`queued`, reason `steer-unsupported`) and runs the message as the next turn, like `queue`. |
| `interrupt` | The running turn is aborted (the CLI process is killed), then the message runs next on the same thread. |

The caller gets one `Message` carrying the result under `urn:a2a-wrapper:delivery-result:v1`. The two turns of a task publish their answers as separate `response` artifacts (`response-<taskId>-<turn>`).

## Cancellation

Call `CancelTask` (v1 JSON-RPC) or `tasks/cancel` (v0.3 JSON-RPC) to cancel an in-flight task. For HTTP+JSON, use `POST /a2a/rest/tasks/{taskId}:cancel` with v1 or `POST /a2a/rest/v1/tasks/{taskId}:cancel` with v0.3. Core publishes `canceled` at once; the wrapper aborts the signal it passed to the Codex `runStreamed` call, which kills the CLI process of the turn. The thread stays on disk and takes the next message of the context. Cancellation is idempotent — multiple calls for the same task ID are safe.

## Context API

| Endpoint | Method | Description |
|---|---|---|
| `/context` | `GET` | Read the pre-built `context.md` from the workspace |
| `/context/build` | `POST` | Run a read-only Codex thread that explores and describes the repository, write its answer to the context file, and return it |

POST body (optional): `{ "prompt": "Describe the API layer in detail." }`

`GET /context` returns the file `codex.contextFile` (default `context.md`) from the workspace as Markdown, or `404` when it does not exist. `POST /context/build` answers `{ status, message, response, context }`: `response` is the description Codex wrote and `context` the current content of the file (or `null`). The Codex thread is read-only, so the wrapper writes the answer to the file itself (overwriting an earlier one); `GET /context` then serves it. If Codex returns no text the call fails with `500` and nothing is written. `codex.contextFile` must name a file inside the workspace; the path is checked before Codex runs (a refused path costs no turn), and a symlink or junction that takes it outside the workspace is refused, for the write and for `GET /context` alike. The build thread uses Codex's own default model, not `codex.model`.

## CLI Reference

```
Usage: a2a-codex [options]
       a2a-codex models [--json] [options]

Commands:
  models [--json]              List the models your account can use, and exit (no server)

Options:
  --agent-json <path>          Path to agent JSON config file  (alias: --config)
  --config <path>              Path to agent JSON config file  (alias: --agent-json)
  --port <number>              A2A server port                 (default: 3020)
  --hostname <addr>            Bind address                    (default: 0.0.0.0)
  --advertise-host <host>      Hostname for agent card URLs    (default: localhost)
  --workspace <path>           Workspace directory (Git repo)  (alias: --working-dir)
  --working-dir <path>         Workspace directory (Git repo)  (alias: --workspace)
  --model <model>              Codex model                     (default: auto = first model your account lists;
                                                                list them with: a2a-codex models)
  --sandbox <mode>             Sandbox mode                    (read-only | workspace-write | danger-full-access)
  --interactions <mode>        auto | allow-all                (allow-all = danger-full-access, approvalPolicy never, network on)
  --agent-name <name>          Agent display name
  --agent-description <desc>   Agent description
  --stream-artifacts           Stream artifact chunks (spec-correct, streaming clients)
  --no-stream-artifacts        Buffer artifacts — Inspector-compatible (default)
  --log-level <level>          Log level: debug | info | warn | error  (default: info)
  --fetch-skills               Fetch and check what the "workspace" block names, print it and exit (no server)
  --help                       Show this help message
  --version                    Show version
```

Short forms: `-c` (`--config`), `-p` (`--port`), `-w` (`--workspace`), `-m` (`--model`), `-h`, `-v`. Unknown flags are ignored without an error. `--agent-name` and `--agent-description` each set only their own field. Without `--config` the server runs with the built-in defaults.

### List the models

```bash
a2a-codex models          # for a person
a2a-codex models --json   # for a program
```

Prints the models Codex lists for your account, best first, and which one `auto` takes. No server is started and nothing is sent to a model, so it costs nothing. The Codex that runs the turns is asked, with the sign-in and the config (`--config`) of the agent. With `codex.baseUrl` or another `model_provider` there is no list: Codex only knows the models of OpenAI.

With `--json` stdout has one line:

```json
{"schema":1,"agent":"a2a-codex","version":"…","ok":true,"models":[{"id":"…","name":"…","description":"…"}],"default":"…"}
```

It has one as well when there is no list. Then the exit code is `1`:

```json
{"schema":1,"agent":"a2a-codex","version":"…","ok":false,"code":"signed-out","message":"…"}
```

`auto` always works and is not in the list. `code` says why there is none: `signed-out`, `empty` (the account has no list), `unreachable` (the server of the config does not answer), `unsupported` (there is no way to list, so do not ask again) or `failed`.

## Bundled Example Agents

| Config | Port | Description |
|---|---|---|
| `agents/example/config.json` | 3020 | Workspace engineer — read + write access |
| `agents/read-only-reviewer/config.json` | 3022 | Code reviewer — read-only, no file writes |
| `agents/multi-agent/config.json` | 3021 | Lead engineer — delegates to sub-agents on ports 3010 and 3011 |

The configs are in the npm package. The `start.sh` next to each one calls `server.sh`, which exists only in a checkout of the repository (it is not published), and defaults `WORKSPACE_DIR` to the empty `workspace/` directory beside it, which is not a Git repository: set `WORKSPACE_DIR` to a real repository.

## Security Boundaries

```
OS / Container boundary
  │
  └─ Codex workspace boundary (sandboxMode)
       │
       └─ Individual MCP server permissions
```

1. **OS / container boundary** — The Docker image runs as a non-root `node` user. For `danger-full-access` mode, use an isolated container or VM with no access to host secrets.
2. **Codex workspace boundary** — `workspace-write` confines all file operations to `workingDirectory`. `read-only` prevents any writes. Both modes prevent access to directories outside the configured paths.
3. **MCP server permissions** — Each MCP server runs as a separate process (stdio) or connects to an external endpoint (http). Scope their permissions via the `args`, `env`, and `enabledTools` / `disabledTools` settings.
   In headless mode Codex cannot prompt, so MCP tools must be pre-approved or calls fail with `MCP tool call requires approval, but approval policy is never`. Set `defaultToolsApprovalMode: "approve"` on the server (or `toolApprovalModes: { "tool": "approve" }` per tool); values: `auto`, `prompt`, `writes`, `approve`. The `subAgents` bridge is pre-approved automatically.

The HTTP server itself has **no authentication**: anyone who can reach the port can send tasks and cancel them. `/context/build` is an experimental endpoint for internal testing and must not be exposed outside (it spends a model turn and overwrites the context file in the workspace). Keep it on a trusted network or behind a gateway that authenticates callers.

## Docker

Build from the repository root with `docker build -f a2a-codex/Dockerfile -t a2a-codex .`. Sign-in, volumes and options are in the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md).

## Programmatic API

```typescript
import { createA2AServer, resolveConfig } from "a2a-codex";

const config = resolveConfig("agents/example/config.json");
const handle = await createA2AServer(config);

// Graceful shutdown
process.on("SIGTERM", () => handle.shutdown());
```

`createA2AServer(config, options?)` takes `{ runStore?, taskStore?, eventTransport? }` and returns `{ provider, registry, server, app, eventTransport, shutdown }`: `provider` is the `CodexProvider` (a `ProviderExecutor` of `@a2a-wrapper/core`), `registry` core's run runtime. It validates the configuration, resolves the model and starts listening before it resolves; a bad configuration rejects the promise.

The package also exports `CodexProvider`, `SESSION_FORMAT`, `EventMapper`, `CODEX_BACKEND_PATHS`, `CODEX_CAPABILITIES`, `createCodexClient`, `DEFAULTS`, `resolveConfig`, `loadConfigFile`, `loadEnvOverrides`, `registryOptionsOf`, `buildAgentCard`, and the types `AgentConfig`, `CodexConfig`, `FeatureFlags`, `McpServerConfig`, `McpStdioServerConfig`, `McpHttpServerConfig`, `ServerHandle`, `CodexServerOptions`, `CodexProviderOptions`.

<!-- snippet-prelude: declare const handle: Awaited<ReturnType<typeof import("a2a-codex").createA2AServer>>; -->
```typescript
// Build a context summary of the repository
const summary = await handle.provider.buildContext();
console.log(summary);
```

### Breaking changes (major release) and migration

`CodexProvider` implements `@a2a-wrapper/core`'s `ProviderExecutor`; a2a-codex no longer depends on `@a2a-js/sdk` (only core does).

- **`CodexExecutor` and `SessionManager` are removed** (also from the deep import `a2a-codex/dist/codex/index.js`), with no shim. Use `CodexProvider` (a `ProviderExecutor`: `run`, `abort`, `abortOrphan`, `release`, `probeSession`) behind core's run runtime. It is not an SDK `AgentExecutor`: there is no `execute(ctx, bus)` or `cancelTask`; cancel and queueing go through the A2A endpoints (or core's `RunRegistry`).
- **`createA2AServer(config, options?)`** now takes `{ runStore?, taskStore?, eventTransport? }` and returns a `ProviderServerHandle` (`provider`, `registry`, `server`, `app`, `shutdown`; there is no `executor` any more). Use `handle.provider.buildContext()` where you used `executor.buildContext()`. Custom event transports are passed as `{ eventTransport }` (it used to be set on `executor.customTransport`).
- **Codex threads are resumed by id.** Before, a context kept its thread object in memory and `resumeThread` was never called (#100); now the thread id is bound to the `contextId` and resumed (with a durable `RunStore`, also across restarts: see "Conversations and restarts").
- **No A2A SDK types in the public API.** `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (plain data; the card served over HTTP is unchanged), and the server handle has `app`, `server`, `provider`, `registry`, `eventTransport` and `shutdown()`: `handle.executor` is no longer part of the type. Cancel, steering and replies go through the A2A endpoints or `handle.registry`; code that needs the SDK-typed objects uses `@a2a-wrapper/core/legacy`.
- The deep import `a2a-codex/dist/codex/prompt-builder.js` (a re-export of `extractUserText`) is removed; import `extractUserText` from `@a2a-wrapper/core/legacy`.
- `session.ttl` keeps its meaning (maximum age of a context's thread); `session.idleTtl` is new and optional.
- **`x-usage` is new, and is what the task spent.** Release 1.7.2 put no usage on the completed status (only Codex's raw `usage` in the `agent_finished` sideband event, which is still there). Codex reports `turn.completed.usage` as a running total of the whole thread, so core diffs the readings per thread and keeps the previous reading with the context binding (also across restarts with a durable store). A resumed thread whose previous reading was lost reports no tokens for that one task, then is exact.
- **A failed turn fails the task.** A stream that reports `turn.failed` now ends the task `failed` with the turn's error and a `code` (`auth`, `rate_limit`, `unavailable`, `backend`); it used to complete with an empty answer.
- **The response artifact id is `response-<taskId>-<turn>`**, so the turns of one task (queue, interrupt) do not replace each other's answer. Do not parse the old ids.
- **The default model is `auto`.** With no model configured, 1.7.2 let Codex use its own default (for example the one pinned in `~/.codex/config.toml`); now the wrapper picks the first model your account lists. Set `codex.model` or `CODEX_MODEL` to keep a specific one.
- **`@openai/codex-sdk` is `^0.171.0`** (it was `^0.137.0`), which bundles Codex CLI 0.171.0. Release 2.1.0 moved it on to `^0.174.0`: see [Upgrading to Codex 0.174](#upgrading-to-codex-0174).
- New and additive: `queue` / `interrupt` for a running task, MCP `defaultToolsApprovalMode` / `toolApprovalModes`, the `otel` config section, the `taskStore` and `runStore` options.

## Upgrading to Codex 0.174

`@openai/codex-sdk` is now `^0.174.0` (Codex CLI 0.174.0). The CLI changed three things that the wrapper compensates for:

- **Writable directories and resumed threads.** `codex exec resume` now restores the directories saved with the thread, so one you removed from `codex.additionalDirectories` would stay writable. The wrapper records them with the context binding and, when one was removed (or the binding was made by an older release), resumes with `sandbox_workspace_write.writable_roots` set from `codex.configOverrides` (default: none). That replaces the directories saved with the thread; `writable_roots` from `~/.codex/config.toml` does not apply to turns resumed this way. For a binding made by an older release that is the first resumed turn.
- **MCP servers that start slowly.** Codex now runs a turn without a server that is not ready after 1 second. When the wrapper configures MCP servers it sets `mcp_optional_startup_grace_ms = 0`, so a turn waits for them (up to `startupTimeoutSec`). Set the key in `codex.configOverrides` to choose another value. Servers configured only in `~/.codex/config.toml` follow Codex's own setting.
- **`approvalPolicy: "on-failure"`** is now honored by `codex exec` as `on-request`. The wrapper keeps passing `never`.

## Live Smoke Test

```bash
# Start an agent with a test repository
export OPENAI_API_KEY=sk-...
export WORKSPACE_DIR=/tmp/test-repo
git init /tmp/test-repo
echo "console.log('hello')" > /tmp/test-repo/index.js

node dist/cli.js --config agents/read-only-reviewer/config.json &
SERVER_PID=$!

# Wait for startup
sleep 3

# Fetch agent card
curl -s http://localhost:3022/.well-known/agent-card.json | jq .name

# Send a task
curl -s -X POST http://localhost:3022/a2a/jsonrpc \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"kind":"message","messageId":"test-1","role":"user","parts":[{"kind":"text","text":"What does this repository do?"}],"contextId":"ctx-1"}}}' \
  | jq .

kill $SERVER_PID
```

`node dist/cli.js` needs a checkout of the repository that has been built (`npm run build`); with the npm package, run `a2a-codex` instead. `npm test` runs unit tests against a fake Codex client only; there is no live integration test in the package.

## Known Limitations

- **SSE-only MCP not supported.** MCP servers that only expose an SSE transport cannot be used. Use `stdio` or Streamable HTTP (`type: "http"`) instead.
- **Interactive approvals not supported.** `approvalPolicy: "on-request"` is rejected at startup. Headless A2A execution cannot present approval prompts to a human. Use `"never"` (default) for automated operation.
- **Buffered mode is the safe default.** `streamArtifactChunks: false` is the default. Some A2A clients (including the A2A Inspector) work best with complete, non-appending artifacts. Enable streaming only if your client handles `append: true` artifact updates.
- **MCP config is baked at startup.** MCP servers are registered with the Codex SDK at construction time. Runtime MCP registration is not possible — all servers must be declared in `config.json` before the agent starts.
- **One thread per A2A context.** Each A2A `contextId` maps to exactly one Codex thread (resumed by id, also after a restart when the run store is durable). Turns within a context are serialized by core's lane. Concurrent turns on the same context are queued, not parallelized.
- **No steering, no approvals.** The exec SDK cannot talk to a running turn and cannot ask a person: `steer` is answered by core with an honest `queued` (`steer-unsupported`) and `interrupt` aborts the turn; the `interactions` section only knows `auto` and `allow-all`, and there is no `input-required`. Both would need Codex's experimental app-server protocol, which this wrapper does not use for turns.
- **`timeouts.prompt` is not applied** (it never was for Codex): a turn runs until Codex ends it or the task is canceled.
- **Text only.** Only the text parts of a message are sent to Codex; file and data parts are ignored. The answer is one text artifact; there is no structured (JSON schema) output.
- **No cost in usage.** `x-usage` has token counts only.
- **No authentication** on the HTTP endpoints, and the task and run stores are in memory unless you embed the wrapper and pass your own.
- In `streamArtifactChunks` mode the stored task holds the response text twice (the chunks, then the last-chunk marker with the full text, both appended). This is the behaviour of earlier releases and is kept.
- **Docker: Codex's own sandbox cannot start in a container.** The image therefore runs with `interactions.mode: "allow-all"` (`sandboxMode: "danger-full-access"`, network on) and treats the container as the sandbox; see the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md#the-container-is-the-sandbox).
- **ChatGPT subscription: OAuth tokens expire.** When using ChatGPT Plus/Pro authentication (via `codex login`), the tokens in `~/.codex/auth.json` are short-lived. When they expire the agent returns auth errors; re-run `codex login` on the host to refresh. For long-running or unattended deployments, `OPENAI_API_KEY` is more reliable.
- **ChatGPT subscription: model.** The default `auto` picks a model your account lists, so the desktop app's default in `~/.codex/config.toml` is ignored. A model you pin yourself must be in `codex debug models`; Codex rejects others with "model not supported when using Codex with a ChatGPT account".

## License

[MIT](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE) © Shashi Kanth
