<div align="center">

# a2a-wrapper

**Run GitHub Copilot, Claude, OpenCode, Codex or Antigravity as a server that any other agent can call.**

One command or one JSON file per agent. A standard [A2A](https://a2a-protocol.org) endpoint comes out.

[![CI](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml/badge.svg)](https://github.com/shashikanth-gs/a2a-wrapper/actions/workflows/ci.yml)
[![Total Downloads](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/shashikanth-gs/a2a-wrapper/badges/.github/badges/downloads.json)](https://github.com/shashikanth-gs/a2a-wrapper/blob/badges/.github/badges/downloads-detail.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](https://nodejs.org)
[![GitHub Stars](https://img.shields.io/github/stars/shashikanth-gs/a2a-wrapper?style=social)](https://github.com/shashikanth-gs/a2a-wrapper)

[Quick start](#quick-start) · [Pick a provider](#pick-a-provider) · [How it works](#how-it-works) · [Docs](docs/README.md) · [Examples](#examples) · [Website](https://a2a-wrapper.allsrc.dev)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="Any A2A client (your orchestrator, another agent, or curl) speaks the A2A protocol to five wrapper servers built on @a2a-wrapper/core: a2a-copilot, a2a-claude, a2a-opencode, a2a-codex and a2a-antigravity. Each wrapper drives its own coding agent backend." width="100%">
</picture>

</div>

## The problem

Coding agents are good at working in a repository, but each one is a CLI or an SDK with its own API. If you want an orchestrator to hand work to one of them, or two of them to work on the same task, you end up writing glue for each: start it, stream its output, track a long job, cancel it, keep a conversation going across calls.

`a2a-wrapper` is that glue, written once. Each wrapper is a small server that drives one coding agent and speaks A2A on the outside, so a client that can talk to one of them can talk to all of them.

**What every wrapper gives you**

- **Discovery.** An agent card at `/.well-known/agent-card.json` that says what the agent is and how to reach it.
- **Tasks.** Send a message, get back a task with a state (`working`, `completed`, `failed`, `canceled`) and the answer as an artifact.
- **Streaming.** The same call over SSE, with progress while the agent works.
- **Conversations.** Messages with the same `contextId` continue the same backend session.
- **Cancel that reaches the backend.** `tasks/cancel` stops the running turn, it does not only mark the task.
- **Tools and delegation.** MCP servers from the config file, and other A2A agents as tools ([sub-agents](docs/guides/sub-agents.md)).
- **Usage.** Token counts on every finished task, and cost where the backend reports one.

### A2A in three sentences

[A2A](https://a2a-protocol.org) (Agent2Agent) is an open protocol for one agent calling another over HTTP. An agent publishes an *agent card*; a client sends it a *message* and gets back a *task* that it can stream, poll or cancel. MCP connects an agent to its tools, A2A connects agents to each other. More in [What is A2A](docs/getting-started/what-is-a2a.md).

## Quick start

You need Node 20.19 or later (or 22.12+; the Copilot SDK requires it) and a GitHub account with Copilot access. Commands are for bash or zsh (on Windows, Git Bash or WSL).

**1. Start the agent**

```bash
gh auth login          # or: export GITHUB_TOKEN=...
npx a2a-copilot --hostname 127.0.0.1 --model auto
```

**2. Ask it something**, from a second terminal:

```bash
curl -s http://localhost:3000/.well-known/agent-card.json

curl -s -X POST http://localhost:3000/a2a/jsonrpc -H 'content-type: application/json' -d '{
  "jsonrpc": "2.0", "id": "1", "method": "message/send",
  "params": { "message": { "kind": "message", "messageId": "m1", "role": "user",
    "parts": [{ "kind": "text", "text": "What does Array.prototype.flatMap do?" }] } }
}'
```

The reply is a task. The answer is the artifact named `response`:

```json
{
  "result": {
    "kind": "task",
    "status": { "state": "completed" },
    "artifacts": [
      { "name": "response", "parts": [{ "kind": "text", "text": "flatMap maps each element, then ..." }] }
    ]
  }
}
```

That is the whole integration. Any A2A SDK, inspector or orchestrator can now use this agent.

**3. Make it yours** with a config file (name, skills, system prompt, MCP servers), then run `npx a2a-copilot --config ./config.json`:

```json
{
  "agentCard": {
    "name": "Repo Helper",
    "description": "Answers questions about this repository",
    "skills": [{ "id": "assistant", "name": "Coding Assistant", "description": "Answer coding questions", "tags": ["code"] }]
  },
  "server": { "port": 3000, "hostname": "127.0.0.1" },
  "copilot": { "model": "auto", "systemPrompt": "You are a concise coding assistant.", "systemPromptMode": "replace" }
}
```

> [!WARNING]
> A wrapper has **no built-in authentication**, and its default bind address is `0.0.0.0`. The agent behind it can read and change files and may run commands. Keep it on `127.0.0.1` as above, and read the [Security Guide](docs/guides/security.md) before you put one on a network.

**No Copilot subscription?** Use another provider from the table below, point `a2a-copilot` at [your own model](a2a-copilot/README.md#bring-your-own-model-byok) (Ollama, OpenAI, Azure, Anthropic), or try the flow with no account at all:

```bash
git clone https://github.com/shashikanth-gs/a2a-wrapper.git && cd a2a-wrapper
node examples/software-engineering-crew/planner.mjs --mock "Add a slugify(text) helper"
```

The step by step version, for every provider, is in the [Quickstart](docs/getting-started/quickstart.md).

## Pick a provider

All five do the same on the outside: streaming, multi-turn conversations by `contextId`, cancel, token usage per task, MCP servers, and other A2A agents as tools. They differ in what the backend can do.

| | [a2a-copilot](a2a-copilot/) | [a2a-claude](a2a-claude/) | [a2a-opencode](a2a-opencode/) | [a2a-codex](a2a-codex/) | [a2a-antigravity](a2a-antigravity/) |
|---|---|---|---|---|---|
| **Drives** | GitHub Copilot SDK | Claude Agent SDK | An OpenCode server you run | OpenAI Codex SDK | Google Antigravity SDK (Python) |
| **Models** | Copilot's, or your own endpoint | Claude | Any provider OpenCode has | Your Codex models | Gemini |
| **You need** | Copilot access or a BYOK endpoint | `ANTHROPIC_API_KEY` | `opencode serve` | `codex login` | `GEMINI_API_KEY`, Python 3.10+ |
| **Port** | 3000 | 3030 | 3000 | 3020 | 3040 |
| Steer a running task | Yes | Yes | On OpenCode 2.x | No, queued | No, queued |
| Can ask the client for permission | Yes | Yes | Yes | **No** | Yes |
| If nobody is asked | Approves all | `permissionMode` decides | Allows all | Sandbox decides | Policy rules decide |
| Cost per task | If reported | Yes | If reported | No | No |
| JSON-schema output | No | Yes | No | No | Unverified |
| [Docker image](docs/guides/docker.md) (build it yourself) | Yes | Yes | Yes | Yes | Yes |
| Latest on npm | [![npm](https://img.shields.io/npm/v/a2a-copilot.svg?label=)](https://www.npmjs.com/package/a2a-copilot) | [![npm](https://img.shields.io/npm/v/a2a-claude.svg?label=)](https://www.npmjs.com/package/a2a-claude) | [![npm](https://img.shields.io/npm/v/a2a-opencode.svg?label=)](https://www.npmjs.com/package/a2a-opencode) | [![npm](https://img.shields.io/npm/v/a2a-codex.svg?label=)](https://www.npmjs.com/package/a2a-codex) | [![npm](https://img.shields.io/npm/v/a2a-antigravity.svg?label=)](https://www.npmjs.com/package/a2a-antigravity) |

One gap to know before you choose: **Codex cannot ask anyone for permission**; its sandbox mode is the guardrail. Every wrapper also has `interactions.mode: "allow-all"` (nobody is asked, everything is accepted; containers and VMs only, off by default, see the [Security Guide](docs/guides/security.md#allow-all-no-permissions-at-all)). Details, limits and what was tested for each provider are in [Choose a provider](docs/getting-started/choose-a-provider.md).

## How it works

```mermaid
flowchart LR
    client["A2A client"]
    subgraph wrapper["One wrapper process, for example a2a-claude"]
        direction LR
        core["<b>@a2a-wrapper/core</b><br/>protocol, tasks,<br/>sessions, cancel"]
        provider["<b>Provider</b><br/>maps one<br/>backend SDK"]
        core <-->|"run, steer, abort"| provider
    end
    backend["Coding agent<br/>and its MCP tools"]
    client <-->|"A2A"| core
    provider <--> backend
```

`@a2a-wrapper/core` owns everything that is A2A: the agent card, the task state machine, streaming, cancel ordering, queueing and the session bound to each `contextId`. A wrapper only implements a small provider interface that drives its backend, and contains no protocol code. That is why the five wrappers behave the same way, and why adding a sixth is mostly a matter of mapping one SDK.

The server speaks A2A v1.0 and v0.3 on the same port and picks one per request from the `A2A-Version` header, so older clients keep working. More in [Architecture](docs/concepts/architecture.md).

## Examples

| Example | What it shows | Needs |
|---|---|---|
| [Copilot quickstart](examples/copilot-quickstart/) | One config file turns Copilot into an A2A server | Copilot access |
| [Software engineering crew](examples/software-engineering-crew/) | A planner hands a feature to Claude, then the result to Codex for tests | Nothing in `--mock` mode; API keys for the real run |
| [Sub-agents scenario](examples/a2a-subagents-scenario/) | A parent agent calls two other A2A agents as tools | Nothing (fake sub-agents) |
| [Mock Ollama](examples/mock-ollama/) | A fake LLM, so real `a2a-copilot` and `a2a-claude` turns run with no account | Nothing |
| [OTel stack](examples/otel-stack/) | Traces from a wrapper in Arize Phoenix | Python for Phoenix |

<img src="docs/assets/crew-demo.gif" alt="Recording of the crew example in mock mode: a planner delegates a feature to an implementer agent, then to a tester agent" width="760">

## What is tested

CI runs the unit and golden tests on Linux with Node 20 and 22. Live runs against real backends have so far been on Windows. Real backends on macOS and Linux have not been tested. CI also builds the Docker images and checks that they start; replies from inside a container have not been tested.

Upgrading from an earlier major version? The breaking changes, per package, are in [Upgrading](docs/guides/upgrading.md).

## Documentation

| If you want to | Read |
|---|---|
| Get a first agent answering | [Quickstart](docs/getting-started/quickstart.md) |
| Understand the protocol and the wire format | [What is A2A](docs/getting-started/what-is-a2a.md) |
| Decide which wrapper to use | [Choose a provider](docs/getting-started/choose-a-provider.md) |
| Let one agent call others | [Sub-agents](docs/guides/sub-agents.md) |
| Steer, interrupt or answer a running task | [Working with a running task](docs/guides/running-tasks.md) |
| Know what a restart loses | [Restarts and persistence](docs/guides/restarts-and-persistence.md) |
| Expose an agent safely | [Security Guide](docs/guides/security.md) |
| Collect traces | [Observability](docs/guides/observability.md) |
| Look up a config key, flag or endpoint | [Configuration reference](docs/reference/configuration.md), then the wrapper's own README |
| Upgrade from an earlier major | [Upgrading](docs/guides/upgrading.md) |
| Build on the shared library | [`@a2a-wrapper/core`](packages/core/) |
| Add a wrapper or change the code | [CONTRIBUTING](CONTRIBUTING.md) (including [adding a wrapper](CONTRIBUTING.md#adding-a-new-wrapper)), [design notes](docs/design/) |

Everything is indexed in [docs/](docs/README.md).

## When to use something else

| You want to | Use |
|---|---|
| Expose one of these five coding agents over A2A with a config file | **a2a-wrapper** |
| Build your own agent from scratch | The official [A2A SDKs](https://a2a-protocol.org) |
| Put a Python agent framework or a plain function behind A2A | A Python A2A adapter; this repository is Node and TypeScript |

These fit together: an orchestrator written with any A2A SDK can call the wrappers here.

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). If the project is useful to you, a star helps other people find it.

## License

[MIT](LICENSE) © a2a-wrapper contributors

*a2a-wrapper is an independent project and is not affiliated with or endorsed by Anthropic, OpenAI, GitHub or Google.*
