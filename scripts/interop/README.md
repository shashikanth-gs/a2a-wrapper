# Interoperability checks

Runs the official A2A SDK clients against a real wrapper, to show that a client built on them works unchanged.

| Client | Package | Script |
|---|---|---|
| JavaScript | [`@a2a-js/sdk`](https://www.npmjs.com/package/@a2a-js/sdk) `ClientFactory` | [`js-client.mjs`](js-client.mjs) |
| Python | [`a2a-sdk`](https://pypi.org/project/a2a-sdk/) `ClientFactory` | [`py_client.py`](py_client.py) |

Each script creates a client for every combination of transport (JSON-RPC, REST) and protocol version (A2A 1.0, A2A 0.3). With each client it sends one message without streaming and one with streaming, and requires a completed task with the expected answer. It also prints the HTTP calls it made, so the log shows which wire format was used.

The wrappers under test are `a2a-copilot` and `a2a-claude`, started by [`examples/mock-ollama/smoke.mjs`](../../examples/mock-ollama/smoke.mjs) with a scripted stand-in for the model. No account or key is needed.

```bash
npm install
npm run build -w @a2a-wrapper/core && npm run build -w a2a-copilot && npm run build -w a2a-claude
pip install -r scripts/interop/requirements.txt

node examples/mock-ollama/smoke.mjs --also "node scripts/interop/js-client.mjs" --also "python scripts/interop/py_client.py"
```

CI runs this in the `interop` job of [`compat.yml`](../../.github/workflows/compat.yml).
