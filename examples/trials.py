"""A small behavioral corpus for reproducing local handoffs. All prompts and checks are public."""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Case:
    slug: str
    task: str
    source: str
    assertions: str

    def install(self, folder: Path) -> None:
        (folder / "task.py").write_text(self.source + "\n", encoding="utf-8")
        checks = self.assertions.splitlines()
        program = "import task\n\n" + self.assertions + f'\nprint("{len(checks)} checks passed")\n'
        (folder / "check.py").write_text(program, encoding="utf-8")


CASES = [
    Case("empty", "Return zero percent when the queue is empty. Keep rounding to the nearest integer.",
         "def percent(done, total):\n    return round(100 * done / total)",
         "assert task.percent(0, 0) == 0\nassert task.percent(3, 4) == 75\n"
         "assert task.percent(1, 3) == 33\nassert task.percent(1, 8) == 12"),
    Case("pages", "Count a partial last page, keep an empty list at zero pages and reject nonpositive page sizes with ValueError.",
         "def pages(count, size):\n    return count // size",
         "assert task.pages(10, 3) == 4\nassert task.pages(9, 3) == 3\nassert task.pages(0, 7) == 0"),
    Case("tags", "Deduplicate tags without changing first appearance order. Keep case significant. Always return a new list.",
         "def tags(items):\n    return sorted(set(items))",
         'assert task.tags(["b", "A", "b", "a"]) == ["b", "A", "a"]\n'
         'assert task.tags([]) == []\nassert task.tags(("z", "z", "y")) == ["z", "y"]'),
    Case("prefix", "Remove the exact prefix once only when it appears at the beginning. Empty prefixes leave the value intact.",
         "def unprefix(value, prefix):\n    return value.lstrip(prefix)",
         'assert task.unprefix("test_test_x", "test_") == "test_x"\nassert task.unprefix("tester", "test_") == "tester"\n'
         'assert task.unprefix("abc", "") == "abc"'),
    Case("overlap", "Treat the two intervals as half open. Touching or empty intervals never overlap. Keep symmetry.",
         "def overlaps(a, b, c, d):\n    return a <= d and c <= b",
         "assert not task.overlaps(0, 2, 2, 5)\nassert not task.overlaps(2, 2, 1, 3)\n"
         "assert task.overlaps(1, 4, 2, 3)\nassert task.overlaps(2, 3, 1, 4)"),
    Case("cache", "Keep cached false, zero and empty values. Invoke the factory only when a key is missing and cache its result.",
         "def resolve(cache, key, factory):\n    if not cache.get(key):\n        cache[key] = factory()\n    return cache[key]",
         'assert task.resolve({"a": 0}, "a", lambda: 3) == 0\nassert task.resolve({"a": False}, "a", lambda: 3) is False\n'
         'assert task.resolve({"a": ""}, "a", lambda: 3) == ""\nassert task.resolve({}, "a", lambda: 3) == 3'),
    Case("runs", "Group consecutive identical characters, including the final run. Keep the tuple format and return an empty list for empty text.",
         "def groups(text):\n    out = []\n    for c in text:\n        out.append((c, 1))\n    return out",
         'assert task.groups("aaabbaa") == [("a", 3), ("b", 2), ("a", 2)]\nassert task.groups("") == []\n'
         'assert task.groups("ééü") == [("é", 2), ("ü", 1)]'),
    Case("clock", "Display a duration as hours, minutes and seconds. Pad each field to at least two digits. Keep hours beyond one day.",
         'def clock(seconds):\n    return str(seconds)',
         'assert task.clock(0) == "00:00:00"\nassert task.clock(86399) == "23:59:59"\n'
         'assert task.clock(360001) == "100:00:01"'),
]


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser()
    cli.add_argument("case", choices=[c.slug for c in CASES])
    cli.add_argument("directory", type=Path)
    arg = cli.parse_args()
    case = next(c for c in CASES if c.slug == arg.case)
    arg.directory.mkdir(parents=True, exist_ok=False)
    case.install(arg.directory)
    print(case.task)
