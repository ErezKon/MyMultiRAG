#!/usr/bin/env bash
# Run the backend typecheck + full test suite, including the DB-backed suites, against the compose
# MongoDB (database `rag_test`, dropped by the tests). Starts rag-mongo if it is not running.
#
# Runs inside the backend image (rag-rag-backend, built if missing) with ./backend mounted, so the
# PDF (poppler) and OCR (tesseract heb+eng) suites run too. node_modules comes from the mounted
# folder (installed by ./scripts/node.sh on the same node:24-bookworm-slim base).
#
# Usage: ./scripts/backend-test.sh [extra jest args…]
# Without this script (plain `./scripts/node.sh backend npm test`) the DB-backed suites are skipped,
# and the PDF/OCR checks are skipped too (no poppler/tesseract in the plain node image).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"
export DOCKER_CONFIG="${DOCKER_CONFIG:-/tmp/rag-docker-config}"
mkdir -p "$DOCKER_CONFIG"

env_value() { grep -E "^$1=" backend/.env | tail -n1 | cut -d= -f2-; }

uri="$(env_value MONGODB_URI)"
if [[ -z "$uri" ]]; then
    user="$(env_value MONGO_INITDB_ROOT_USERNAME)"
    pass="$(env_value MONGO_INITDB_ROOT_PASSWORD)"
    uri="mongodb://${user}:${pass}@rag-mongo:27017/rag?authSource=admin"
fi

IMAGE=rag-rag-backend
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
    docker-compose build rag-backend
fi

docker-compose up -d rag-mongo >/dev/null
for _ in $(seq 1 30); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' rag-mongo 2>/dev/null)" == "healthy" ]] && break
    sleep 2
done

# The URI is passed via the environment (not the command line) so the password is not in `ps`.
export TEST_MONGODB_URI="$uri"
NODE_SH_IMAGE="$IMAGE" NODE_SH_DOCKER_ARGS="--network rag_rag_internal -e TEST_MONGODB_URI" \
    ./scripts/node.sh backend sh -c 'npm run typecheck && npx jest --runInBand "$@"' jest "$@"
