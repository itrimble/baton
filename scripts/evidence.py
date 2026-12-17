"""Verify the published receipts and optionally re-run their patches or build the site replays.

--exercise executes the included example code. Use a trusted checkout, just like the test suite.
"""

import argparse
import hashlib
import json
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "docs/results"
sys.path[:0] = [str(ROOT / "src"), str(ROOT / "examples")]

from baton.report import render
from trials import CASES


def check(condition, message):
    if not condition:
        raise SystemExit(f"Evidence check failed for {message}")


def exercise(case, record):
    with tempfile.TemporaryDirectory(prefix="baton-case-") as path:
        folder = Path(path)
        case.install(folder)
        # Avoid importing a pre-patch .pyc when two versions happen to have the same size.
        run = [sys.executable, "-IB", "-c", "import sys,runpy;sys.path.insert(0,'.');runpy.run_path('check.py')"]
        before = subprocess.run(run, cwd=path, capture_output=True, timeout=10)
        check(before.returncode != 0 and b"task." in before.stderr, f"{case.slug} before")
        subprocess.run(["git", "init", "-q"], cwd=path, check=True)
        subprocess.run(["git", "apply", "--include=task.py", "-"], cwd=path,
                       input=record["diff"].encode(), check=True)
        completed = subprocess.run(run, cwd=path, capture_output=True, timeout=10)
        check(completed.returncode == 0, f"{case.slug} after")
        subprocess.run([sys.executable, "-IB", str(ROOT / "examples/extra_checks.py"), case.slug],
                       cwd=path, check=True, timeout=10, capture_output=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--exercise", action="store_true", help="execute example code before and after patching")
    parser.add_argument("--output", type=Path, help="write standalone reports here")
    args = parser.parse_args()
    rows = json.loads((DATA / "local-trials.json").read_text(encoding="utf-8"))["results"]
    check([row["case"] for row in rows] == [c.slug for c in CASES], "trial order")
    for row, case in zip(rows, CASES, strict=True):
        record = json.loads((DATA / "runs" / (case.slug + ".json")).read_text(encoding="utf-8"))
        check(record["task"] == case.task and not record["demo"], f"{case.slug} task")
        check(record["round"] == len(record["calls"]) == 1 and record["phase"] == "applied", case.slug)
        call = record["calls"][0]
        patch_sha = hashlib.sha256(record["diff"].encode()).hexdigest()
        check(patch_sha == row["patch_sha256"] == record["history"][0]["patch_sha256"], f"{case.slug} patch")
        check(call["response_sha256"] == row["reply_sha256"], f"{case.slug} reply digest")
        check(call["ms"] == row["local_call_ms"] and call["step"] == "write", f"{case.slug} call")
        check(all(call[k] == row[k] for k in ("input_tokens", "output_tokens")), f"{case.slug} tokens")
        check(len(case.assertions.splitlines()) == row["visible_checks"], f"{case.slug} checks")
        check(row["first_reply"] and row["before"] == "fail" and row["after"] == "pass", case.slug)
        if args.exercise:
            exercise(case, record)
        if args.output:
            args.output.mkdir(parents=True, exist_ok=True)
            (args.output / (case.slug + ".html")).write_text(render(record), encoding="utf-8")
        print(f"{case.slug:9} {call['ms']:5} ms   {patch_sha[:12]}")
    print(f"{len(rows)} receipts. Median local call {statistics.median(r['local_call_ms'] for r in rows)} ms.")
    if args.exercise:
        print("All examples failed before the patch and passed both sets of checks afterward.")


if __name__ == "__main__":
    main()
