"""Operator-selected, bounded validation. A temporary directory is not a sandbox."""

import ast
import json
import os
from pathlib import Path
import selectors
import shlex
import signal
import subprocess
import time
import tomllib

from . import repository
from .rules import CONTROLS, PRIVATE, Refused, require


def syntax(run: dict) -> list[dict]:
    results = []
    parsers = {".py": ast.parse, ".toml": tomllib.loads, ".json": json.loads}
    for name, text in run["candidate"].items():
        parse = parsers.get(Path(name).suffix.lower())
        if not parse or (not text and name in run["create"]):
            continue
        passed, detail = True, "Syntax valid"
        try:
            parse(text)
        except (ValueError, SyntaxError, RecursionError, OverflowError) as exc:
            passed = False
            line = getattr(exc, "lineno", None)
            detail = type(exc).__name__ + (f" on line {line}" if line else "")
        results.append({"name": name, "ok": passed, "detail": detail})
    return results


def command(text: str) -> list[str]:
    require(isinstance(text, str) and len(text) < 1024 and not CONTROLS.search(text)
            and not PRIVATE.search(text), "Invalid check. Do not put credentials in commands.")
    try:
        argv = shlex.split(text)
    except ValueError:
        raise Refused("Quote each check as a single executable and its arguments.") from None
    require(argv and not any(arg in (";", "&&", "||", "|", ">", "<", "&") for arg in argv),
            "Use one executable and arguments. Shell operators are unavailable.")
    return argv


def execute(folder: Path, argv: list[str], timeout: float = 60) -> dict:
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "LANG", "LC_ALL", "SYSTEMROOT")}
    env.update(HOME=str(folder), TMPDIR=str(folder), PYTHONDONTWRITEBYTECODE="1",
               NO_COLOR="1", CI="1", GIT_CEILING_DIRECTORIES=str(folder))
    started = time.monotonic()
    try:
        proc = subprocess.Popen(argv, cwd=folder, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, start_new_session=True)
    except OSError:
        raise Refused("Cannot start your check. Verify the executable and PATH.") from None
    output = bytearray()
    problem = ""
    with proc, selectors.DefaultSelector() as selector:
        selector.register(proc.stdout, selectors.EVENT_READ)
        try:
            while selector.get_map():
                remaining = started + timeout - time.monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    problem = "Check timed out"
                    break
                chunk = os.read(proc.stdout.fileno(), 16_384)
                if not chunk:
                    break
                output.extend(chunk)
                if len(output) > 1_000_000:
                    problem = "Check exceeded the output limit"
                    break
            if not problem:
                proc.wait(timeout=max(0.01, started + timeout - time.monotonic()))
        except subprocess.TimeoutExpired:
            problem = "Check timed out"
        finally:
            if proc.returncode is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait()
    log = CONTROLS.sub("", output.decode("utf-8", errors="replace"))
    detail = "[possible secret in output, withheld]" if PRIVATE.search(log) else log.strip()[-2400:]
    return {"name": "Operator check", "ok": proc.returncode == 0 and not problem,
            "detail": problem or f"Exit {proc.returncode}", "log": detail,
            "ms": int(1000 * (time.monotonic() - started))}


def verify(root: Path, run: dict, check: str | None) -> list[dict]:
    results = [{"name": "Git", "ok": True, "detail": "Patch applies cleanly"}, *syntax(run)]
    if check and all(r["ok"] for r in results):
        with repository.checkout(root, run) as folder:
            results.append(execute(folder, command(check)))
    return results
