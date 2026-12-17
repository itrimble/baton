"""Terminal output. Keep long diffs lossless in plain mode and wrap narrow dashboards."""

import json
import os
from pathlib import Path
import shlex
import shutil
import sys
import textwrap
import time

from . import __version__, store
from .rules import CONTROLS

PALETTE = {"director": "38;2;94;213;255", "relay": "38;2;168;184;209",
           "local": "38;2;255;186;69", "operator": "38;2;137;234;189",
           "pass": "38;2;119;223;175", "fail": "38;2;255;138;143", "bright": "1"}
ACTIVE = ("planning", "planned", "writing", "checking", "checked", "reviewing", "revision", "rejected")


def clean(text):
    return CONTROLS.sub("", str(text)).replace("\r", "")


def paint(role, text):
    text = clean(text)
    if not sys.stdout.isatty() or "NO_COLOR" in os.environ or os.environ.get("TERM") == "dumb":
        return text
    return f"\033[{PALETTE[role]}m{text}\033[0m"


def event(run):
    entry = run["events"][-1]
    role = entry["role"]
    print(paint(role, f"  {role.upper():9}"), clean(entry["detail"]), flush=True)


def executable():
    """Make printed commands runnable even when the user only has a zipapp."""
    entry = Path(sys.argv[0])
    if entry.suffix == ".pyz" or entry.name == "try.py":
        return shlex.join(["python3", "-I", str(entry.resolve())])
    return "baton"


def next_action(run, command="baton"):
    if run.get("demo"):
        return f"Demo complete. Temporary checkout discarded. Try {command} init next."
    name = run["id"]
    if run["phase"] in ("approved", "review"):
        action = "apply" if run["phase"] == "approved" else "approve"
        return f"{command} {action} {name} --confirm {run['seal'][:12]}"
    if run["phase"] == "applied":
        return "Review with git diff. New files are untracked."
    return command + " show " + name


def summary(run):
    names = run["profile"]
    d = names["director"]["model"]
    w = names["worker"]["model"]
    return f"{d}  →  {w}"


def diff_lines(diff):
    for row in diff.splitlines():
        role = ("relay" if row.startswith(("diff ", "---", "+++", "@@")) else
                "pass" if row.startswith("+") else "fail" if row.startswith("-") else "bright")
        yield role, row.rstrip("\t")


def show(run, log=True):
    print(paint("bright", f"\n  BATON  /  {'OFFLINE DEMO' if run.get('demo') else run['id']}"),
          paint("operator", "  " + run["phase"].upper()))
    print("  " + clean(summary(run)))
    print("  " + clean(run["task"]))
    if log:
        for entry in run["events"]:
            event({"events": [entry]})
    if run["plan"]:
        print(paint("director", "\n  ACCEPTANCE"))
        for item in run["plan"]["acceptance"]:
            print("  · " + clean(item))
    if run["diff"]:
        print(paint("local", "\n  LOCAL PATCH"))
        for role, row in diff_lines(run["diff"]):
            print("  " + paint(role, row))
    if run["checks"]:
        print(paint("bright", "\n  CHECKS"))
        for check in run["checks"]:
            ok = check["ok"]
            print(" ", paint("pass" if ok else "fail", "PASS" if ok else "FAIL"),
                  clean(check["name"]), clean(check["detail"]))
            if check.get("log"):
                print(textwrap.indent(clean(check["log"]), "       "))
        if not run["check_hash"] or run["check_hash"] == store.digest(""):
            print("  Static checks only. No project tests requested.")
    if run["phase"] != "applied":
        print("\n  Working tree unchanged.")
    print("  " + paint("operator", next_action(run, executable())) + "\n")


def panel(run):
    """One frame of the live monitor, sized to the terminal in use."""
    width, height = shutil.get_terminal_size((100, 35))
    width = max(20, min(width - 2, 150))
    small = width < 78
    split = max(28, int(width * .39))
    right = width - split - 4
    profile = run["profile"]
    label = "OFFLINE DEMO" if run.get("demo") else run["id"]
    heading = f"BATON  {__version__}   /   {label}   /   {run['phase'].upper()}   /   {run['round']} of {run['limit']}"
    lines = [paint("bright", heading[:width]), paint("relay", "─" * width)]
    lines.extend(textwrap.wrap(clean(run["task"]), width)[:2])
    lines.append("")
    handoff = [("director", "DIRECTOR   " + profile["director"]["model"])]
    for entry in run["events"]:
        role = entry["role"]
        handoff.append((role, entry["at"][11:19] + "  " + entry["phase"].upper()))
    local = [("local", "LOCAL   " + profile["worker"]["model"])]
    if run["diff"]:
        local.extend(diff_lines(run["diff"]))
    else:
        local.extend(("bright", name) for name in run["candidate"])
        local.append(("relay", "Waiting for a validated patch…"))
    budget = 5 if small else max(3, height - 12)
    handoff = handoff[:1] + handoff[-(budget - 1):] if len(handoff) > budget else handoff
    if small:
        lines.extend(paint(role, text[:width]) for role, text in handoff + local[:7])
    else:
        for i in range(min(max(len(handoff), len(local)), budget)):
            a, x = handoff[i] if i < len(handoff) else ("relay", "")
            b, y = local[i] if i < len(local) else ("relay", "")
            lines.append(paint(a, x[:split].ljust(split)) + paint("relay", "  │ ") + paint(b, y[:right]))
    lines.append(paint("relay", "─" * width))
    for check in run["checks"][-3:]:
        ok = check["ok"]
        row = f"{'PASS' if ok else 'FAIL'}  {check['name']}   {check['detail']}"
        lines.append(paint("pass" if ok else "fail", row[:width]))
    if run["calls"] and not run.get("demo"):
        calls = run["calls"]
        elapsed = sum(call["ms"] for call in calls) / 1000
        counts = [call[key] for call in calls for key in ("input_tokens", "output_tokens")]
        tokens = f"  ·  {sum(counts):,} tokens" if all(c is not None for c in counts) else ""
        lines.append(paint("relay", f"{len(calls)} calls  ·  {elapsed:.2f} s in models{tokens}"[:width]))
    if run["events"]:
        lines.extend(textwrap.wrap(clean(run["events"][-1]["detail"]), width)[:2])
    if run["phase"] not in ACTIVE:
        lines.extend(textwrap.wrap(next_action(run, executable()), width, break_on_hyphens=False))
    return "\n".join(lines)


def refresh(run):
    print("\033[H\033[2J" + panel(run), flush=True)


def watch(root, name):
    run = store.load(root, name)
    previous = None
    while True:
        frame = panel(run)
        if frame != previous:
            if sys.stdout.isatty():
                print("\033[H\033[2J" + frame, flush=True)
            else:
                event(run)
            previous = frame
        if run["phase"] not in ACTIVE:
            return
        time.sleep(0.35)
        run = store.load(root, run["id"])


def public_view(run):
    # Reports intentionally omit local paths, private URLs, whole files and environment variables.
    public = {k: run[k] for k in ("id", "task", "phase", "round", "limit", "checks", "events", "plan",
                                   "diff", "calls", "history", "base", "created", "write", "context", "create",
                                   "seal", "check_hash", "schema")}
    public["demo"] = bool(run.get("demo"))
    public["models"] = {role: model["model"] for role, model in run["profile"].items()}
    public["next"] = next_action(run)
    return public


def emit(run, args, *, log=True):
    if args.json:
        print(json.dumps(public_view(run), ensure_ascii=False, indent=2))
    elif args.html:
        from .report import render
        print(render(public_view(run)))
    elif args.dashboard:
        print(panel(run))
    else:
        show(run, log=log)
