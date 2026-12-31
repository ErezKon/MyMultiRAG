#!/usr/bin/env bash
# Run Node tooling (npm, npx, ng, tsc, jest, …) inside Docker, because the host Node (v19) is too old.
#
# Usage:   ./scripts/node.sh <folder> <command…>
#   <folder> is relative to the repo root: "backend", "frontend", or "." for the repo root.
# Examples:
#   ./scripts/node.sh backend node -v
#   ./scripts/node.sh backend npm ci
#   ./scripts/node.sh backend npm run typecheck
#   ./scripts/node.sh frontend npx ng build
#
# The container runs as the host uid/gid so created files are not root-owned, with a throw-away
# HOME and npm cache under /tmp. A TTY is attached only when stdin is a terminal.
# Extra docker flags can be passed via NODE_SH_DOCKER_ARGS (e.g. "--network rag_internal"), and a
# different image via NODE_SH_IMAGE (e.g. the backend image, which has poppler + tesseract).
set -euo pipefail

if [[ $# -lt 2 ]]; then
    echo "usage: $0 <backend|frontend|.> <command…>" >&2
    exit 64
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$(cd "$REPO_ROOT/$1" && pwd)"
shift

TTY_ARGS=()
if [[ -t 0 && -t 1 ]]; then
    TTY_ARGS=(-it)
fi

# shellcheck disable=SC2086
exec docker run --rm "${TTY_ARGS[@]}" \
    -u "$(id -u):$(id -g)" \
    -e HOME=/tmp \
    -e npm_config_cache=/tmp/.npm \
    -e npm_config_update_notifier=false \
    -v "$TARGET:/app" \
    -w /app \
    ${NODE_SH_DOCKER_ARGS:-} \
    "${NODE_SH_IMAGE:-node:24-bookworm-slim}" "$@"
