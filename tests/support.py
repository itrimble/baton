"""No network, external credentials or user Git identity in fixtures."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from baton import cli, demo, models, relay, store
from baton.repository import git

HARNESS = models.Model("harness", "", "external", "")
CLOUD = models.Model("openai", "https://api.openai.com/v1", "director", "BATON_TEST_KEY")
LOCAL = models.Model("local", "http://127.0.0.1:8080/v1", "worker", "")
PLAN = {"goal": demo.TASK, "acceptance": demo.CRITERIA}
EDIT = demo.script(None, relay.WRITE, {}).text
ACCEPT = {"decision": "accept", "findings": []}


def answers(*items):
    queue = iter(items)

    def call(model, system, packet):
        value = next(queue)
        if isinstance(value, Exception):
            raise value
        return models.Reply(value if isinstance(value, str) else json.dumps(value), 12, 7)
    return call


class Project(unittest.TestCase):
    def setUp(self):
        temp = self.enterContext(tempfile.TemporaryDirectory())
        self.folder = Path(temp).resolve()
        self.root = self.folder / "sample project"
        self.root.mkdir()
        self.enterContext(patch.dict(os.environ, {"BATON_HOME": str(self.folder / "state")}))
        self.profile = models.Profile(HARNESS, LOCAL)
        store.configure(self.profile)
        demo.seed(self.root)
        self.run_data = self.fresh()

    def fresh(self, *, auto=False, check=None, limit=3, create=None):
        return relay.new(self.root, models.Profile(CLOUD if auto else HARNESS, LOCAL),
                         demo.TASK, ["progress.py"], ["check.py"], create or [], limit, check, [])

    def drive(self, *steps, run=None, **kwargs):
        r = run or self.run_data
        relay.Relay(self.root, r, complete=answers(*steps), **kwargs).drive()
        return r

    def decision(self, action, run=None, seal=None):
        r = run or self.run_data
        return relay.transition(self.root, r["id"], action, seal or r["seal"][:12])

    def commit(self):
        git(self.root, "add", ".")
        git(self.root, "-c", "user.name=Demo", "-c", "user.email=test@example.org",
            "-c", "commit.gpgSign=false", "commit", "-qm", "Additional inputs")

    def command(self, *args):
        stdout, stderr = StringIO(), StringIO()
        prev = Path.cwd()
        try:
            os.chdir(self.root)
            with redirect_stdout(stdout), redirect_stderr(stderr):
                code = cli.main(args)
        finally:
            os.chdir(prev)
        return code, stdout.getvalue(), stderr.getvalue()
