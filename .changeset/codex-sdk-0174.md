---
"a2a-codex": minor
---

Upgrade `@openai/codex-sdk` to `^0.174.0` (Codex CLI 0.174.0, from 0.171.0). The CLI changed behaviour that the wrapper compensates for:

- A resumed thread now restores its saved writable directories. A directory removed from `codex.additionalDirectories` is still dropped: the wrapper resets `sandbox_workspace_write.writable_roots` on that resume (and on the first resume of a thread bound by an older release), so `writable_roots` from `~/.codex/config.toml` does not apply to that turn.
- Codex no longer waits for an MCP server that takes more than 1 s to start. With MCP servers configured, the wrapper sets `mcp_optional_startup_grace_ms = 0` (override it in `codex.configOverrides`).
- `approvalPolicy: "on-failure"` is now honored by `codex exec` as `on-request`; the wrapper passes `never`, which is how it ran before.
- `approvalPolicy: "untrusted"` is no longer supported by Codex (every task already failed with it on 0.171). The server now
  refuses to start with it, and it is gone from the config type and schema.
- `POST /context/build` passes `approvalPolicy: "never"`, so `~/.codex/config.toml` cannot change it.

Also fixed: a thread whose rollout Codex has compressed (`.jsonl.zst`) is no longer reported as gone.

Minor, not patch: the bundled Codex CLI moves three releases and its behaviour changes (see the Codex release notes).
