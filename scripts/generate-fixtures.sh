#!/usr/bin/env bash
# (Re)generate the backend ingestion test fixtures (backend/tests/fixtures/*) with
# backend/tests/fixtures/generator/generate_fixtures.py, inside a throw-away python:3.11-slim
# container (DejaVu fonts + fribidi for Hebrew, Pillow, fpdf2, python-docx, openpyxl).
# The generated files are committed; run this only when the fixtures need to change.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIXTURES="$REPO_ROOT/backend/tests/fixtures"
export DOCKER_CONFIG="${DOCKER_CONFIG:-/tmp/rag-docker-config}"
mkdir -p "$DOCKER_CONFIG"

docker run --rm \
    -v "$FIXTURES:/fixtures" \
    -e HOME=/tmp -e PIP_DISABLE_PIP_VERSION_CHECK=1 -e PIP_ROOT_USER_ACTION=ignore \
    python:3.11-slim sh -c "
        set -e
        apt-get update -qq >/dev/null
        apt-get install -y -qq --no-install-recommends fonts-dejavu-core libfribidi0 libharfbuzz0b >/dev/null
        pip install -q pillow fpdf2 uharfbuzz python-docx openpyxl
        python /fixtures/generator/generate_fixtures.py /fixtures
        chown $(id -u):$(id -g) /fixtures/*.*
    "
