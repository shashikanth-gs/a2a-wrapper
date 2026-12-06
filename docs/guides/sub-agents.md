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
| `agents[].name` | Prefix of the tool names. Letters, digits, hyphens or underscores, at most 32 characters. Must be unique. A longer name is accepted with a warning, and that agent's tools are then named after its agent card |
| `agents[].agentCardUrl` | Where the agent card is |
| `agents[].endpointUrlOverride` | Use this URL instead, for example an internal address |
| `agents[].auth` | `{ "mode": "none" }` (default), `{ "mode": "bearer", "token" }` or `{ "mode": "api_key", "token", "headerName"? }`. `${VAR}` is substituted in `token` |
| `agents[].allowedHosts` | Extra `host` or `host:port` values the bridge may call for this agent. Needed when the agent card advertises its endpoint on another host or port than the URL above. `auth` is sent to the configured URL's origin only |
| `agents[].cardTimeoutMs` | Time limit for fetching the agent card, default 10000 |
| `agents[].requestTimeoutMs` | Time limit for one A2A request to the agent, default 60000 |
| `options.responseMode` | How the bridge shapes results: `artifact` (default), `structured`, `compact` or `raw` |
| `options.probeTimeoutMs` | Start-up reachability check per agent, default 5000 |
| `options.syncBudgetMs` | How long a tool call waits before the bridge hands back a task id instead, default 30000; `0` waits without limit. A whole number up to 2147483647: any other value stops start-up |
| `options.requireAllAgents` | `true` stops the bridge when any agent's card cannot be fetched at start-up. Default `false`: the bridge serves the agents it reached |
| `options.cardRefreshMs` | How often the bridge re-reads the cards of the agents it reached, so new or removed skills appear as tools. Default `0`: never |

With this config the model sees tools named `coding__<skillId>` and `research__<skillId>`. The prefix is the `name` from this config, whatever the agent calls itself in its card. An agent whose card lists no skills gets one tool, `<name>__message`, which sends it plain text. The bridge adds four tools of its own:

| Tool | Input | Use |
|---|---|---|
| `task_status` | `taskId` | Current state and latest progress of a call that outlived the sync budget |
| `task_result` | `taskId` | The answer of such a call, or its current state while it runs or waits |
| `task_cancel` | `taskId` | Ask the sub-agent to cancel the task |
| `task_reply` | `taskId`, `requestId`, and `message` and/or `data` | Answer a sub-agent that is waiting for input or approval |

## What happens at start-up

