# Baton Pro Cluster Pack — Local GPU Setup & 384k Context Tuning

Pair a strong Cloud Orchestrator (`cli/claude`, `cli/codex`, `cli/mcode`) with a high-context, zero-per-token Local Coder running on your own Apple Silicon Mac, AMD Strix Halo APU, or Linux GPU workstation.

---

## Recommended Local Models for Coding

| Hardware Class | Unified / VRAM | Recommended Coder Model | Context Window | Quantization |
| --- | --- | --- | --- | --- |
| **Apple M4 Max / M3 Ultra (64–128 GB)** | 64–128 GB | Qwen 3/4 35B-A3B MoE or 70B | 128k–384k | `Q4_K_M` / `Q8_0` |
| **AMD Strix Halo / Ryzen AI Max+ 395 (128 GB)** | 96–116 GB GTT | Qwen 3/4 35B-A3B MoE (`GGUF`) | 256k–384k | `Q8_0` / `Q6_K` |
| **Linux Single 24 GB GPU (RTX 4090/3090)** | 24 GB | Qwen Coder 14B–32B (`GGUF`) | 64k–128k | `Q4_K_M` |
| **Dual GPU (48+ GB VRAM)** | 48–96 GB | Qwen 35B-A3B / 72B / GLM MoE | 128k–256k | `Q5_K_M` / `Q8_0` |

Why MoE models like `35B-A3B` excel with Baton: only ~3B parameters activate per token, giving `80–120 t/s` local decode throughput while keeping multi-file codebase context in a `q8_0` KV cache.

---

## 1. Running `llama-server` with 384k Context (`llama-server-384k.sh`)

```bash
chmod +x llama-server-384k.sh
MODEL_PATH=/path/to/qwen4-35b-a3b.gguf \
  CTX_SIZE=393216 \
  HOST=127.0.0.1 \
  PORT=8080 \
  ./llama-server-384k.sh
```

Key flags included in `llama-server-384k.sh`:
- `--flash-attn on`: cuts attention memory growth at long context
- `--cache-type-k q8_0 --cache-type-v q8_0`: halves KV-cache RAM vs FP16 with negligible coding degradation
- `--ctx-size 393216` (`384k` tokens) and `--parallel 2` for subagent/prefill concurrency
- `--metrics`: exposes Prometheus `/metrics` so Baton `/stats` displays live `eval t/s`, `prefill`, `TTFT`, and KV utilization

---

## 2. Pointing Baton at Your Local Node

Copy `baton-cluster.env.example` into your shell profile or project launcher:

```bash
set -a
source ./baton-cluster.env.example
set +a

baton /path/to/your/project
```

To expose a remote GPU box safely over WireGuard/Tailscale:
1. Bind `llama-server` to your private tailnet/LAN interface (never `0.0.0.0` on public internet).
2. Set `OPENAI_BASE_URL="http://<private-host>:8080/v1"` in `baton-cluster.env.example`.

---

## 3. Running `llama-server` Always-On with `systemd` (Linux)

1. Copy `llama-server.service` to `/etc/systemd/system/llama-server.service`.
2. Edit `User=`, `ExecStart=`, and model path to match your local installation.
3. Enable and start:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now llama-server
   sudo journalctl -u llama-server -f
   ```
