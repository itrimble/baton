import json
import os
import sys
from unittest.mock import patch

from support import EDIT, Project
from baton import checks, demo, models, report, store, terminal
from baton.rules import Refused


class CLITests(Project):
    def test_offline_demo_executes_real_assertions(self):
        with patch("baton.models.request", side_effect=AssertionError("network")):
            code, out, err = self.command("demo", "--json")
        self.assertEqual((code, err), (0, ""))
        record = json.loads(out)
        self.assertTrue(record["demo"])
        self.assertEqual(record["phase"], "approved")
        self.assertIn("4 checks passed", record["checks"][-1]["log"])
        self.assertEqual(store.recent(self.root), [])

    def test_interactive_init_asks_for_director_then_local(self):
        values = iter(["y", "1", "codex", "2", "", "", "2"])
        prompts = []

        def ask(prompt):
            prompts.append(prompt)
            return next(values)

        with patch("builtins.input", side_effect=ask), patch("baton.models.discover", return_value=["a", "b"]):
            code, out, err = self.command("init")
        self.assertEqual((code, err), (0, ""))
        profile = store.config()
        self.assertEqual(profile.director.model, "codex")
        self.assertEqual(profile.worker.model, "b")
        self.assertEqual(profile.worker.url, models.LOCAL["lmstudio"])
        self.assertLess(out.index("Who will plan"), out.index("local coder"))
        self.assertIn("Assistant name", prompts[2])

    def test_no_key_saved_in_profile(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "local-canary"}):
            code, out, err = self.command("init", "--provider", "openai", "--cloud-model", "example",
                                          "--local-model", "coding", "--replace")
        self.assertEqual(code, 0)
        data = (store.home() / "config.json").read_text()
        self.assertIn("OPENAI_API_KEY", data)
        self.assertNotIn("local-canary", out + err + data)

    def test_replace_is_explicit(self):
        code, _, _ = self.command("init", "--provider", "harness", "--local-model", "changed")
        self.assertEqual(code, 2)
        self.assertEqual(store.config(), self.profile)

    def test_doctor_no_inference(self):
        with patch("baton.models.discover", return_value=["worker"]):
            self.assertEqual(self.command("doctor")[0], 0)
        with patch("baton.models.discover", return_value=[]):
            self.assertEqual(self.command("doctor")[0], 1)

    def test_mode_persists_for_one_project(self):
        self.assertEqual(self.command("off")[0], 0)
        self.assertIn("OFF", self.command("status")[1])
        self.assertEqual(self.command("run", "Adjust the progress.", "-f", "progress.py")[0], 2)
        self.assertEqual(self.command("on")[0], 0)
        self.assertIn("ON", self.command("status")[1])
        self.assertEqual(store.recent(self.root), [])

    def test_cli_from_request_to_application(self):
        reply = {"choices": [{"finish_reason": "stop", "message": {"content": EDIT}}]}
        with patch("baton.models.request", return_value=reply) as request:
            code, out, err = self.command("run", demo.TASK, "-f", "progress.py", "-c", "check.py", "--json")
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(request.call_count, 1)
        r = json.loads(out)
        self.assertEqual(r["phase"], "review")
        self.assertIn(r["id"], self.command("list")[1])
        self.assertIn("return 0", self.command("show", r["id"])[1])
        self.assertIn("Local", self.command("show", "--html")[1])
        self.assertIn("BATON", self.command("show", "--dashboard")[1])
        self.assertEqual(self.command("approve", r["id"], "--confirm", r["seal"][:12])[0], 0)
        self.assertEqual(self.command("apply", r["id"], "--confirm", r["seal"][:12])[0], 0)
        self.assertIn("return 0", (self.root / "progress.py").read_text())

    def test_explicit_checks_only(self):
        for extra in [("--trust-checks",), ("--check", "false")]:
            code, _, err = self.command("run", demo.TASK, "-f", "progress.py", *extra)
            self.assertEqual(code, 2)
            self.assertIn("--trust-checks", err)

    def test_execution_does_not_inherit_credentials(self):
        with patch.dict(os.environ, {"CLOUD_CREDENTIAL": "private"}):
            result = checks.execute(self.root, [sys.executable, "-c",
                                                "import os; print(os.environ.get('CLOUD_CREDENTIAL','clean'))"])
        self.assertEqual(result["log"], "clean")

    def test_test_timeout_output_limits_and_redaction(self):
        result = checks.execute(self.root, [sys.executable, "-c", "import time; time.sleep(2)"], timeout=0.1)
        self.assertFalse(result["ok"])
        self.assertIn("timed out", result["detail"])
        result = checks.execute(self.root, [sys.executable, "-c", "print('x' * 1100000)"])
        self.assertFalse(result["ok"])
        result = checks.execute(self.root, [sys.executable, "-c", "print('Bearer ' + 'x' * 22)"])
        self.assertIn("withheld", result["log"])

    def test_no_shell_or_compound_commands(self):
        for cmd in ["", "one | other", "bad && other", '"unclosed']:
            with self.assertRaises(Refused):
                checks.command(cmd)

    def test_report_is_offline_and_script_safe(self):
        data = terminal.public_view(demo.play())
        data["task"] = "</script><script>alert(1)</script>"
        html = report.render(data)
        self.assertNotIn(data["task"], html)
        self.assertIn("\\u003c/script", html)
        self.assertNotIn("%%", html)
        self.assertIn("default-src 'none'", html)
        self.assertNotIn("<script src=", html)

    def test_agent_guide_is_packaged(self):
        code, out, _ = self.command("agent")
        self.assertEqual(code, 0)
        self.assertIn("Leave approval and application to me", out)
