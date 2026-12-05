# a2a-antigravity

[![npm version](https://img.shields.io/npm/v/a2a-antigravity.svg)](https://www.npmjs.com/package/a2a-antigravity)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

Google Antigravity is an agent runtime for Gemini-backed local and remote
software engineering workflows. It exposes repository tools, policy controls,
hooks, MCP integration, and multi-turn agent sessions through the
`google-antigravity` Python SDK.

**a2a-antigravity** exposes Antigravity as a standalone, interoperable agent via
the [A2A protocol](https://github.com/google-deepmind/a2a). Drop a JSON config
file in, get a spec-compliant A2A server out. Any orchestrator that speaks A2A
can discover and call it without embedding Antigravity-specific integration
code.

> **What is different here:** the public wrapper is Node/TypeScript, but the
> Antigravity SDK is Python. This package runs the A2A HTTP server in Node and
> starts a private Python subprocess for `google-antigravity`. The subprocess is
> managed over a small JSONL bridge; it is not a public API surface.

> **The pattern:** MCP is the vertical rail — how agents access tools. A2A is
> the horizontal rail — how agents talk to each other. This library adds the
> horizontal rail to Google Antigravity.

**Features:**
- Native [A2A v1.0](https://a2a-protocol.org) protocol, backward compatible with v0.3.x clients — Agent Card, JSON-RPC, REST, and SSE-compatible behavior, all provided by `@a2a-wrapper/core`
- Powered by the Google Antigravity Python SDK through a private Python bridge
- Explicit `a2a-antigravity setup` command for managed Python virtualenv creation
- Gemini API key and Vertex/ADC auth modes exposed through JSON/env/CLI config
- Tested with `gemini-3.1-flash-lite`
- Antigravity policy support, including `run_command` enablement for trusted workspaces
- MCP server config passthrough for Antigravity-supported stdio and Streamable HTTP transports
- Multi-turn context continuity — each A2A `contextId` is bound to an Antigravity conversation; resume after a restart needs your own persistent `runStore` and `saveDir` (see [Sessions and resume](#sessions-and-resume))
- Sideband trace artifacts for lifecycle, tool-call start, usage, errors, and structured output
- JSON config file with layered overrides (JSON → env vars → CLI flags)
- TypeScript source with full type declarations

## Why a Node wrapper around a Python subprocess?

The rest of this monorepo exposes A2A servers from Node packages. Antigravity's
public SDK surface is Python. Keeping the public server in Node gives
orchestrators the same A2A HTTP surface, packaging model, config layering, and
sideband event conventions as `a2a-codex`, `a2a-copilot`, and `a2a-opencode`,
while letting the Python subprocess own SDK-specific session and tool behavior.

This split is intentionally narrow:

- `@a2a-wrapper/core` owns everything A2A (agent card, task lifecycle, cancel,
  queueing, context binding); this package owns config loading and the mapping of
  bridge events.
- Python owns `google-antigravity` imports, `LocalAgentConfig`, sessions, chats,
  built-in tools, policies, and SDK-native chunks.
- The bridge protocol is JSONL over stdio and treated as an internal boundary.

## Works with agent frameworks

This library complements — not replaces — frameworks like LangGraph, Google ADK,
Microsoft Agent Framework, and CrewAI. Use those frameworks for orchestration,
state, and memory control. Use `a2a-antigravity` as the execution node they call.

```
LangGraph / ADK / Microsoft Agent Framework
        (state, memory, flow control)
                    ↓
              A2A Protocol
                    ↓
            a2a-antigravity
       (Node A2A server + Python SDK bridge)
                    ↓
          Google Antigravity SDK / Gemini
```

## Quick Start

```bash
# Install globally
npm install -g a2a-antigravity

# Create the managed Python environment once
a2a-antigravity setup

# Run the bundled example agent
export GEMINI_API_KEY=...
export WORKSPACE_DIR=/path/to/your/repo
a2a-antigravity --config "$(npm root -g)/a2a-antigravity/agents/example/config.json"
```

Or run without installing globally:

```bash
npx a2a-antigravity setup
GEMINI_API_KEY=... WORKSPACE_DIR=/path/to/repo npx a2a-antigravity --workspace /path/to/repo   # or --config ./config.json
```

The agent card is available at
`http://localhost:3040/.well-known/agent-card.json`.

## Tested With

| Component | Version |
|---|---|
| Google Antigravity Python SDK | **0.1.24** |
| Gemini model | **gemini-3.1-flash-lite** |
| A2A protocol | **v1.0 (native) + v0.3.x (backward compatible)** |
| Node.js | **>=20** |
| Python | **>=3.10** |

Other versions may work, but the above combination is what has been tested
end-to-end.

## Architecture

```
A2A Client (Orchestrator / Inspector / curl)
  │
  │  JSON-RPC or REST over HTTP
  ▼
Express Server  (a2a-antigravity, Node/TypeScript)
  │  ├─ /.well-known/agent-card.json  → Agent Card
  │  ├─ /a2a/jsonrpc                  → JSON-RPC  (message/send, message/stream, …)
  │  ├─ /a2a/rest                     → REST handler
  │  └─ /health                       → Health check
  │
  │  @a2a-wrapper/core  run runtime (task lifecycle, cancel, queue, context binding)
  ▼
AntigravityProvider  (core's ProviderExecutor)
  │  ├─ AntigravityTurn  — one turn: bridge events → artifacts, usage, completion
  │  ├─ EventMapper      — bridge events → sideband trace events
  │  └─ BridgeClient     — JSONL over stdio (protocol version 2)
  ▼
Private Python subprocess
  │  ├─ src/antigravity/python/bridge.py
  │  ├─ google-antigravity LocalAgentConfig
  │  ├─ Agent.chat(...)
  │  └─ SDK chunks: text, thoughts, tool calls, usage, structured output
  ▼
Google Antigravity SDK
  │  ├─ Gemini / Vertex model access
  │  ├─ Built-in tools such as run_command, view_file, edit_file
  │  └─ MCP servers configured through LocalAgentConfig
```

## Installation

```bash
# npm
npm install a2a-antigravity

# yarn
yarn add a2a-antigravity

# pnpm
pnpm add a2a-antigravity
```

## Release Channels

| Channel | Install | Cadence |
|---|---|---|
| Stable | `npm install a2a-antigravity` | Manually reviewed and approved — see [Release Process](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/CONTRIBUTING.md#release-process) |
| Canary | `npm install a2a-antigravity@canary` | Every merge to `main` that passes CI |

Canary builds publish automatically after each merge, tagged like `a2a-antigravity@0.2.1-canary-20260812081117`. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-antigravity` always resolves to the latest stable release regardless of how many canaries have shipped since.

## Python Runtime Setup

`a2a-antigravity` is published as an npm package, but the Antigravity runtime is
the Google Antigravity Python SDK. The npm install does not create a Python
environment or run `pip` automatically. Run the explicit setup command once:

```bash
npx a2a-antigravity setup
```

`setup` creates a managed Python virtual environment in the user's cache
directory and installs the bundled `requirements.txt`
(`google-antigravity==0.1.24`). Later server starts automatically use this
managed environment when `ANTIGRAVITY_PYTHON`, `--python`, and
`antigravity.pythonPath` are not set.

Useful setup options:

```bash
npx a2a-antigravity setup --python /path/to/python3
npx a2a-antigravity setup --venv-dir /path/to/venv
npx a2a-antigravity setup --force
```

If you prefer to manage Python yourself, install the SDK in the Python
environment used by `antigravity.pythonPath` or `ANTIGRAVITY_PYTHON`:

```bash
python3 -m pip install google-antigravity
```

Then run with:

```bash
ANTIGRAVITY_PYTHON=/path/to/venv/bin/python a2a-antigravity --config agents/example/config.json
```

## Python Subprocess Lifecycle

The Python bridge is a private child process owned by the Node server. The
wrapper handles the normal production failure paths:

- Startup validates that the selected Python can import `google.antigravity`;
  otherwise the server fails fast with a setup-focused error.
- Bridge spawn errors and unexpected bridge exits are logged and reject any
  pending or active agent requests instead of hanging callers.
- Shutdown sends a bridge `shutdown` command, closes stdin so the Python read
  loop can exit naturally, waits for process close, then escalates to `SIGTERM`
  and `SIGKILL` if needed.
- CLI `SIGINT`, `SIGTERM`, and `SIGHUP` handlers close the HTTP server before
  shutting down the provider and bridge.

Live smoke tests covered both parent and child failure paths:

- Sending `SIGTERM` to the Node server closed the HTTP server and removed the
  Python child process.
- Killing the Python bridge with `SIGKILL` logged the bridge exit, kept the Node
  server alive, and `/health` continued to respond.

Operational limits still apply. If the Node process is terminated with
`SIGKILL`, the runtime cannot run cleanup handlers. If Antigravity or a tool
starts detached grandchildren, killing the direct Python bridge may not clean up
that unrelated process tree. For heavily sandboxed command execution, combine
Antigravity policy controls with your platform's process supervision, job
objects, containers, or cgroups.

## Usage

### CLI

```bash
a2a-antigravity --config agents/example/config.json
```

Full flag reference:

```
a2a-antigravity [options]
       a2a-antigravity setup [options]

  --config, --agent-json <path>  JSON agent config file
  --port <number>                A2A server port                 (default: 3040)
  --hostname <addr>              Bind address                    (default: 0.0.0.0)
  --advertise-host <host>        Hostname for agent card URLs    (default: localhost)
  --workspace <path>             Primary Antigravity workspace
  --model <model>                Antigravity/Gemini model
  --auth-mode <mode>             sdkDefault | apiKey | adc
  --api-key <key>                Gemini API key                  (prefer GEMINI_API_KEY)
  --project <id>                 Vertex/ADC project
  --location <region>            Vertex/ADC location
  --python <path>                Python executable for the bridge
  --stream-artifacts             Stream artifact chunks
  --no-stream-artifacts          Buffer artifacts (default)
  --log-level <level>            debug | info | warn | error
  --help                         Show this help
  --version                      Show version

Setup options:
  setup --python <path>          Python 3.10+ executable used to create the managed venv
  setup --venv-dir <path>        Override managed venv directory
  setup --force                  Recreate the managed venv before installing requirements
```

### Programmatic API

```typescript
import { createA2AServer, resolveConfig } from "a2a-antigravity";

const config = resolveConfig("agents/example/config.json");
const handle = await createA2AServer(config);

console.log("Antigravity A2A server running");
await handle.shutdown();
```

`createA2AServer(config, { runStore?, taskStore?, eventTransport? })` returns core's provider
server handle (`app`, `server`, `provider`, `registry`, `eventTransport`, `shutdown()`).
`AntigravityProvider` implements core's `ProviderExecutor`, so it can also be
served with core's own factory.

## Sessions and resume

A `contextId` is bound to the Antigravity SDK conversation of its first message.
The SDK assigns the conversation id during that message; the wrapper stores it
before any output is published. While the server runs, the SDK session (agent) of
a bound context stays open for its next message.

- `session.reuseByContext` (default `true`): `false` gives every task a new
  conversation.
- `session.ttl` (default 1 hour): the maximum **age** of a context's conversation,
  from its creation. `0` or less: never reuse.
- `session.idleTtl` (optional, new): also expire a context unused for this long.
- `session.cleanupInterval` (default 5 minutes): how often idle contexts are
  swept and their sessions closed.

### What survives a restart

- Core ships only an in-memory `RunStore` (the record of which Antigravity conversation belongs to which `contextId`). The `a2a-antigravity` CLI
  offers no persistent one, so **when run from the CLI nothing resumes after a restart**: the next message on a `contextId`
  starts a new Antigravity conversation.
- Resume works only when you embed the wrapper and pass your own persistent `runStore` (an implementation of core's
  `RunStore` interface), and only while the context's binding has not expired (see the `session` settings):

  <!-- snippet-prelude: declare const MyPersistentRunStore: new () => NonNullable<NonNullable<Parameters<typeof import("a2a-antigravity").createA2AServer>[1]>["runStore"]>; -->
  ```typescript
  import { createA2AServer, resolveConfig } from "a2a-antigravity";

  const handle = await createA2AServer(resolveConfig("agent.json"), { runStore: new MyPersistentRunStore() });
  ```

  Also set `antigravity.saveDir`, where the SDK keeps its conversations. Without it each session uses a temporary directory
  and the conversation is lost with the process (this includes a restart of the Python process alone).
- One exception: with `antigravity.saveDir` and a fixed `antigravity.conversationId`, that conversation is resumed after a
  restart, also from the CLI, but **only if it already exists in `saveDir`**. The option cannot create a conversation with an
  id of your choice: with an id that does not exist there, every message fails with the SDK's error
  `conversation "<id>" not found in "<saveDir>" (cannot resume)`. To get an id, run once with `saveDir` and without
  `conversationId`, send a message, and take the name of the `<id>.db` file (32 hexadecimal characters) written to
  `saveDir`. (Checked with `google-antigravity` 0.1.24 on Windows.)
- The A2A task store (what `tasks/get` and `tasks/list` read) is in memory unless you also pass your own `taskStore` (core's
  `TaskStore` interface, see the [core README](../packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
  taskStore })`. Task status, history and artifacts then survive a restart. Pass both: with a `taskStore` alone, a task the
  restart interrupted is only marked failed when a client next asks for it, and its backend run is not stopped. The CLI
  cannot configure either. One server process per task store.
- In-flight tasks do not survive a restart either way: the running turn is lost.
- A built-in persistent store is tracked in [#69](https://github.com/shashikanth-gs/a2a-wrapper/issues/69).

When a bound conversation cannot be resumed because it does not exist, the turn
runs on a new conversation. A resume that fails for another reason (for example a
corrupt or locked conversation file) fails the task, and keeps failing for that
context until its binding expires (`session.ttl`).

With `antigravity.conversationId` all contexts share that one fixed conversation
(it must already exist in `saveDir`, see [What survives a restart](#what-survives-a-restart); the wrapper
logs a warning at start-up when `saveDir` is not set, because every
message then fails with "cannot resume"). No context is bound, `reuseByContext`, `ttl` and
`idleTtl` do not apply, and every message opens its own SDK session on it.

After a server restart a task found still active is reported as stopped: the
Python process died with the server. This is best effort; a harness or tool
process that outlived the server is not looked for.

## Messages to a running task, cancel and timeouts

- The wrapper has no native steering. A message sent to a running task is queued
  by core and runs as the next turn (`steer` is answered `steer-unsupported`);
  `interrupt` halts the turn and runs the message next on the same conversation
  (a new one if the bridge did not answer the halt: that session is discarded).
- Cancel sends the SDK's halt request. A canceled task that is still waiting its
  turn is never started. If the bridge does not end the turn within about 5
  seconds, its session is abandoned and closed.
- `timeouts.prompt` halts the turn the same way and fails the task with code
  `timeout`.

## Permissions and questions

None reach the A2A caller. The bridge installs no ask or approval handler in the
SDK: `antigravity.policies` allows or denies tools, a denial is visible only to
the model, and a task never becomes `input-required`.

## Breaking changes and migration

This major release moves the wrapper onto `@a2a-wrapper/core`'s provider contract.
The HTTP/A2A surface, config file, CLI and environment variables are compatible.

| Before | After |
|---|---|
| `AntigravityExecutor`, `SessionManager` exports | removed; use `AntigravityProvider` |
| `createA2AServer(config)` returns a handle with `executor: AntigravityExecutor` | `createA2AServer(config, { runStore?, taskStore?, eventTransport? })` returns `{ app, server, provider, registry, shutdown }` (no `executor`) |
| `executor.customTransport` | `createA2AServer(config, { eventTransport })` |
| `executor.execute` / `cancelTask` | serve through the server or core's `RunRegistry` |
| `BridgeClient.openSession(sessionId, contextId)` | `openSession(sessionId, { conversationId? })` |
| bridge protocol version 1 (custom `antigravity.bridgePath`) | version 2 |
| `@a2a-js/sdk` a dependency of this package | not any more |

**No A2A SDK types in the public API.** `buildAgentCard` returns `@a2a-wrapper/core`'s own `AgentCard` type (plain data; the card
served over HTTP is unchanged), and the server handle has `app`, `server`, `provider`, `registry`, `eventTransport` and
`shutdown()`: `handle.executor` is no longer part of the type. Cancel, steering and replies go through the A2A endpoints or
`handle.registry`; code that needs the SDK-typed objects uses `@a2a-wrapper/core/legacy`.

Client-visible differences:

- The redundant `submitted` status after the initial task is gone.
- A completed status also carries `urn:a2a-wrapper:usage:v1`; a failed status
  carries `code` (`auth`, `backend`, `invalid_request`, `rate_limit`, `timeout`,
  `unavailable`).
- The response artifact id is `response-<taskId>-<turn>`.
- `agent_finished` now follows the artifacts of the events before it.
- A bridge that dies or a prompt timeout closes the lifecycle with `agent_error`.
- A turn the backend cancels on its own fails the task (before: `canceled`).
- Cancel publishes `canceled` once, and a canceled queued turn never runs.
- `subAgents` no longer fails start-up with the reserved `a2a-subagents` key.

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Yes for `apiKey` auth | Gemini Developer API / AI Studio key |
| `WORKSPACE_DIR` | Yes* | Workspace directory Antigravity can operate in |
| `ANTIGRAVITY_MODEL` / `GEMINI_MODEL` | No | Override model, e.g. `gemini-3.1-flash-lite` |
| `ANTIGRAVITY_AUTH_MODE` | No | `sdkDefault`, `apiKey`, or `adc` |
| `ANTIGRAVITY_PYTHON` | No | Explicit Python executable for the bridge |
| `A2A_ANTIGRAVITY_HOME` | No | Base directory for managed Python environment |
| `A2A_ANTIGRAVITY_VENV` | No | Exact managed Python virtualenv directory |
| `GOOGLE_CLOUD_PROJECT` / `GOOGLE_PROJECT` | Required for `adc` | Vertex project |
| `GOOGLE_CLOUD_LOCATION` / `GOOGLE_LOCATION` | Required for `adc` | Vertex location |
| `PORT` | No | A2A server port |
| `HOSTNAME` | No | Bind address |
| `ADVERTISE_HOST` | No | Hostname embedded in agent card URLs |
| `STREAM_ARTIFACTS` | No | Set `"true"` to stream artifact chunks |
| `LOG_LEVEL` | No | `debug` \| `info` \| `warn` \| `error` |

*Can also be set via `antigravity.workingDirectory` in config or `--workspace`.

## Model Access

The wrapper supports the auth surfaces exposed by the current Python SDK:

- `sdkDefault`: omit provider auth fields and let the SDK read environment/defaults.
- `apiKey`: Gemini Developer API / AI Studio key via `GEMINI_API_KEY` or `provider.apiKey`.
- `adc`: Vertex / Gemini Enterprise Agent Platform with Application Default Credentials.

Google AI Pro/Ultra product-login OAuth is not exposed by `google-antigravity`
0.1.24 as a public Python SDK config surface, so this wrapper does not implement
an unofficial subscription-login path.

## Local Development

```bash
GEMINI_API_KEY=... WORKSPACE_DIR=/path/to/repo npm run dev -w a2a-antigravity -- --config agents/example/config.json
```

Vertex/ADC:

```bash
gcloud auth application-default login
npm run dev -w a2a-antigravity -- \
  --workspace /path/to/repo \
  --auth-mode adc \
  --project my-gcp-project \
  --location us-central1
```

## Example Configs

The default example uses Gemini API key auth, reads the key from
`GEMINI_API_KEY`, and pins the tested Flash-Lite model:

```json
{
  "antigravity": {
    "workingDirectory": "${WORKSPACE_DIR}",
    "model": "gemini-3.1-flash-lite",
    "provider": {
      "authMode": "apiKey",
      "apiKey": "${GEMINI_API_KEY}"
    }
  }
}
```

Run it from the monorepo:

```bash
GEMINI_API_KEY=... WORKSPACE_DIR="$PWD" npm run dev -w a2a-antigravity -- --config agents/example/config.json
```

The repository also includes
`agents/example/config.run-command.json`, which keeps the same model and auth
but enables Antigravity shell command execution with:

```json
{
  "antigravity": {
    "policies": {
      "mode": "allowAll"
    }
  }
}
```

Use that config only in trusted workspaces. It lets the agent execute local
commands through Antigravity's built-in `run_command` tool.

```bash
GEMINI_API_KEY=... WORKSPACE_DIR="$PWD" npm run dev -w a2a-antigravity -- --config agents/example/config.run-command.json
```

Or, from the example directory:

```bash
cd a2a-antigravity/agents/example
GEMINI_API_KEY=... CONFIG_FILE="$PWD/config.run-command.json" ./start.sh
```

## Model Notes

Live tests confirmed the wrapper works with `gemini-3.1-flash-lite` through the
Google Antigravity SDK and Gemini API key auth. The request completed through
the A2A JSON-RPC endpoint and usage telemetry reported
`model: "gemini-3.1-flash-lite"`.

`gemini-3.5-flash` is listed by Google as a Flash model, but
`gemini-3.5-flash-lite` was not available from the Gemini model list at the
time of testing. A real request using `gemini-3.5-flash-lite` reached Gemini and
returned `404 NOT_FOUND`. Use Google's Gemini model documentation to confirm
current model IDs before changing the example:

- https://ai.google.dev/gemini-api/docs/models
- https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite

## Command Policy and `run_command`

The Antigravity SDK default policy denies `run_command` unless command execution
is explicitly allowed. With the default example config, the model can attempt a
shell command, and the wrapper emits a sideband tool-start event, but the SDK
denies execution.

For example, asking the agent to check system date/time and free disk space made
it attempt:

```text
date && df -h .
```

With the default config, the final response reported that `run_command` was
blocked by policy, so the agent could not read the date or disk details.

With `agents/example/config.run-command.json`, the same request succeeded. A
live test observed:

```text
Thu Jul 9 15:26:50 IST 2026
/dev/disk3s5   926Gi   292Gi   613Gi    33% ... /System/Volumes/Data
```

The wrapper supports these policy modes under `antigravity.policies`:

- `sdkDefault`: omit SDK policy config and use Antigravity defaults.
- `allowAll`: pass `policy.allow_all()`; this allows `run_command`.
- `denyAll`: pass `policy.deny_all()`.
- `custom`: pass explicit allow/deny rules.

For a deny-by-default config that allows only shell commands:

```json
{
  "antigravity": {
    "policies": {
      "mode": "custom",
      "rules": [
        { "decision": "allow", "tool": "run_command" },
        { "decision": "deny", "tool": "*" }
      ]
    }
  }
}
```

Refer to Google's Antigravity SDK documentation for the authoritative policy
semantics, priority rules, and safety guidance:

- https://antigravity.google/docs/sdk/overview
- https://github.com/google-antigravity/antigravity-sdk-python/blob/main/google/antigravity/hooks/README.md
- https://github.com/google-antigravity/antigravity-sdk-python/blob/main/google/antigravity/tools/README.md
- https://raw.githubusercontent.com/google-antigravity/antigravity-sdk-python/main/google/antigravity/hooks/policy.py

## Sideband Events

When `events.transport` is `"a2a"`, sideband events are returned as A2A
`trace.*` artifacts. In live tests, the Antigravity wrapper emitted:

- `trace.lifecycle`: agent start and finish.
- `trace.mcp.start`: built-in tool call start, including `tool:
  "run_command"` and arguments such as `command_line` and `working_dir`.
- `trace.usage`: token usage and model name.

Current limitation found in testing: command output did not appear as a separate
tool-result sideband artifact. When `run_command` was allowed, the command
output appeared in the final `response` artifact. No `trace.thinking` artifact
was observed with `gemini-3.1-flash-lite` for the command test.

Example JSON-RPC request for checking the command path:

```bash
curl -s -X POST http://localhost:3040/a2a/jsonrpc \
  -H 'content-type: application/json' \
  -d '{
    "jsonrpc": "2.0",
    "id": "sideband-1",
    "method": "message/send",
    "params": {
      "message": {
        "kind": "message",
        "messageId": "msg-sideband-1",
        "role": "user",
        "parts": [
          {
            "kind": "text",
            "text": "Use local tools to check the current system date/time and free disk space for the current workspace filesystem. Run commands equivalent to date and df -h . Then report what succeeded and any permission failures."
          }
        ],
        "contextId": "ctx-sideband-1"
      }
    }
  }'
```

## Config Shape

Common wrapper concerns stay top-level: `agentCard`, `server`, `session`,
`features`, `timeouts`, `logging`, `events`, `memory`, `mcp`, and `subAgents`.

Antigravity-specific runtime settings live under `antigravity`. Provider/model
auth and routing stay under `antigravity.provider`.

Unset SDK-owned fields are omitted from the Python bridge config so SDK defaults
remain authoritative.

## Related Packages

This package is part of the [a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper) monorepo:

| Package | Description |
|---|---|
| [`@a2a-wrapper/core`](https://www.npmjs.com/package/@a2a-wrapper/core) | Shared infrastructure (logging, config, server, events, session, CLI) |
| [`a2a-copilot`](https://www.npmjs.com/package/a2a-copilot) | A2A wrapper for GitHub Copilot |
| [`a2a-opencode`](https://www.npmjs.com/package/a2a-opencode) | A2A wrapper for OpenCode |
| [`a2a-claude`](https://www.npmjs.com/package/a2a-claude) | A2A wrapper for Claude |
| [`a2a-codex`](https://www.npmjs.com/package/a2a-codex) | A2A wrapper for OpenAI Codex |

## What was verified live

Checked with `google-antigravity` 0.1.24 and `gemini-3.1-flash-lite` (Gemini API
key, Windows): blocking and streamed turns, memory across turns of a context,
resume by conversation id after a wrapper restart, cancel and a follow-up on the
same conversation, queue (steer fallback) and interrupt, an MCP stdio tool call,
and usage, which the SDK reports **per turn** (input tokens of three turns of one
conversation: 7493, 7574, 7653).

**Not** checked: structured output, thought events (this model produced none),
built-in tools such as `run_command`, Vertex/ADC, Linux and macOS, and whether the
model backend stops generating after a halt request (the turn itself ends within
milliseconds).

The tests include a real bridge subprocess over a fake SDK, and an opt-in test
against the real SDK (`A2A_ANTIGRAVITY_REAL_SDK_PYTHON`).

## Contributor Notes

This package intentionally has two runtimes:

- Node/TypeScript is the public package surface. Keep A2A protocol handling,
  config loading, server behavior, and npm-facing CLI UX here.
- Python is the private SDK adapter. Keep it small and focused on translating
  JSONL bridge commands into `google-antigravity` SDK calls.

When adding Antigravity SDK features, prefer extending the typed JSON config and
bridge protocol narrowly instead of exposing Python internals directly. If the
SDK changes policy names, model behavior, hook semantics, or built-in tool
payloads, update this README and the example configs with the tested behavior.
