# Compatibility

Where the wrappers run, what is checked automatically, what has been run against a real provider service, and how to report an environment that fails.

## Platforms

| | Supported | Checked in CI |
|---|---|---|
| Operating system | Linux, macOS, Windows | `a2a-copilot` and `a2a-claude`: real tasks on Linux (x64), macOS (Apple silicon) and Windows (x64), on every pull request, every push to `main` and once a week. All wrappers and the ACP bridge: build and unit tests on Linux |
| Node.js | 20 and later. `a2a-copilot` needs 20.19+ or 22.12+ (the Copilot SDK's own requirement) | 20, 22 and 24 on all three operating systems (`a2a-copilot`, `a2a-claude`); 20 and 22 for the unit tests |
| Docker | One `Dockerfile` per native wrapper, based on `node:22-bookworm-slim` | All five images, on Linux (amd64) |
| Python (only `a2a-antigravity`) | 3.10+ | 3.12 |
| A2A protocol | v1.0 and v0.3 on the same port | Both, in the unit tests |

## What CI runs

Every job runs without an account, key or secret. Workflows: [`ci.yml`](../../.github/workflows/ci.yml), [`compat.yml`](../../.github/workflows/compat.yml) and [`docker.yml`](../../.github/workflows/docker.yml).

| Job | Runs on | What it proves |
|---|---|---|
| `build-and-test` (CI) | Linux, Node 20 and 22 | Core, all wrappers and the ACP bridge build, type-check and run unit tests. Native wrappers have recorded-session tests. ACP uses a credential-free subprocess fixture and has an npm package contents check. Example configs and docs snippets are checked against the built packages |
| `e2e-os` (Compatibility) | Linux, macOS and Windows, each with Node 20, 22 and 24 | `a2a-copilot` and `a2a-claude` start, serve the agent card and `/health`, and complete a blocking task (`message/send`) and a streamed task (`message/stream`) with the expected answer text |
| `interop` (Compatibility) | Linux, Node 22, Python 3.12 | The official A2A SDK clients, `@a2a-js/sdk` (JavaScript) and `a2a-sdk` (Python), each complete a message without streaming and with streaming against `a2a-copilot` and `a2a-claude`, over JSON-RPC and over REST, on A2A v1.0 and on v0.3 |
| `antigravity-python-smoke` (CI) | Linux, Node 22, Python 3.12 | `a2a-antigravity setup` creates the managed Python environment, and the npm package has the expected contents |
| `image` (Docker workflow) | Linux | Each of the five images builds, starts with no credentials and reports healthy, and its agent card and `/health` answer from the host on the published port. The `a2a-copilot` and `a2a-claude` containers also complete a blocking task and a streamed task sent from the host. The Antigravity image's Python SDK imports and its native binary runs |

In `e2e-os`, `interop` and the Docker tasks, the wrapper, the backend SDK (`@microsoft/copilot-sdk`, `@anthropic-ai/claude-agent-sdk`) and the SDK's bundled CLI binary are the real ones. The model is [`examples/mock-ollama`](../../examples/mock-ollama/), a scripted stand-in that always returns the same text, so the runs need no account. You can run the same check on your machine:

```bash
npm install
npm run build -w @a2a-wrapper/core && npm run build -w a2a-copilot && npm run build -w a2a-claude
node examples/mock-ollama/smoke.mjs
```

## A2A clients and orchestrators

| Client | Transports | Protocol versions | Checked by |
|---|---|---|---|
| [`@a2a-js/sdk`](https://www.npmjs.com/package/@a2a-js/sdk) `ClientFactory` (official JavaScript SDK) | JSON-RPC, REST | 1.0, 0.3 | CI job `interop` |
| [`a2a-sdk`](https://pypi.org/project/a2a-sdk/) `ClientFactory` (official Python SDK) | JSON-RPC, REST | 1.0, 0.3 | CI job `interop` |
| Plain HTTP (`curl`, `fetch`) | JSON-RPC | 0.3 | CI jobs `e2e-os` and `image` |

The scripts are in [`scripts/interop`](../../scripts/interop/). They run against `a2a-copilot` and `a2a-claude`; the A2A layer is `@a2a-wrapper/core`, shared by all wrappers and the ACP bridge.

Frameworks whose A2A client is built on the official SDKs (for example Google ADK, which uses `a2a-sdk`) use the same client code that CI runs against the wrappers. No framework project itself runs in CI; an example project for LangGraph, CrewAI, Google ADK or Microsoft Agent Framework is a welcome contribution. gRPC is not served.

## Runs against a real provider service

These are manual runs: CI never calls a provider's model service.

| Wrapper | Run against the real service |
|---|---|
| a2a-opencode | Real OpenCode 2.3.2 and 2.4.5 servers end to end: prompts, streaming, cancel, steering, permissions, questions, MCP, resume. On OpenCode 1.19.6: prompts, multi-turn, streaming, cancel and MCP registration |
| a2a-antigravity | `google-antigravity` 0.1.24 with `gemini-3.1-flash-lite` and a Gemini API key: send, streaming, multi-turn, resume after a restart, cancel, queue and interrupt, an MCP stdio tool call, per-turn usage, permission prompts and a model question. The full list is in [its README](../../a2a-antigravity/README.md#status-of-individual-options) |
| a2a-copilot, a2a-claude | Real turns through the real SDK and CLI on Linux, macOS, Windows and in Docker, with the stand-in model (the `e2e-os` and `image` jobs above) |
| a2a-codex | Covered by recorded-scenario (golden) tests |

## Local ACP agents

The [ACP compatibility matrix](../../a2a-acp/#behavior-and-compatibility) records macOS runs with Copilot CLI, Kiro CLI, Antigravity CLI, and OpenCode. The OpenCode run used a scripted local model. The [ACP examples](../../examples/acp/) show how to repeat the checks. Automated ACP tests use a fixture process and do not sign in to vendor CLIs.

## Open items

What has not been confirmed yet. Nothing here is known to be broken.

| Area | Status |
|---|---|
| Real provider services on Linux and macOS | The manual real-service runs above were made on Windows (and `a2a-antigravity` 0.2.x on macOS). On Linux and macOS, CI covers everything up to the model call |
| Signing in to a real provider from inside a container | The steps in the [Docker guide](../guides/docker.md#signing-in) follow each provider's documented sign-in; CI does not sign in |
| A task answered by `a2a-codex`, `a2a-opencode` or `a2a-antigravity` in CI | These need a real account or a running OpenCode server, so CI stops at the agent card for them |
| `a2a-codex` on a bare `OPENAI_API_KEY`, without `codex login` | Not confirmed |
| `a2a-opencode` on OpenCode 1.x | Confirmed for prompts, multi-turn, streaming, cancel and MCP registration; other features were run on 2.x only |
| `a2a-antigravity`: Vertex / ADC, `responseSchema` (JSON-schema output), thought events, MCP over HTTP, `subAgents` and `memory` | Implemented and passed through to the SDK; a run against the real service is open for each; see [Status of individual options](../../a2a-antigravity/README.md#status-of-individual-options) |
| Start commands for Claude, OpenCode, Codex and Antigravity in the [Quickstart](../getting-started/quickstart.md) | Checked against each CLI's source. The Copilot path on that page was run as written, with the stand-in model |
| `a2a-opencode`, `a2a-codex` and `a2a-antigravity` on macOS and Windows | CI builds them and runs their unit tests on Linux, and starts their Docker images. The real-task job on macOS and Windows covers `a2a-copilot` and `a2a-claude` |
| Unit and golden tests on macOS and Windows | They run on Linux in CI; on macOS and Windows CI runs the end-to-end job |
| Linux arm64, Windows arm64, Alpine (musl) | Not in CI. Both SDKs publish binaries for them |

## Capability differences between providers

Some differences come from the backend and are not gaps in a wrapper: Codex cannot ask a client for permission, Codex and Antigravity queue a message instead of steering a running task, and only Claude and (when it reports one) Copilot and OpenCode return a cost. The full comparison is in [Choose a provider](../getting-started/choose-a-provider.md), and each wrapper README lists its own limits.

## Report an environment that fails

If a wrapper does not work on your system, please [open an issue](https://github.com/shashikanth-gs/a2a-wrapper/issues) with:

- the operating system, CPU architecture and `node --version`
- the wrapper and its version (`npx a2a-<name> --version`)
- how you run it: `npx`, a clone of the repository, or Docker
- the wrapper's log with `--log-level debug`, with any tokens removed
- for `a2a-copilot` and `a2a-claude`: the output of `node examples/mock-ollama/smoke.mjs` from a clone. It tells apart a platform problem from an account or model problem

If you ran one of the open items above and it worked, an issue saying so is just as useful.
