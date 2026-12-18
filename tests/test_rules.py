import unittest

import support  # noqa: F401
from baton.rules import Refused, assemble, brief, content, parse, path_name, scope


class RuleTests(unittest.TestCase):
    def test_goals_can_start_with_an_ordinary_verb(self):
        for text in ["Return zero for an empty queue.", "Make this button work.", "Keep the original behavior."]:
            self.assertEqual(brief(text), text)

    def test_director_has_no_code_or_shell_format(self):
        for text in ["git push", "return 0", "def f():", "a = b", "print(1)", "value \x60x\x60", "x => x",
                     "class Example", "import math", "curl example.org", "SELECT a FROM demo", "chmod +x foo"]:
            with self.subTest(text=text), self.assertRaises(Refused):
                brief(text)

    def test_reject_secrets_and_terminal_controls(self):
        for text in ["\x1b[0m", "foo\rbar", "\x00", "Bearer " + "z"*26, "prefix \u202e!",
                     '"password": "' + "a"*18 + '"']:
            with self.assertRaises(Refused):
                content(text)

    def test_reject_not_quite_json(self):
        for text in ['{"a":1,"a":2}', '["a"]', '{"a":NaN}', '{"x":1e2222}', '{"x":"\\ud800"}', "{}{}"]:
            with self.assertRaises(Refused):
                parse(text)

    def test_path_is_exact(self):
        self.assertEqual(path_name("my files/hello world.py"), "my files/hello world.py")
        for name in ["/foo.py", "../file.py", "f/./p.py", "a//x.py", ".git/x.py", "key.pem",
                     "src/Credentials.json", "token.js", "secrets/txt.md", "CLAUDE.md", "x/.a.py",
                     "a/-x.py", ".env", "a\\x.py", "b\n.txt", "abc.py ", "a/.github/test.yml"]:
            with self.subTest(name=name), self.assertRaises(Refused):
                path_name(name)

    def test_deny_path_aliases_and_duplicates(self):
        for args in [([], [], []), (["a.py"], ["A.py"], []), (["a.py"], [], ["a.py/b.py"]),
                     (["a.py"], [f"a{i}.py" for i in range(21)], [])]:
            with self.assertRaises(Refused):
                scope(*args)

    def test_overlapping_is_not_unique(self):
        for old in ["aa", "a", "missing", ""]:
            with self.assertRaises(Refused):
                assemble({"x": "aaa"}, [{"path": "x", "old": old, "new": "z"}])

    def test_exact_and_sequential(self):
        edits = [{"path": "x", "old": "abc", "new": "Ω\na"}, {"path": "x", "old": "Ω\n", "new": "b"}]
        self.assertEqual(assemble({"x": "abc"}, edits), {"x": "ba"})

    def test_no_partial_changes(self):
        original = {"x": "abc"}
        for bad in [{"path": "y", "old": "", "new": "y"}, {"path": "x", "old": "a", "new": "\x00"},
                    {"path": "x", "old": "A", "new": "B", "extra": True}, {"path": [], "old": 2, "new": "y"}]:
            with self.assertRaises(Refused):
                assemble(original, [{"path": "x", "old": "a", "new": "A"}, bad])
            self.assertEqual(original, {"x": "abc"})

    def test_deny_delete_and_noop(self):
        for after in ("", "   ", "ab", "x"*96001):
            with self.assertRaises(Refused):
                assemble({"x": "ab"}, [{"path": "x", "old": "ab", "new": after}])
