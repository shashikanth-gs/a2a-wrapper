# What is A2A

[A2A](https://a2a-protocol.org) (Agent2Agent) is an open protocol for one agent calling another over HTTP. This page covers the parts you meet when you use a wrapper, with the requests as they go over the wire. The [specification](https://a2a-protocol.org) is the authority for everything else.

## The four ideas

| Idea | What it is | Where you see it |
|---|---|---|
| **Agent card** | A JSON document in which an agent describes itself: name, skills, the URLs it answers on, the protocol versions it speaks | `GET /.well-known/agent-card.json` |
| **Message** | What a client sends: a role, some parts (text, data, files) and optionally the `contextId` of a conversation | The body of `message/send` |
| **Task** | What the agent returns: a unit of work with an id, a state and, when done, artifacts | The result of `message/send` |
| **Artifact** | An output of a task. The answer is one; so are sideband traces | `task.artifacts[]` |

A task moves through states. The ones a wrapper uses:

```mermaid
stateDiagram-v2
    [*] --> submitted
    submitted --> working
    working --> completed
    working --> failed
    working --> canceled: tasks/cancel
    working --> input_required: the agent asks a question
    input_required --> working: the client replies
    input_required --> canceled: tasks/cancel
    submitted --> rejected: not allowed
    completed --> [*]
    failed --> [*]
    canceled --> [*]
    rejected --> [*]
```

An `input-required` task is waiting for a reply, for example to a tool permission request. Native wrappers can opt into permission prompts. The ACP bridge forwards requests that its agent sends. [Working with a running task](../guides/running-tasks.md)

## MCP, ACP and A2A

They solve different problems and are used together. MCP connects an agent to tools: a file system, a database, an API. A2A connects an agent to other agents, which have their own tools, their own model and their own judgement. Native wrappers can also present other A2A agents to their model as MCP tools. [Sub-agents](../guides/sub-agents.md)

Agent Client Protocol (ACP) connects a local client, such as an editor, to a coding agent. `a2a-acp` is the bridge from A2A to ACP: it acts as the ACP client over stdio and serves the agent to remote clients over A2A. [ACP examples](../../examples/acp/)

## One exchange

```mermaid
sequenceDiagram
    participant C as A2A client
    participant W as Wrapper (a2a-*)
    participant B as Coding agent backend

    C->>W: GET /.well-known/agent-card.json
    W-->>C: agent card (name, skills, URLs)
    C->>W: POST /a2a/jsonrpc  message/stream
    W-->>C: task (submitted)
    W->>B: open or resume the session, send the prompt
    W-->>C: status: working
    B-->>W: text, tool calls, usage
    W-->>C: artifact: response
    W-->>C: status: completed (final), usage in metadata
```

## The requests

The native wrappers and the ACP bridge serve these routes. None of them is authenticated.

| Route | Purpose |
|---|---|
| `GET /.well-known/agent-card.json` | Agent card (`/.well-known/agent.json` is kept as an older alias) |
| `POST /a2a/jsonrpc` | JSON-RPC binding |
| `/a2a/rest/...` | HTTP+JSON (REST) binding |
| `GET /health` | `{ "status": "healthy", "agent": "<name>" }` |

### Send a message and wait

```bash
curl -s -X POST http://localhost:3000/a2a/jsonrpc -H 'content-type: application/json' -d '{
  "jsonrpc": "2.0", "id": "1", "method": "message/send",
  "params": { "message": { "kind": "message", "messageId": "m1", "role": "user",
    "parts": [{ "kind": "text", "text": "Summarise the README" }] } }
}'
```

The result is a task with `status.state` and `artifacts`. Read the artifact named `response`. Artifacts named `trace.*` carry lifecycle, tool-call and usage events for telemetry; a client that shows output to a person should skip them.

### Continue the conversation

Put the `contextId` from the first result into the next message. The wrapper keeps one backend session per `contextId`.

```json
{ "kind": "message", "messageId": "m2", "role": "user", "contextId": "62f7a72b-...",
  "parts": [{ "kind": "text", "text": "Now shorten it to one sentence" }] }
```

### Stream

`message/stream` takes the same parameters and answers with server-sent events. Each `data:` line is a JSON-RPC response whose `result` is one of:

| `result.kind` | Meaning |
|---|---|
| `task` | The task was created (`submitted`) |
| `status-update` | The state changed, or the agent reports progress. The last one has `final: true` and carries the usage metadata |
| `artifact-update` | An artifact, or a chunk of one |

By default a native wrapper sends the answer as one `response` artifact when the turn ends. Start it with `--stream-artifacts` to get it in chunks as the model writes. The ACP bridge always sends it in chunks.

### Cancel, poll

```bash
curl -s -X POST http://localhost:3000/a2a/jsonrpc -H 'content-type: application/json' \
  -d '{ "jsonrpc": "2.0", "id": "2", "method": "tasks/cancel", "params": { "id": "<task id>" } }'

curl -s -X POST http://localhost:3000/a2a/jsonrpc -H 'content-type: application/json' \
  -d '{ "jsonrpc": "2.0", "id": "3", "method": "tasks/get", "params": { "id": "<task id>" } }'
```

## Protocol versions: v0.3 and v1.0

The examples above use the v0.3 wire format, which is what a request without an `A2A-Version` header gets. The same server speaks v1.0 when the client sends `A2A-Version: 1.0`:

```bash
curl -s -X POST http://localhost:3000/a2a/jsonrpc \
  -H 'content-type: application/json' -H 'A2A-Version: 1.0' -d '{
  "jsonrpc": "2.0", "id": "1", "method": "SendMessage",
  "params": { "message": { "messageId": "m1", "role": "ROLE_USER", "parts": [{ "text": "Summarise the README" }] } }
}'
```

| | v0.3 | v1.0 |
|---|---|---|
| Selected by | no header, or `A2A-Version: 0.3` | `A2A-Version: 1.0` |
| Methods | `message/send`, `message/stream`, `tasks/get`, `tasks/cancel`, `tasks/resubscribe` | `SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`, `SubscribeToTask` |
| Roles | `user`, `agent` | `ROLE_USER`, `ROLE_AGENT` |
| States | `completed`, `input-required`, ... | `TASK_STATE_COMPLETED`, `TASK_STATE_INPUT_REQUIRED`, ... |
| Parts | `{ "kind": "text", "text": "..." }` | `{ "text": "..." }` |
| Result | the task itself | `{ "task": { ... } }` |
| REST | `/a2a/rest/v1/message:send` | `/a2a/rest/message:send` |

The agent card follows the same rule: with `A2A-Version: 1.0` it is the v1.0 card with a `supportedInterfaces` list, otherwise the v0.3 card with `url` and `protocolVersion`. Both come from the same config, so there is nothing to set up. The details are in the [core README](../../packages/core/README.md#protocol-versions).

## Use a real client

curl is enough to see what happens, and it is all the examples in this repository use. For an application, use an A2A SDK ([a2a-protocol.org](https://a2a-protocol.org) lists the official ones) or an orchestrator that speaks A2A: point it at the agent card URL. To look around by hand, the [A2A Inspector](https://github.com/a2aproject/a2a-inspector) works against a wrapper.

## Extensions this project adds

Standard A2A covers everything on this page. For a few things the protocol leaves open, the wrappers use their own metadata keys. A client that does not know them can ignore them.

| Key | Where | Meaning |
|---|---|---|
| `x-usage` | Task and final status metadata | Native backend token counts, model, duration, cost if known |
| `urn:a2a-wrapper:usage:v1` | Same place | The same in a versioned shape, with a per-model breakdown where available |
| `urn:a2a-wrapper:delivery:v1` | Message metadata | How a message to a running task is delivered: `queue`, `steer`, `interrupt` |
| `urn:x-a2a:trace:v1` | Artifact extension | Marks `trace.*` sideband artifacts |
