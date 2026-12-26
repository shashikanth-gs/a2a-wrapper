# Running in Docker

Each native wrapper ships a `Dockerfile`. `a2a-acp` runs on the host next to the CLI it launches: see the [ACP examples](../../examples/acp/). The ACP bridge needs access to the host CLI. One command, run from the repository root, builds the image:

```bash
docker build -f a2a-claude/Dockerfile -t a2a-claude .
docker run -p 127.0.0.1:3030:3030 -e ANTHROPIC_API_KEY -v /path/to/repo:/workspace a2a-claude
```

[`docker/compose.yml`](../../docker/compose.yml) has one service per wrapper:

```bash
REPO=/path/to/repo ANTHROPIC_API_KEY=... docker compose -f docker/compose.yml up --build claude
```

CI builds every image, starts it and fetches the agent card and `/health` from the host, on every change to the code, the agent configs or the Docker files (the `Docker` workflow, [`docker/smoke.sh`](../../docker/smoke.sh)). The `a2a-copilot` and `a2a-claude` containers also answer a blocking task and a streamed task there, with [`examples/mock-ollama`](../../examples/mock-ollama/) standing in for the model. Signing in to a real provider from a container is described below.

## What all images share

- Node 22 and `git` (the Antigravity image also has Python 3 and a virtual environment with the pinned `requirements.txt`, so it installs the same versions as `a2a-antigravity setup`). Add other build tools your agent needs in an image of your own (`FROM a2a-claude`).
- The repository goes in `/workspace`. The process runs as `node` (uid 1000), so the mounted folder must be writable by that user for the agent to edit files.
- The server listens on `0.0.0.0` inside the container and has **no authentication**. Publish the port on `127.0.0.1`, as above, or put a gateway in front. Set `ADVERTISE_HOST` to the name clients use.
- A health check on the agent card. If your config changes the port, set `A2A_HEALTH_PORT` to match.
- Your own config: mount it and pass `--config`, for example `-v /path/agent:/app/agents/mine ... a2a-claude --config agents/mine/config.json`.
- Behind a TLS-inspecting proxy: mount your CA at `/etc/ssl/certs/corporate-ca.crt`.
- The optional OpenTelemetry packages are not installed. To use [tracing](observability.md), add them in an image of your own.

## Signing in

### Claude and Antigravity: an API key

```bash
docker run -p 127.0.0.1:3030:3030 -e ANTHROPIC_API_KEY -v /path/to/repo:/workspace a2a-claude
docker run -p 127.0.0.1:3040:3040 -e GEMINI_API_KEY   -v /path/to/repo:/workspace a2a-antigravity
```

Antigravity's SDK runs a native binary that needs a reasonably modern CPU. In a virtual machine with a generic QEMU CPU (no AVX) it stops with `Illegal instruction`; give the VM the host CPU type.

### Copilot: a token

The container has no GitHub CLI and no keychain, so pass a token as `GITHUB_TOKEN`:

1. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). The resource owner must be your **personal account**, with the account permission **Copilot Requests**. Classic `ghp_` tokens do not work.
2. Run with it:

```bash
docker run -p 127.0.0.1:3000:3000 -e GITHUB_TOKEN -v /path/to/repo:/workspace a2a-copilot
```

Use `GITHUB_TOKEN`: with only `COPILOT_GITHUB_TOKEN` set, the wrapper did not authenticate. The agent's shell commands can read the token, so give it no other permissions. GitHub's own guide: [authenticating Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli).

### Codex: an API key, or your ChatGPT subscription

**API key** (what OpenAI recommends for automation):

```bash
docker run -p 127.0.0.1:3020:3020 -e CODEX_API_KEY -v /path/to/repo:/workspace a2a-codex
```

`OPENAI_API_KEY` also works when there is no saved login.

**Subscription:** sign in once into a volume, then run with that volume. Device sign-in is in beta and must first be enabled in your ChatGPT security settings (or by your workspace admin).

```bash
docker run -it --rm -v a2a-codex-home:/home/node/.codex --entrypoint codex a2a-codex login --device-auth
docker run -p 127.0.0.1:3020:3020 -v a2a-codex-home:/home/node/.codex -v /path/to/repo:/workspace a2a-codex
```

With compose, the volume has a different name, so sign in through compose:

```bash
REPO=/path/to/repo docker compose -f docker/compose.yml run --rm --entrypoint codex codex login --device-auth
```

- The volume must stay writable: Codex refreshes the login and writes it back. Do not mount `~/.codex` read-only.
- Use one saved login for one running container, not a copy shared between several.
- Treat the volume like a password. See [Codex authentication](https://developers.openai.com/codex/auth.md).

### OpenCode: a server you run

The image holds the wrapper only. Point it at an OpenCode server, which has the provider sign-ins:

```bash
docker run -p 127.0.0.1:3001:3000 --add-host host.docker.internal:host-gateway \
  -e OPENCODE_URL=http://host.docker.internal:4096 a2a-opencode
```

The OpenCode server must listen on an address the container can reach.

## Skills in an image

An image can carry the skills of a [`workspace` block](workspace-and-skills.md), so that a container starts without a network. Fetch them as the user the server runs as:

```dockerfile
FROM a2a-claude
COPY --chown=node:node agent/ /agent/
RUN /app/entrypoint.sh --config /agent/config.json --fetch-skills
CMD ["--config", "/agent/config.json"]
```

A skill without a `ref`, or with a branch or tag, is still looked up at every start, and the copy in the image is used when that fails. With a commit in `ref` there is no lookup, and the folder with the copies may be read-only. Skills whose copies are not in the image need a folder that can be written: with `--read-only`, add `--tmpfs /tmp`, or set `A2A_WRAPPER_HOME` to a folder on a volume. The Copilot runtime needs one of its own for its sessions: point `COPILOT_HOME` to it. For a private repository, give the build its access in a way that leaves nothing in the image, such as a build secret.

The images set `WORKSPACE_DIR=/workspace`, which overrides `workspace.directory`. The OpenCode image reads `DIRECTORY` instead: set that, or `workspace.directory`, to the folder you mount.

## The container is the sandbox

Codex's own sandbox cannot start inside Docker, so the Codex image runs [`agents/docker/config.json`](../../a2a-codex/agents/docker/config.json) with `interactions.mode: "allow-all"`, which sets `sandboxMode: "danger-full-access"`, `approvalPolicy: "never"` and network access on. The agent can run any command **inside the container**. That includes reading everything mounted there: your repository, its own API key or saved login, and any other volume.

- Mount only what the agent should have. Never mount your home directory or the Docker socket.
- Do not add `--privileged`.
- If you pass your own Codex config, set `interactions.mode` to `allow-all` in it too (or `sandboxMode` to `danger-full-access`), or its shell commands fail.
- Do not use that config outside a container.

The other wrappers apply their own tool permissions, which work the same in a container as outside one; see [Security](security.md). In a container you can throw away, `INTERACTIONS_MODE=allow-all` (or `interactions.mode: "allow-all"` in your config) turns each native wrapper's permissions off in one setting: [what it sets per wrapper](running-tasks.md#allow-all-no-permissions-at-all).
