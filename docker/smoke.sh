#!/usr/bin/env bash
# Builds one wrapper image and checks that it works as far as it can without credentials.
#   docker/smoke.sh <wrapper> [image-tag]
set -euo pipefail
name=$1
image=${2:-a2a-$name:smoke}
container=a2a-smoke-$name
cd "$(dirname "$0")/.."

docker build -f "a2a-$name/Dockerfile" -t "$image" .

trap 'docker rm -f -v "$container" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$container" --health-interval=2s "$image" >/dev/null
for _ in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Status}}/{{.State.Health.Status}}' "$container")
  case $state in running/healthy) break ;; exited/*) break ;; esac
  sleep 2
done
if [ "$state" != "running/healthy" ]; then
  echo "$name: $state"; docker logs "$container" | tail -30; exit 1
fi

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
echo "$name: OK"
