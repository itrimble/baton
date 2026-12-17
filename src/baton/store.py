"""Private, project-scoped run journals and a user-owned profile outside the codebase."""

from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

from .models import Profile
from .rules import Refused, parse, require


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def home() -> Path:
    raw = os.environ.get("BATON_HOME")
    path = Path(raw).expanduser() if raw else Path.home() / ".baton"
    require(path.is_absolute(), "BATON_HOME needs an absolute path outside the project.")
    return secure(path)


def secure(path: Path) -> Path:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.stat()
    require(not path.is_symlink() and info.st_uid == os.getuid() and info.st_mode & 0o077 == 0,
            "Use a private Baton directory that you own, with mode 700 and no symlink.")
    return path.resolve()


def save(path: Path, record: dict) -> None:
    encoded = json.dumps(record, ensure_ascii=False, indent=2).encode()
    require(len(encoded) <= 8_000_000, "Run log exceeds its storage limit.")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encoded)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def read(path: Path) -> dict:
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 8_000_000,
            "Record missing or unsafe. Run baton init or check the run ID.")
    return parse(path.read_bytes())


def config() -> Profile:
    return Profile.decode(read(home() / "config.json"))


def configure(profile: Profile) -> None:
    save(home() / "config.json", asdict(profile.validate()))


def directory(root: Path) -> Path:
    private = home()
    require(not private.is_relative_to(root), "Keep BATON_HOME outside your repository.")
    return secure(secure(private / "runs") / digest(str(root))[:24])


def path_for(root: Path, name: str) -> Path:
    folder = directory(root)
    if name == "latest":
        found = recent(root)
        require(found, "No Batons here yet. Try baton demo or start a run.")
        name = found[0]
    require(re.fullmatch(r"[a-f0-9]{12}", name), "Use the 12-character run ID.")
    return folder / (name + ".json")


def recent(root: Path) -> list[str]:
    return [p.stem for p in sorted(directory(root).glob("*.json"), key=lambda p: p.stat().st_mtime_ns,
                                   reverse=True) if re.fullmatch("[a-f0-9]{12}", p.stem)]


def load(root: Path, name: str) -> dict:
    path = path_for(root, name)
    record = read(path)
    require(record.get("id") == path.stem and record.get("root") == str(root)
            and record.get("schema") == 1, "Run does not match this project.")
    return record


@contextmanager
def owner(root: Path):
    import fcntl

    with (directory(root) / ".lock").open("a") as lock:
        try:
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("Another Baton operation is working in this repository.") from None
        yield
