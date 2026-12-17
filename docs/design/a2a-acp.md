# Generic ACP provider

This proposal adds `a2a-acp`, a provider that exposes a locally installed Agent Client Protocol (ACP) agent through the existing A2A server. An operator can configure an agent executable and workspace without adding a provider implementation for each agent. Native SDK providers continue to serve integrations that need provider-specific capabilities.

[Runnable profiles](../../examples/acp/) and the [compatibility matrix](../../a2a-acp/#behavior-and-compatibility) document the implementation in this checkout.

## Initial scope

The first release targets a trusted local operator, one configured agent per wrapper instance, and stable ACP v1 over stdio. It supports text prompts, streamed responses, follow-up turns, tool permission requests, cancellation, and child process cleanup. GitHub Copilot CLI is the initial interoperability target. A second implementation must pass the same checks using configuration alone before the provider is documented as interoperable.

The first release does not implement interactive sign-in, client filesystem or terminal callbacks, session restore after restart, attachment input, MCP injection, ACP v2, agent installation, or multi-tenant hosting.

## Integration with core

The package implements the existing [provider contract](../../packages/core/src/model/provider.ts) and uses [the core server factory](../../packages/core/src/server/factory.ts). Core owns the A2A SDK, protocol transport, task storage and state, context bindings, message delivery, and interaction policy. The provider owns the ACP connection, child processes, sessions, and translation into core types.

Use the latest stable release of the official `@agentclientprotocol/sdk` at implementation time and record the resolved version in the lockfile. The design was validated with SDK 2.15.0. Its root entry point implements stable ACP v1. Use the SDK's typed client, callbacks, and stdio framing throughout the provider. Third-party ACP clients are design references. [Official TypeScript SDK](https://agentclientprotocol.github.io/typescript-sdk/)

Develop the provider on the `a2a-acp` integration branch. Keep the workspace package private through the implementation slices. Remove the package's `private` flag only when the release and interoperability criteria are met.

```text
A2A client ↔ @a2a-wrapper/core ↔ a2a-acp ↔ ACP agent subprocess
```

## Configuration and process ownership

The operator configures the executable, argument array, workspace directory, and any additional credential environment variable names. Spawn directly without shell interpretation (on Windows a `.cmd` shim runs through `cmd.exe`, with its arguments escaped by cross-spawn) and use the validated absolute workspace for both the child and `session/new`. Requests cannot choose the executable, workspace, or environment. The Agent Card describes the configured agent and advertises text support.

Default to loopback and explicit approval. Launch with the environment needed for platform execution and account discovery plus explicitly opted-in variables. Keep environment values out of protocol output and diagnostics. Authentication happens outside the wrapper. The connection layer accepts a successful handshake that advertises authentication methods. The session layer handles an `auth_required` response from `session/new` and gives the operator sign-in guidance without starting a prompt.

The workspace is a working directory, and the child can have its own tools. Operators should apply the repository's existing [deployment security guidance](../guides/security.md).

Start a child lazily per active context. Bound the number of children and pending starts. Reclaim only idle children and return a retryable unavailable outcome if capacity cannot be recovered. A process per context allows a hung agent to be stopped independently. The cost is higher startup and memory overhead than sharing a process.

Bound startup, initialization, session setup, prompting, and teardown. Keep stdout reserved for ACP and drain stderr separately with bounded diagnostics. On expiry, release, or shutdown, close the ACP session when supported, close stdin, and confirm process exit. Escalate for a hung child and account for owned descendants. Teardown must be idempotent. Treat the connection as unusable after exit or a protocol failure that invalidates the stream.

## Sessions and output

After initialization, negotiate ACP v1 and create a session with the configured working directory. Bind an opaque provider reference to the A2A context through `run.bind()`. The reference resolves to the live child and remote ACP session. Reuse it for subsequent turns, including turns belonging to another task in the same context. If a binding is dropped before dispatch, retire the new session. If an existing binding no longer resolves, report `SESSION_NOT_FOUND` before output or prompt dispatch, allowing core to discard the binding and retry once.

Send one ACP prompt per core turn. Core serializes turns within a context, including queued messages on the same task. Route updates using the originating connection and session. The provider does not implement native steering in the first release. Reject unsupported input parts before dispatch.

Stream agent text into a response artifact with an ID unique to the turn. Finish the artifact without repeating text already sent as appended chunks. Map tool and plan updates to core events and keep optional or unknown updates out of answer text. Preserve partial output on failure. Normal completion can have no answer text. Report truncated output with the ACP stop reason, distinguish refusal from transport failure, and preserve the task's timeout outcome if cleanup also encounters an error.

An ACP prompt that may have performed work must not be replayed following a crash or ambiguous dispatch. A later task can use a fresh session. The first release keeps sessions in process and makes no restart continuity guarantee. [ACP session setup](https://agentclientprotocol.com/protocol/v1/session-setup) · [ACP prompt turns](https://agentclientprotocol.com/protocol/v1/prompt-turn) · [Core persistence](../guides/restarts-and-persistence.md)

## Permissions

Route an ACP permission request to the live turn and call `run.ask()` with the supported option IDs, labels, and kinds. Core publishes `input-required` and correlates the A2A reply. Return the selected option on the original ACP request, including an explicit rejection. The reply must not send another ACP prompt.

Tie the ask to the ACP request and turn lifetimes. Resolve pending requests as `cancelled` when the turn is canceled or the ask is withdrawn, if the connection remains writable. Unknown sessions, stale replies, and unrecognized options cannot approve work. The provider uses core's interaction policy and does not reattach approvals after restart. [ACP tool permissions](https://agentclientprotocol.com/protocol/v1/tool-calls)

## Cancellation

Core owns the A2A canceled state. The provider sends one `session/cancel`, settles pending permission requests, and waits within the core abort budget for the active prompt to terminate. Late updates from the stopped turn must not reach the A2A task.

| ACP result after cancellation | Provider action |
| --- | --- |
| `cancelled` with a healthy connection and settled requests | Report a confirmed stop. The session can be reused. |
| `end_turn` or another non-confirming result | Record an unconfirmed stop. Retire the child and discard the session before a replacement turn. |
| Timeout or connection loss | Record an unconfirmed stop and retire the owned process. A process exit does not verify that external work stopped. |

Core can release the context lane when its bounded abort and release calls time out. Keep ownership and capacity for the retiring child in the provider until cleanup is confirmed, independently of the binding and lane. Reject new work on that context with a retryable unavailable outcome while cleanup is unconfirmed. A fixture must hold cleanup past the core deadline and verify that a replacement starts only after the old process is confirmed retired.

The verified Copilot CLI build returned `end_turn` and emitted an informational cancellation string. A subsequent A2A task succeeded on a fresh ACP session. This case is a regression fixture. Output text does not establish cancellation confirmation. [ACP cancellation](https://agentclientprotocol.com/protocol/v1/prompt-turn#cancellation)

## Verification and release

- Use deterministic stdio fixtures in CI for startup and failure handling, session reuse, concurrent contexts, artifact storage, permissions, cancellation, and cleanup. Include both a conforming cancellation response and the observed Copilot response.
- Verify the exact stored response through the A2A request handler. Cover a follow-up on an existing context, a permission reply during a single ACP prompt, cancellation while an ask is pending, and dispatch after the old session is retired.
- Build and typecheck with the repository's supported Node versions. Verify package contents, a local config example, and CLI startup. Run credentialed agent smoke tests explicitly and document the tested agent versions and limitations. Enable publishing only after these checks and the interoperability criteria pass.

A standalone proof of concept exercised the published core request handler and official ACP SDK against Copilot CLI 1.0.80. It verified streamed and stored text, context continuity, permission denial, cancellation, and fresh-session follow-up. It also found that appending a full terminal chunk duplicated previously streamed text in the stored artifact. The implementation must preserve the exact-once storage check.

## Implementation references

- [Official ACP SDK client example](https://github.com/agentclientprotocol/typescript-sdk/blob/v2.15.0/src/examples/client.ts) for client setup, framing, and session updates.
- [OpenClaw acpx client](https://github.com/openclaw/acpx/blob/main/src/acp/client.ts) for capability checks, subprocess cleanup, and the distinction between history replay and live output.
- [Zed ACP client](https://github.com/zed-industries/zed/blob/main/crates/agent_servers/src/acp/v1.rs) for routing permission callbacks and cancellation to the correct session.
- [Microsoft Intelligent Terminal lifecycle design](https://github.com/microsoft/intelligent-terminal/blob/main/doc/specs/acp-provider-lifecycle.md) for distinguishing executable discovery, protocol readiness, and session readiness, and for deterministic process fixtures.
- [Gemini CLI ACP implementation](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/acp/README.md) for the agent-side session and test structure.
