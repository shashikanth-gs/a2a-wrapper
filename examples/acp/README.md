# Run a local ACP agent over A2A

These examples launch an installed coding agent over ACP stdio and expose it through the shared A2A HTTP interface. They run from this checkout. The CLI and its model credentials are installed separately.

| Profile | ACP command | Prepare the agent |
| --- | --- | --- |
| [Copilot CLI](../../a2a-acp/agents/copilot/config.json) | `copilot --acp --stdio` | Start Copilot CLI and sign in with an account that has Copilot access. [GitHub's ACP guide](https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server) |
| [Kiro CLI](../../a2a-acp/agents/kiro/config.json) | `kiro-cli acp --agent-engine=v3 --workspace-trust=untrusted` | Run `kiro-cli login`. A desktop IDE sign-in may not carry over to the standalone CLI. [Kiro's ACP guide](https://kiro.dev/docs/cli/acp/) |
| [Antigravity CLI](../../a2a-acp/agents/antigravity/config.json) | `agy acp --stdio` | Sign in with the Antigravity CLI before launching the wrapper. This profile uses Google's ACP subprocess. [Google's ACP guide](https://antigravity.google/docs/cli/acp/) |
| [OpenCode](../../a2a-acp/agents/opencode/config.json) | `opencode acp` | Install OpenCode CLI and configure its model or provider for the workspace. ACP mode starts its own process. [OpenCode's ACP guide](https://opencode.ai/docs/cli/acp/) |

## Start one agent

Check out the `a2a-acp` branch and run these commands from the repository root. Substitute `copilot`, `kiro`, `antigravity`, or `opencode` for the profile name. Use a scratch workspace for the example.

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