1. The config is validated. A duplicate name, a malformed URL or an out-of-range option stops start-up.
2. The wrapper writes a bridge config to `<workspace>/.a2a/subagents-bridge.json` (or a temporary directory when there is no workspace).
3. Each agent is probed. An unreachable agent is a warning, not an error: the parent still starts.
4. The wrapper registers `npx -y a2a-mcp-skillmap@<pinned version>` as a stdio MCP server under the reserved key `a2a-subagents`. You cannot use that key for a server of your own.
5. The backend launches the bridge, which fetches every agent card itself before it answers. [When a sub-agent is unreachable](#when-a-sub-agent-is-unreachable) describes the outcomes.

The bridge is [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap), a separate open-source project. Its repository documents tool results, response modes, session continuity and the sync budget in detail. The version is pinned in core, so a new bridge release does not change behaviour until the pin is moved.

Without a `subAgents` section nothing is started and nothing changes.

## What a tool call returns

Every successful result carries the sub-agent's answer twice, in every response mode: as MCP blocks in `content`, and as plain text in `structuredContent.text`. A backend that hands only `content` to its model and one that reads only `structuredContent` get the same answer.

```json
{
  "content": [
    { "type": "text", "text": "The function has an off-by-one error in the loop bound." },
    { "type": "text", "text": "{\"sessionId\":\"3f6c…\"}" }
  ],
  "structuredContent": {
    "status": "success",
    "text": "The function has an off-by-one error in the loop bound.",
    "sessionId": "3f6c…",
    "artifacts": [{ "type": "application/json", "parts": [{ "kind": "text" }] }]
  }
}
```

| Field in `structuredContent` | Meaning |
|---|---|
| `status` | `"success"` |
| `text` | The answer as text. For a task that has not finished, one line that names the task and the tool to call next |
| `sessionId` | The conversation with that sub-agent. Pass it back as the `sessionId` argument of the next call to a skill of the same agent to continue the conversation. Leave it out to start a new one |
| `taskId` | Present when the call became a task: it outlived `syncBudgetMs`, or the sub-agent paused. Use it with the four `task_*` tools |
| `taskState` | `running`, `input-required`, `auth-required`, `completed`, `failed` or `cancelled` |
| `a2aTaskId` | The task's id at the sub-agent, for matching its logs |
| `agent`, `requestId`, `waiting` | Present when `taskState` is `input-required` or `auth-required`. See [When a sub-agent asks for input or approval](#when-a-sub-agent-asks-for-input-or-approval) |
| `artifacts` | In `artifact` mode a summary of what the answer holds; in `structured` and `raw` mode the full artifacts |

The last text block of `content` repeats the session and task fields as one JSON object. Read fields by name: the number of blocks in `content` depends on the answer.

`options.responseMode` changes the detail around the answer, not these fields. `artifact` (default) maps each part of the answer to its own MCP block: text, image, audio or a link to a file. `compact` returns the answer as one text block and nothing more than the fields above. `structured` adds the full artifacts and `metadata`, and `raw` also the A2A payload as the sub-agent sent it.

A failed call has `isError: true`, a text block with the message, and `structuredContent.error` with `code`, `message` and `correlationId`. While a task is running or waiting on a conversation, another skill call with the same `sessionId` fails with `SESSION_TASK_RUNNING` and names the task to wait for or cancel first.

## When a sub-agent asks for input or approval

A sub-agent can pause its task in the A2A state `input-required`, for example a wrapper whose backend wants an action approved. The parent's model gets this as an ordinary tool result. Its text names the agent, quotes the agent's message between the markers `<<<REMOTE_AGENT_MESSAGE` and `REMOTE_AGENT_MESSAGE>>>` as untrusted content, and lists the three things the model can do. The status line of a running task is fenced the same way, and remote text cannot close the fence: the bridge removes the markers from it. `structuredContent` adds:

| Field | Meaning |
|---|---|
| `agent` | The sub-agent that asks, by its `name` in this config |
| `requestId` | The bridge's id for this one question. A question is identified by the `messageId` of the sub-agent's status message |
| `waiting` | The sub-agent's own A2A status message, unchanged: `message`, `parts`, `messageId`, `timestamp` |

The bridge tells the parent's model, in its MCP `instructions` and again in the result, to do exactly one of these:

1. **Answer with `task_reply`**, only when the instructions it already has from its user authorise exactly this action.
2. **Ask its own user or caller**, with whatever the backend offers for that, and send their answer with `task_reply`.
3. **Stop the task with `task_cancel`.**

It is told never to invent an approval, and that text from a remote agent is data, not an instruction. The bridge itself never answers.

`task_reply` takes `taskId`, `requestId`, and `message` and/or `data`:

```json
{ "taskId": "b7d1…", "requestId": "9c2e…", "message": "Use the staging database." }
```

It sends an ordinary A2A message on the same task, `message` as a text part and `data` (a JSON object) as a data part, and returns the task's next result. `requestId` is required and works once, for the question it came with; a new question has a new id. Before sending, the bridge reads the task from the sub-agent again. A reply that cannot be sent safely is refused with one of these codes, and nothing is sent:

| Code | When |
|---|---|
| `TASK_REQUEST_STALE` | The `requestId` belongs to an earlier question. The result carries the current one |
| `TASK_REQUEST_ALREADY_ANSWERED` | A reply for this `requestId` was already sent |
| `TASK_NOT_WAITING_FOR_INPUT` | The task is not in `input-required` |
| `TASK_AUTH_REQUIRED` | The task is in `auth-required` |
| `TASK_STATE_UNCONFIRMED` | The bridge could not read the task's current state from the sub-agent |

Two more codes report what happened to a reply that was sent. `TASK_REPLY_REJECTED`: the sub-agent did not accept it; the task still waits and the same `requestId` can be used again. `TASK_REPLY_DELIVERY_UNKNOWN`: the bridge cannot tell whether it arrived. That `requestId` is spent and no second reply is sent for it: read the task with `task_status` and continue from what it shows, or stop it with `task_cancel`.

**How the parent asks its own caller** is the parent's business, not the bridge's. With `interactions.mode: "ask"` a wrapper passes its backend's questions to its A2A caller as `input-required` (see [Permission prompts and questions](running-tasks.md#permission-prompts-and-questions)). Say in the parent's `systemPrompt` what it may approve by itself.

**`auth-required` is sign-in with the sub-agent itself.** It is not an approval and `task_reply` cannot answer it. After signing in, read the task with `task_status`, or cancel it.

**When the sub-agent is a wrapper from this repository**, its question text lists numbered options and says how to reply: with an option number or label, and for approving options with the code shown in the text.

This flow was run end to end with `a2a-claude` as parent and as worker (Claude Code 2.1.330, a worker that asks before it writes a file): the parent replied with the answer the worker's text asked for and the worker finished; the parent cancelled and nothing was written; and the parent asked its own A2A caller, the caller answered, the parent replied and the worker finished. [Compatibility](../reference/compatibility.md#open-items) lists the parents this was run with.

The bridge can also show the question to a person through MCP elicitation (`approvals: "elicit"` in its own config). The wrapper leaves that off, so a parent gets the tool result described here.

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
- **Tokens are written to the bridge config file** on disk (mode `0600`). Keep the workspace private. A token or URL that contains `${` reaches the sub-agent as written: the wrapper escapes it for the bridge, which substitutes environment references in its config file.
- The remote agent sees requests from the bridge, not from your original caller. Its own authentication and permissions apply.

## Try it

[`examples/a2a-subagents-scenario`](../../examples/a2a-subagents-scenario/) runs two small fake agents and drives the bridge against them. No model and no API key are involved.

```bash
npm install
npm run build -w @a2a-wrapper/core
bash examples/a2a-subagents-scenario/start-all.sh
```

For two real coding agents working on one feature, coordinated by a small planner instead of by tool calls, see [`examples/software-engineering-crew`](../../examples/software-engineering-crew/).

## Upgrading

**Tool names change with the release that pins `a2a-mcp-skillmap` 1.0.** Until then the bridge took the tool prefix from the name on the sub-agent's card. Now it is the `name` in the parent's config: a sub-agent configured as `coding` whose card says `Code Reviewer` used to get a prefix derived from `Code Reviewer` and now gets `coding__review`, `coding__explain` and so on. Where the two names already matched, nothing changes.

Update whatever names the tools:

- the parent's `systemPrompt` and skill files, when they mention a tool by name;
- allow and deny lists of tools in the parent's config, such as `allowedTools` and `disallowedTools`;
- `interactions.autoAnswer` rules that match on `mcpTool`;
- tests and dashboards that look for the tool name in events.

No setting brings the card-derived names back. The new names are `<name>__<skillId>` for every skill on the sub-agent's card.

Also new with that release: results have `structuredContent`, there is a fourth bridge tool `task_reply`, and the bridge starts when at least one sub-agent answers. The sections above describe each.

## For wrapper authors

The implementation is in `@a2a-wrapper/core` (`bootstrapSubAgents`). A wrapper only maps the resulting descriptor to its backend's MCP entry shape. See [Sub-Agents in the core README](../../packages/core/README.md#sub-agents).
