# a2a-antigravity

[![npm version](https://img.shields.io/npm/v/a2a-antigravity.svg)](https://www.npmjs.com/package/a2a-antigravity)
[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)

> Part of **[a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper#readme)**: the same A2A server for GitHub Copilot, Claude, OpenCode, Codex and Antigravity. [Quickstart](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/quickstart.md) · [Choose a provider](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/getting-started/choose-a-provider.md) · [Configuration reference](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/reference/configuration.md) · [Security](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/security.md) · [All docs](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/README.md)
>
> Upgrading from 0.2.x? See [Upgrading](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/upgrading.md).

Google Antigravity is an agent runtime for Gemini-backed local and remote
software engineering workflows. It exposes repository tools, policy controls,
hooks, MCP integration, and multi-turn agent sessions through the
`google-antigravity` Python SDK.

**a2a-antigravity** exposes Antigravity as a standalone, interoperable agent via
the [A2A protocol](https://a2a-protocol.org). Drop a JSON config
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
- Gemini API key and Vertex/ADC auth modes through JSON/env/CLI config (Vertex/ADC credentials are passed through to the SDK)
- Tested with `gemini-3.1-flash-lite`
- Antigravity policy support, including `run_command` enablement for trusted workspaces
- MCP server config passthrough for Antigravity-supported stdio and Streamable HTTP transports
- Multi-turn context continuity — each A2A `contextId` is bound to an Antigravity conversation; resume after a restart needs your own persistent `runStore` and `saveDir` (see [Sessions and resume](#sessions-and-resume))
- Sideband trace artifacts for lifecycle, tool-call start, thoughts, usage, errors, and structured output
- Permission requests and the model's questions can go to the A2A client (`interactions.mode: "ask"`, see [Permissions and questions](#permissions-and-questions-interactions))
- Token usage per turn on the completed status (`x-usage` and `urn:a2a-wrapper:usage:v1`); the SDK reports no cost
- Optional OpenTelemetry tracing of the wrapper (`otel` config, see [the Observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md)); the Antigravity SDK itself is not instrumented (no backend passthrough)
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

For the `agy` executable, see the [Antigravity CLI ACP example](../examples/acp/). It uses the CLI’s own sign-in and runs `agy acp` through `a2a-acp`.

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
GEMINI_API_KEY=... npx a2a-antigravity --workspace /path/to/repo   # or --config ./config.json
```

Without `--config` the built-in defaults apply: auth mode `sdkDefault` (the SDK reads `GEMINI_API_KEY` from the
environment itself), the SDK's default model and the SDK's default command policy. Python 3.10 or newer must be installed
for `setup`.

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

This is the combination the wrapper is developed and run against (with a Gemini API key). The status of each option is
listed in [Status of individual options](#status-of-individual-options).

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
  │  └─ BridgeClient     — JSONL over stdio (protocol version 3)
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

Canary builds publish automatically after each merge, versioned as the next release plus a timestamp. They're unreviewed and have no changelog entry — useful for trying a fix ahead of a stable release, not for production. `npm install a2a-antigravity` always resolves to the latest stable release regardless of how many canaries have shipped since.

This README describes the 1.0.0 major release. Coming from 0.2.x, see [Breaking changes and migration](#breaking-changes-and-migration).

## Python Runtime Setup

`a2a-antigravity` is published as an npm package, but the Antigravity runtime is
the Google Antigravity Python SDK. The npm install does not create a Python
environment or run `pip` automatically. Run the explicit setup command once:

```bash
npx a2a-antigravity setup
```

`setup` needs Python 3.10 or newer. It looks for one (`$PYTHON`, `python3.14` down to `python3.10`, `python3`, `python`,
then common Homebrew and `/usr/local` paths; or exactly the one given with `--python`), creates a managed Python virtual
environment, upgrades `pip` in it, installs the bundled `requirements.txt` (`google-antigravity==0.1.24` with every dependency pinned) and checks that
`google.antigravity` can be imported. It needs network access to PyPI.

`requirements.txt` is generated from `requirements.in`. To change a version, edit `requirements.in` and run the command
in the header of `requirements.txt` (needs [uv](https://docs.astral.sh/uv/)); add `--upgrade` to refresh the dependencies.

The managed environment is, most specific first: `$A2A_ANTIGRAVITY_VENV` (the exact directory) if set, else
`$A2A_ANTIGRAVITY_HOME/venv` if set, else the directory the last `setup --venv-dir` used, else
`%LOCALAPPDATA%\a2a-antigravity\venv` (Windows), `~/Library/Caches/a2a-antigravity/venv` (macOS)
or `${XDG_CACHE_HOME:-~/.cache}/a2a-antigravity/venv` (Linux). Before 1.0.0 `A2A_ANTIGRAVITY_HOME` won over
`A2A_ANTIGRAVITY_VENV` when both were set.

Later server starts automatically use this managed environment when it exists and no Python was chosen explicitly:
`ANTIGRAVITY_PYTHON` and `--python` are not set and `antigravity.pythonPath` is unset or `python3` (its default).
Without a managed environment and without an explicit Python the server runs `python3` from `PATH`.

Useful setup options:

```bash
npx a2a-antigravity setup --python /path/to/python3
npx a2a-antigravity setup --venv-dir /path/to/venv
npx a2a-antigravity setup --force
```

`setup --venv-dir` records the directory in a `venv-location` file next to the default environment, so later server
starts by the same user find it. A plain `setup` goes back to the default directory. On another machine or user account,
set `A2A_ANTIGRAVITY_VENV` to the directory (or point `ANTIGRAVITY_PYTHON` at its Python).

If you prefer to manage Python yourself, install the SDK in the Python
environment used by `antigravity.pythonPath` or `ANTIGRAVITY_PYTHON`:

```bash
python3 -m pip install -r "$(npm root)/a2a-antigravity/requirements.txt"   # the tested versions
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

Live smoke tests (made with the 0.2.x releases on macOS; not repeated for 1.0.0) covered both parent and child failure
paths:

- Sending `SIGTERM` to the Node server closed the HTTP server and removed the
  Python child process.
- Killing the Python bridge with `SIGKILL` logged the bridge exit, kept the Node
  server alive, and `/health` continued to respond.

After the bridge exits, the next request starts a new bridge process. The SDK sessions of the old process are gone: a
context continues its conversation only with `antigravity.saveDir` (see [Sessions and resume](#sessions-and-resume)).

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
       a2a-antigravity models [--json]   Says that the SDK has no list of models (the other wrappers print theirs)

  --config, -c, --agent-json <path>  JSON agent config file
  --port, -p <number>            A2A server port                 (default: 3040)
  --hostname <addr>              Bind address                    (default: 0.0.0.0)
  --advertise-host <host>        Hostname for agent card URLs    (default: localhost)
  --workspace, -w, --working-dir <path>  Primary Antigravity workspace
  --model, -m <model>            Antigravity/Gemini model        (default: the SDK's; "auto" means the same)
  --auth-mode <mode>             sdkDefault | apiKey | adc       (default: sdkDefault)
  --api-key <key>                Gemini API key                  (prefer GEMINI_API_KEY)
  --project <id>                 Vertex/ADC project
  --location <region>            Vertex/ADC location
  --python <path>                Python executable for the bridge (default: the venv made by 'setup', else python3)
  --agent-name <name>            Agent display name
  --agent-description <desc>     Agent description
  --interactions <mode>          auto | ask | allow-all (default: auto, see Permissions and questions)
  --fetch-skills                 Fetch and check what the config's workspace block names, print it and exit
  --stream-artifacts             Stream artifact chunks
  --no-stream-artifacts          Buffer artifacts (default)
  --log-level <level>            debug | info | warn | error     (default: info)
  --help, -h                     Show this help
  --version, -v                  Show version

Setup options:
  setup --python <path>          Python 3.10+ executable used to create the managed venv
  setup --venv-dir <path>        Create the managed venv here (remembered for later starts)
  setup --force                  Recreate the managed venv before installing requirements
```

Notes:

- The server command ignores options it does not know (no error). `setup` rejects them.
- `--agent-name` and `--agent-description` can be given separately; each sets only its own field. The same holds for the
  `AGENT_NAME` / `AGENT_DESCRIPTION` environment variables.
- `server.advertiseProtocol` (`http` or `https`, default `http`) has no flag: set it in the config file.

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
served with core's own factory (`createProviderServer`).

Also exported: `AntigravityProvider`, `SESSION_FORMAT`, `BridgeClient`, `BridgeRequestFailed`, `EventMapper`,
`ANTIGRAVITY_BACKEND_PATHS`, `DEFAULTS`, `loadConfigFile`, `loadEnvOverrides`, `resolveConfig`, `registryOptionsOf`,
`buildAgentCard`, and the config and bridge types.

Differences from the CLI: `resolveConfig` leaves `configDir` at the current working directory (the CLI sets it to the
directory of the config file; paths in the old `memory` block start from it, paths in `workspace` always start from the config
file), and `createA2AServer` does not start an
OpenTelemetry SDK (the CLI does when `otel.enabled` and `otel.exporter.endpoint` are set).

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
- `session.cleanupInterval` (default 5 minutes): how often the contexts unused for
  longer than `session.ttl` are forgotten and their open sessions closed. `0` or
  less: no background sweep, an expired context is only dropped when it is next used.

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
  `TaskStore` interface, see the [core README](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/packages/core/README.md#task-store)): `createA2AServer(config, { runStore,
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

- The delivery mode of a message sent to a running task is read from its message
  metadata key `urn:a2a-wrapper:delivery:v1` (`queue`, `steer` or `interrupt`;
  absent means `queue`).
- The wrapper has no native steering. A message sent to a running task is queued
  by core and runs as the next turn (`steer` is queued too, and the answer says so
  with the reason `steer-unsupported`);
  `interrupt` halts the turn and runs the message next on the same conversation
  (a new one if the bridge did not answer the halt: that session is discarded).
- Cancel sends the SDK's halt request. A canceled task that is still waiting its
  turn is never started. If the bridge does not end the turn within about 5
  seconds, its session is abandoned and closed.
- `timeouts.prompt` (default 600000 ms) halts the turn the same way and fails the
  task with code `timeout` and the text `Prompt timed out after <n>ms.`, the
  wording every wrapper uses (it was `Prompt timeout after <n>ms` before 1.0.0).
- `timeouts.bridgeStartup` (default 30000 ms) limits the Python import check at
  start-up and every request to the bridge (open a session, start a turn, cancel).

## Permissions and questions (`interactions`)

By default nobody is asked: `antigravity.policies` allows or denies tools, a denial is visible only to the model, and no
permission or question makes a task `input-required` (an `interrupt` without content still parks the task there until the
next message). Set `interactions.mode` to `ask` to send permission requests and the model's questions to the A2A client:

```json
{
  "interactions": {
    "mode": "ask",
    "timeoutMs": 600000,
    "onTimeout": "fail",
    "autoAnswer": [
      { "match": { "tool": "run_command" }, "answer": { "decline": true } }
    ]
  }
}
```

Also `--interactions ask` and `INTERACTIONS_MODE=ask`.

- **What is asked.** Every tool call that could act: shell commands, file edits, MCP tools (including `subAgents`), the
  SDK's sub-agents and the tools they call, workflows, web access, images, schedules and any tool the wrapper does not
  know. Not asked: `finish` and `ask_question`; and the read tools (`view_file`, `list_directory`, `search_directory`,
  `find_file`) only when a workspace is configured and every path the call names is an absolute local path (or a `file:`
  URI with no host or `localhost`) inside it. Any other read is asked about: outside the workspace, relative, UNC,
  another URI scheme or host, no path at all, or no configured workspace. The skills that the `workspace` block hands over
  can also be read and looked up without a question. Writing to them or running their scripts is asked about.
- **Policies still apply.** What `antigravity.policies` explicitly denies stays denied and is not asked about
  (`denyAll` asks nothing and turns questions off). An `allow` rule does **not** skip the question: `allowAll` and custom
  allows are asked too. With `sdkDefault`, `run_command` is asked about, not denied.
- A long argument description is cut at 4000 characters and marked `[truncated: ...]`.
- The task goes to `input-required`; the status message names the call ("Use run_command", "Use server/tool"), shows its
  arguments and lists `1. Allow`, `2. Deny` with a short reply code. Reply on the same task: `1 K7M2` (the code is required
  to approve), `no`, or `{ "interactionId": "...", "optionId": "allow" | "reject" }`. **Only an explicit allow approves**; a
  deny, cancel, timeout, interrupt, shutdown or dead bridge runs nothing. The SDK takes a yes or no only: there is no
  "always allow", and no feedback reaches the model with a denial.
- **Questions.** In ask mode the wrapper enables the SDK's `ask_question` tool and, because the harness requires it, sets
  the agent behavior to interactive, which may change how the model behaves. Reply
  `{ "interactionId": "...", "answers": { "q0": { "optionIds": ["1"] } } }` or with free text. A question nobody answers is
  skipped. SDK 0.1.24 does not pass on whether a question allows several choices. If you set
  `capabilities.enabledTools`, include `ask_question` yourself; `disabledTools` or a deny rule turns it off.
- **`autoAnswer`**: rules answered without a person, first match wins. With `mode: "auto"` and rules, the same calls are
  held, what no rule answers is denied and questions are not enabled. `match` fields are `kind`, `tool` (the SDK tool
  name, or `server/tool`), `action` (`execute`, `edit`, `read`, `subagent`, `schedule`, `fetch`, `mcp`), `risk`
  (`low` for reads, `medium` for fetches and MCP tools, `high` for shell, edits, sub-agents, workflows and schedules) and `mcpServer` and `mcpTool` (for an MCP call: the configured server and its tool, shared by the native wrappers that support these rules, so `{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }` works everywhere).
- `timeoutMs` (default 10 minutes) and `onTimeout`: `fail` (default) ends the task, `deny` lets the run go on, denied. The
  prompt timeout (`timeouts.prompt`) does not run while a person decides, and starts again afterwards.
- A restart loses pending requests.

**Limits.** The gate is the SDK's policy callback: it covers what the harness asks it about, and it is not a sandbox. An
approved command can do anything the server's user can. In live tests with 0.1.24 the harness did **not** keep file tools
inside the configured workspaces, with or without `interactions`: use a container or VM for isolation, and read the paths
before you approve. The endpoint has no authentication: anyone who can reach the port can answer.

### `allow-all`: no permissions at all

`interactions.mode: "allow-all"` (`--interactions allow-all`, `INTERACTIONS_MODE=allow-all`) means nobody is ever asked and every tool is allowed.

> **Use it only inside a container or VM you can throw away.** The wrapper logs a loud warning and one line with the effective access at start-up.

| What it sets | |
|---|---|
| `antigravity.policies.mode` | `"allowAll"` |
| The model's `ask_question` | Not enabled: no question blocks a turn |
| `policies.mode: "custom"` with only `deny` rules | Kept: those tools stay denied, everything else is allowed (the bridge holds each call that could act and core accepts it; nothing is presented) |
| `interactions.autoAnswer` rules | Evaluated first: a `decline` rule denies |

**What a rule cannot reach.** When deny rules or `autoAnswer` rules exist, the bridge holds the tool calls that could act so core can decline them, but it never holds `finish` and `ask_question`, nor the reads the `ask` gate skips: a read-only tool whose paths are certainly inside a configured workspace or a skill of the `workspace` block, and the lookup of such a skill. A decline rule or a `deny` entry for one of those never fires; deny them with the SDK tool lists instead (`antigravity.disabledTools` / `enabledTools`) if they must not run.

Refused at start-up: `policies.mode: "denyAll"`, and a `custom` list with any `allow` rule (an allow list narrows access to the listed tools; allow-all means all of them). `sdkDefault` and `allowAll` are not contradictions.

## Breaking changes and migration

This major release (0.2.x to 1.0.0, with `@a2a-wrapper/core` 3.0.0) moves the wrapper onto `@a2a-wrapper/core`'s
provider contract. The HTTP/A2A surface, config file, CLI and environment variables are compatible.

| Before | After |
|---|---|
| `AntigravityExecutor`, `SessionManager` exports | removed; use `AntigravityProvider` |
| `createA2AServer(config)` returns a handle with `executor: AntigravityExecutor` | `createA2AServer(config, { runStore?, taskStore?, eventTransport? })` returns `{ app, server, provider, registry, shutdown }` (no `executor`) |
| `executor.customTransport` | `createA2AServer(config, { eventTransport })` |
| `executor.execute` / `cancelTask` | serve through the server or core's `RunRegistry` |
| `BridgeClient.openSession(sessionId, contextId)` | `openSession(sessionId, { conversationId? })` |
| bridge protocol version 1 (custom `antigravity.bridgePath`) | version 2 |
| `@a2a-js/sdk` a dependency of this package | not any more |
| `google-antigravity==0.1.5` | `google-antigravity==0.1.24`: run `a2a-antigravity setup` again (or upgrade your own environment) |
| with `antigravity.conversationId`, a context kept its SDK session between messages | every message opens its own SDK session on that conversation |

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
- SDK 0.1.24: `ASK_QUESTION` is no longer in the default tool set and the built-in
  `START_SUBAGENT` tool is named `INVOKE_SUBAGENT` (relevant for
  `capabilities.enabledTools` / `disabledTools` and policy rules).
- `model` values `auto`, `default` and an empty string now mean "unset" (the SDK's default model).

Not in 0.2.2 (new in 1.0.0): everything in [Sessions and resume](#sessions-and-resume) about bindings, resume by
conversation id, `session.idleTtl`, `runStore` and `taskStore`; queueing and `interrupt` in
[Messages to a running task, cancel and timeouts](#messages-to-a-running-task-cancel-and-timeouts); the failure `code`
and `urn:a2a-wrapper:usage:v1`; the start-up warning for `conversationId` without `saveDir`; the `otel` config; the
exports `AntigravityProvider`, `SESSION_FORMAT`, `BridgeRequestFailed`, `registryOptionsOf` and `buildAgentCard`.
In 0.2.2 a context kept one SDK session in memory until `session.ttl`, and nothing was resumed after a restart of the
server or of the Python process.

## Environment Variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | For `apiKey` and `sdkDefault` auth, unless the key is in `provider.apiKey` | Gemini Developer API / AI Studio key. Read by the SDK itself; the wrapper only uses it where the config says `${GEMINI_API_KEY}` |
| `WORKSPACE_DIR` | No* | Workspace directory Antigravity can operate in (must exist). Unset: the SDK's default |
| `ANTIGRAVITY_MODEL` / `GEMINI_MODEL` | No | Override model, e.g. `gemini-3.1-flash-lite` |
| `ANTIGRAVITY_AUTH_MODE` | No | `sdkDefault`, `apiKey`, or `adc` |
| `ANTIGRAVITY_PYTHON` | No | Explicit Python executable for the bridge |
| `A2A_ANTIGRAVITY_VENV` | No | Exact managed Python virtualenv directory; wins over `A2A_ANTIGRAVITY_HOME` |
| `A2A_ANTIGRAVITY_HOME` | No | Base directory for managed Python environment (`<dir>/venv`) |
| `PYTHON` | No | First Python candidate tried by `setup` (when `--python` is not given) |
| `GOOGLE_CLOUD_PROJECT` / `GOOGLE_PROJECT` | Required for `adc` | Vertex project |
| `GOOGLE_CLOUD_LOCATION` / `GOOGLE_LOCATION` | Required for `adc` | Vertex location |
| `PORT` | No | A2A server port |
| `BIND_HOST` | No | Bind address (`server.hostname`). `HOSTNAME` is still read when it holds an IP address or `localhost`; a machine or container name in it (Docker and many shells set one) is ignored |
| `ADVERTISE_HOST` | No | Hostname embedded in agent card URLs |
| `STREAM_ARTIFACTS` | No | Set `"true"` to stream artifact chunks (any other value turns it off) |
| `INTERACTIONS_MODE` | No | `auto` \| `ask` \| `allow-all`, same as `--interactions` |
| `A2A_WRAPPER_HOME` | No | Folder for the copies of skills (default: `.a2a-wrapper` in the home folder) |
| `LOG_LEVEL` | No | `debug` \| `info` \| `warn` \| `error` |
| `AGENT_NAME` / `AGENT_DESCRIPTION` | No | Agent card name and description; each sets only its own field |

*Can also be set via `workspace.directory` or `antigravity.workingDirectory` in config, or `--workspace`. `WORKSPACE_DIR` is an override like the
others; the example configs additionally reference it as `${WORKSPACE_DIR}`.

Environment variables override the config file, and CLI flags override both. `${VAR}` tokens are substituted in
`antigravity.workingDirectory`, `workspaces`, `model`, `saveDir`, `appDataDir`, `conversationId`, `skillsPaths`,
`pythonPath`, `bridgePath`, a `responseSchema` string, `provider.apiKey` / `project` / `location`, in the paths, repository
URLs and `ref`s of the `workspace` block, and in MCP `command`, `args`, `env`, `url` and `headers`. A single-value setting whose variable is not set is treated as unset.

## Model Access

The wrapper supports the auth surfaces exposed by the current Python SDK:

- `sdkDefault`: omit provider auth fields and let the SDK read environment/defaults.
- `apiKey`: Gemini Developer API / AI Studio key via `GEMINI_API_KEY` or `provider.apiKey`.
- `adc`: Vertex / Gemini Enterprise Agent Platform with Application Default Credentials. `provider.project` and
  `provider.location` are required (start-up fails without them). The credentials are passed through to the SDK.

In `apiKey` mode without `provider.apiKey` nothing is passed either, so the SDK falls back to its environment lookup.
The default mode is `sdkDefault`. `antigravity.model` is optional: unset, `auto` or `default` leave the choice to the SDK.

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

Or, from the example directory (`start.sh` runs the built package through `npx`, so build it first with
`npm run build -w a2a-antigravity`; `WORKSPACE_DIR` defaults to the monorepo root):

```bash
cd a2a-antigravity/agents/example
GEMINI_API_KEY=... CONFIG_FILE="$PWD/config.run-command.json" ./start.sh
```

## Model Notes

Live tests confirmed the wrapper works with `gemini-3.1-flash-lite` through the
Google Antigravity SDK and Gemini API key auth. The request completed through
the A2A JSON-RPC endpoint and usage telemetry reported
`model: "gemini-3.1-flash-lite"`. The model name in usage is the configured
`antigravity.model` (the SDK reports none); it is empty when no model is configured.

`gemini-3.5-flash` is listed by Google as a Flash model, but
`gemini-3.5-flash-lite` was not available from the Gemini model list at the
time of testing. A real request using `gemini-3.5-flash-lite` reached Gemini and
returned `404 NOT_FOUND`. Use Google's Gemini model documentation to confirm
current model IDs before changing the example:

- https://ai.google.dev/gemini-api/docs/models
- https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite

## Command Policy and `run_command`

The observations in this section were made with the 0.2.x releases
(`google-antigravity` 0.1.5, macOS).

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
- `custom`: pass explicit allow/deny rules (`policy.allow(tool)` / `policy.deny(tool)`, in the order given; at least
  one rule is required).

With the default `interactions.mode: "auto"` a denial is not reported to the A2A caller (see [Permissions and questions](#permissions-and-questions-interactions)).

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

When `events.transport` is `"a2a"` (the default; `"http"` and `"both"` post them to `events.httpUrl`), sideband
events are returned as A2A `trace.*` artifacts. The wrapper can emit:

- `trace.lifecycle`: agent start, finish and error (a canceled turn is reported as an error event, `Task canceled`).
- `trace.mcp.start`: a tool call start (built-in or MCP tool) with its name and arguments, when
  `features.emitToolEvents` is on (default). Values of keys such as `token`, `api_key` or `password` are redacted.
- `trace.thinking`: thought text, when `features.emitReasoning` is on (default) and the SDK sends thought chunks.
- `trace.usage`: token usage of the turn and the configured model name, when `features.trackUsage` is on (default).
- `trace.structured_output`: the SDK's structured output, when `antigravity.responseSchema` is set.

The completed status carries the usage totals as `x-usage` and `urn:a2a-wrapper:usage:v1` metadata. Cost is always
`null`: the SDK reports token counts only.

In live runs with the 0.2.x releases, the wrapper emitted `trace.lifecycle`, `trace.mcp.start` (with `tool:
"run_command"` and arguments such as `command_line` and `working_dir`) and `trace.usage`. `trace.thinking` is emitted
when the model produces thoughts, and `trace.structured_output` when the SDK returns structured output.

Current limitation: the bridge reports tool call starts only, so there is no
tool-result sideband artifact (`trace.mcp`). When `run_command` was allowed, the command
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
`features`, `timeouts`, `logging`, `events`, `workspace`, `mcp`, and `subAgents`.

Antigravity-specific runtime settings live under `antigravity`. Provider/model
auth and routing stay under `antigravity.provider`.

Unset SDK-owned fields are omitted from the Python bridge config so SDK defaults
remain authoritative.

The JSON schema is `schemas/agent-config.schema.json`; unknown keys are rejected by it (the server itself does not
validate the file against the schema). Only `agentCard.name` and `agentCard.description` are required.

| Key | Default | Meaning |
|---|---|---|
| `server.port` / `hostname` / `advertiseHost` / `advertiseProtocol` | `3040` / `0.0.0.0` / `localhost` / `http` | Bind address and the URLs written into the agent card |
| `workspace.directory` / `instructions` / `skills` | unset | See [Workspace, instructions and skills](#workspace-instructions-and-skills) |
| `antigravity.workingDirectory` | unset | Primary workspace, the same setting as `workspace.directory`; used as the only workspace when `workspaces` is unset. Must be an existing directory |
| `antigravity.workspaces` | unset | Workspace list passed to the SDK. With a `workspace` block, its folder comes first |
| `antigravity.model` | unset (SDK default) | Model name; `auto` / `default` mean unset |
| `antigravity.systemInstructions` | unset | Appended system instructions, before those of the project and of the `workspace` block |
| `antigravity.saveDir` | unset (temporary directory per session) | Where the SDK keeps conversations; needed for any resume |
| `antigravity.appDataDir` | unset | SDK app data directory (absolute path) |
| `antigravity.conversationId` | unset | One fixed, existing conversation for all contexts (see [Sessions and resume](#sessions-and-resume)) |
| `antigravity.responseSchema` | unset | JSON schema (object, or a string handed to the SDK as is) for structured output |
| `antigravity.skillsPaths` | unset | Skill directories passed to the SDK as they are, before those of the `workspace` block |
| `antigravity.pythonPath` | `python3` (the managed environment is preferred, see [Python Runtime Setup](#python-runtime-setup)) | Python for the bridge |
| `antigravity.bridgePath` | bundled `bridge.py` | Custom bridge (must speak bridge protocol version 3) |
| `antigravity.provider.authMode` / `apiKey` / `project` / `location` | `sdkDefault` / unset | See [Model Access](#model-access) |
| `antigravity.capabilities.enableSubagents` | unset (SDK default) | The SDK's own sub-agents |
| `antigravity.capabilities.enabledTools` / `disabledTools` | unset | Built-in tools to expose or hide (not both) |
| `antigravity.capabilities.compactionThreshold` | unset | Token threshold, passed as the SDK's `CompactionConfig` |
| `antigravity.policies.mode` / `rules` | `sdkDefault` | See [Command Policy and `run_command`](#command-policy-and-run_command) |
| `interactions.mode` / `timeoutMs` / `onTimeout` / `autoAnswer` | `auto` / `600000` / `fail` / none | See [Permissions and questions](#permissions-and-questions-interactions) |
| `session.reuseByContext` / `ttl` / `idleTtl` / `cleanupInterval` | `true` / `3600000` / unset / `300000` | See [Sessions and resume](#sessions-and-resume). `session.titlePrefix` is accepted and ignored |
| `features.streamArtifactChunks` | `false` | Stream the response artifact in chunks instead of one final artifact |
| `features.emitReasoning` / `emitToolEvents` / `trackUsage` | `true` | See [Sideband Events](#sideband-events) |
| `timeouts.prompt` / `bridgeStartup` | `600000` / `30000` | Milliseconds |
| `logging.level` | `info` | `debug`, `info`, `warn`, `error` |
| `events.enabled` / `transport` | `true` / `a2a` | Sideband events |
| `otel` | unset (off) | Wrapper tracing: `enabled`, `exporter.endpoint`, ... (see [the Observability guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/observability.md)). The CLI starts an exporter only when the optional `@opentelemetry/*` packages are installed |

`mcp` maps a server name to a `stdio` server (`command`, `args`, `env`) or an `http` (Streamable HTTP) server (`url`,
`headers`, `sseReadTimeoutSeconds`, `terminateOnClose`); both take `enabled`, `timeoutSeconds` and `enabledTools` or
`disabledTools` (not both). Any other `type` fails start-up, and the name `a2a-subagents` is reserved. An entry with
`enabled: false` is not passed to the SDK.

`subAgents` (core's A2A sub-agents) are given to Antigravity as one stdio MCP server named `a2a-subagents`.

## Workspace, instructions and skills

The `workspace` block says which folder the agent works in, which base instructions it gets and which skills it has. It has
the same shape in every wrapper; the
[Workspace guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/workspace-and-skills.md) describes it in full.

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

- `directory`: the folder the agent works in. `WORKSPACE_DIR` and `--workspace` override it.
- `instructions`: a markdown file, or `{ "text": "..." }`.
- `skills`: local skill folders, folders that contain skill folders, and Git repositories (`git`, and optionally `ref` and
  `path`). Without `ref`, the latest commit of the default branch is used.

Relative paths start from the folder of the config file. `"workspace": "./shared.json"` reads the block from a file, so that
several agents can use the same one.

**Where things go.** The Antigravity SDK reads no instruction files and looks for no skills by itself. The wrapper puts
everything into the config of each SDK session and writes nothing into the workspace.

| SDK setting | Content, in this order |
|---|---|
| `system_instructions` (added to the SDK's own prompt) | `antigravity.systemInstructions`, the project's `AGENTS.md` and `GEMINI.md`, `workspace.instructions` |
| `skills_paths` (one absolute path per skill) | `antigravity.skillsPaths`, `workspace.skills`, the project's skills |
| `workspaces` | `workspace.directory`, then `antigravity.workspaces` |

**The project's own files.** `AGENTS.md` and `GEMINI.md` are read from the top of the workspace folder, and skills from its
`.agents/skills`. If the workspace is a folder inside a Git repository, the ones in the folders above it are added too, up to
the root of the repository. The instructions of the root come first. Other files, such as `CLAUDE.md` and `.agents/rules`, are
not added. The files are read again for every new or resumed conversation, so a change in the project does not need a restart.
A conversation that is still open keeps what it started with.

**Skills.** The agent gets a complete copy of each skill, kept in `.a2a-wrapper` in the home folder of the user running the
server (`A2A_WRAPPER_HOME` changes that). At start:

- A skill that is missing or has no description stops the start.
- A project skill with the same name as one of yours is used once when it is the same skill. A different one stops the start.
  If it appears while the server runs, the wrapper logs a warning and new conversations get the project skills there were
  before.
- A different skill in `antigravity.skillsPaths` with the name of one of yours stops the start too. If it has the name of a
  project skill, the project's one is left out and the wrapper logs a warning.
- The log lists the instructions and skills handed to the SDK. The SDK has no call that returns the skills it loaded.

**Scripts in skills.** The SDK's default policy denies `run_command`, so the agent can read the scripts of a skill but not run
them. The wrapper logs a warning that names the setting to change (see
[Command Policy and `run_command`](#command-policy-and-run_command)).

**Several agents in one folder.** Agents can share a workspace. Each one gets its own instructions and skills, because none of
them are in the folder.

**Images without a network.** `a2a-antigravity --config config.json --fetch-skills` fetches and checks everything the block
names, prints it and exits. The next start uses these copies when the repository cannot be reached.

`memory` is the old name for `instructions` and `skills`. It still works, without adding the project's files.

## Related Packages

This package is part of the [a2a-wrapper](https://github.com/shashikanth-gs/a2a-wrapper) monorepo:

| Package | Description |
|---|---|
| [`@a2a-wrapper/core`](https://www.npmjs.com/package/@a2a-wrapper/core) | Shared infrastructure (logging, config, server, events, session, CLI) |
| [`a2a-copilot`](https://www.npmjs.com/package/a2a-copilot) | A2A wrapper for GitHub Copilot |
| [`a2a-opencode`](https://www.npmjs.com/package/a2a-opencode) | A2A wrapper for OpenCode |
| [`a2a-claude`](https://www.npmjs.com/package/a2a-claude) | A2A wrapper for Claude |
| [`a2a-codex`](https://www.npmjs.com/package/a2a-codex) | A2A wrapper for OpenAI Codex |

## Status of individual options

Run against the real SDK means `google-antigravity` 0.1.24 with `gemini-3.1-flash-lite` and a Gemini API key, on Windows.
The automated tests run a real bridge subprocess over a fake SDK, and an opt-in test uses the real SDK
(`A2A_ANTIGRAVITY_REAL_SDK_PYTHON`).

| Option | Behaviour | Run against the real SDK |
|---|---|---|
| Blocking and streamed turns, memory across turns of a context | Core A2A behaviour | Yes |
| Resume by conversation id after a wrapper restart | Needs `antigravity.saveDir` | Yes |
| Cancel, then a follow-up on the same conversation | The halt request is sent and the turn ends within milliseconds; when the model backend stops generating is up to the SDK | Yes |
| Queue (steer fallback) and interrupt | A message to a running task is queued | Yes |
| MCP over stdio | One tool call | Yes |
| Usage | Reported by the SDK per turn (input tokens of three turns of one conversation: 7493, 7574, 7653) | Yes |
| `interactions.mode: "ask"` | Allow and deny of `run_command`, `create_file` and an MCP tool, with nothing on disk or in the MCP server before the answer or after a deny; cancel while waiting and a follow-up; `onTimeout: "deny"`; explicit policy denies; a sub-agent and the shell command inside it; a read outside the workspace; a model question | Yes |
| `run_command` and other built-in tools without `interactions` | See [Command Policy and `run_command`](#command-policy-and-run_command) | With the 0.2.x releases (`google-antigravity` 0.1.5, macOS) |
| Vertex / ADC (`provider.mode: "adc"`) | Project, location and credentials are passed through to the SDK | Not yet |
| `antigravity.responseSchema` | Passed to the SDK; its structured output becomes the `trace.structured_output` artifact | Not yet |
| Thought events (`trace.thinking`) | Emitted when the model produces thoughts; `gemini-3.1-flash-lite` produced none | Not yet |
| MCP over Streamable HTTP | The server entry is passed to the SDK | Not yet |
| `workspace` block (instructions and skills) | Handed to the SDK as `system_instructions` and `skills_paths`; CI checks the config the SDK receives | SDK 0.1.24 with a stand-in for Gemini: the instructions, the project's `AGENTS.md` and `GEMINI.md`, and all skills are in the request to the model, each once. The agent reads the files of a skill, in `auto` and in `ask` mode, and is refused other files outside the workspace |
| A2A `subAgents` (core) | Given to Antigravity as the `a2a-subagents` stdio MCP server | Not yet |
| Linux and macOS | CI runs `a2a-antigravity setup` on Linux, and builds and starts the Docker image | Setup and start only |

If you run one of the "Not yet" rows, please [open an issue](https://github.com/shashikanth-gs/a2a-wrapper/issues) with what happened.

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

## Docker

Build from the repository root with `docker build -f a2a-antigravity/Dockerfile -t a2a-antigravity .`. Sign-in, volumes and options are in the [Docker guide](https://github.com/shashikanth-gs/a2a-wrapper/blob/main/docs/guides/docker.md).
