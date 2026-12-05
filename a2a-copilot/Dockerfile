# =============================================================================
# a2a-wrapper-gh-copilot — GitHub Copilot A2A Wrapper
# =============================================================================
#
# Multi-stage build: TypeScript compile → lean runtime image.
#
# IMPORTANT: Build from the MONOREPO ROOT, not from this directory, so that
# @a2a-wrapper/core is built from this checkout (the lockfile is at the root).
#
# Build:
#   docker build -f a2a-copilot/Dockerfile -t a2a-gh-copilot:latest .
#
# Run (with an agent config):
#   docker run -p 3000:3000 \
#     -e GITHUB_TOKEN=<your-token> \
#     a2a-gh-copilot:latest --config agents/example/config.json
#
# Override the agent config at runtime via the CMD or by mounting a volume:
#   docker run -p 3000:3000 \
#     -v /host/path/my-agent:/app/agents/my-agent \
#     -e GITHUB_TOKEN=<your-token> \
#     a2a-gh-copilot:latest --config agents/my-agent/config.json
#
# Environment variables (all optional except GITHUB_TOKEN in headless mode):
#   GITHUB_TOKEN       GitHub PAT for headless auth (required when gh CLI is absent)
#   COPILOT_MODEL      Override the default model (e.g. gpt-4.1)
#   PORT               A2A server port (default: from config, fallback 3000)
#   LOG_LEVEL          debug | info | warn | error (default: info)
#   WORKSPACE_DIR      Override the agent workspace directory
# =============================================================================

# ---------------------------------------------------------------------------
# Stage 1 — Builder: compile TypeScript to JavaScript
# ---------------------------------------------------------------------------
FROM node:20-slim AS builder

WORKDIR /monorepo

# Manifests first for dependency-layer caching.
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY a2a-copilot/package.json ./a2a-copilot/
# npm ci runs the package's postinstall script.
COPY a2a-copilot/scripts ./a2a-copilot/scripts
RUN npm ci

COPY packages/core/src ./packages/core/src
COPY packages/core/tsconfig.json ./packages/core/
COPY a2a-copilot/src ./a2a-copilot/src
COPY a2a-copilot/tsconfig.json ./a2a-copilot/

RUN npm run build -w @a2a-wrapper/core
RUN npm run build -w a2a-copilot

# COPY does not follow the workspace symlink across stages: replace it with the
# real directory (including the compiled dist/).
RUN rm -rf node_modules/@a2a-wrapper/core &&     cp -r packages/core node_modules/@a2a-wrapper/core

# ---------------------------------------------------------------------------
# Stage 2 — Runtime: minimal production image
# ---------------------------------------------------------------------------
FROM node:20-slim

# The bundled Copilot runtime needs system CA certificates for TLS.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \n    && rm -rf /var/lib/apt/lists/*

LABEL org.opencontainers.image.title="A2A GitHub Copilot Wrapper" \
      org.opencontainers.image.description="A2A protocol wrapper for the GitHub Copilot SDK" \
      org.opencontainers.image.version="1.0.0" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# Copy the compiled output and self-contained node_modules from the builder.
COPY --from=builder /monorepo/a2a-copilot/dist ./dist
COPY --from=builder /monorepo/node_modules ./node_modules
COPY --from=builder /monorepo/a2a-copilot/package.json ./

# Bundle the example agents so the image is runnable out of the box.
COPY a2a-copilot/agents/ ./agents/

COPY a2a-copilot/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

# Make local node_modules binaries (e.g. the Copilot CLI stub) available.
ENV PATH="/app/node_modules/.bin:$PATH"

# Run as a non-root user for security.
# If you are running on OpenShift (arbitrary UIDs), remove this line and
# ensure the /app directory is group-writable (chgrp 0 /app && chmod g=u /app).
USER node

ENTRYPOINT ["/app/entrypoint.sh"]

# Default: start the minimal example agent.
# Override by passing --config <path> as CMD arguments.
CMD ["--config", "agents/example/config.json"]
