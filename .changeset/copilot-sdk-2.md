---
"a2a-copilot": major
---

Move to `@microsoft/copilot-sdk` 2.0.8. `@github/copilot-sdk` is deprecated.

Config files, flags, environment variables and stored Copilot sessions keep working. What changes:

- An external Copilot CLI server (`copilot.cliUrl`) must speak SDK protocol 4: upgrade it together with the wrapper.
- `cliUrl` accepts `host:port` or a port, optionally with `http://`; anything else is refused at start-up.
- With `cliUrl`, `otel.backend.copilot` exporter settings are not passed on (they never reached that server); a warning says so.
- The platform runtime package is now `@microsoft/copilot-sdk-<platform>`.
- BYOK is sent as a named provider with Copilot's own models switched off. The config is unchanged.

Fixed: with `interactions.mode: "ask"`, denying a permission request without feedback left the task `working` until
`timeouts.prompt`. The model is now told of the denial and answers it.

Fixed: a session created with a BYOK `copilot.provider` can be resumed after the provider is removed from the config.
