# OpenTelemetry demo — Arize Phoenix (lightweight)

Local collector UI for developing `a2a-*` wrappers. **No Docker required.**

Phoenix is lighter than a Jaeger all-in-one compose stack: one Python process,
OTLP HTTP on the same port as the UI.

> **LLM stub:** the fake Ollama used by cookouts lives in
> [`examples/mock-ollama`](../mock-ollama/) — shared for any feature test, not
> only OTel. This folder only adds Phoenix + OTel assertions on top.

## Start Phoenix

```bash
pip install 'arize-phoenix'
# or: uvx --from arize-phoenix phoenix serve
phoenix serve
```

| Endpoint | Use |
|---|---|
| `http://127.0.0.1:6006/v1/traces` | OTLP HTTP — **preferred** (wrapper NodeSDK + Copilot) |
| `http://127.0.0.1:4317` | OTLP gRPC (Claude / generic) |
| `http://localhost:6006` | Phoenix UI |

Set `otel.exporter.endpoint` to the **origin** (`http://127.0.0.1:6006`);
`@a2a-wrapper/core` appends `/v1/traces` for the HTTP exporter.

## Agent config

See [`agent-otel.snippet.json`](./agent-otel.snippet.json):

```json
{
  "otel": {
    "enabled": true,
    "serviceName": "a2a-wrapper-demo",
    "taskUsageRollup": true,
    "annotateUsageCalls": false,
    "exporter": {
      "endpoint": "http://127.0.0.1:6006",
      "protocol": "http/protobuf"
    }
  }
}
```

## CLI bootstrap (optional deps)

When a wrapper CLI runs with `otel.enabled` + `otel.exporter.endpoint`, core
dynamically starts NodeSDK. Install once:

```bash
# Keep these ranges: later releases need @opentelemetry/api 1.10, which
# @a2a-wrapper/core does not accept yet, and the CLI bootstrap then fails.
# protobuf (default) — required for Phoenix; preferred for Copilot
npm install @opentelemetry/api@~1.9.0 @opentelemetry/sdk-node@~0.223.0 @opentelemetry/exporter-trace-otlp-proto@~0.223.0
# optional: JSON encoding if otel.exporter.protocol = "http/json"
# npm install @opentelemetry/exporter-trace-otlp-http@~0.223.0
```

## Smoke / cookout scripts

With Phoenix already running:

```bash
# 1) Synthetic core span (bootstrap + attrs only)
node examples/otel-stack/smoke-export.mjs

# 2) Recommended: BYOK + Phoenix (uses shared examples/mock-ollama)
#    - starts mock-ollama server
#    - boots real a2a-copilot + a2a-claude with otel.enabled
#    - asserts Phoenix has a2a.wrapper.sdk spans + usage
node examples/otel-stack/cookout-byok.mjs
```

Mock-LLM smoke (no Phoenix) lives with the stub:

```bash
node examples/mock-ollama/smoke.mjs
```

## What you should see

1. One **trace** per inbound A2A request (`a2a.task.execute` + backend children when Hook F is on).
2. Attributes: `a2a.wrapper.core.version`, `a2a.wrapper.sdk`, `a2a.wrapper.sdk.version`,
   `gen_ai.conversation.id` / `session.id`, optional `a2a.task.usage.*`.
3. Multi-turn / resume: separate traces joined by conversation/task ids (optional span links).

See [the Observability guide](../../docs/guides/observability.md) and
[OTel attribute ownership](../../docs/reference/otel-attribute-ownership.md).
