# Baton — Gumroad Launch Kit

Copy-pasteable fields, pricing tiers, gallery captions, and asset upload map for creating the Gumroad product page at **https://gumroad.com/products/new**.

---

## 1. Basic Product Fields

- **Name**: `Baton — Cloud AI Directs. Local AI Codes.`
- **URL Slug**: `baton` *(e.g. `https://remnantsecurity.gumroad.com/l/baton`)*
- **Call to action**: `Get Baton`
- **Summary (short tagline / card subtitle)**:
  `Dual-pane AI coding harness: Cloud AI plans & reviews read-only, while your local GPU edits files, runs tests, and streams live cluster telemetry.`
- **Price / Model**: Tiered (`$0+` Free Starter / `$19` Supporter / `$49` Pro Cluster Pack)
- **Category**: `Software Development` / `Developer Tools`
- **Tags**: `ai`, `developer-tools`, `cli`, `local-llm`, `coding-agent`, `tui`
- **Website**: `https://baton.remnantsecurity.com/`
- **Support / Source**: `https://github.com/itrimble/baton`

---

## 2. Description (Sales Page Body)

> **Cloud AI directs. Local AI codes.**
>
> Stop pasting diffs back and forth—or sending your entire codebase to paid token APIs when your own GPU can write the code.
>
> **Baton** pairs any **Cloud Orchestrator** (using the CLI or OAuth subscriptions you already pay for—Claude Code Pro/Max, OpenAI Codex, MiniMax Code, Google AI, GitHub Copilot) with your **Local GPU Coder** (`llama.cpp`, Ollama, LM Studio, or vLLM) inside a fast dual-pane terminal workbench.

### How the 4-Stage Baton Relay Works
1. **Plan (Read-Only):** Your Cloud Orchestrator breaks your goal into a clear, reviewable task list—without touching a single file.
2. **Code (Local GPU):** Baton hands the baton cleanly to your local model, which writes edits, runs tools, and reports progress at full local throughput.
3. **Test (Auto-Verified):** Baton runs your configured test command and captures the exact working-tree `git diff`.
4. **Review (Verdict Gate):** The Orchestrator inspects the diff and test output, issuing a structured `approve`, `revise`, or `stop` verdict until every task passes.

