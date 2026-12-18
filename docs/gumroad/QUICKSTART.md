# Baton Quickstart Guide

Welcome to **Baton** (*Cloud AI directs. Local AI codes.*).

- **Website**: https://baton.remnantsecurity.com/
- **Repository (MIT)**: https://github.com/itrimble/baton

---

## Option A — Portable Single-File macOS TUI Binary (Supporter & Pro Tiers)

Requires macOS on Apple Silicon (`arm64`). No Bun, Node.js, or Python runtime needed.

1. Unzip the downloaded archive and open Terminal in the extracted folder.
2. Verify the binary checksum (optional):
   ```bash
   shasum -a 256 -c baton.sha256
   ```
3. Run the installer script (copies `baton` to `~/.local/bin/baton` and removes the macOS download quarantine attribute if set):
   ```bash
   chmod +x install-local.sh
   ./install-local.sh
   ```
   Or manually:
   ```bash
   xattr -dr com.apple.quarantine ./baton 2>/dev/null || true
   chmod +x ./baton
   ./baton --help
   ```
4. Launch Baton inside any Git project:
   ```bash
   baton /path/to/your/project
   ```

> **Tip for crisp Nerd Font icons:** Set your terminal profile to a Nerd Font Mono (e.g. `FiraCode Nerd Font Mono`, `JetBrainsMono Nerd Font Mono`) so provider badges, pipeline glyphs, and sparkline meters render cleanly.

---

## Option B — Zero-Dependency Python CLI (`baton.pyz`, All Tiers)

Works anywhere with **Python 3.11+** and **Git**:

```bash
# Verify checksum
shasum -a 256 -c baton.pyz.sha256

# Try the offline demo dashboard immediately
python3 -I baton.pyz demo --dashboard

# Initialize in a real repository
cd /path/to/your/project
python3 -I /path/to/baton.pyz init
python3 -I /path/to/baton.pyz doctor
```

---

## First 2 Minutes Inside Baton TUI

1. **Connect a Subscription CLI or OAuth (`/subs` or `Ctrl+U`)**: Select an already-signed-in CLI (`cli/claude`, `cli/codex`, `cli/mcode`, `cli/gemini`) or OAuth login for your Cloud Orchestrator.
2. **Select Your Local Coder (`/models` or `Ctrl+K`)**: Pick a local model from Ollama (`http://127.0.0.1:11434/v1`), LM Studio (`http://127.0.0.1:1234/v1`), or `llama.cpp` (`http://127.0.0.1:8080/v1`).
3. **Import Existing Skills (`/import` or `Ctrl+I`)**: Symlink global skills and plugins from `~/.agents`, `~/.claude`, `~/.gemini`, `~/.minimax`, or `~/.config/opencode`.
4. **Watch Live Cluster Stats (`/stats` or `Ctrl+G`)**: Inspect real-time `eval t/s`, prefill speed, TTFT, KV cache pool, context limit, quantization, and VRAM.
5. **Explore Slash Commands**: Type `/` in the composer for instant bulleted autocomplete with explainers (`Tab` completes, `Enter` runs).

### Essential Shortcuts

- `Tab` — Cycle composer target (`HANDOFF` -> `Orchestrator only` -> `Coder only`)
- `Ctrl+O` — Switch Cloud Orchestrator model
- `Ctrl+K` — Switch Local Coder model
- `Ctrl+U` — Open Subscriptions & OAuth hub (`/subs`)
- `Ctrl+G` — Open Live Telemetry (`/stats`)
- `Ctrl+R` — Request Orchestrator Review
- `Ctrl+T` — Run configured test suite
- `Ctrl+D` — Toggle Tasks / Diff / Tests / Stats bottom drawer
