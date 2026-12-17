"""Boundaries inherited from the Director prototype. Treat every model reply as data."""

import json
import re
from pathlib import PurePosixPath
from typing import Any


class Refused(ValueError):
    """An expected user, transport or contract error. Safe to show at the terminal."""


def require(condition: object, message: str) -> None:
    if not condition:
        raise Refused(message)


def _object(pairs):
    result = dict(pairs)
    require(len(pairs) == len(result), "Duplicate JSON fields.")
    return result


def _constant(_):
    raise Refused("Non-finite JSON number.")


def parse(raw: str | bytes) -> dict:
    try:
        value = json.loads(raw, object_pairs_hook=_object, parse_constant=_constant)
        require(isinstance(value, dict), "Expected one JSON object.")
        json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        return value
    except (ValueError, RecursionError, OverflowError):
        raise Refused("Expected one valid JSON object without duplicate keys.") from None


def shape(obj: object, keys: set[str]) -> None:
    require(isinstance(obj, dict) and set(obj) == keys, "Expected only " + ", ".join(sorted(keys)) + ".")


# These checks reduce accidental exposure. They cannot identify every secret or every language.
PRIVATE = re.compile(
    r"(?i)(?:-----BEGIN [\w ]*PRIVATE KEY|(?:^|[\s\"'])(?:authorization|password|api[_-]?key|"
    r"access[_-]?token|secret)[\"']?\s*[:=]\s*['\"]?[^\s\"']{8,}|\bbearer\s+[a-z\d._-]{12,}|"
    r"gh[pousr]_[a-z0-9]{22,}|github_pat_|sk-[a-z\d_-]{24,}|AKIA[A-Z0-9]{16})"
)
CONTROLS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]|\r(?!\n)")
CODE = re.compile(
    r"(?m)(?:^\s*(?:[+@-]{2,}|diff --git|[>$#]\s|(?:class|def|func|import|function|export|"
    r"const|let|var|return(?=\s+(?:[-+0-9'\x22\[]|\w+\s*$))|from .+ import|(?i:SELECT .+ FROM|INSERT INTO|UPDATE .+ SET))\s|"
    r"(?:bash|sh|zsh|curl|git|chmod|python3?|npm|pip|sudo|rm|make(?=\s+[-\w.]+\s*$)|node|wget|eval|exec)\s)"
    r"|\x60|~~~|\$\(|&&|\|\||[{};]|[a-zA-Z]\w*\s*=\s*\S|=>|->|\w+\([^)\n]*\))"
)


def content(value: Any, limit: int = 96_000) -> str:
    require(isinstance(value, str) and len(value.encode()) <= limit, "Expected a small UTF-8 text file.")
    require(not CONTROLS.search(value) and not PRIVATE.search(value),
            "Refusing possible secrets, binary data or unsafe control characters.")
    return value


def brief(value: Any, limit: int = 3200) -> str:
    value = content(value, limit).strip()
    require(value and not CODE.search(value),
            "Describe behavior in plain language. Omit code, shell commands and code fences.")
    return value


def points(value: Any, minimum: int = 1) -> list[str]:
    require(isinstance(value, list) and minimum <= len(value) <= 8, "Expected up to eight review points.")
    return [brief(point, 800) for point in value]


DENIED = {"agents.md", "claude.md", "opencode.json", "auth.json", "credentials.json", "id_rsa",
          "id_ed25519", "node_modules", "vendor", "secrets", "secret", "package-lock.json",
          "pnpm-lock.yaml", "yarn.lock", "requirements.lock", "uv.lock", "baton.json"}
TYPES = set(("gd py sh swift c cc cpp h hpp rs go m mm ts tsx js jsx css html java kt rb cs gdshader "
             "tscn tres frag json toml yaml yml txt md lua mjs cjs sql vue svelte php dart ex exs "
             "r scala xml scss glsl zig hs fs jl rkt").split())


def path_name(name: Any) -> str:
    require(isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_+@./ -]{0,214}", name),
            "Use an exact, repository-relative source path.")
    path = PurePosixPath(name)
    require(str(path) == name and path.suffix.lower()[1:] in TYPES and not any(
        p.startswith((".", "-")) or p.strip(" .") != p or p.lower() in DENIED
        or re.search(r"(?i)(?:^|[_\-.])(credentials?|tokens?|secrets?|private[_-]?key)(?:$|[_\-.])", p)
        for p in path.parts), "Hidden, reserved or unsupported source path.")
    return name


def scope(write: list[str], context: list[str], create: list[str]) -> None:
    require(1 <= len(write) + len(create) <= 10 and len(context) <= 20,
            "Choose 1–10 writable files and up to 20 read-only files.")
    names = [path_name(n).casefold() for n in write + create + context]
    require(len(set(names)) == len(names), "Do not repeat a path or give it two roles.")
    for name in names:
        require(not any(other.startswith(name + "/") for other in names),
                "One file cannot be another file's directory.")


def locate(data: str, needle: str) -> int:
    """Count overlapping matches as ambiguous too, inherited from the original launcher."""
    first = data.find(needle)
    if first < 0 or not needle or data.find(needle, first + 1) >= 0:
        return -1
    return first


def assemble(inputs: dict[str, str], edits: Any) -> dict[str, str]:
    """The only model-output path to source. Validate the whole proposal in memory."""
    require(isinstance(edits, list) and 1 <= len(edits) <= 60, "Expected 1 to 60 local edits.")
    out = dict(inputs)
    for index, edit in enumerate(edits, 1):
        shape(edit, {"path", "old", "new"})
        name, before, after = edit["path"], edit["old"], edit["new"]
        require(isinstance(name, str) and name in inputs, "Local edit outside the write scope.")
        content(before)
        content(after)
        require(before != after, "No-op edit.")
        if not before:
            require(not out[name] and not inputs[name], "Empty anchor on an existing nonempty file.")
            out[name] = after
        else:
            at = locate(out[name], before)
            require(at >= 0, f"Edit {index} in {name} needs an exact, unique anchor. Include adjacent text.")
            out[name] = out[name][:at] + after + out[name][at + len(before):]
        content(out[name])
    require(out != inputs and all(v.strip() for k, v in out.items() if v != inputs[k]),
            "Empty files and unchanged proposals are refused.")
    return out
