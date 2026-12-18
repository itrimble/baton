# Prompts that give a local coder enough to work with

A good handoff names the behavior, a boundary case, and what must stay the same. Save the file list for the scope flags. I keep the existing tests read-only when I want a regression fixed.

The commands below assume the existing-assistant profile, a clean Git root and a local model already running. For a cloud API director, review the [sharing rules](../SECURITY.md) before adding `--share-diff`.

## 1. A bug in one function

Run this in the project created by `baton example baton-sample`.

```sh
baton run "Handle a queue with no items. Preserve rounding for ordinary percentages." \
  --file progress.py --context check.py \
  --expect "Return zero when the total is zero." \
  --expect "One completed item out of three rounds to 33 percent."
```

If the patch misses a case, send a specific finding. Use your real run ID.

```sh
baton revise RUN_ID "The result for an empty queue is still undefined. It should be zero even with one completed item. Preserve the normal rounding rule."
```

## 2. An exact prefix

The [prefix example](https://baton.remnantsecurity.com/replay/prefix.html) originally used a character set where the user wanted a string. Generate the case as shown in the [trial instructions](results/README.md#recheck-every-patch-without-models), replacing `cache` with `prefix`.

```sh
baton run "Remove a matching prefix once at the start. Leave other text alone." \
  -f task.py -c check.py \
  --expect "An empty prefix returns the original text." \
  --expect "When a prefix repeats, keep the second copy."
```

[![Exact prefix patch in Baton](../site/public/media/prefix-a.webp)](https://baton.remnantsecurity.com/replay/prefix.html)

*The local coder replaced character stripping with an exact match at the start of the string. Captured December 17, 2026.*

## 3. Add tests without changing implementation

Run from a new practice repository. An explicit `--new` gives permission to create just that file.

```sh
baton run "Write a small unittest suite for the percentage function. Include a regression case for a zero total. The intended result is zero." \
  --new test_progress.py --context progress.py --context check.py \
  --expect "Cover ordinary rounding and the empty queue." \
  --expect "Use only Python standard library tests."
```

You may want a red test first. Review the new file, apply if appropriate and run it separately. A failing operator check in the review loop correctly blocks approval.

## 4. Pin a test you trust

When you have read the code and are comfortable executing generated changes, the example can run its own checks before review.

```sh
baton run "Keep existing percentage rounding and return zero for any empty queue." \
  --file progress.py --context check.py \
  --check "python3 -B check.py" --trust-checks --rounds 2
```

The command is yours. It runs in a disposable working copy, with your permissions. Repeat those same check flags if you ask for a revision.

[![Baton showing the Git, syntax and operator checks](../site/public/media/demo-b.webp)](https://baton.remnantsecurity.com/#install)

*The offline demo used scripted model replies and ran four real assertions. Captured December 17, 2026.*

## 5. More situations worth trying

Use these with your own paths. Keep the scope small enough that a reviewer can read the whole diff.

| Task | Prompt | Constraint |
| --- | --- | --- |
| Booking conflict | “Two reservations that touch at an endpoint do not overlap. Empty intervals never conflict. Keep the result symmetric.” | One scheduler file, booking tests read-only |
| UI state | “After dismissing the settings sheet, return keyboard focus to the original button. Keep the current shortcut.” | One view, navigation test read-only |
| Game input | “When a controller disconnects, stop held movement. Reconnecting alone must do nothing. Preserve the repeat speed.” | Input state and its regression test |
| Migration | “Preserve valid saved preferences when a single optional field is malformed. Use the default only for that field.” | One decoder, fixture names in context |
| CLI behavior | “Treat a missing optional file as empty. Keep permission failures visible and return an error.” | Reader and one new regression test |

## A review prompt for the director

> Read the full diff. Trace the empty input, the ordinary case and the largest meaningful value. Tell me which checks actually ran. If a requirement is unmet, identify the location, observed behavior, expected behavior and one thing the fix must preserve. Send that finding in words to the same local coder. Don’t write a replacement or apply changes.

For automation, request `--json` and use the [machine-readable contract](harnesses.md). Keep the run ID and check configuration across rounds. A refusal is a reason to inspect the setup.
