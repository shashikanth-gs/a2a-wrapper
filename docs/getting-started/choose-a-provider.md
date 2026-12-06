# Choose a provider

All five wrappers present the same A2A surface: agent card, `message/send`, `message/stream`, tasks, cancel, multi-turn by `contextId`. What differs is the backend behind it, and so what the agent can do, how it is authenticated and how it is kept in check.

Every row below was checked against the source of the current release. What changed since the previous major of each package is in [Upgrading](../guides/upgrading.md).

## Short answers

- **You already pay for GitHub Copilot**, or you want to run a local or self-hosted model: [a2a-copilot](../../a2a-copilot/README.md). It is the only wrapper with bring-your-own-model.
- **You want Claude, with permission prompts and structured output**: [a2a-claude](../../a2a-claude/README.md).
- **You want to switch between model providers freely**: [a2a-opencode](../../a2a-opencode/README.md). You run the OpenCode server yourself.
- **You want an OS-level sandbox around the agent**: [a2a-codex](../../a2a-codex/README.md). It cannot ask for permission, the sandbox is the control.
- **You want Gemini through Google Antigravity**: [a2a-antigravity](../../a2a-antigravity/README.md). It needs Python next to Node and is the youngest of the five.

## Backend and setup

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| Current version (npm) | `3.0.0` | `1.1.0` | `2.1.0` | `2.1.0` | `1.1.0` |
| Backend | `@microsoft/copilot-sdk` `2.0.8` (exact) | `@anthropic-ai/claude-agent-sdk` `0.3.337` (exact) | A running OpenCode server; clients `@opencode-ai/sdk` `^1.19.6` and `@opencode/client` `2.4.5` | `@openai/codex-sdk` `^0.174.0` | `google-antigravity` `0.1.24` (Python), through a bridge process |
| How it runs the agent | The SDK's bundled Copilot runtime, or an external one (`cliUrl`) | A Claude CLI subprocess per query | HTTP to your server | One `codex exec` process per turn | A Python subprocess the wrapper manages |
| Node.js | 20.19+ or 22.12+ (the SDK's own requirement) | 20+ | 20+ | 20+ | 20+ |
| Extra runtime | None | None | `opencode serve` | Codex CLI for `codex login` | Python 3.10+, `a2a-antigravity setup` |
| Credentials | GitHub login or `GITHUB_TOKEN`; or a BYOK endpoint | `ANTHROPIC_API_KEY` | Held by OpenCode. 2.x server: `OPENCODE_SERVER_PASSWORD` | `codex login`, or an API key the Codex CLI accepts | `GEMINI_API_KEY`; Vertex with ADC is implemented but not verified live |
| Models | What your Copilot plan offers; any OpenAI-compatible, Azure or Anthropic endpoint with BYOK | Claude models | Whatever OpenCode is configured for | What your account lists | Gemini models |
| Default port | 3000 | 3030 | 3000 | 3020 | 3040 |
| [Dockerfile](../guides/docker.md) | Yes | Yes | Yes (wrapper only, not OpenCode) | Yes | Yes |

No Docker image is published. CI builds each one and checks that it starts; see [Docker](../guides/docker.md).

## Conversations and control

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| Multi-turn by `contextId` | Yes | Yes | Yes | Yes | Yes |
| Cancel stops the backend turn | Yes | Yes | Yes | Yes | Yes (halt request sent; whether the model stops at once was not verified) |
| Queue a message behind a running task | Yes | Yes | Yes | Yes | Yes |
| Steer a running task | Native | Native | Native on OpenCode 2.x; queued on 1.x | Not possible; queued instead | Not possible; queued instead |
| Interrupt a running task | Yes | Yes | Yes | Yes (ends the CLI process) | Yes |
| Session resumed after a server restart | Only when embedded with your own store | Same | Same | Same | Same, and needs `antigravity.saveDir` |

"Queued instead" is reported to the caller: the reply says the message was queued and why, it does not pretend to have steered. See [Working with a running task](../guides/running-tasks.md) and [Restarts and persistence](../guides/restarts-and-persistence.md).

## Permissions

This is where the providers differ most, and where a wrong assumption is expensive.

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| Can ask the A2A client for permission | Yes (`interactions.mode: "ask"`) | Yes | Yes | **No** | Yes |
| What `interactions.mode: "allow-all"` sets (nobody asked, everything accepted; containers and VMs only) | Approves every request | `permissionMode: "bypassPermissions"` | Allow-all ruleset, auto-approve, auto-answer | `danger-full-access`, `approvalPolicy: "never"`, network on | `policies.mode: "allowAll"`, no questions |
| Can pass the model's questions to the client | Yes (`ask_user`) | Yes (`AskUserQuestion`) | Yes (`question` tool) | No | Yes (`ask_question`) |
| What decides when nobody is asked (the default) | Every permission request is approved (an `autoAnswer` decline rule denies what it matches) | `claude.permissionMode`, default `acceptEdits`: edits allowed, other prompts denied | Every request is allowed, questions get the first option | `codex.sandboxMode`, default `workspace-write` with network off; `approvalPolicy` is `never` | `antigravity.policies`: SDK default, `allowAll`, `denyAll` or custom rules |
| Strongest built-in guardrail | Run it in a container or VM | `permissionMode: "plan"` or `dontAsk`; `bypassPermissions` needs an explicit second flag | OpenCode's own permission config | `read-only` sandbox | `denyAll`, or custom rules |

Codex has no approval flow in the exec SDK the wrapper uses: decide up front what the agent may do (`interactions.mode: "allow-all"` is the one-line way to say "everything"). An explicit setting that contradicts `allow-all` is refused at start-up. See [Permission prompts and questions](../guides/running-tasks.md#allow-all-no-permissions-at-all). The [Security Guide](../guides/security.md) goes through each wrapper.

## Tools

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| MCP server types | `stdio`, `http`, `sse` | `stdio`, `http` | `local`, `remote` | `stdio`, `http` | `stdio`, `http` |
| Other A2A agents as tools (`subAgents`) | Yes | Yes | Yes | Yes | Yes (not verified live) |
| Instructions and skills from config (`memory`) | `.github/copilot-instructions.md`, `.github/skills` | `CLAUDE.md` (see the wrapper README for a caveat) | Needs `opencode.projectDirectory` | `AGENTS.md`, `.agents/skills` | `AGENTS.md`, `.antigravity/skills` |

## Output and accounting

| | a2a-copilot | a2a-claude | a2a-opencode | a2a-codex | a2a-antigravity |
|---|---|---|---|---|---|
| Input | Text | Text | Text | Text | Text |
| Answer in chunks (`--stream-artifacts`) | Yes | Yes | Yes | Yes | Yes |
| Structured output | No | JSON schema (`claude.outputFormat`) | No | No | `antigravity.responseSchema`, as a trace artifact; not verified live |
| Tokens per task (`x-usage`) | Yes | Yes | Yes | Yes | Yes |
| Cost per task | Only if Copilot reports one | Yes, per turn | OpenCode's own figure | No | No |
| OpenTelemetry spans from the wrapper | Yes | Yes | Yes | Yes | Yes |
| Backend's own telemetry joined to the trace | Yes | Yes | No | Yes | No |

Costs are never estimated by a wrapper: a number is either what the backend reported or absent.

## What was verified against a real backend

Automated tests run against fakes and recorded sessions, on Linux in CI. Live runs are manual, and so far on Windows.

| Wrapper | Verified live | Not verified live |
|---|---|---|
| a2a-antigravity | Send, streaming, multi-turn, resume after restart, cancel, queue and interrupt, one MCP stdio tool call, per-turn usage, permission prompts and a model question (model `gemini-3.1-flash-lite`) | Structured output, thought events, built-in tools such as `run_command` without prompts, Vertex/ADC, MCP over HTTP, A2A `subAgents` |
| a2a-opencode | Real OpenCode 2.3.2 and 2.4.5 servers end-to-end (prompts, streaming, cancel, steering, permissions, questions, MCP, resume); on 1.19.6 only prompts, multi-turn, streaming, cancel and MCP registration | Everything else on 1.x |
| a2a-copilot, a2a-claude | Both complete real turns against the fake LLM in [`examples/mock-ollama`](../../examples/mock-ollama/) | See each README |
| a2a-codex | Covered by recorded-scenario (golden) tests | A successful turn on a bare `OPENAI_API_KEY`, without `codex login` |
| All | | Real backends on macOS and Linux; replies from inside a Docker container |

If you run one of the unverified combinations, please [open an issue](https://github.com/shashikanth-gs/a2a-wrapper/issues) with what happened.
