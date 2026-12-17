<p align="center">
  <a href="https://itrimble.github.io/baton/"><img src="docs/brand/logo.svg" width="420" alt="Baton"></a>
</p>

<h1 align="center">Cloud AI directs. Local AI codes.</h1>

<p align="center">
  <a href="https://itrimble.github.io/baton/">Website</a> ·
  <a href="https://itrimble.github.io/baton/replay/cache.html">Replay a real fix</a> ·
  <a href="docs/getting-started.md">Setup</a> ·
  <a href="docs/harnesses.md">Your assistant</a> ·
  <a href="docs/results/README.md">Test results</a>
</p>

I wanted my cloud assistant to spot mistakes and my local model to write the code. **Baton** gives each one a job. Name the files. Ask for a change. Review the diff, send it back if needed, then decide whether to apply it.

Use the built-in API loop or [direct it from the coding assistant you already use](docs/harnesses.md). The command line runs on macOS and Linux with Python 3.11+ and Git. No runtime packages. MIT licensed.

[![Baton reviewing a one-line fix to keep cached zero and false values](site/public/media/cache-b.webp)](https://itrimble.github.io/baton/replay/cache.html)

*Codex reviewed a Qwen4 fix for a cache that kept losing valid values. Captured December 17, 2026. [Replay the handoff](https://itrimble.github.io/baton/replay/cache.html) or [watch the 43-second walkthrough](https://itrimble.github.io/baton/media/reel.mp4).*

## Try it before you connect a model

[Download baton.pyz](https://itrimble.github.io/baton/baton.pyz) and its [SHA-256 checksum](https://itrimble.github.io/baton/baton.pyz.sha256). From that folder, run the following commands. On Linux, `sha256sum -c baton.pyz.sha256` works too.

```sh
shasum -a 256 -c baton.pyz.sha256
python3 -I baton.pyz demo --dashboard
```

Both replies are scripted. Baton creates a temporary Git repository, builds a real patch, runs four Python assertions and discards the copy. No API key, inference or network request. Use `demo --html > review.html` for an interactive offline report.

Prefer a permanent `baton` command? Pick **one** installer.

```sh
uv tool install git+https://github.com/itrimble/baton.git
```

```sh
pipx install git+https://github.com/itrimble/baton.git
```

Or run from source with `git clone https://github.com/itrimble/baton.git`, then `python3 -I baton/scripts/try.py demo`. For the single file, substitute `python3 -I /path/to/baton.pyz` for `baton` below.

## Your first real patch

Start an OpenAI-compatible server on your machine with a coding model loaded. Baton can discover models from Ollama, LM Studio, llama.cpp or another loopback server. From a directory **outside** your projects, run

```sh
baton init
baton doctor
baton example baton-sample
cd baton-sample
```

1. **Choose the director.** Pick your existing assistant or your own review for the first run. For automated planning and review, choose OpenAI, Anthropic, Gemini, DeepSeek or a compatible API. Enter the name of the key variable. Keep its value in your shell.
2. **Choose the coder.** Confirm the local URL and select a model. `doctor` checks discovery and required variables without buying tokens.
3. **Give it a small bug.** The example is a clean Git repository with a broken percentage function.

```sh
baton run "Return zero for an empty queue. Preserve rounding." \
  --file progress.py --context check.py \
  --expect "One of three displays as 33 percent." --dashboard
```

**Using a cloud API?** Add `--share-diff` to explicitly allow the task, acceptance criteria, paths, full diff and check summaries to go to that provider. Diffs include code. Provider charges may apply. In existing-assistant mode Baton calls only the local server. What you share with the assistant follows its own settings.

```sh
baton show
baton show --html > ../review.html
```

Inspect the exact patch. In existing-assistant mode, run the `baton approve` command printed by `show` after review. An API director can approve a proposal automatically. **Both modes require a separate `baton apply` command**, with the run ID and fingerprint. Then inspect `git diff` and run `python3 check.py`. Baton leaves staging, committing and pushing to you.

If a boundary case is wrong, send a finding before applying, for example `baton revise RUN_ID "An empty queue still divides by zero. Keep the one-third result at 33."` Use your actual ID and repeat any sharing or test options. The fingerprint changes after revision.

## What I use it for

| Job | Example request |
| --- | --- |
| Fix a regression | “A cached false value is a hit. Call the factory only when the key is missing.” |
| Change a formatter | “Keep total hours beyond midnight. Pad minutes and seconds to two digits.” |
| Add coverage | “Add a regression test for adjacent bookings. Leave the scheduling code read-only.” |
| Review an existing proposal | “Compare the patch with the examples. Describe any failing input and expected result in words.” |

[Copy complete prompts and commands](docs/prompts.md) · [Use an external coding assistant](docs/harnesses.md) · [Configure providers](docs/getting-started.md#pick-the-director-first)

## What travels where

| Step | Responsibility |
| --- | --- |
| Director | Set a goal and observable checks. Review a proposed diff. Return a decision and plain-language findings. |
| Local coder | Read the selected files and return exact edits. No shell or tool access through the model protocol. |
| Baton | Check file scope, unique text matches, the Git base, patch validity and Python, JSON or TOML syntax where applicable. Stop at the round limit. |
| You | Decide whether to run project tests and whether to apply a reviewed patch. |

`baton status` shows the active pair and project mode. `baton off` blocks new work and decisions in this repository. `baton on` restores them. `baton watch` follows the current run in another terminal. These controls govern Baton. A separate assistant may still have its own write tools.

Tests require both `--check "python3 check.py"` and `--trust-checks`. They run in a disposable copy **with your privileges**. The copy is not a sandbox. Read the [safety and privacy notes](SECURITY.md) before using private code or executing model output.

## What I measured

On December 17, 2026, I tried **eight small Python fixes** with Codex directing Qwen4 35B-A3B. Every fixture failed before the patch. All eight first replies passed 27 original checks and another 16 I added after the replies. Median local call time was **1.984 seconds**. That excludes planning, tests and review.

I used a private adapter to reach one local worker. This was a small functional test. It says very little about a large repository, cloud costs or other models. The [full report](docs/results/README.md) includes the original patches, timings and a much less flattering baseline from the earlier Director workflow.

```sh
# From a trusted clone of this repository
python3 -IB scripts/evidence.py --exercise
python3 -IB -m unittest discover -s tests -v
```

## Project

[Guide](docs/getting-started.md) · [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Safety](SECURITY.md) · [Artwork](docs/brand/README.md) · [MIT license](LICENSE)
