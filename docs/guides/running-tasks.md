# Working with a running task

A coding task can run for minutes. This page is about what a client can do in the meantime: send another message, redirect the agent, stop it, or answer when it asks for permission.

> Everything here except `tasks/cancel` arrived with `@a2a-wrapper/core` 3.0 and the wrapper majors built on it (a2a-copilot, a2a-opencode and a2a-codex 2.0; a2a-claude and a2a-antigravity 1.0). Exceptions: permission prompts in a2a-antigravity came with 1.1.0, and `interactions.mode: "allow-all"` and `mcpServer` / `mcpTool` matching with core 3.1.0 and the wrapper minors (a2a-copilot 3.0.0, a2a-claude 1.1.0, a2a-opencode and a2a-codex 2.1.0, a2a-antigravity 1.1.0). See [Upgrading](upgrading.md).

## Send a message to a task that is still running

Send a normal message with the `taskId` of the running task. The metadata key `urn:a2a-wrapper:delivery:v1` says what you want to happen:

```json
{
  "jsonrpc": "2.0", "id": "7", "method": "message/send",
  "params": { "message": {
    "kind": "message", "messageId": "m7", "role": "user",
    "taskId": "<id of the running task>",
    "parts": [{ "kind": "text", "text": "Use the existing date helper instead of adding a library" }],
    "metadata": { "urn:a2a-wrapper:delivery:v1": "steer" }
  } }
}
```

| Delivery | What it means |
|---|---|
| `queue` (default) | Wait. The message runs as the next turn of the same task, on the same backend session |
| `steer` | Fold the message into the turn that is running now, if the backend can |
| `interrupt` | Stop the running turn, then run this message next. The task itself goes on |

The reply is a message that carries the outcome under `urn:a2a-wrapper:delivery-result:v1`: `inserted`, `queued` (with who holds it and its position), `interrupted` or `rejected`. Sending the same `messageId` twice has no second effect.

```mermaid
flowchart TD
    m["Message for a running task"] --> d{"delivery"}
    d -->|queue| q["Core queues it<br/>next turn of the same task"]
    d -->|steer| s{"Backend can steer?"}
    s -->|yes| ins["inserted into the running turn<br/>or held by the backend: queued"]
    s -->|no| q2["Core queues it and says so<br/>reason: steer-unsupported"]
    d -->|interrupt| i["Running turn is aborted<br/>message runs next"]
```

### What each backend does

