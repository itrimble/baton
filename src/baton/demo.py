"""A real, disposable Git repo and Python check, with deterministic model replies."""

import json
from pathlib import Path
import shlex
import sys
from tempfile import TemporaryDirectory

from .models import Model, Profile, Reply
from .relay import PLAN, REVIEW, WRITE, Relay, new
from .repository import git
from .rules import require

TASK = "Show a useful progress percentage even when the total is zero."
START = """def percent(done, total):
    return round(100 * done / total)
"""
TEST = """from progress import percent

assert percent(3, 4) == 75
assert percent(0, 0) == 0
assert percent(1, 3) == 33
assert percent(1, 8) == 12
print('4 checks passed')
"""
CRITERIA = ["Return zero for an empty queue.", "Keep rounding to the nearest integer."]


def seed(path: Path):
    git(path, "init", "-q")
    (path / "progress.py").write_text(START, encoding="utf-8")
    (path / "check.py").write_text(TEST, encoding="utf-8")
    git(path, "add", "progress.py", "check.py")
    git(path, "-c", "user.name=Baton Demo", "-c", "user.email=demo@example.org",
        "-c", "commit.gpgSign=false", "commit", "-qm", "Add the progress example")


def script(model, system, packet):
    if system == PLAN:
        answer = {"goal": "Handle an empty queue without changing rounding.", "acceptance": CRITERIA}
    elif system == WRITE:
        old = "    return round(100 * done / total)"
        answer = {"edits": [{"path": "progress.py", "old": old,
                             "new": "    if total == 0:\n        return 0\n" + old}]}
    elif system == REVIEW:
        require("return 0" in packet["diff"] and all(c["ok"] for c in packet["checks"]),
                "The demo must produce a verified change.")
        answer = {"decision": "accept", "findings": []}
    else:
        raise AssertionError("Unexpected demo step")
    return Reply(json.dumps(answer))


def play(notify=None) -> dict:
    profile = Profile(Model("compatible", "https://director.invalid/v1", "Scripted-director", "DEMO_KEY"),
                      Model("local", "http://127.0.0.1:1234/v1", "Scripted-coder", ""))
    with TemporaryDirectory(prefix="baton-demo-") as temp:
        root = Path(temp).resolve()
        seed(root)
        cmd = shlex.join([sys.executable, "-I", "-c",
                          "import sys,runpy;sys.path.insert(0,'.');runpy.run_path('check.py')"])
        run = new(root, profile, TASK, ["progress.py"], ["check.py"], [], 1, cmd, [])
        run["demo"] = True
        Relay(root, run, notify=notify, check=cmd, complete=script, persist=False, share=True).drive()
        require(run["phase"] == "approved" and (root / "progress.py").read_text() == START,
                "Unexpected demo result.")
        return run
