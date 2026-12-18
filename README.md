<p align="center">
  <img src="docs/brand/wordmark.svg" alt="Baton" width="320">
</p>

<h3 align="center">Cloud AI directs. Local AI codes.</h3>

<p align="center">
  A dual-pane coding harness built on OpenCode: let your cloud assistant plan and review while your local GPU writes the edits, runs tests, and streams live hardware telemetry.
</p>

<p align="center">
  <a href="https://baton.remnantsecurity.com/">Website & Interactive Showcase</a> ·
  <a href="docs/media/baton-showcase-30s.mp4">30s Showcase Video (w/ Swing Jazz Soundtrack & SFX)</a> ·
  <a href="docs/PRODUCT.md">Product Spec</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

---

### Animated Walkthrough

> **Full 30-second video with upbeat swing jazz soundtrack & tactile SFX:** [Download / Play `docs/media/baton-showcase-30s.mp4`](docs/media/baton-showcase-30s.mp4) (or play unmuted directly on the [Baton Pages site](https://baton.remnantsecurity.com/#tui-showcase)).

<p align="center">
  <img src="docs/media/baton-explainer.gif" alt="Baton 30-second animated explainer showing the 4-stage pipeline, split-screen subscriptions, baton relay pan, and live slash command + cluster telemetry zoom" width="800">
</p>

---

### How Baton Works

```text
  [ 1 PLAN ]  ───▶  [ 2 CODE ]  ───▶  [ 3 TEST ]  ───▶  [ 4 REVIEW ]
   Cloud AI          Local GPU         Test Command        Verdict Gate
  (Read-Only)      (Edits Files)     (Auto-Verified)     (Approve / Loop)
```

1. **Plan (Read-Only):** Your **Cloud Orchestrator** (`cli/claude`, `cli/codex`, `cli/mcode`, or any connected OAuth/API model) breaks your goal into reviewable tasks without writing files.
2. **Code (Private Local Edits):** Baton hands the task list to your **Local Coder** (e.g., `lab/halogen-qwen4-35b-a3b` on Strix Halo with 384k context) to edit files and run tools locally.
3. **Test:** Baton runs your configured test command (e.g. `cargo test`) and captures the full working-tree `git diff`.
4. **Review:** The Orchestrator inspects the diff and test output, issuing a structured `approve`, `revise`, or `stop` verdict until every task passes.

---

### Inside the Baton TUI

#### Live Handoff in Action — Building "Santa Raider" (Three.js 60fps)

Prompted inside a fresh workspace with:

> *"Create a Tomb Raider remake in Three Js with controller support and replace Tomb Raider with Santa Claus, in this quest santa has to defeat the demons of hell to capture the pieces to rebuild his sleigh and find the reindeers , make it 60 fps,"*

![Baton Live Dual-Pane Handoff Building Santa Raider in Three.js](docs/media/tui-live-run.png)

*Cloud Orchestrator (`cli/mcode`) hands off a 6-task implementation plan to Local Coder (`lab/halogen-qwen4-35b-a3b` on `strix1`), which begins scaffolding `three@0.187.0` + Vite tools at `107 t/s` (`964ms` TTFT, `384k` context, `37.2G/116G` VRAM).*

| Dual-Pane Baton Workspace | Live `/` Slash Command Autocomplete |
| :---: | :---: |
| ![Baton Dual-Pane Workspace](docs/media/tui-workspace.png) | ![Live Slash Autocomplete Popup](docs/media/tui-slash.png) |
| **Animated `BATON PIPELINE`**, side-by-side Orchestrator & Coder panes, shared Tasks/Diff/Tests/Stats drawer, and live telemetry strip. | Type `/` to populate bulleted commands with instant prefix filtering and one-line explainers (`Tab` completes, `Enter` runs). |

| Subscriptions & Signed-In CLIs (`/subs`) | Live Cluster Telemetry (`/stats`) |
| :---: | :---: |
| ![Baton Subscriptions Dialog](docs/media/tui-subs.png) | ![Baton Live Telemetry Stats](docs/media/tui-stats.png) |
| Use ready CLI subscriptions (`Claude Code Pro/Max`, `OpenAI Codex`, `MiniMax Code`) or native OAuth (`ChatGPT Plus/Pro`, `Google AI`, `GitHub Copilot`). | Real-time `eval t/s` sparklines, prefill speed, TTFT, binary KV pool (`0/512k`), model context (`384k`), quantization (`GGUF`/`SUB`/`API`), and GPU VRAM. |

| Global Skills & Settings Importer (`/import`) | Classic Home & Animated Startup |
| :---: | :---: |
| ![Baton Global Skills Importer](docs/media/tui-import.png) | ![Baton Classic Home Pipeline](docs/media/tui-home.png) |
| Symlink existing skills from `~/.agents`, `~/.claude`, `~/.gemini`, `~/.minimax`, and `~/.config/opencode` plus non-secret harness defaults. | Wide 124-column startup composer framed under the animated `PLAN → CODE → TEST → REVIEW` relay bar. |

---

### Quick Start

#### Pre-Built Portable Binaries (macOS, Linux, Windows)

Download standalone executables (plus `SHA256SUMS.txt`) directly from [GitHub Releases](https://github.com/itrimble/baton/releases/latest):

- **macOS (Apple Silicon):** `baton-darwin-arm64.tar.gz`
- **Linux (x64 & arm64):** `baton-linux-x64.tar.gz` · `baton-linux-arm64.tar.gz`
- **Windows (x64):** `baton-windows-x64.zip` (`baton.exe`)

#### Run from Source

Launch the standalone Baton TUI against any repository:

```bash
./scripts/baton.sh /path/to/your/project
```

Optional environment overrides:

```bash
BATON_ORCHESTRATOR="cli/mcode" \
BATON_CODER="lab/halogen-qwen4-35b-a3b" \
BATON_TEST_CMD="cargo test --manifest-path app/Cargo.toml" \
  ./scripts/baton.sh /path/to/your/project
```

### Slash Commands & Shortcuts

- **`/subs`** (`Ctrl+U`) — Connect signed-in subscription CLIs (`cli/claude`, `cli/codex`, `cli/mcode`, `cli/gemini`) or native OAuth accounts
- **`/models`** (`Ctrl+O` / `Ctrl+K`) — Pick Orchestrator or Coder models with Nerd Font provider icons and quantization tags
- **`/orch <msg>`** / **`/coder <msg>`** — Send direct single-pane prompts without triggering a full handoff loop (`Tab` cycles composer mode)
- **`/stats`** (`Ctrl+G`) — Inspect live eval/prefill `t/s`, TTFT, KV pool, model context, and Strix cluster VRAM
- **`/import`** (`Ctrl+I`) — Import global skills, plugins, and non-secret harness configs
- **`/help`** · **`/settings`** · **`/themes`** · **`/mcp`** · **`/diff`** · **`/test`** · **`/classic`**

---

### Branches & History

- **`baton-tui` / `main`** — OpenCode-based dual-pane Baton harness, docs, screenshots, and web showcase (`MIT` license).
- **`archive/python-cli`** — Legacy zero-dependency Python CLI prototype preserved intact.
