from contextlib import chdir, redirect_stdout, redirect_stderr
from io import StringIO
import json
import os
from pathlib import Path
import shlex
import sys
from unittest.mock import patch

from support import EDIT, Project
from baton import cli, demo, models, repository, store, terminal
from baton.rules import Refused


class OnboardingTests(Project):
    def elsewhere(self, folder, *args):
        out, err = StringIO(), StringIO()
        with chdir(folder), redirect_stdout(out), redirect_stderr(err):
            code = cli.main(args)
        return code, out.getvalue(), err.getvalue()

    def test_status_before_entering_a_project(self):
        code, out, err = self.elsewhere(self.folder, "status")
        self.assertEqual((code, err), (0, ""))
        self.assertIn("Outside a Git project", out)
        self.assertIn("worker", out)
        self.assertEqual(self.elsewhere(self.folder, "off")[0], 2)

    def test_repository_mode_from_child_folder(self):
        folder = self.root / "code"
        folder.mkdir()
        self.assertEqual(self.elsewhere(folder, "off")[0], 0)
        self.assertIn("OFF", self.command("status")[1])
        self.assertEqual(self.command("on")[0], 0)
        self.assertIn("/  ON", self.elsewhere(folder, "status")[1])

    def test_example_never_touches_existing_or_nested_repos(self):
        self.assertEqual(self.command("example", "nested")[0], 2)
        self.assertFalse((self.root / "nested").exists())
        self.assertEqual(self.elsewhere(self.folder, "example", ".")[0], 2)
        self.assertEqual(self.elsewhere(self.folder, "example", "missing/folder")[0], 2)
        self.assertFalse((self.folder / "missing").exists())

    def test_sample_command_works_after_changing_directory(self):
        with patch("baton.models.request", side_effect=AssertionError):
            code, out, err = self.elsewhere(self.folder, "example", "Baton sample")
        self.assertEqual((code, err), (0, ""))
        target = self.folder / "Baton sample"
        self.assertEqual(Path(shlex.split(out.splitlines()[1])[1]), target)
        argv = shlex.split(out.splitlines()[2])
        self.assertEqual(argv[0], "baton")
        self.assertNotIn("--share-diff", argv)
        self.assertNotIn("--trust-checks", argv)
        self.assertTrue(repository.head(target))
        reply = {"choices": [{"finish_reason": "stop", "message": {"content": EDIT}}]}
        with patch("baton.models.request", return_value=reply):
            rc, report, _ = self.elsewhere(target, *argv[1:], "--json")
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(report)["phase"], "review")
        self.assertEqual((target / "progress.py").read_text(), demo.START)

    def test_zipapp_path_stays_out_of_portable_record(self):
        with patch.object(sys, "argv", [str(self.folder / "a user's file.pyz")]):
            name = terminal.executable()
            self.assertEqual(shlex.split(name)[2], sys.argv[0])
            run = self.drive(EDIT)
            self.assertIn(name, terminal.next_action(run, name))
            self.assertNotIn(str(self.folder), json.dumps(terminal.public_view(run)))

    def test_dashboard_both_panes_show_recent_activity(self):
        run = self.drive(EDIT)
        latest = run["events"][-1]
        run["events"] = run["events"] * 5 + [latest]
        for cols in (59, 100):
            with patch("baton.terminal.shutil.get_terminal_size", return_value=os.terminal_size((cols, 24))):
                panel = terminal.panel(run)
                self.assertIn("DIRECTOR", panel)
                self.assertIn("LOCAL", panel)
                self.assertIn("REVIEW", panel)
                self.assertIn("19 tokens", panel)
                self.assertIn("approve", panel)

    def test_live_dashboard_refreshes_before_completion(self):
        model = {"choices": [{"finish_reason": "stop", "message": {"content": EDIT}}]}
        output = StringIO()
        output.isatty = lambda: True
        with chdir(self.root), redirect_stdout(output), patch("baton.models.request", return_value=model):
            self.assertEqual(cli.main(["run", demo.TASK, "-f", "progress.py", "--dashboard"]), 0)
        self.assertIn("PLANNING", output.getvalue())
        self.assertIn("WRITING", output.getvalue())
        self.assertIn("REVIEW", output.getvalue())
        self.assertEqual(store.load(self.root, "latest")["phase"], "review")

    def test_reject_likely_credentials_in_the_url_path(self):
        with self.assertRaises(Refused):
            models.endpoint("https://example.org/v1/sk-" + "x" * 30, False)
