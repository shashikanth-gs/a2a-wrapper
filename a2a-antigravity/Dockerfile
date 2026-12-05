# a2a-antigravity: Google Antigravity A2A wrapper. Sign-in, volumes and options: docs/guides/docker.md
#
# Build from the repository root:
#   docker build -f a2a-antigravity/Dockerfile -t a2a-antigravity .
# Run:
#   docker run -p 3040:3040 -e GEMINI_API_KEY -v /path/to/repo:/workspace a2a-antigravity
#
# The five wrapper Dockerfiles share one layout. Keep them in step.

FROM node:22-bookworm-slim AS builder
WORKDIR /monorepo
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY a2a-antigravity/package.json ./a2a-antigravity/
RUN npm ci
COPY packages/core/src ./packages/core/src
COPY packages/core/tsconfig.json ./packages/core/
COPY a2a-antigravity/src ./a2a-antigravity/src
COPY a2a-antigravity/tsconfig.json ./a2a-antigravity/
RUN npm run build -w @a2a-wrapper/core && npm run build -w a2a-antigravity
# Remove the build and test tools by name. Pruning with --omit=dev is not usable: the lockfile marks core's peer
# dependencies as development-only, so pruning removes packages the server needs.
# Then replace the workspace link with core's built files (COPY does not follow the link into the next stage).
RUN cd node_modules \
 && rm -rf typescript vitest @vitest vite rollup @rollup esbuild @esbuild turbo turbo-* @changesets fast-check supertest @types \
 && rm -rf @a2a-wrapper/core \
 && mkdir -p @a2a-wrapper/core \
 && cp -r ../packages/core/package.json ../packages/core/dist @a2a-wrapper/core/

FROM node:22-bookworm-slim
# git: the agent works on a repository. ca-certificates: TLS from native binaries.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git python3 python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
LABEL org.opencontainers.image.title="a2a-antigravity" \
      org.opencontainers.image.source="https://github.com/shashikanth-gs/a2a-wrapper" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY a2a-antigravity/requirements.txt ./
RUN python3 -m venv /opt/antigravity-venv \
 && /opt/antigravity-venv/bin/pip install --no-cache-dir -r requirements.txt
ENV A2A_ANTIGRAVITY_VENV=/opt/antigravity-venv
COPY --from=builder /monorepo/node_modules ./node_modules
COPY --from=builder /monorepo/a2a-antigravity/dist ./dist
COPY --from=builder /monorepo/a2a-antigravity/package.json ./
# The Python bridge is run from the source tree.
COPY a2a-antigravity/src/antigravity/python ./src/antigravity/python
COPY a2a-antigravity/agents ./agents
COPY --chmod=755 docker/entrypoint.sh /app/entrypoint.sh
# Owned by node so that a named volume mounted here starts out writable.
RUN mkdir -p /workspace && chown node:node /workspace
ENV PATH="/app/node_modules/.bin:$PATH" \
    WORKSPACE_DIR=/workspace \
    A2A_HEALTH_PORT=3040
EXPOSE 3040
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.A2A_HEALTH_PORT+'/.well-known/agent-card.json').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
USER node
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["--config", "agents/example/config.json"]
