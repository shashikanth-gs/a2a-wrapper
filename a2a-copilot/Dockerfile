# a2a-copilot: GitHub Copilot A2A wrapper. Sign-in, volumes and options: docs/guides/docker.md
#
# Build from the repository root:
#   docker build -f a2a-copilot/Dockerfile -t a2a-copilot .
# Run:
#   docker run -p 3000:3000 -e GITHUB_TOKEN -v /path/to/repo:/workspace a2a-copilot
#
# The five wrapper Dockerfiles share one layout. Keep them in step.

FROM node:22-bookworm-slim AS builder
WORKDIR /monorepo
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY a2a-copilot/package.json ./a2a-copilot/
# npm ci runs this package's postinstall script.
COPY a2a-copilot/scripts ./a2a-copilot/scripts
RUN npm ci
COPY packages/core/src ./packages/core/src
COPY packages/core/tsconfig.json ./packages/core/
COPY a2a-copilot/src ./a2a-copilot/src
COPY a2a-copilot/tsconfig.json ./a2a-copilot/
RUN npm run build -w @a2a-wrapper/core && npm run build -w a2a-copilot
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
 && apt-get install -y --no-install-recommends ca-certificates git \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
LABEL org.opencontainers.image.title="a2a-copilot" \
      org.opencontainers.image.source="https://github.com/shashikanth-gs/a2a-wrapper" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY --from=builder /monorepo/node_modules ./node_modules
COPY --from=builder /monorepo/a2a-copilot/dist ./dist
COPY --from=builder /monorepo/a2a-copilot/package.json ./
COPY a2a-copilot/agents ./agents
COPY --chmod=755 docker/entrypoint.sh /app/entrypoint.sh
# Owned by node so that a named volume mounted here starts out writable.
RUN mkdir -p /workspace /home/node/.copilot && chown node:node /workspace /home/node/.copilot
ENV PATH="/app/node_modules/.bin:$PATH" \
    WORKSPACE_DIR=/workspace \
    A2A_HEALTH_PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.A2A_HEALTH_PORT+'/.well-known/agent-card.json').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
USER node
ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["--config", "agents/example/config.json"]
