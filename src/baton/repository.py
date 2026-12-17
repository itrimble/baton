"""Bind a proposal to one Git commit. No model controls a path, ref, flag or command."""

from collections.abc import Iterator
from contextlib import contextmanager
import difflib
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile

from .rules import Refused, content, require, scope


def git(root: Path, *args: str, data: bytes | None = None, check: bool = True) -> bytes:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0",
               GIT_OPTIONAL_LOCKS="0", GIT_NO_REPLACE_OBJECTS="1", GIT_LITERAL_PATHSPECS="1")
    # check-ignore does not implement the literal pathspec magic. Its input has
    # already passed path_name, which disallows wildcards and magic prefixes.
    if args[0] == "check-ignore":
        env.pop("GIT_LITERAL_PATHSPECS")
    cmd = ["git", "-c", "core.hooksPath=" + os.devnull, "-c", "core.fsmonitor=false",
           "-c", "core.whitespace=cr-at-eol", "-c", "protocol.ext.allow=never",
           "-C", str(root), *args]
    try:
        result = subprocess.run(cmd, input=data, capture_output=True, env=env, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused("Could not run Git. Check your PATH and repository.") from None
    if args[0] == "check-ignore":
        require(result.returncode in (0, 1), "Could not determine whether Git ignores this path.")
    elif check and result.returncode:
        raise Refused(f"Git {args[0]} refused this operation. Check the repository and patch.")
    return result.stdout


def project(start: Path) -> Path | None:
    top = git(start, "rev-parse", "--show-toplevel", check=False).decode().removesuffix("\n")
    return Path(top).resolve() if top else None


def head(root: Path) -> str:
    require(project(root) == root, "Start at the root of a trusted Git repository.")
    commit = git(root, "rev-parse", "--verify", "HEAD^{commit}", check=False).decode().strip()
    require(re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", commit), "Create a first commit before using Baton.")
    require(not git(root, "status", "--porcelain", "--untracked-files=no"),
            "Tracked files have changed. Commit or set aside your work first.")
    return commit


def _regular(path: Path, *, existing: bool) -> None:
    require(path.resolve() == path and not path.is_symlink(), "Refusing a symbolic link or path alias.")
    if existing:
        info = path.stat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= 96_000,
                "Use a regular source file of at most 96 KB without hard links.")
    else:
        require(not path.exists(), "A new file would overwrite an existing path.")


def snapshot(root: Path, run: dict) -> dict[str, str]:
    """Read the exact committed blobs. Ignore unrelated untracked files."""
    require(str(root) == run["root"] and head(root) == run["base"],
            "This run belongs to a different project or commit. Start a new handoff.")
    scope(run["write"], run["context"], run["create"])
    files = {}
    for name in run["write"] + run["context"] + run["create"]:
        target = root / name
        row = git(root, "ls-tree", "-z", run["base"], "--", name)
        if name in run["create"]:
            require(not row, "New files must have distinct, untracked paths.")
            _regular(target, existing=False)
            parent = target.parent
            while parent != root:
                key = parent.relative_to(root).as_posix()
                record = git(root, "ls-tree", run["base"], "--", key)
                require(not record or record.startswith(b"040000 tree "), "Unsafe new directory.")
                require(not parent.exists() or parent.is_dir(), "A file blocks this directory.")
                parent = parent.parent
            require(not git(root, "check-ignore", "--no-index", "--", name),
                    "Cannot create an ignored file.")
            files[name] = ""
            continue
        require(row.startswith((b"100644 blob ", b"100755 blob ")) and row.endswith(b"\t" + name.encode() + b"\0"),
                f"{name} must be a tracked regular file. Use --new for a new file.")
        _regular(target, existing=True)
        data = target.read_bytes()
        require(git(root, "hash-object", "--stdin", data=data).strip() == row.split(b"\t", 1)[0].split()[2],
                "File bytes differ from the commit. Check line endings, filters or pending edits.")
        files[name] = content(data.decode("utf-8"))
    require(sum(len(v.encode()) for v in files.values()) <= 196_000, "Reduce the context to 196 KB or less.")
    return files


def patch(original: dict[str, str], candidate: dict[str, str], create: list[str]) -> str:
    """Produce a reproducible Git patch, retaining exact CRLF and final-newline semantics."""
    changes = []
    for path, new in candidate.items():
        old = original[path]
        if old == new:
            continue
        require(new.strip(), "File deletion is outside this workflow.")
        is_new = path in create
        changes.append(f"diff --git a/{path} b/{path}\n")
        if is_new:
            changes.append("new file mode 100644\n")
        for line in difflib.unified_diff(
            old.splitlines(keepends=True), new.splitlines(keepends=True),
            fromfile="/dev/null" if is_new else "a/" + path + "\t", tofile="b/" + path + "\t",
        ):
            changes.append(line)
            if not line.endswith("\n"):
                changes.append("\n\\ No newline at end of file\n")
    return content("".join(changes), 224_000)


def validate(root: Path, run: dict, *, apply: bool = False) -> str:
    """Always rebuild from the authorized file map, never apply a stored patch string."""
    files = snapshot(root, run)
    proposal = run["candidate"]
    require(list(proposal) == run["write"] + run["create"], "Candidate paths do not match the scope.")
    for text in proposal.values():
        content(text)
    diff = patch(files, proposal, run["create"])
    require(diff, "There are no changes to review.")
    args = ["apply", "--whitespace=error-all", "--"]
    git(root, "apply", "--check", "--whitespace=error-all", "--", data=diff.encode())
    if apply:
        git(root, *args, data=diff.encode())
    return diff


@contextmanager
def checkout(root: Path, run: dict) -> Iterator[Path]:
    """Materialize regular tracked blobs for an explicitly authorized test, without .git or filters."""
    listing = git(root, "ls-tree", "-rlz", run["base"]).split(b"\0")[:-1]
    require(len(listing) <= 25_000, "Test snapshot exceeds 25,000 files. Run checks separately.")
    blobs = []
    total = 0
    for row in listing:
        header, name = row.split(b"\t", 1)
        mode, kind, oid, size = header.split()
        path = Path(os.fsdecode(name))
        require(mode in (b"100644", b"100755") and kind == b"blob"
                and not path.is_absolute() and not any(p.casefold() in (".git", "..") for p in path.parts),
                "Test checkout requires regular files only. Run checks separately for links or submodules.")
        total += int(size)
        require(total <= 256 * 1024 * 1024, "Test snapshot exceeds 256 MiB. Run checks separately.")
        blobs.append((path, mode, oid, int(size)))
    with tempfile.TemporaryDirectory(prefix="baton-check-") as folder:
        out = Path(folder).resolve()
        # Bound the batch size without a subprocess per file.
        for i in range(0, len(blobs), 512):
            batch = blobs[i:i+512]
            raw = git(root, "cat-file", "--batch", data=b"".join(b[2] + b"\n" for b in batch))
            cursor = 0
            for path, mode, oid, size in batch:
                header = oid + b" blob " + str(size).encode() + b"\n"
                require(raw.startswith(header, cursor), "Test snapshot does not match the commit.")
                cursor += len(header)
                dest = out / path
                dest.parent.mkdir(parents=True, exist_ok=True)
                with dest.open("xb") as stream:
                    stream.write(raw[cursor:cursor+size])
                if mode == b"100755":
                    dest.chmod(0o700)
                cursor += size + 1
        for name, text in run["candidate"].items():
            if not text and name in run["create"]:
                continue
            dest = out / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(text.encode())
        yield out
