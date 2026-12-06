# A2A Sub-Agents Scenario

A self-contained, runnable example that shows how a parent A2A agent exposes
remote A2A agents as MCP tools using the
[`a2a-mcp-skillmap`](https://www.npmjs.com/package/a2a-mcp-skillmap) bridge.

No LLM, no API keys, no external services required. Everything runs locally.

---

## What this example demonstrates

```
┌─────────────────────────────────────────────────────────────────┐
│                        Parent Agent                             │
│                    (a2a-copilot / a2a-opencode)                 │
│                                                                 │
│  config.json                                                    │
│  └── subAgents:                                                 │
│       ├── coding   → http://127.0.0.1:4101                      │
│       └── research → http://127.0.0.1:4102                      │
│                                                                 │
│  At startup, bootstrapSubAgents():                              │
│   1. Validates the subAgents config                             │
│   2. Writes .a2a/subagents-bridge.json                          │
│   3. Probes both agents (HTTP GET to their card URLs)           │
│   4. Synthesizes an MCP entry: npx a2a-mcp-skillmap --config …  │
│   5. Merges it into the parent's mcp map                        │
│                                                                 │
│  The parent's LLM runtime (Copilot SDK / OpenCode) then sees:  │
│   • coding__review    • coding__explain                         │
│   • research__search  • research__summarize                     │
│   • task_status  • task_result  • task_cancel  • task_reply     │
└─────────────────────────────────────────────────────────────────┘
         │                              │
         ▼                              ▼
┌─────────────────┐          ┌─────────────────────┐
│  Coding Agent   │          │   Research Agent    │
│  :4101          │          │   :4102             │
│                 │          │                     │
│  Skills:        │          │  Skills:            │
│  • review       │          │  • search           │
│  • explain      │          │  • summarize        │
└─────────────────┘          └─────────────────────┘
```

The bridge (`a2a-mcp-skillmap`) sits between the parent's LLM runtime and the
sub-agents. It fetches each agent's card, projects every skill as an MCP tool,
and handles the A2A ↔ MCP translation transparently.

---

## Prerequisites

- **Node.js ≥ 20** — required by `a2a-mcp-skillmap`
- **Internet access** — `npx` downloads `a2a-mcp-skillmap` on first run
  (subsequent runs use the npx cache)
- This example must be run from inside the **a2a-wrapper monorepo** so it can
  import `@a2a-wrapper/core` via the workspace symlink
- **`@a2a-wrapper/core` must be built first** — the example imports it from
  `packages/core/dist/`, which is git-ignored and **not** produced by
  `npm install`. Build the workspace once from the repo root with
  `npx turbo run build` (or `npm run build`) before running this example

---

## Quick start

```bash
# From the repo root — install deps and build @a2a-wrapper/core the first time
# (its dist/ output is git-ignored and is NOT produced by `npm install`):
npm install
npx turbo run build

cd examples/a2a-subagents-scenario

# Start both sub-agents, run the test, then stop the agents:
./start-all.sh
```

That's it. You should see output like:

```
Starting coding-agent on :4101...
Starting research-agent on :4102...
Both agents are ready.

A2A Sub-Agents Scenario — End-to-End Test
──────────────────────────────────────────

Step 1: Verify sub-agents are reachable
  ✓ coding agent card reachable at :4101
  ✓ research agent card reachable at :4102

Step 2: Bootstrap (validate → write bridge config → probe)
  ℹ workspace: /tmp/a2a-scenario-XXXXXX
  ✓ descriptor.command is 'npx'
  ✓ descriptor uses pinned skillmap version (a2a-mcp-skillmap@1.0.0)
  ✓ bridge config written to absolute path
  ✓ bridge config contains 2 agents
  ✓ bridge config transport is 'stdio'
  ✓ bridge config syncBudgetMs is 30000
  ✓ probe: coding reachable (12ms, HTTP 200)
  ✓ probe: research reachable (5ms, HTTP 200)

Step 3: Spawn a2a-mcp-skillmap bridge via npx
  ℹ command: npx -y a2a-mcp-skillmap@1.0.0 --config /tmp/…/subagents-bridge.json
  ℹ waiting 6s for bridge to start (npx download on first run)...
  ✓ bridge process is still running after startup

Step 4: MCP initialize handshake
  ✓ initialize returned no error
  ✓ server identified as a2a-mcp-skillmap

Step 5: tools/list — verify sub-agent skills are exposed
  ✓ tool "coding__review" is present
  ✓ tool "coding__review" has a description
  ✓ tool "coding__explain" is present
  ✓ tool "coding__explain" has a description
  ✓ tool "research__search" is present
  ✓ tool "research__search" has a description
  ✓ tool "research__summarize" is present
  ✓ tool "research__summarize" has a description

  ℹ All tools exposed by the bridge:
       coding__review
       coding__explain
       research__search
       research__summarize
       task_status
       task_result
       task_cancel
       task_reply

Step 6: Call a tool on each sub-agent
  ℹ calling coding__review...
  ✓ coding__review returned no error
  ✓ coding__review response contains text content
  ✓ coding__review reached the review skill with the tool input
       Response preview: "[coding-agent / review] Reviewed: "function add(a, b) { return a + b; }"..."
  ℹ calling research__search...
  ✓ research__search returned no error
  ✓ research__search response contains text content
  ✓ research__search reached the search skill with the tool input
       Response preview: "[research-agent / search] Results for: "A2A protocol multi-agent systems"..."

──────────────────────────────────────────
PASS — 28/28 assertions passed
```

---

## Running steps individually

```bash
# Terminal 1 — start the coding sub-agent
node agents/coding-agent.mjs

# Terminal 2 — start the research sub-agent
node agents/research-agent.mjs

# Terminal 3 — run the test (agents must be running first)
node test/run-scenario.mjs
```

Or use the helper script:

```bash
./start-all.sh agents   # start agents only, leave them running
./start-all.sh test     # run test (agents must already be running)
./start-all.sh stop     # stop agents started by this script
```

---

## File structure

```
examples/a2a-subagents-scenario/
│
├── README.md                   ← you are here
├── package.json                ← npm scripts (start:coding, start:research, test)
├── start-all.sh                ← convenience script
│
├── agents/
│   ├── coding-agent.mjs        ← A2A sub-agent: code review + explanation
│   └── research-agent.mjs      ← A2A sub-agent: web search + summarization
│
├── parent/
│   └── config.json             ← parent agent config with subAgents section
│
└── test/
    └── run-scenario.mjs        ← end-to-end test (bootstrap → bridge → MCP)
```

---

## How the sub-agents work

Each agent is a plain Node.js HTTP server with three endpoints:

| Endpoint | Method | Purpose |
|---|---|---|
| `/.well-known/agent-card.json` | GET | A2A agent card — `a2a-mcp-skillmap` fetches this to discover skills |
| `/health` | GET | Health check — used by the startup probe |
| `/a2a/jsonrpc` | POST | A2A JSON-RPC — handles `message/send` calls from the bridge |

A2A does not define how a caller names the skill it wants. The
`{ skillId, args }` data part is `a2a-mcp-skillmap`'s own input convention for
skills with a non-text input mode; it is not part of A2A. The stub cards
declare `application/json` among their `defaultInputModes`, so the bridge sends
each tool call as
`{ "kind": "data", "data": { "skillId": "review", "args": { "message": "..." } } }`,
and the stubs pick the skill from `skillId`. An agent that declares only text
input receives the `message` argument as a plain text part, as any other A2A
caller would send it, and is free to route by that text instead.

The responses are deterministic stubs (no LLM). In a real deployment you'd
replace the `handleSkill()` function with an actual LLM call.

---

## How the parent config works

`parent/config.json` shows the `subAgents` section that wires everything
together:

```json
{
  "subAgents": {
    "agents": [
      {
        "name": "coding",
        "agentCardUrl": "http://127.0.0.1:4101/.well-known/agent-card.json"
      },
      {
        "name": "research",
        "agentCardUrl": "http://127.0.0.1:4102/.well-known/agent-card.json"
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

Key fields:

| Field | What it does |
|---|---|
| `name` | Prefix for MCP tool names: `coding__review`, `coding__explain`. Letters, digits, hyphens or underscores, at most 32 characters. The bridge uses this name, not the name in the agent card |
| `agentCardUrl` | Where the bridge fetches the agent's skill card |
| `responseMode` | How the bridge shapes A2A responses into MCP content blocks. `"artifact"` (default) unwraps each A2A artifact part into a native MCP content block |
| `probeTimeoutMs` | How long the parent waits for each agent's card URL to respond at startup |
| `syncBudgetMs` | How long the bridge waits for an A2A response before returning a task handle for async polling. `30000` = 30 s |

---

## What the MCP tools look like

After bootstrap, the parent's LLM runtime sees these tools:

| Tool | Source | Description |
|---|---|---|
| `coding__review` | coding-agent | Review a code snippet for issues |
| `coding__explain` | coding-agent | Explain what code does in plain English |
| `research__search` | research-agent | Search for information on a topic |
| `research__summarize` | research-agent | Summarize a document into key points |
| `task_status` | bridge | Poll the state of a long-running task |
| `task_result` | bridge | Retrieve the result of a completed task |
| `task_cancel` | bridge | Cancel a running or waiting task |
| `task_reply` | bridge | Answer a sub-agent that is waiting for input or approval (`taskId`, `requestId`, and `message` and/or `data`) |

The `task_*` tools are provided by `a2a-mcp-skillmap` automatically. They
handle the async case: if an A2A agent takes longer than `syncBudgetMs` to
respond, the bridge returns a `taskId` immediately and the LLM can poll via
`task_result` / `task_status` rather than blocking.

### What a tool call returns

Calling `coding__review` in this scenario returns:

```json
{
  "content": [
    { "type": "text", "text": "[coding-agent / review] Reviewed: …" },
    { "type": "text", "text": "{\"sessionId\":\"ctx-coding-task-1796611116996\"}" }
  ],
  "structuredContent": {
    "status": "success",
    "text": "[coding-agent / review] Reviewed: …",
    "sessionId": "ctx-coding-task-1796611116996",
    "artifacts": [{ "type": "application/json", "name": "response", "parts": [{ "kind": "text" }] }]
  }
}
```

The answer is there twice, in every response mode: as blocks in `content` and
as plain text in `structuredContent.text`. The last text block of `content`
repeats the session and task fields as JSON.

| Field in `structuredContent` | Meaning |
|---|---|
| `status` | `"success"` |
| `text` | The answer as text. For an unfinished task, one line naming the task and the tool to call next |
| `sessionId` | The conversation with that sub-agent. Pass it as the `sessionId` argument of the next call to the same agent to continue it |
| `taskId`, `taskState` | Present when the call became a task: it outlived `syncBudgetMs`, or the sub-agent paused |
| `a2aTaskId` | The task's id at the sub-agent |
| `agent`, `requestId`, `waiting` | Present when the sub-agent paused to ask for input or sign-in |
| `artifacts` | In `artifact` mode a summary of what the answer holds |

### When a sub-agent asks for input or approval

The stub agents here always answer at once. A real sub-agent can pause its
task in the A2A state `input-required`. The parent's model then gets a normal
tool result: the text names the agent, quotes its message between
`<<<REMOTE_AGENT_MESSAGE` and `REMOTE_AGENT_MESSAGE>>>` as untrusted content
and lists the three choices, and `structuredContent` adds `agent`, `requestId`
and `waiting` (the sub-agent's A2A status message, unchanged).

- Answer with `task_reply`, when the parent's own instructions already
  authorise exactly this:
  `{ "taskId": "<taskId>", "requestId": "<requestId>", "message": "<answer>" }`.
  `data` (a JSON object) can be sent instead of or next to `message`.
  `requestId` is required and works once, for that one question.
- Ask the parent's own user or caller, then send their answer with
  `task_reply`.
- Stop the task with `task_cancel`.

The bridge never answers on its own. `auth-required` is sign-in with the
sub-agent itself, outside the bridge.

[Sub-agents: let one agent call others](../../docs/guides/sub-agents.md#when-a-sub-agent-asks-for-input-or-approval)
has the refusal codes of `task_reply` and how a wrapper parent asks its caller.

### When the sub-agents are not running

The parent's own probe only warns. The bridge then fetches every agent card
itself, three attempts per agent, before it answers the parent:

| At start-up | What happens |
|---|---|
| One agent is down | The bridge serves the tools of the other and keeps retrying the missing one in the background. Its tools appear when it answers |
| One agent is down and `options.requireAllAgents` is `true` | The bridge exits. The parent has no sub-agent tools |
| Both agents are down | The bridge exits with `No configured agents resolved`. The parent has no sub-agent tools, and nothing retries: start an agent, then restart the parent |

[When a sub-agent is unreachable](../../docs/guides/sub-agents.md#when-a-sub-agent-is-unreachable)
has the retry timing and `options.cardRefreshMs`.

---

## Adding your own sub-agent

1. Copy one of the agent files and change the `AGENT_CARD` and `handleSkill()`
   function to match your agent's capabilities.
2. Add an entry to `parent/config.json` under `subAgents.agents`.
3. Run `./start-all.sh` — the new agent's skills will appear automatically.

For a real agent (with an LLM), replace the stub `handleSkill()` with a call
to your LLM provider. The A2A JSON-RPC contract stays the same.

**Important:** A2A artifact parts use `kind` (not `type`) to identify the
content type. The `a2a-mcp-skillmap` bridge reads `part.kind` when projecting
artifacts into MCP content blocks:

```js
// ✓ Correct — A2A spec uses `kind`
{ kind: "text", text: "Hello from the agent" }

// ✗ Wrong — `type` is the MCP field name, not A2A
{ type: "text", text: "Hello from the agent" }
```

---

## Troubleshooting

**`npx` takes a long time on first run**
The test waits 6 seconds for the bridge to start. On a slow connection or
cold npx cache this may not be enough. Increase the wait in
`test/run-scenario.mjs` (search for `setTimeout(r, 6000)`).

**`ERR_MODULE_NOT_FOUND` for `@a2a-wrapper/core/dist/index.js`**
`@a2a-wrapper/core` hasn't been compiled yet — its `dist/` output is
git-ignored and is **not** produced by `npm install`. Build the workspace
from the repo root, then re-run:
```bash
npx turbo run build      # or: npm run build
./start-all.sh
```

**`bootstrapSubAgents is not a function`**
Make sure you're running from inside the monorepo where `@a2a-wrapper/core`
is available via the workspace symlink. Run `npm install` at the repo root
if needed (and `npx turbo run build` to compile it).

**Probe fails with `ECONNREFUSED`**
One of the sub-agents isn't running. Start it first:
```bash
node agents/coding-agent.mjs    # terminal 1
node agents/research-agent.mjs  # terminal 2
```

**Bridge exits with `Fatal: No configured agents resolved`**
None of the sub-agents answered when the bridge started. Start them, then run
the test again. See [When the sub-agents are not running](#when-the-sub-agents-are-not-running).

**Bridge exits immediately with code 0**
This was a bug in `a2a-mcp-skillmap@0.1.0` on macOS (the `/tmp → /private/tmp`
symlink caused the CLI entry-point guard to fail). It's fixed in `0.2.0+`.
The version pinned in this repo (`SKILLMAP_PACKAGE_VERSION` in
`packages/core/src/sub-agents/version.ts`) is always a known-good release.

---

## Related

- [`packages/core/src/sub-agents/`](../../packages/core/src/sub-agents/) — the bootstrap pipeline implementation
- [`a2a-copilot/agents/multi-agent/`](../../a2a-copilot/agents/multi-agent/) — multi-agent config for a real Copilot parent
- [`a2a-opencode/agents/multi-agent/`](../../a2a-opencode/agents/multi-agent/) — multi-agent config for a real OpenCode parent
- [`a2a-mcp-skillmap` on npm](https://www.npmjs.com/package/a2a-mcp-skillmap) — the bridge package
- [`a2a-mcp-skillmap` on GitHub](https://github.com/shashikanth-gs/a2a-mcp-skillmap) — source, full docs, config schema reference, response modes, session continuity, sync budget, OpenTelemetry
- [A2A protocol spec](https://github.com/a2aproject/A2A) — the underlying agent-to-agent protocol
