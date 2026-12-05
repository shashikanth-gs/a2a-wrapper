# =============================================================================
# a2a-wrapper-opencode — OpenCode A2A Wrapper
# =============================================================================
#
# Multi-stage build: TypeScript compile → lean runtime image.
#
# IMPORTANT: The wrapper connects to an external OpenCode server process.
# OpenCode is NOT included in this image. Start it separately:
#   opencode serve --port 4096
# Then point the wrapper at it via the config's opencode.baseUrl field.
#
# IMPORTANT: Build from the MONOREPO ROOT, not from this directory, so that
# @a2a-wrapper/core is built from this checkout (the lockfile is at the root).
#
# Build:
#   docker build -f a2a-opencode/Dockerfile -t a2a-opencode:latest .
#
# Run (with an agent config and an externally running OpenCode):
#   docker run -p 3000:3000 \
#     -e OPENCODE_URL=http://host.docker.internal:4096 \
#     a2a-opencode:latest --config agents/example/config.json
#
# Override the agent config at runtime via the CMD or by mounting a volume:
#   docker run -p 3000:3000 \
#     -v /host/path/my-agent:/app/agents/my-agent \
#     a2a-opencode:latest --config agents/my-agent/config.json
#
# Environment variables (all optional):
#   OPENCODE_URL       Override the OpenCode base URL (default: from config)
#   OPENCODE_SERVER_PASSWORD  Password for an OpenCode 2.x server (HTTP Basic auth)
#   OPENCODE_API_VERSION      auto (default) | 1 | 2 — OpenCode server API generation
#   PORT               A2A server port (default: from config, fallback 3000)
#   LOG_LEVEL          debug | info | warn | error (default: info)
#   MODEL              Override the model (provider/model); OPENCODE_MODEL is an alias
#   DIRECTORY          Override the project directory the wrapper passes to OpenCode
#                      (a path on the OpenCode server's machine)
# =============================================================================

# ---------------------------------------------------------------------------
# Stage 1 — Builder: compile TypeScript to JavaScript
# ---------------------------------------------------------------------------
FROM node:20-slim AS builder

WORKDIR /monorepo

# Manifests first for dependency-layer caching.
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY a2a-opencode/package.json ./a2a-opencode/
RUN npm ci

COPY packages/core/src ./packages/core/src
COPY packages/core/tsconfig.json ./packages/core/
COPY a2a-opencode/src ./a2a-opencode/src
COPY a2a-opencode/tsconfig.json ./a2a-opencode/

RUN npm run build -w @a2a-wrapper/core
RUN npm run build -w a2a-opencode

# COPY does not follow the workspace symlink across stages: replace it with the
# real directory (including the compiled dist/).
RUN rm -rf node_modules/@a2a-wrapper/core &&     cp -r packages/core node_modules/@a2a-wrapper/core

# ---------------------------------------------------------------------------
# Stage 2 — Runtime: minimal production image
# ---------------------------------------------------------------------------
FROM node:20-slim

LABEL org.opencontainers.image.title="A2A OpenCode Wrapper" \
      org.opencontainers.image.description="A2A protocol wrapper for OpenCode" \
      org.opencontainers.image.version="1.0.0" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app

# Copy the compiled output and self-contained node_modules from the builder.
COPY --from=builder /monorepo/a2a-opencode/dist ./dist
COPY --from=builder /monorepo/node_modules ./node_modules
COPY --from=builder /monorepo/a2a-opencode/package.json ./

# Bundle the example agents so the image is runnable out of the box.
COPY a2a-opencode/agents/ ./agents/

COPY a2a-opencode/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

# Run as a non-root user for security.
# If you are running on OpenShift (arbitrary UIDs), remove this line and
# ensure the /app directory is group-writable (chgrp 0 /app && chmod g=u /app).
USER node

ENTRYPOINT ["/app/entrypoint.sh"]

# Default: start the minimal example agent.
# Override by passing --config <path> as CMD arguments.
CMD ["--config", "agents/example/config.json"]