| | `queue` | `steer` | `interrupt` |
|---|---|---|---|
| a2a-copilot | Yes | Native (Copilot's immediate mode). Text only | Yes |
| a2a-claude | Yes | Native (the SDK's streaming input). Text only | Yes |
| a2a-opencode on OpenCode 2.x | Yes | Native (the server's inbox). Text only | Yes |
| a2a-opencode on OpenCode 1.x | Yes | Falls back to `queue` | Yes |
| a2a-codex | Yes | Falls back to `queue` | Yes, by ending the Codex process for that turn |
| a2a-antigravity | Yes | Falls back to `queue` | Yes |
| a2a-acp | Yes | Falls back to `queue` | Yes. Session reuse depends on stop confirmation |

A fallback is never silent. The result says `queued` with the reason `steer-unsupported`.

Things that surprise people:

- A natively steered message is answered `inserted` only when the backend confirms it within `timeouts.steerAck` (default 5 seconds). Otherwise the answer is `queued`, and the message may still be folded in later or run as its own turn.
- After an `interrupt`, the order is: the interrupting message, then steered messages the backend was still holding, then messages that were already queued.
- An `interrupt` with no content parks the task in `input-required` until you send something. It fails after 10 minutes.
- When a task had more than one turn, `x-usage` can appear on a non-final `working` status. Read usage from the completed status.

## Cancel

`tasks/cancel` (v1.0: `CancelTask`) ends the task. The task is reported `canceled` first, exactly once, and the backend turn is then stopped in the background, so the reply does not wait for the backend. Queued messages and pending questions for that task are dropped. With ACP, the next message can reuse the session only when the agent confirms the stop. An unconfirmed stop retires the child process. See the [ACP compatibility matrix](../../a2a-acp/#behavior-and-compatibility).

Before a2a-copilot 2.0 a cancel marked the task without stopping the Copilot turn, and before a2a-codex 2.0 a cancel could miss the running task.

## Permission prompts and questions

The native wrappers are headless by default. Nobody is asked anything, and what the agent may do is decided by the backend's own settings (see the table in [Choose a provider](../getting-started/choose-a-provider.md#permissions)).

a2a-copilot, a2a-claude, a2a-opencode and a2a-antigravity can instead pass permission requests and the model's questions to the A2A client (`mode: "ask"`). **a2a-codex cannot**: Codex never asks anybody, so its `interactions` section only knows `auto` and `allow-all` (`mode: "ask"` is accepted but has no effect: it runs as `auto`, with a warning).

`a2a-acp` uses the same `interactions` section, with `ask` as its default. The CLI’s own tool policy determines when it asks in the first place. The request shows the command, paths and proposed change of the tool call, and you answer it on the same task as in the reply example below. ACP agents send permission requests only, not free-form questions. There is a [runnable example](../../examples/acp/#try-it-with-no-account).

```json
{
  "interactions": {
    "mode": "ask",
    "timeoutMs": 600000,
    "onTimeout": "fail",
    "autoAnswer": [
      { "match": { "risk": "low" }, "answer": { "kind": "allow_once" } }
    ]
  }
}
```

Also `--interactions ask` or `INTERACTIONS_MODE=ask`. With a2a-claude, set `claude.permissionMode` to `"default"` as well, so that the CLI asks at all.

```mermaid
sequenceDiagram
    participant C as A2A client
    participant W as Wrapper
    participant B as Backend

    C->>W: message/stream "refactor the parser"
    W->>B: prompt
    B-->>W: wants to run a shell command
    W-->>C: status: input-required ("Use Bash: npm test", options, reply code)
    C->>W: message on the same task: "1 K7M2"
    W-->>B: allowed, once
    B-->>W: result
    W-->>C: status: completed
```

- The task goes to `input-required`. The status message describes the request and lists the options with a short reply code.
- **Reply with a new message on the same task.** As text, an approval needs the reply code (`1 K7M2`); `no` denies. A structured reply names the interaction: `{ "interactionId": "...", "optionId": "allow" }`.
- **Only an explicit allow approves.** A timeout, a cancel, or a reply that cannot be understood denies.
- One request is presented at a time; further ones wait in order.
- `timeoutMs` defaults to 10 minutes. `onTimeout: "fail"` (default) ends the task, `"deny"` lets the run continue with the request denied.
- `autoAnswer` rules answer without a person, first match wins. In `auto` mode with rules, whatever no rule answers is denied (a2a-copilot and a2a-opencode keep their own answer for it: Copilot approves, OpenCode replies as `features.autoApprovePermissions` says).
- A restart loses pending requests, see [Restarts and persistence](restarts-and-persistence.md).

#### Matching rules the same way on every provider

A rule's `match` takes `kind`, `action`, `risk`, `tool`, `mcpServer` and `mcpTool` (each a string or a list; every field given must match). `tool` is provider-native (Copilot and Antigravity `server/tool`, Claude `mcp__server__tool`, OpenCode `server_tool`), so a rule written on it does not carry over. For an MCP call (`action: "mcp"`) native wrappers that forward it also set `mcpServer` (the server as configured) and `mcpTool` (the tool's own name on it), so one rule can name an MCP server on every provider that asks:

```json
{ "match": { "action": "mcp", "mcpServer": "vault" }, "answer": { "decline": true } }
```

Native wrappers use the same `risk` labels by `action`:

| `action` | `risk` |
|---|---|
| `read` | `low` |
| `fetch`, `mcp` | `medium` (a2a-copilot puts what the backend says about a read-only MCP tool in `subject.detail.readOnly`, not in `risk`) |
| `execute`, `edit`, `subagent`, `schedule` | `high` |

Limits of "the same rule everywhere":

- `mcpServer` and `mcpTool` are compared after turning every character outside `A-Za-z0-9_-` into `_` on both sides, because Claude and OpenCode do that to a server's name inside a tool name: a rule `mcpServer: "my.vault"` matches `my_vault`. Two servers whose names differ only in such characters are therefore not told apart.
- A rule only applies where the wrapper asks at all. a2a-opencode asks about MCP tools only in `ask` mode (or with rules, see its README); in plain `auto` mode OpenCode runs them without a permission request. a2a-claude and a2a-codex never ask under `allow-all`, so a decline rule is refused at start-up there: use `claude.disallowedTools` or the Codex sandbox. a2a-codex never asks, so it has no subject to match.
- An unknown key or a value that is not a string or a list of strings in `match` is refused at start-up (a typo such as `mcpserver` would otherwise match everything).

The options differ per backend (Claude and Antigravity offer allow once and deny; OpenCode also offers always allow, which writes a rule into the project), and so do the `match` fields. Each wrapper's README has a "Permissions and questions" section with the exact shapes: [a2a-copilot](../../a2a-copilot/README.md#permissions-and-questions-interactions), [a2a-claude](../../a2a-claude/README.md#permissions-and-questions-interactions), [a2a-opencode](../../a2a-opencode/README.md#permissions-and-questions-interactions), [a2a-antigravity](../../a2a-antigravity/README.md#permissions-and-questions-interactions).

Remember that the endpoint has no authentication: anyone who can reach the port can answer a prompt. See the [Security Guide](security.md).

### `allow-all`: no permissions at all

On native wrappers, `interactions.mode: "allow-all"` means "accept everything, nobody is ever asked". Core never presents an interaction in this mode, and each wrapper translates it into whatever its backend needs. **Use it only inside a container or VM you can throw away**: each native wrapper logs a warning at start-up, and one line stating the effective access.

```json
{ "interactions": { "mode": "allow-all" } }
```

Also `--interactions allow-all` or `INTERACTIONS_MODE=allow-all`. The default stays `auto`. An unknown value (for example `allow_all`) is refused with a clear error, never ignored.

| Wrapper | What `allow-all` sets |
|---|---|
| a2a-copilot | Every permission request is approved (as `auto` does). `ask_user` is not offered. |
| a2a-claude | `claude.permissionMode: "bypassPermissions"`, with `dangerouslyAllowBypassPermissions` implied; the `AskUserQuestion` tool is removed. `allowedTools` / `disallowedTools` still apply. |
| a2a-opencode | `features.autoApprovePermissions` and `features.autoAnswerQuestions` on; new sessions get the allow-all ruleset (`read`, `edit`, `bash`, `glob`, `grep`, `list` and `task`); MCP tools, web fetches, `external_directory` and `doom_loop` fall to OpenCode's own defaults and whatever OpenCode raises for them is answered `allow_once` by core. With `autoAnswer` rules, new sessions get the ask ruleset and core answers each request (a decline denies, the rest is accepted). |
| a2a-codex | `codex.sandboxMode: "danger-full-access"`, `codex.approvalPolicy: "never"`, `codex.networkAccessEnabled: true`, and every MCP server's tools pre-approved. |
| a2a-antigravity | `antigravity.policies.mode: "allowAll"`; the model's `ask_question` is not enabled, so no question blocks a turn. |

Rules on top of allow-all:

- **Explicit settings that contradict it are refused at start-up**, with a message naming both settings. Nothing is silently overridden. For example `claude.permissionMode: "plan"`, `codex.sandboxMode: "read-only"`, `features.autoApprovePermissions: false` (OpenCode) or `antigravity.policies.mode: "denyAll"`.
- **Server-side denials are overridden in a2a-opencode when `autoAnswer` rules exist.** The ask ruleset's `*: ask` takes precedence over a `deny` in the OpenCode server's own `opencode.json`, so state every denial as an `autoAnswer` rule.
- **Fine-grained denial stays possible.** `autoAnswer` rules are evaluated first, so a `decline` rule still denies in a2a-copilot, a2a-opencode and a2a-antigravity (with a2a-antigravity also `policies.mode: "custom"` with only `deny` rules). a2a-claude (`bypassPermissions` never asks) and a2a-codex (never asks) cannot honour a rule that is not an explicit approval (a decline, a `reject_*`) and refuse it at start-up: use `claude.disallowedTools` or the Codex sandbox instead.
- If a backend still raises a permission, core answers `allow_once` itself. A question, a form or a sign-in cannot be accepted by anybody: the provider gets `unavailable` with the code `policy-allow-all`.

## How this page was checked

The behaviour here is taken from the source and is covered by the wrappers' recorded-scenario tests. Steering, permission prompts and questions were also run against real OpenCode 2.x servers, and permission prompts and a model question against the real Antigravity SDK (see [Compatibility](../reference/compatibility.md)).
