"""Exercise the downloadable archive and a fresh pip installation outside the checkout."""

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PYTHON = Path(sys.executable)
ARCHIVE = ROOT / "dist/baton.pyz"


def run(*args, cwd=ROOT, env=None):
    command = [str(a) for a in args]
    result = subprocess.run(command, check=True, text=True, stdout=subprocess.PIPE, cwd=cwd,
                            timeout=240, env=env)
    return result.stdout


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def main():
    run(PYTHON, "-IB", "scripts/package.py")
    first = ARCHIVE.read_bytes()
    run(PYTHON, "-IB", "scripts/package.py")
    check(ARCHIVE.read_bytes() == first, "Package changed between runs.")
    checksum = hashlib.sha256(first).hexdigest()
    check(ARCHIVE.with_suffix(".pyz.sha256").read_text().strip() == checksum + "  baton.pyz",
          "Archive digest mismatch.")
    with tempfile.TemporaryDirectory(prefix="baton install ") as name:
        temp = Path(name).resolve()
        env = {**os.environ, "BATON_HOME": str(temp / "profile"), "PIP_DISABLE_PIP_VERSION_CHECK": "1"}
        pyz = temp / "baton.pyz"
        shutil.copyfile(ARCHIVE, pyz)
        run(PYTHON, "-I", "-m", "venv", temp / "venv", cwd=temp, env=env)
        bin_dir = temp / "venv/bin"
        run(bin_dir / "python", "-I", "-m", "pip", "install", "--no-deps", str(ROOT), cwd=temp, env=env)
        for label, argv in (("archive", [PYTHON, "-I", pyz]), ("installed", [bin_dir / "baton"])):
            def command(*parts):
                return run(*argv, *parts, cwd=temp, env=env)

            print(label, command("--version").strip())
            check("read-only director" in command("agent"), "Missing harness guide.")
            data = json.loads(command("demo", "--json"))
            check(data["demo"] and data["phase"] == "approved", "Demo is incomplete.")
            check("4 checks passed" in data["checks"][-1]["log"], "Example assertions failed.")
            page = command("demo", "--html")
            check("Offline" in page and "%%" not in page and str(temp) not in page, "Unexpected demo HTML.")
            check("OFFLINE DEMO" in command("demo", "--dashboard"), "Missing dashboard.")
            command("example", "sample " + label)
            sample = temp / ("sample " + label)
            check((sample / "progress.py").is_file() and (sample / "check.py").is_file(), "Missing sample.")
            check(run("git", "status", "--porcelain", cwd=sample, env=env) == "", "Dirty example.")
    print(f"Both installations passed. SHA-256 {checksum}")


if __name__ == "__main__":
    main()
