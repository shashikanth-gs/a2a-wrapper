# a2a-wrapper documentation

These pages describe the packages in this checkout. For the ACP bridge, start with its [quick start](../a2a-acp/README.md#quick-start) or the [examples](../examples/acp/). Coming from an earlier major? See [Upgrading](guides/upgrading.md).

## Getting started

For someone who has not run a wrapper yet.

| Page | What you get |
|---|---|
| [Quickstart](getting-started/quickstart.md) | A first agent answering, for each provider, and a path that needs no account |
| [What is A2A](getting-started/what-is-a2a.md) | The protocol in a few minutes: agent card, message, task, streaming, with the exact requests |
| [Choose a provider](getting-started/choose-a-provider.md) | How to choose a native wrapper or the ACP bridge |

## Guides

For someone running a wrapper who wants to do one specific thing.

| Page | What you get |
|---|---|
| [Workspace, instructions and skills](guides/workspace-and-skills.md) | One block for the agent's folder, base instructions and skills, for every wrapper and the ACP bridge |
| [Sub-agents](guides/sub-agents.md) | Let an agent call other A2A agents as tools |
| [Working with a running task](guides/running-tasks.md) | Queue, steer, interrupt, cancel, and answer permission prompts |
| [Restarts and persistence](guides/restarts-and-persistence.md) | What is kept in memory, what a restart loses, how to plug in your own store |
| [Security](guides/security.md) | What a wrapper does and does not protect you from |
| [Docker](guides/docker.md) | Build and run the native wrappers in containers and sign in to their providers |
| [Observability](guides/observability.md) | OpenTelemetry traces and the A2A sideband events |
| [Upgrading](guides/upgrading.md) | Migration notes for the breaking changes, per package |

## Reference

For looking something up.

| Page | What you get |
|---|---|
| [Configuration](reference/configuration.md) | Endpoints, ports, config, environment variables and CLI flags by wrapper |
| [OTel attribute ownership](reference/otel-attribute-ownership.md) | Which span attribute is set by whom |
| [Compatibility](reference/compatibility.md) | Operating systems, Node versions, Docker and backends: what CI runs, what was run against a real service, and how to report an environment that fails |
| Wrapper and bridge READMEs: [a2a-copilot](../a2a-copilot/README.md), [a2a-claude](../a2a-claude/README.md), [a2a-opencode](../a2a-opencode/README.md), [a2a-codex](../a2a-codex/README.md), [a2a-antigravity](../a2a-antigravity/README.md), [a2a-acp](../a2a-acp/README.md) | Every backend-specific key, flag and behaviour |
| [`@a2a-wrapper/core` README](../packages/core/README.md) | The library API: provider contract, server factory, stores, telemetry |

## Concepts

For understanding why it is built this way.

| Page | What you get |
|---|---|
| [Architecture](concepts/architecture.md) | The layers, the path of one request, and the task lifecycle, as diagrams |

## Contributing and design notes

For someone changing the code.

| Page | What you get |
|---|---|
| [CONTRIBUTING](../CONTRIBUTING.md) | Setup, commands, changesets and the release pipeline |
| [Adding a wrapper](../CONTRIBUTING.md#adding-a-new-wrapper) | The steps for a new `a2a-<name>` package |
| [Core-owned A2A boundary](design/core-owned-a2a-boundary.md) | Why only core knows the protocol |
| [Core data model](design/core-data-model.md) | The full design of the run runtime and the provider contract |
| [The ACP bridge](design/a2a-acp.md) | `a2a-acp` design and initial scope |
| [Research notes](design/research/) | What each backend and the protocol can do, as collected for the design |

## Examples

Runnable code lives in [`examples/`](../examples/): [local ACP agents](../examples/acp/), [copilot-quickstart](../examples/copilot-quickstart/), [software-engineering-crew](../examples/software-engineering-crew/), [a2a-subagents-scenario](../examples/a2a-subagents-scenario/), [mock-ollama](../examples/mock-ollama/), [otel-stack](../examples/otel-stack/).
