# Run a local ACP agent over A2A

These examples launch a coding agent over ACP stdio and expose it through the shared A2A HTTP interface.

- [Try it with no account](#try-it-with-no-account): five seconds, nothing to sign in to
- [Start one agent](#start-one-agent): Copilot CLI, Kiro CLI, Antigravity CLI or OpenCode
- [Send a task](#send-a-task), [stream it](#stream-it), [approve what it wants to do](#approve-what-it-wants-to-do)
- [Common configurations](#common-configurations)

## Try it with no account

From a clone of this repository, with Node 20 or later and nothing built:

```sh
node examples/acp/try-it/demo.mjs
```

It installs `a2a-acp` from npm into a temporary folder, serves [a 90-line ACP agent](try-it/agent.mjs) over A2A, and asks it to create a file. The agent asks for permission first, so you see what an A2A client sees and decide:

```text
4. The task is now "input-required". This is what the A2A client is asked:

   | Create hello.txt
   | /tmp/a2a-acp-demo-x7Qk2/workspace/hello.txt
   | + Hello from an ACP agent, approved over A2A.
   | Tool: Create hello.txt
   | Action: edit
   | Risk: high
   | 1. Allow
   | 2. Reject

   hello.txt exists yet? no

Allow this? [y/N] y

6. Task completed. The agent said:

   | Done. hello.txt is in the workspace.

   hello.txt exists now? yes
```

Say no and the file is never created. `--allow` and `--reject` answer for you.

| Profile | ACP command | Prepare the agent |
| --- | --- | --- |
| [Copilot CLI](../../a2a-acp/agents/copilot/config.json) | `copilot --acp --stdio` | Start Copilot CLI and sign in with an account that has Copilot access. [GitHub's ACP guide](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) |
| [Kiro CLI](../../a2a-acp/agents/kiro/config.json) | `kiro-cli acp --agent-engine=v3 --workspace-trust=untrusted` | Run `kiro-cli login`. A desktop IDE sign-in may not carry over to the standalone CLI. [Kiro's ACP guide](https://kiro.dev/docs/cli/acp/) |
| [Antigravity CLI](../../a2a-acp/agents/antigravity/config.json) | `agy acp --stdio` | Sign in with the Antigravity CLI before launching the wrapper. This profile uses Google's ACP subprocess. [Google's ACP guide](https://antigravity.google/docs/cli/acp/) |
| [OpenCode](../../a2a-acp/agents/opencode/config.json) | `opencode acp` | Install OpenCode CLI and configure its model or provider for the workspace. ACP mode starts its own process. [OpenCode's ACP guide](https://opencode.ai/docs/cli/acp/) |

## Start one agent

The CLI and its model credentials are installed separately. These commands run from a clone of this repository and use its ready-made profiles (without a clone, see the [package quick start](../../a2a-acp/#quick-start)). Substitute `copilot`, `kiro`, `antigravity`, or `opencode` for the profile name. Use a scratch workspace for the example.

```sh
npm ci
npm run build -w @a2a-wrapper/core -w a2a-acp

scratch="$(mktemp -d)"
mkdir "$scratch/workspace"
node examples/acp/prepare.mjs kiro "$scratch/workspace" "$scratch/agent.json"
node a2a-acp/dist/cli.js --agent-json "$scratch/agent.json" --check
node a2a-acp/dist/cli.js --agent-json "$scratch/agent.json"
```

The check verifies the ACP handshake. Sending a task additionally verifies that the CLI is signed in and can use its model. If the CLI is installed outside `PATH`, pass its absolute executable path with `--command` when preparing the config. For OpenCode, configure the model in the workspace before starting the wrapper. For credentials supplied as environment variables, list their names in `acp.inheritEnv` in the generated file.

## Send a task

From another terminal, check the Agent Card and send a text prompt:

```sh
curl -fsS http://127.0.0.1:3050/.well-known/agent-card.json

curl -fsS http://127.0.0.1:3050/a2a/jsonrpc \
  -H 'Content-Type: application/json' \
  -d '{
    "jsonrpc": "2.0",
    "id": "example",
    "method": "message/send",
    "params": {
      "message": {
        "kind": "message",
        "role": "user",
        "messageId": "example-first-turn",
        "parts": [{"kind": "text", "text": "Reply with ACP_READY. Do not use tools."}]
      },
      "configuration": {"blocking": true}
    }
  }'
```

Look for `result.status.state` to be `completed` and the answer in the `response` artifact. Send the task's `contextId` in your next message to continue on the same live session. To run another ACP agent alongside it, prepare a second config and start it with a different `--port`. Stop a foreground server with Ctrl+C.

## Stream it

The same request with `message/stream` returns Server-Sent Events: the answer as it is written, plus an event for each tool call with its input, output and the files it touches.

```sh
curl -N http://127.0.0.1:3050/a2a/jsonrpc \
  -H 'Content-Type: application/json' \
  -d '{
    "jsonrpc": "2.0",
    "id": "stream",
    "method": "message/stream",
    "params": {
      "message": {
        "kind": "message",
        "role": "user",
        "messageId": "example-stream",
        "parts": [{"kind": "text", "text": "List the files in this folder and tell me what the project is."}]
      }
    }
  }'
```

## Approve what it wants to do

When the agent asks before running a command or editing a file, the task stops in `input-required`. The status message has two parts: text for a person, and data for a program. The data part looks like this:

```jsonc
{
  "interactionId": "5fb775b7-...",
  "interaction": {
    "kind": "permission",
    "title": "npm test",
    "subject": { "action": "execute", "command": "npm test", "risk": "high" },
    "options": [
      { "id": "once", "label": "Allow once", "kind": "allow_once" },
      { "id": "reject", "label": "Reject", "kind": "reject_once" }
    ]
  }
}
```

Answer on the same task, with the `interactionId` and the `id` of the option you choose. Option ids come from the agent, so read them from the request:

```sh
curl -fsS http://127.0.0.1:3050/a2a/jsonrpc \
  -H 'Content-Type: application/json' \
  -d '{
    "jsonrpc": "2.0",
    "id": "approve",
    "method": "message/send",
    "params": {
      "message": {
        "kind": "message",
        "role": "user",
        "messageId": "example-approval",
        "taskId": "THE_TASK_ID",
        "contextId": "THE_CONTEXT_ID",
        "parts": [{"kind": "data", "data": {"interactionId": "THE_INTERACTION_ID", "optionId": "once"}}]
      }
    }
  }'
```

The agent continues the same turn. The prompt timeout is paused while it waits for you.

## Common configurations

Add any of these to the generated `agent.json`.

Answer reads without asking, deny anything that deletes, and ask about the rest:

```json
{
  "interactions": {
    "mode": "ask",
    "autoAnswer": [
      { "match": { "action": "delete" }, "answer": { "decline": true } },
      { "match": { "action": "read" }, "answer": { "kind": "allow_once" } }
    ]
  }
}
```

`action` is the kind the agent gives its tool call, so use rules as a convenience and keep the real limits in the agent's own policy.

Give the agent base instructions and skills, next to what the project has. Paths start from the folder of `agent.json` ([guide](../../docs/guides/workspace-and-skills.md)):

```json
{
  "workspace": {
    "instructions": "./instructions.md",
    "skills": ["./skills/code-review", { "git": "https://github.com/anthropics/skills", "path": "skills/pdf" }]
  }
}
```

Kiro reads no `AGENTS.md`, steering files or skills from a workspace it runs as untrusted, and the Kiro profile here does that. See [Kiro and skills](../../a2a-acp/README.md#kiro-and-skills).

Pass an API key through to the agent (the name only; the value stays in your environment):

```json
{
  "acp": { "inheritEnv": ["ANTHROPIC_API_KEY"] }
}
```

More parallel conversations, kept alive for half an hour:

```jsonc
{
  "session": { "maxContexts": 8, "idleTimeoutMs": 1800000 }
}
```

Send file contents of edits to the client as `diff` events (by default only the paths are sent):

```jsonc
{
  "features": { "emitFileContents": true }
}
```

## Verify streaming, permissions, and cancellation

The opt-in smoke test runs its own loopback server on an ephemeral port. It checks streamed and stored text, a follow-up, an A2A permission denial, and cancellation. The agent can use model credits.

```sh
node a2a-acp/scripts/smoke.mjs "$scratch/agent.json"
```

Use the default shell probe for Copilot CLI and Kiro. Use the file probe for Antigravity CLI, whose policy can allow the harmless shell command without prompting. The script creates an existing file outside the workspace, denies the edit, and checks its contents.

```sh
node a2a-acp/scripts/smoke.mjs "$scratch/agent.json" --permission-probe file
```

Use an agent policy that asks for the action under test. A completed task without `input-required` does not verify A2A permission forwarding. The samples and wrapper keep the server on loopback, but the CLI still runs with the operator's local privileges. See [ACP configuration](../../docs/reference/configuration.md#acp-provider) and the [Security Guide](../../docs/guides/security.md).
