# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What is in this repository

Three codebases share one tree. Work out which one a task belongs to first.

| Part | Where | Notes |
| --- | --- | --- |
| Baton TUI (the main product) | `packages/tui/src/baton/`, `packages/tui/src/context/baton.tsx`, `packages/tui/src/routes/baton/`, `packages/tui/src/component/*baton*` | Dual-pane harness: a cloud orchestrator plans and reviews, a local coder edits |
| OpenCode | the rest of `packages/`, plus `services/`, `sdks/`, `script/` | Imported from `anomalyco/opencode` (`upstream/dev`) at `e8dec7fe` |
| Baton Python CLI | `src/baton/`, `tests/`, `scripts/*.py`, `examples/` | Zero-dependency. The README calls it legacy, but CI requires it and the site publishes it as `baton.pyz` |

`site/` is Baton's website (React, Vite, npm). `services/site` is OpenCode's, not ours.

Keep Baton changes inside the Baton files where possible, because edits to OpenCode files make upstream merges harder. Baton hooks into OpenCode in `packages/tui/src/app.tsx`, `context/route.tsx` (Baton is the default route), `routes/home.tsx`, `plugin/api.tsx`, and `packages/cli/src/commands/handlers/default.ts` (a binary named `baton` runs standalone).

## Commands

Bun is pinned in `package.json` (`packageManager`) and may need `~/.bun/bin` on `PATH`.

```bash
bun install --frozen-lockfile
./scripts/baton.sh /path/to/project        # run the Baton TUI from source

# TUI: run from packages/tui; `bun run test` at the repo root fails on purpose
cd packages/tui
bun test src/baton/                        # Baton unit tests
bun test src/baton/handoff.test.ts         # one file (add -t "name" for one test)
bun test test/component/baton-qa.test.tsx  # Baton render tests
bun typecheck                              # never run tsc directly

# Whole repo, from the root; the pre-push hook runs this after `lint:changed`
bun run check

# Python CLI, from the root
python3 -IB -m unittest discover -s tests -v
python3 -IB -m unittest discover -s tests -p test_rules.py   # one file
python3 -IB -m unittest discover -s tests -k overlap         # by name

# Website
cd site && npm ci && npm run lint && npm run build           # build also needs python3
```

## CI does not cover the TUI

The required check, `Baton CI`, runs only the Python tests and the site build. The release workflow runs `bun test src/baton/`; nothing in CI runs `packages/tui/test/`, `src/util/` tests or the typecheck. Run them locally before opening a TUI pull request.

Some of those tests already fail: on 24 December 2026, `test/app-lifecycle.test.tsx` and `test/context/session-retention.test.ts` had 14 failures on a clean `main` (99bb08db). Compare against `main` before blaming a change.

Site deploys are a manual run of `pages.yml`, which publishes the site built by the last green `main` run. A `v*` tag builds the binaries and publishes a GitHub release.

## How a TUI handoff works

`docs/architecture.md` and `docs/PRODUCT.md` describe the Python CLI, not the TUI.

- `baton/handoff.ts` holds `BatonHandoffController`, the plan → code → test → review loop. It has no UI or network code: it talks to a `HandoffDriver` (sessions, prompts, diff, tests) and a `HandoffStateSink`, so tests pass in fakes.
- `context/baton.tsx` implements both, and owns the Solid store, saved settings, telemetry polling and the API the UI uses.
- `baton/prompts.ts` builds each role's prompt and parses the fenced `baton-tasks` and `baton-verdict` JSON blocks from replies. Change a prompt and its parser together.
- Each round reads the coder model again, so switching machine or model mid-run applies from the next round. The loop ends on approve, stop or `maxRounds`.
- A direct message to one pane (`sendDirect`) does not start the loop. An orchestrator reply sent that way never reaches the coder.

Models use one of two transports, chosen by `getCliHarnessId`:

- **OpenCode sessions** for ordinary providers, including `lab/...`.
- **CLI subprocesses** for `cli/claude`, `cli/codex`, `cli/gemini` and `cli/mcode` (`baton/subscriptions.ts`, `baton/mcode.ts`). These have no session; their messages live in the Baton store.

How firmly the orchestrator is kept read-only depends on the transport. OpenCode sessions get deny rules, Claude runs in `plan` mode and Codex in a `read-only` sandbox. Gemini and mcode get only a prompt instruction.

`baton/machines.ts` finds compute hosts (lab router, Tailscale, local providers) and writes providers to `opencode.json`. `baton/telemetry.ts` polls the lab router's `/health`. Useful overrides: `BATON_ORCHESTRATOR`, `BATON_CODER`, `BATON_TEST_CMD`, `BATON_ASCII=1`, `LAB_ROUTER_HEALTH_URL`, `OPENCODE_CONFIG_DIR`.

## Conventions

Read the root `AGENTS.md` before changing anything under `packages/`: it has the TypeScript style rules, theme-token rules and OpenCode architecture constraints. Many packages have their own `AGENTS.md` too. Before writing tests, read `.opencode/skills/unit-tests/SKILL.md` or `.opencode/skills/tui-tests/SKILL.md`.

`AGENTS.md` comes from upstream. One rule differs here: branch from and target `main`, not `dev`.
