# Sub-agents: let one agent call others

Any wrapper can use other A2A agents as tools. You list them under `subAgents` in the parent's config; the parent's model then sees one tool per remote skill and calls it like any other tool. The remote agents do not have to be wrappers from this repository. Anything that serves an A2A agent card works.

```mermaid
flowchart LR
    client["A2A client"] -->|A2A| parent
    subgraph parent["Parent wrapper"]
        model["Backend model"] -->|"MCP tool call<br/>coding__review"| bridge["a2a-mcp-skillmap<br/>(stdio MCP server)"]
    end
    bridge -->|A2A| coding["coding agent"]
    bridge -->|A2A| research["research agent"]
```

## Configure it

```json
{
  "subAgents": {
    "agents": [
      {
        "name": "coding",
        "agentCardUrl": "https://coding.example.com/.well-known/agent-card.json",
        "auth": { "mode": "bearer", "token": "${CODING_AGENT_TOKEN}" }
      },
      {
        "name": "research",
        "agentCardUrl": "https://research.example.com/",
        "endpointUrlOverride": "https://research.internal.local/.well-known/agent-card.json"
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

| Field | Meaning |
|---|---|
| `agents[].name` | Prefix of the tool names. 1 to 32 letters, digits, hyphens or underscores. Must be unique |
| `agents[].agentCardUrl` | Where the agent card is |
| `agents[].endpointUrlOverride` | Use this URL instead, for example an internal address |
| `agents[].auth` | `{ "mode": "none" }` (default), `{ "mode": "bearer", "token" }` or `{ "mode": "api_key", "token", "headerName"? }`. `${VAR}` is substituted in `token` |
| `agents[].allowedHosts` | Extra `host` or `host:port` values the bridge may call for this agent. Needed when the agent card advertises its endpoint on another host or port than the URL above. `auth` is sent to the configured URL's origin only |
| `agents[].cardTimeoutMs` | Time limit for fetching the agent card, default 10000 |
| `agents[].requestTimeoutMs` | Time limit for one A2A request to the agent, default 60000 |
| `options.responseMode` | How the bridge shapes results: `artifact` (default), `structured`, `compact` or `raw` |
| `options.probeTimeoutMs` | Start-up reachability check per agent, default 5000 |
| `options.syncBudgetMs` | How long a tool call waits before the bridge hands back a task id instead, default 30000; `0` waits without limit |
| `options.requireAllAgents` | `true` stops the bridge when any agent's card cannot be fetched at start-up. Default `false`: the bridge serves the agents it reached |
| `options.cardRefreshMs` | How often the bridge re-reads the cards of the agents it reached, so new or removed skills appear as tools. Default `0`: never |

With this config the model sees tools named `coding__<skillId>` and `research__<skillId>`. The prefix is always the `name` from this config, whatever the agent calls itself in its card. The bridge adds four tools of its own:

| Tool | Input | Use |
|---|---|---|
| `task_status` | `taskId` | Current state and latest progress of a call that outlived the sync budget |
| `task_result` | `taskId` | The answer of such a call, or its current state while it runs or waits |
| `task_cancel` | `taskId` | Ask the sub-agent to cancel the task |
| `task_reply` | `taskId` and `message`, or `taskId`, `interactionId` and `optionId` | Answer a sub-agent that is waiting for input or approval |

## What happens at start-up

1. The config is validated. A duplicate name or a malformed URL stops start-up.
2. The wrapper writes a bridge config to `<workspace>/.a2a/subagents-bridge.json` (or a temporary directory when there is no workspace).
3. Each agent is probed. An unreachable agent is a warning, not an error: the parent still starts.
4. The wrapper registers `npx -y a2a-mcp-skillmap@<pinned version>` as a stdio MCP server under the reserved key `a2a-subagents`. You cannot use that key for a server of your own.
5. The backend launches the bridge, which fetches every agent card itself before it answers. [When a sub-agent is unreachable](#when-a-sub-agent-is-unreachable) describes the outcomes.

The bridge is [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap), a separate open-source project. Its repository documents response modes, session continuity, the sync budget and approvals in detail. The version is pinned in core, so a new bridge release does not change behaviour until the pin is moved.

Without a `subAgents` section nothing is started and nothing changes.

## What a tool call returns

In the default `artifact` mode the sub-agent's answer is in `content`, one MCP block per part: text, image, audio or a link to a file. The bridge adds identifiers in `structuredContent`, and repeats them as one JSON text block at the end of `content` for backends that only pass text to the model:

```json
{
  "content": [
    { "type": "text", "text": "The function has an off-by-one error in the loop bound." },
    { "type": "text", "text": "{\"sessionId\":\"3f6c…\"}" }
  ],
  "structuredContent": { "sessionId": "3f6c…" }
}
```

| Field in `structuredContent` | Meaning |
|---|---|
| `sessionId` | The conversation with that sub-agent. Pass it back as the `sessionId` argument of the next call to a skill of the same agent to continue the conversation. Leave it out to start a new one |
| `taskId` | Present when the call became a task: it outlived `syncBudgetMs`, or the sub-agent paused. Use it with the four `task_*` tools |
| `taskState` | `running`, `input-required`, `auth-required`, `completed`, `failed` or `cancelled` |
| `a2aTaskId` | The task's id at the sub-agent, for matching its logs |
| `waiting` | What the sub-agent asks for, when `taskState` is `input-required` or `auth-required` |

Read these fields by name. The number of text blocks in `content` depends on the answer.

A failed call has `isError: true`, a text block with the message, and `structuredContent.error` with `code`, `message` and `correlationId`. While a task is running or waiting on a conversation, another skill call with the same `sessionId` fails with `SESSION_TASK_RUNNING` and names the `taskId` to check, answer or cancel first.

The other response modes change how the answer is shaped, not these fields: `structured` and `raw` put the full result envelope into `structuredContent` next to them, and `compact` reduces `content` to a one-line summary.

## When a sub-agent asks for input or approval

A sub-agent can pause to ask a question or to have an action approved, for example a wrapper whose backend wants permission to run a command. The tool call then returns with `taskState: "input-required"` and a `waiting` object:

```json
{
  "taskId": "b7d1…",
  "taskState": "input-required",
  "sessionId": "3f6c…",
  "waiting": {
    "interactionId": "perm-42",
    "kind": "permission",
    "title": "Run `npm test`?",
    "risk": "medium",
    "expiresAt": "2026-01-01T12:05:00.000Z",
    "options": [
      { "id": "allow", "label": "Yes", "kind": "allow_once" },
      { "id": "reject", "label": "No", "kind": "reject_once" }
    ]
  }
}
```

| Field in `waiting` | Meaning |
|---|---|
| `interactionId` | Identifies this request. Send it back with the chosen option |
| `kind` | What is asked, for example a permission or a question |
| `title` | The request in one line |
| `options[]` | The possible answers: `id` to send back, `label` to show, and `kind`, which tells an approving option from a refusing one (a wrapper from this repository sends `allow_once`, `allow_always`, `reject_once` or `reject_always`) |
| `risk` | The sub-agent's own rating of the action |
| `expiresAt` | When the sub-agent stops waiting |

The sub-agent decides which of these fields it sends. The parent answers with `task_reply`:

```json
{ "taskId": "b7d1…", "interactionId": "perm-42", "optionId": "allow" }
```

or, for a question without options:

```json
{ "taskId": "b7d1…", "message": "Use the staging database." }
```

The reply continues the same task and returns its next result: the answer, a task that is still running, or the next request.

**The bridge never answers on its own.** A request stays open until `task_reply` or `task_cancel` is called or the sub-agent's deadline passes. The parent's model sees the request as an ordinary tool result and decides, so say in the parent's `systemPrompt` what it may approve and what it must refuse or pass to its caller.

**A person can be asked directly.** When the backend's MCP client supports form elicitation over stdio, the bridge shows it the request with its title, risk and options. The person's choice is sent to the sub-agent and the tool call returns what came next. If the form is dismissed or times out, the tool call returns the `input-required` result as above and the request is still open.

**`auth-required` is completed outside the bridge.** The sub-agent wants its caller to sign in, and the bridge has no way to do that: `task_reply` fails with `TASK_AUTH_REQUIRED`. Complete the sign-in with the sub-agent itself. Credentials the bridge should send on every request belong in `agents[].auth`.

## When a sub-agent is unreachable

Two separate checks run at start-up. The wrapper's own probe (step 3) only reports: the parent always starts. The bridge then fetches every agent card itself: three attempts per agent, about 0.5 s and 1 s apart, each limited by `cardTimeoutMs` (default 10 s). The bridge answers the backend only after that, so an agent that accepts connections and never responds delays the sub-agent tools by about half a minute. A lower `cardTimeoutMs` on that agent shortens the wait.

| At start-up | What happens |
|---|---|
| Every agent answers | All tools are there |
| Some agents do not answer | The bridge starts with the tools of the agents it reached and logs a warning for each of the others. It keeps trying those in the background: after 0.5 s, then at doubling intervals up to once a minute, for as long as it runs. When one answers, its tools are added and the bridge sends the MCP notification `notifications/tools/list_changed` |
| Some agents do not answer and `options.requireAllAgents` is `true` | The bridge exits with `Some configured agents did not resolve` and exit code 1. The parent runs without any sub-agent tool |
| No agent answers | The bridge exits with `No configured agents resolved` and exit code 1, whatever `requireAllAgents` says. The parent runs without any sub-agent tool, and nothing retries |

A bridge that exited does not come back by itself. It runs again when the backend next launches its MCP servers, which restarting the parent always does. Start at least one sub-agent before the parent, and keep `requireAllAgents` off unless a parent without the full set of tools is worse than a parent without any.

`options.cardRefreshMs` is about agents the bridge did reach. Every interval it re-reads their cards and updates the tools when skills were added, removed or changed, again with `notifications/tools/list_changed`. If such a check fails, the bridge keeps the last card and the tools stay. With the default `0` a reached agent's card is read once, at start-up. Agents that were unreachable at start-up are retried either way.

An agent that goes down later keeps its tools. A call to it returns an error result until the agent is back.

## Things to know

- **`npx` must work where the MCP server is started.** The first run downloads the bridge.
- **With a2a-opencode, the OpenCode server starts the bridge**, not the wrapper. The wrapper and OpenCode therefore need to see the same file system for the bridge config.
- **With a2a-codex, the bridge's tools are pre-approved** automatically, because Codex has nobody to ask.
- **Before a2a-codex 2.0 and a2a-antigravity 1.0, `subAgents` failed at start-up** (the reserved key was rejected).
- **Tokens are written to the bridge config file** on disk (mode `0600`). Keep the workspace private.
- The remote agent sees requests from the bridge, not from your original caller. Its own authentication and permissions apply.

## Try it

[`examples/a2a-subagents-scenario`](../../examples/a2a-subagents-scenario/) runs two small fake agents and drives the bridge against them. No model and no API key are involved.

```bash
npm install
npm run build -w @a2a-wrapper/core
bash examples/a2a-subagents-scenario/start-all.sh
```

For two real coding agents working on one feature, coordinated by a small planner instead of by tool calls, see [`examples/software-engineering-crew`](../../examples/software-engineering-crew/).

## For wrapper authors

The implementation is in `@a2a-wrapper/core` (`bootstrapSubAgents`). A wrapper only maps the resulting descriptor to its backend's MCP entry shape. See [Sub-Agents in the core README](../../packages/core/README.md#sub-agents).
