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

With this config the model sees tools named `coding__<skillId>` and `research__<skillId>`, plus `task_status`, `task_result` and `task_cancel` for calls that outlive the sync budget.

## What happens at start-up

1. The config is validated. A duplicate name or a malformed URL stops start-up.
2. The wrapper writes a bridge config to `<workspace>/.a2a/subagents-bridge.json` (or a temporary directory when there is no workspace).
3. Each agent is probed. An unreachable agent is a warning, not an error: the parent still starts.
4. The wrapper registers `npx -y a2a-mcp-skillmap@<pinned version>` as a stdio MCP server under the reserved key `a2a-subagents`. You cannot use that key for a server of your own.

The bridge is [`a2a-mcp-skillmap`](https://github.com/shashikanth-gs/a2a-mcp-skillmap), a separate open-source project. Its repository documents response modes, session continuity and the sync budget in detail. The version is pinned in core, so a new bridge release does not change behaviour until the pin is moved.

Without a `subAgents` section nothing is started and nothing changes.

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
