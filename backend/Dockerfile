FROM node:24-bookworm-slim

# poppler (pdftotext/pdftoppm/pdfinfo) + Tesseract with Hebrew/English for ingestion (Phase 3);
# wget for the compose healthcheck.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        poppler-utils tesseract-ocr tesseract-ocr-heb tesseract-ocr-eng wget ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
# Full install (dev deps included) so the test suite can also run inside this image.
# onnxruntime-node ships binaries for every OS plus CUDA/TensorRT providers (~500 MB): keep only the
# CPU library for this platform.
RUN npm ci && npm cache clean --force && \
    ort=node_modules/onnxruntime-node/bin/napi-v6 && \
    rm -rf "$ort/darwin" "$ort/win32" && \
    find "$ort/linux" \( -name 'libonnxruntime_providers_cuda.so' -o -name 'libonnxruntime_providers_tensorrt.so' \) -delete

COPY tsconfig.json jest.config.js ./
COPY src/ ./src/
COPY scripts/ ./scripts/
# Tests + fixtures are small; shipping them lets `docker-compose run --rm rag-backend npx jest` run
# the OCR/PDF suites against the image's tesseract/poppler binaries.
COPY tests/ ./tests/

RUN mkdir -p /app/data/uploads /app/data/models && chown -R node:node /app/data

ENV NODE_ENV=production
USER node

EXPOSE 3000

CMD ["npx", "tsx", "src/index.ts"]
