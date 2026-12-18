#!/usr/bin/env bash
set -euo pipefail

# Portable high-context llama-server starter for Baton Pro Cluster Pack.
# Override any variable cleanly from your environment or systemd EnvironmentFile.

MODEL_PATH="${MODEL_PATH:?Set MODEL_PATH to your local GGUF file}"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8080}"
ALIAS="${ALIAS:-local-coder}"
CTX_SIZE="${CTX_SIZE:-393216}"          # 384k context window
PARALLEL="${PARALLEL:-2}"              # Concurrent request slots
NGL="${NGL:-999}"                      # Offload all layers to GPU
THREADS="${THREADS:-12}"               # Host CPU helper threads
KV_K="${KV_K:-q8_0}"                   # Quantized K cache for long context
KV_V="${KV_V:-q8_0}"                   # Quantized V cache for long context
UBATCH="${UBATCH:-512}"
BATCH="${BATCH:-2048}"

LLAMA_SERVER_BIN="${LLAMA_SERVER_BIN:-$(command -v llama-server || true)}"
if [ -z "$LLAMA_SERVER_BIN" ]; then
  echo "Error: llama-server not found on PATH. Set LLAMA_SERVER_BIN=/path/to/llama-server." >&2
  exit 1
fi

exec "$LLAMA_SERVER_BIN" \
  --model "$MODEL_PATH" \
  --alias "$ALIAS" \
  --host "$HOST" \
  --port "$PORT" \
  --ctx-size "$CTX_SIZE" \
  --parallel "$PARALLEL" \
  --n-gpu-layers "$NGL" \
  --threads "$THREADS" \
  --batch-size "$BATCH" \
  --ubatch-size "$UBATCH" \
  --flash-attn on \
  --cache-type-k "$KV_K" \
  --cache-type-v "$KV_V" \
  --metrics
