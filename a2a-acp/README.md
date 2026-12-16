# a2a-acp

Private workspace package for the proposed [ACP provider](../docs/design/a2a-acp.md).

The current scaffold can check an ACP v1 connection without starting an A2A server. Set `acp.command`, `acp.args`, and `acp.workingDirectory` in the operator's JSON file. List additional environment variable names in `acp.inheritEnv` if the agent needs them. Use an absolute workspace directory and sign in to the agent separately.

```sh
npm run build -w @a2a-wrapper/core
npm run build -w a2a-acp
node a2a-acp/dist/cli.js --agent-json /path/to/agent.json --check
```

For Copilot CLI, use the installed executable and arguments `["--acp", "--stdio"]`. The check initializes the connection and exits without creating a session or sending a prompt. Session creation and prompt execution are tracked in [#159](https://github.com/shashikanth-gs/a2a-wrapper/issues/159).
