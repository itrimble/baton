import json
import shlex
import sys

from support import ACCEPT, CLOUD, EDIT, HARNESS, LOCAL, PLAN, Project, answers
from baton import demo, models, relay, store, terminal
from baton.repository import git
from baton.rules import Refused


class RelayTests(Project):
    def test_external_review_cannot_write_without_two_separate_decisions(self):
        run = self.drive(EDIT)
        self.assertEqual(run["phase"], "review")
        self.assertIn("+        return 0", run["diff"])
        self.assertEqual(git(self.root, "status", "--porcelain"), b"")
        with self.assertRaises(Refused):
            self.decision("apply")
        self.decision("approve")
        self.assertEqual(git(self.root, "status", "--porcelain"), b"")
        with self.assertRaises(Refused):
            self.decision("apply", seal="other")
        self.decision("apply")
        self.assertIn("return 0", (self.root / "progress.py").read_text())
        self.assertEqual(git(self.root, "diff", "--cached"), b"")
        with self.assertRaises(Refused):
            self.decision("apply")

    def test_cloud_receives_no_files_or_raw_test_output(self):
        cmd = shlex.join([sys.executable, "-c", "print('private-log-marker')"])
        run = self.fresh(auto=True, check=cmd)
        captured = []
        respond = answers(PLAN, EDIT, ACCEPT)

        def step(model, prompt, packet):
            captured.append((model, prompt, packet))
            return respond(model, prompt, packet)
        relay.Relay(self.root, run, complete=step, check=cmd, share=True).drive()
        self.assertEqual([c[0] for c in captured], [CLOUD, LOCAL, CLOUD])
        self.assertNotIn("files", captured[0][2])
        self.assertNotIn("round(100", json.dumps(captured[0][2]))
        self.assertEqual(captured[1][2]["files"]["progress.py"], demo.START.splitlines(True))
        self.assertEqual(captured[1][2]["read_only"], ["check.py"])
        self.assertIn("diff", captured[2][2])
        self.assertNotIn("private-log-marker", json.dumps(captured[2][2]))
        self.assertIn("private-log-marker", run["checks"][-1]["log"])
        self.assertEqual(run["phase"], "approved")
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)

    def test_no_implicit_cloud_request(self):
        with self.assertRaisesRegex(Refused, "share-diff"):
            relay.Relay(self.root, self.fresh(auto=True))

    def test_director_cannot_supply_edits(self):
        for i, data in enumerate([json.loads(EDIT), dict(PLAN, goal="import os"),
                                  dict(PLAN, acceptance=["curl test"]), dict(PLAN, scope=["x.py"])]):
            with self.subTest(i=i), self.assertRaises(Refused):
                self.drive(data, run=self.fresh(auto=True), share=True)
        self.assertEqual(git(self.root, "status", "--porcelain"), b"")

    def test_bad_review_never_approves(self):
        for verdict in [dict(ACCEPT, findings=["still broken"]), dict(ACCEPT, edits=[]),
                        dict(ACCEPT, decision="merge"), {"decision": "revise", "findings": ["git add ."]}]:
            run = self.fresh(auto=True)
            with self.assertRaises(Refused):
                self.drive(PLAN, EDIT, verdict, run=run, share=True)
            self.assertIsNone(run["seal"])
            self.assertEqual(store.load(self.root, run["id"])["phase"], "failed")

    def test_review_can_stop(self):
        verdict = {"decision": "stop", "findings": ["Missing an upstream dependency."]}
        r = self.drive(PLAN, EDIT, verdict, run=self.fresh(auto=True), share=True)
        self.assertEqual(r["phase"], "stopped")
        self.assertIsNone(r["seal"])

    def test_retry_is_bounded_and_preserves_scope(self):
        edit = {"edits": [{"path": "check.py", "old": "", "new": "altered"}]}
        r = self.drive(edit, "not JSON", edit)
        self.assertEqual(r["phase"], "stopped")
        self.assertEqual(r["candidate"]["progress.py"], demo.START)
        self.assertEqual(len(r["history"]), 3)
        self.assertEqual(git(self.root, "status", "--porcelain"), b"")

    def test_no_network_retry_after_interruption(self):
        with self.assertRaisesRegex(Refused, "Unavailable"):
            self.drive(Refused("Unavailable"))
        self.assertEqual(self.run_data["round"], 1)
        self.assertEqual(self.run_data["phase"], "failed")

    def test_rejected_local_edits_are_not_replayed(self):
        r = self.drive('{"edits":[]}', EDIT)
        self.assertEqual(r["phase"], "review")
        self.assertEqual(r["history"][0]["decision"], "rejected")
        self.assertEqual(r["round"], 2)

    def test_revision_applies_to_candidate_not_initial_blob(self):
        verdict = {"decision": "revise", "findings": ["Also handle negative totals."]}
        more = {"edits": [{"path": "progress.py", "old": "total == 0", "new": "total <= 0"}]}
        r = self.drive(PLAN, EDIT, verdict, more, ACCEPT, run=self.fresh(auto=True), share=True)
        self.assertIn("total <= 0", r["diff"])
        self.assertEqual(r["round"], 2)
        self.assertEqual([h["decision"] for h in r["history"]], ["revise", "accept"])

    def test_failed_check_blocks_approval(self):
        cmd = shlex.join([sys.executable, "-c", "raise SystemExit(4)"])
        r = self.drive(EDIT, run=self.fresh(check=cmd, limit=1), check=cmd)
        self.assertEqual(r["phase"], "stopped")
        self.assertFalse(r["checks"][-1]["ok"])
        self.assertIsNone(r["seal"])

    def test_declared_test_runs_outside_source(self):
        cmd = shlex.join([sys.executable, "-B", "check.py"])
        r = self.drive(EDIT, run=self.fresh(check=cmd), check=cmd)
        self.assertIn("4 checks passed", r["checks"][-1]["log"])
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)

    def test_invalid_syntax_cannot_be_approved(self):
        bad = {"edits": [{"path": "progress.py", "old": "return", "new": "yield ("}]}
        r = self.drive(bad, run=self.fresh(limit=1))
        self.assertFalse(r["checks"][1]["ok"])
        self.assertEqual(r["phase"], "stopped")

    def test_manual_revision_cannot_switch_worker_or_command(self):
        run = self.drive(EDIT)
        with self.assertRaises(Refused):
            relay.Relay(self.root, run, check="other")
        store.configure(models.Profile(HARNESS, models.Model("local", LOCAL.url, "other", "")))
        with self.assertRaisesRegex(Refused, "profile"):
            relay.Relay(self.root, run).drive(["One more boundary."])

    def test_manual_revision_invalidates_previous_fingerprint(self):
        r = self.drive(EDIT)
        old_seal = r["seal"]
        edit = {"edits": [{"path": "progress.py", "old": "total == 0", "new": "not total"}]}
        relay.Relay(self.root, r, complete=answers(edit)).drive(["Handle an absent total too."])
        with self.assertRaises(Refused):
            self.decision("approve", seal=old_seal[:12])

    def test_export_omits_private_inputs(self):
        r = self.drive(EDIT)
        text = json.dumps(terminal.public_view(r))
        for private in [str(self.root), LOCAL.url, "assert percent", "key_env"]:
            self.assertNotIn(private, text)
        self.assertIn("return 0", text)
