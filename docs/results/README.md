# What happened when I handed off eight bugs

On December 17, 2026, I ran eight deliberately small Python tasks. Each started with a failing check in a new Git repository. [The complete inputs are here.](../../examples/trials.py)

My favorite was the cache. Ask for a stored zero and the old code called the factory again. Qwen4 changed one conditional. It’s a useful fix and a lousy reason to claim that an AI can handle an entire codebase.

[![The local model call for the cache change](../../site/public/media/cache-a.webp)](https://baton.remnantsecurity.com/replay/cache.html)

*Baton recorded one local call with 540 input tokens and 72 output tokens for the cache change. Captured December 17, 2026.*

## The small Python run

| Task and replay | Checks | Tokens in | Tokens out | Local call | Record |
| --- | ---: | ---: | ---: | ---: | --- |
| [Empty queue](https://baton.remnantsecurity.com/replay/empty.html) | 4 + 2 | 475 | 123 | 1.815 s | [JSON](runs/empty.json) |
| [Rounding page counts](https://baton.remnantsecurity.com/replay/pages.html) | 3 + 2 | 467 | 151 | 2.057 s | [JSON](runs/pages.json) |
| [Stable tag order](https://baton.remnantsecurity.com/replay/tags.html) | 3 + 2 | 484 | 290 | 3.027 s | [JSON](runs/tags.json) |
| [Exact prefix](https://baton.remnantsecurity.com/replay/prefix.html) | 3 + 2 | 473 | 94 | 1.643 s | [JSON](runs/prefix.json) |
| [Half-open ranges](https://baton.remnantsecurity.com/replay/overlap.html) | 4 + 2 | 503 | 269 | 2.923 s | [JSON](runs/overlap.json) |
| [False values in a cache](https://baton.remnantsecurity.com/replay/cache.html) | 4 + 2 | 540 | 72 | 1.364 s | [JSON](runs/cache.json) |
| [Final character run](https://baton.remnantsecurity.com/replay/runs.html) | 3 + 2 | 530 | 218 | 2.164 s | [JSON](runs/runs.json) |
| [Duration past midnight](https://baton.remnantsecurity.com/replay/clock.html) | 3 + 2 | 498 | 145 | 1.911 s | [JSON](runs/clock.json) |
| **Total** | **27 + 16** | **3,970** | **1,362** | **16.904 s** | [Summary](local-trials.json) |

**Eight first replies passed.** The median local call was **1.984 seconds**, the average was 2.113 seconds and the range was 1.364 to 3.027 seconds. Each call includes the local adapter’s overhead. These timings exclude planning, Git checks, test execution and review. The timeline in each replay is paced for reading. Its UTC timestamps are the original ones.

- **Director** — Codex in the external harness role, reviewing each complete diff.
- **Coder** — Qwen4 35B-A3B with low reasoning effort, on one Ryzen AI Max+ 395 machine with 128 GB of shared memory. Each response came through a private adapter to the same local worker. The context setting was 393,216 tokens. The prompts were much smaller.
- **Scope** — One writable `task.py` and one read-only `check.py` per case. One goal, at most three rounds. The worker returned exact edits. No repeated model calls or discarded answers.
- **Checks** — Git and syntax checks appear in each Baton report. I ran the fixture checks separately on the original and applied code. Each original failed. The first column of check counts covers 27 cases visible to the model. I wrote the [16 additional checks](../../examples/extra_checks.py) after the model replied. They were never in the worker context. They aren’t a pre-registered holdout.
- **Evidence** — The run JSON contains the task, timeline, plan, exact diff, token counts and hashes. It omits the private connection configuration, local paths, raw model replies and unedited files. A hash records the identity of a reply. It cannot authenticate an unpublished response independently.

I used the actual Baton relay, review and application path. The measurements do not cover the public HTTP adapter, commercial cloud APIs, or a cost comparison. The [transport tests](../../tests/test_transport.py) exercise request and response formats with paired sockets and scripted data. Nothing here establishes production reliability or a savings percentage.

## Recheck every patch without models

In a trusted checkout with Python 3.11+ and Git, run

```sh
python3 -IB scripts/evidence.py
python3 -IB scripts/evidence.py --exercise --output /tmp/baton-reviews
```

The first command compares the records with the tasks, patch hashes, timing and token table. The second executes the included code. It recreates the eight inputs in temporary directories, requires the original checks to fail, applies the stored patches, requires both sets of checks to pass and renders an offline review for each case. Replaying a saved patch does not repeat inference.

To collect a **new** result, configure an existing-assistant profile, then use a fresh directory. Run these commands from a clone of Baton with the `baton` command installed.

```sh
repo="$PWD"
sample=$(mktemp -d)
python3 -I examples/trials.py cache "$sample/cache"
cd "$sample/cache"
git init -q
git add task.py check.py
git -c user.name=Example -c user.email=example@example.org commit -qm "Original cache"
python3 -B check.py
```

That last command **should fail**. Then run

```sh
baton run "Keep cached false, zero and empty values. Invoke the factory only when a key is missing and cache its result." \
  --file task.py --context check.py
baton show --json > ../my-run.json
```

Inspect the output. If you trust and accept the code, use the two commands Baton prints to approve and apply. Only then run `python3 -B check.py` and `python3 -IB "$repo/examples/extra_checks.py" cache`. Record a failure if the first reply misses the mark, even if a later correction works.

## What the larger project taught me

The earlier Director workflow is why I built Baton. I froze its game development history before changing the launcher. It had **281 assignments** and **515 recorded local responses**. The cutoff was December 17, 2026 at 18:26 UTC.

| Historical measure | Observed | Target for the separate pilot |
| --- | ---: | ---: |
| First-round approvals among accepted assignments | 90 / 226 (39.8%) | 65% |
| Rejected local responses | 55 / 515 (10.7%) | Under 3% |
| Later-round model time per assignment started | 12,765.98 s / 281 (45.43 s) | 27 s |

The denominator matters. Of 281 starts, 226 were accepted, 33 stopped and 22 were blocked. That makes the first-round rate across **all starts** 32.0%. A rejection is a malformed or unusable response. A requested improvement after review is a different event. The time measure includes the 247 completed later-round calls. It excludes incomplete calls, queueing, builds and review.

The two most common rejection reasons were invalid JSON (26) and ambiguous edits (21). They explain the strict parser and the unique-match check in Baton. Most assignments used static validation. Only two used the game verification profile. These are aggregate observations from the predecessor, with the private project data withheld.

The target column is a goal for a separate 100-assignment live comparison. These eight exercises are outside that cohort. The samples have different task sizes, checks and selection methods. There is no measured improvement claim here.
