#!/usr/bin/env bash
# Builds one wrapper image and checks that it works as far as it can without credentials.
#   docker/smoke.sh <wrapper> [image-tag]
#
# Every image: the container becomes healthy with its default config, and the agent card and /health
# answer on the published port, from the host.
# copilot and claude: a second container is pointed at examples/mock-ollama (a scripted stand-in for
# the model, no account or key) and must complete a blocking task and a streamed task sent from the host.
# codex, opencode and antigravity need a real account or server to answer a task, so they stop at the card.
#
# Needs docker and Node 20+ on the host (the host side of the check is examples/mock-ollama/check-agent.mjs).
set -euo pipefail
name=$1
image=${2:-a2a-$name:smoke}
container=a2a-smoke-$name
mock=a2a-smoke-$name-mock
network=a2a-smoke-$name-net
cd "$(dirname "$0")/.."

case $name in
  copilot | opencode) port=3000 ;;
  claude) port=3030 ;;
  codex) port=3020 ;;
  antigravity) port=3040 ;;
  *) echo "unknown wrapper: $name"; exit 64 ;;
esac

cleanup() {
  docker rm -f -v "$container" "$mock" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

wait_healthy() {
  local state=starting
  for _ in $(seq 1 60); do
    state=$(docker inspect -f '{{.State.Status}}/{{.State.Health.Status}}' "$container")
    case $state in running/healthy) return 0 ;; exited/*) break ;; esac
    sleep 2
  done
  echo "$name: $state"; docker logs "$container" 2>&1 | tail -40; return 1
}

# The host address of the container's published port, for example 127.0.0.1:49153.
host_address() { docker port "$container" "$port/tcp" | head -n 1; }

docker build -f "a2a-$name/Dockerfile" -t "$image" .

# 1. Default config, no credentials: healthy, card and /health reachable from the host.
docker run -d --name "$container" --health-interval=2s -p "127.0.0.1::$port" "$image" >/dev/null
wait_healthy

docker exec "$container" git --version
docker exec "$container" sh -c 'test -w /workspace && test -w "$HOME"'
case $name in
  codex) docker exec "$container" sh -c 'test -w "$HOME/.codex" && codex --version' ;;
  claude) docker exec "$container" sh -c 'test -w "$HOME/.claude"' ;;
  copilot) docker exec "$container" sh -c 'test -w "$HOME/.copilot"' ;;
  antigravity)
    docker exec "$container" /opt/antigravity-venv/bin/python -c 'import google.antigravity'
    # The SDK's native binary must run on this CPU (an exit status of 128 or more means it crashed).
    docker exec "$container" sh -c 'b=$(find /opt/antigravity-venv/lib -name localharness -type f); "$b" </dev/null >/dev/null 2>&1; test $? -lt 128' ;;
esac

node examples/mock-ollama/check-agent.mjs "http://$(host_address)" --card-only
echo "$name: agent card and /health answer from the host"

# 2. copilot and claude: a real task, answered from inside the container.
case $name in
  copilot | claude)
    docker rm -f -v "$container" >/dev/null
    docker network create "$network" >/dev/null
    # The stub runs from the image under test (it only needs Node), on a network shared with the agent.
    docker run -d --name "$mock" --network "$network" --network-alias mock-ollama \
      -v "$PWD/examples/mock-ollama:/mock:ro" -e MOCK_OLLAMA_HOST=0.0.0.0 -e MOCK_OLLAMA_PORT=11434 \
      --entrypoint node "$image" /mock/server.mjs >/dev/null
    mock_ready=no
    for _ in $(seq 1 30); do
      if docker exec "$mock" node -e "fetch('http://127.0.0.1:11434/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; then
        mock_ready=yes; break
      fi
      sleep 1
    done
    if [ "$mock_ready" != yes ]; then
      echo "$name: the stub did not become ready"; docker logs "$mock" 2>&1 | tail -20; exit 1
    fi

    # Values named "ollama" are placeholders the stub ignores. They are not credentials.
    if [ "$name" = copilot ]; then
      provider_env=(-e COPILOT_PROVIDER_BASE_URL=http://mock-ollama:11434/v1 -e COPILOT_PROVIDER_API_KEY=ollama
        -e COPILOT_PROVIDER_WIRE_API=responses -e COPILOT_MODEL=mock-ollama)
    else
      provider_env=(-e ANTHROPIC_BASE_URL=http://mock-ollama:11434 -e ANTHROPIC_API_KEY=ollama
        -e ANTHROPIC_AUTH_TOKEN=ollama -e CLAUDE_MODEL=mock-ollama)
    fi
    docker run -d --name "$container" --health-interval=2s --network "$network" -p "127.0.0.1::$port" \
      -v "$PWD/examples/mock-ollama/agents:/mock-agents:ro" "${provider_env[@]}" \
      "$image" --config "/mock-agents/$name.json" --hostname 0.0.0.0 --port "$port" >/dev/null
    wait_healthy

    if ! node examples/mock-ollama/check-agent.mjs "http://$(host_address)"; then
      docker logs "$container" 2>&1 | tail -60; docker logs "$mock" 2>&1 | tail -20; exit 1
    fi
    # The model traffic must have come from the agent container.
    if [ "$name" = copilot ]; then llm_path=/v1/responses; else llm_path=/v1/messages; fi
    # Read the whole log first: grep -q closing the pipe early would fail the pipeline under pipefail.
    mock_log=$(docker logs "$mock" 2>&1)
    case $mock_log in
      *"POST $llm_path"*) ;;
      *) echo "$name: the stub saw no POST $llm_path"; echo "$mock_log"; exit 1 ;;
    esac
    echo "$name: a blocking task and a streamed task were answered from inside the container"
    ;;
esac
echo "$name: OK"
