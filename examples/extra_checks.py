"""Additional post-review checks. Leave this file out of model context."""

import importlib.util
from pathlib import Path
import sys


def run(case, task):
    if case == "empty":
        assert task.percent(5, 0) == 0
        assert task.percent(7, 2) == 350
    elif case == "pages":
        for size in (0, -1):
            try:
                task.pages(22, size)
            except ValueError:
                continue
            raise AssertionError("size must be positive")
    elif case == "tags":
        values = ["z", "x", "z"]
        result = task.tags(values)
        assert result == ["z", "x"] and result is not values
        assert values == ["z", "x", "z"]
    elif case == "prefix":
        assert task.unprefix("optopt", "opt") == "opt"
        assert task.unprefix("/usr/bin", "bin") == "/usr/bin"
    elif case == "overlap":
        assert not task.overlaps(3, 8, 2, 3)
        assert not task.overlaps(1, 5, 4, 4)
    elif case == "cache":
        history = []
        storage = {}
        for _ in range(3):
            task.resolve(storage, "hit", lambda: history.append(1))
        assert history == [1]
        assert storage == {"hit": None}
    elif case == "runs":
        assert task.groups("!") == [("!", 1)]
        assert task.groups("  b    ") == [(" ", 2), ("b", 1), (" ", 4)]
    elif case == "clock":
        assert task.clock(86400) == "24:00:00"
        assert task.clock(3600) == "01:00:00"
    else:
        raise ValueError("Unknown trial")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable Python assertions.")
    spec = importlib.util.spec_from_file_location("task", Path("task.py").resolve(strict=True))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    run(sys.argv[1], module)
    print("2 extra checks passed")
