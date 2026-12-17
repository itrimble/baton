"""Build a reproducible pure-Python zip application from only the public package."""

import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"


def build(target: Path) -> str:
    target.parent.mkdir(parents=True, exist_ok=True)
    files = [p for p in (SRC / "baton").rglob("*")
             if p.is_file() and p.suffix in (".py", ".md", ".svg", ".js", ".html", ".css")]
    with ZipFile(target, "w") as archive:
        def add(name, data):
            info = ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)

        add("__main__.py", b"from baton.cli import main\nraise SystemExit(main())\n")
        add("LICENSE", (ROOT / "LICENSE").read_bytes())
        for p in sorted(files):
            if p.resolve() != p or any(part.startswith(".") for part in p.relative_to(SRC).parts):
                raise ValueError(f"Refusing unexpected file {p.name}")
            add(p.relative_to(SRC).as_posix(), p.read_bytes())
    return hashlib.sha256(target.read_bytes()).hexdigest()


if __name__ == "__main__":
    path = ROOT / "dist" / "baton.pyz"
    sha = build(path)
    text = f"{sha}  {path.name}\n"
    path.with_suffix(".pyz.sha256").write_text(text, encoding="ascii")
    print(text, end="")