### Built for Real Daily Shipping
- **Dual-Pane TUI + Animated Pipeline (`PLAN -> CODE -> TEST -> REVIEW`)**: Watch Cloud Orchestrator and Local Coder side-by-side with shared Tasks, Unified Diff, Tests, and Stats tabs.
- **Live Hardware & Cluster Telemetry (`/stats`)**: Real-time `eval t/s` sparklines, prefill speed, TTFT, KV pool utilization, model context window (including 384k long-context setups), quantization tags (`GGUF` / `SUB` / `API`), host name, and GPU VRAM usage. *(Measured live on Apple Silicon / Strix Halo clusters—e.g. `107 t/s` eval, `964ms` TTFT during a live 6-task Three.js build.)*
- **Use Subscriptions You Already Own (`/subs`)**: Auto-detect signed-in `claude`, `codex`, `mcode`, and `gemini` CLIs plus native OAuth—no extra API keys needed for planning.
- **Instant `/` Command Palette & Explainers**: Type `/` anywhere for bulleted autocomplete with prefix filtering and one-line explainers (`/models`, `/settings`, `/stats`, `/import`, `/help`, `/diff`, `/test`, `/classic`).
- **Global Skills & Settings Sync (`/import`)**: Symlink your existing skills, plugins, and non-secret defaults from `~/.agents`, `~/.claude`, `~/.gemini`, `~/.minimax`, and `~/.config/opencode` in one step.
- **MIT Open Source Core**: Inspect every line at [github.com/itrimble/baton](https://github.com/itrimble/baton) or visit [baton.remnantsecurity.com](https://baton.remnantsecurity.com/).

---

## 3. Product Tiers (Gumroad "Versions")

Configure 3 Versions inside **Product -> Versions**:

### Version 1 — `Free Starter` (`$0+` Pay What You Want)
- **Subtitle**: `Zero-dependency baton.pyz CLI + Quickstart + MIT Source`
- **Upload file**: `dist/gumroad/baton-free-starter.zip`
- **What's inside**:
  - `baton.pyz` + `baton.pyz.sha256` (single-file zero-dependency Python 3.11+ CLI for macOS & Linux)
  - `QUICKSTART.md` (setup, offline `demo --dashboard`, and OpenCode TUI instructions)
  - `README.md` & `LICENSE` (MIT)

### Version 2 — `Supporter Edition (macOS Portable Binary)` (`$19` one-time)
- **Subtitle**: `Pre-built single-file macOS Apple Silicon TUI executable + installer + Free Starter`
- **Upload file**: `dist/gumroad/baton-supporter-macos-arm64.zip`
- **What's inside**:
  - `baton` + `baton.sha256` (compiled standalone Mach-O `arm64` binary — includes full dual-pane TUI, embedded server, `@opentui/core`, PTY, file watcher, and bundled `ripgrep`; no Bun or Node install required)
  - `install-local.sh` (one-command install to `~/.local/bin/baton`, clears quarantine attribute, checks `PATH`)
  - `baton.pyz` + `baton.pyz.sha256` (cross-platform Python fallback)
  - `QUICKSTART.md` & `LICENSE`

### Version 3 — `Pro Cluster Pack` (`$49` one-time)
- **Subtitle**: `Portable TUI binary + Local GPU Cluster Configs (384k KV tuning, llama.cpp & systemd)`
- **Upload file**: `dist/gumroad/baton-pro-cluster-pack.zip`
- **What's inside**:
  - Everything in **Supporter Edition** (`baton` macOS `arm64` binary, `install-local.sh`, `baton.pyz`, `QUICKSTART.md`)
  - `pro-cluster-configs/PRO-CLUSTER-GUIDE.md` — architecture & tuning guide for unified-memory APUs (Strix Halo 128GB, Mac Studio/MBP Max) and multi-GPU Linux nodes
  - `pro-cluster-configs/llama-server-384k.sh` — production `llama-server` launcher with flash attention, `q8_0` KV cache quantization, `384k` context, and Prometheus `/metrics` telemetry
  - `pro-cluster-configs/baton-cluster.env.example` — pre-wired Baton cluster environment profile
  - `pro-cluster-configs/llama-server.service` — hardened Linux `systemd` service template

---

## 4. Media Upload Map (`dist/gumroad/media/`)

After running `bash scripts/build-gumroad-kit.sh`, upload directly from `dist/gumroad/`:

| Gumroad Field | File Path | Spec / Notes |
| --- | --- | --- |
| **Cover (Primary)** | `dist/gumroad/media/cover-1280x720.png` | `1280x720` PNG studio hero |
| **Cover (Video Slide 2)** | `dist/gumroad/media/preview-30s-jazz.mp4` | `1280x720` 30s showcase with upbeat swing jazz audio & click SFX |
| **Cover (Gallery Slides 3–8)** | `dist/gumroad/media/01-live-handoff.png` .. `06-skills-import.png` | Real Retina TUI screenshots (live Santa Raider Three.js run, workspace, `/`, `/subs`, `/stats`, `/import`) |
| **Thumbnail** | `dist/gumroad/media/thumbnail-600x600.png` | `600x600` PNG square Discover card |
| **Integrity Checksums** | `dist/gumroad/SHA256SUMS.txt` | Optional verification snippet for receipt/post-purchase email |

---

## 5. Receipt / Post-Purchase Thank You Message

> Thanks for grabbing **Baton**!
>
> Unzip the archive you downloaded and follow `QUICKSTART.md` (or run `./install-local.sh` in the Supporter / Pro package to install `baton` into `~/.local/bin`).
>
> Inside Baton, press **Ctrl+U** (`/subs`) to connect an existing Claude, Codex, MiniMax, or OAuth subscription, **Ctrl+K** to choose your local coder model, and **Ctrl+G** (`/stats`) to watch live cluster throughput.
>
> Docs & source: https://baton.remnantsecurity.com/ · https://github.com/itrimble/baton
