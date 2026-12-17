import os
import stat

from support import EDIT, Project
from baton import demo, relay, repository, store
from baton.rules import Refused


class GitTests(Project):
    def test_untracked_changes_are_not_sent_or_copied(self):
        (self.root / "other.py").write_text("untracked")
        files = repository.snapshot(self.root, self.fresh())
        self.assertEqual(set(files), {"progress.py", "check.py"})
        with repository.checkout(self.root, self.run_data) as tree:
            self.assertFalse((tree / "other.py").exists())
            self.assertFalse((tree / ".git").exists())
            self.assertEqual((tree / "progress.py").read_text(), demo.START)

    def test_dirty_or_staged_input_blocks_work(self):
        (self.root / "progress.py").write_text("changed\n")
        with self.assertRaises(Refused):
            self.fresh()
        repository.git(self.root, "add", "progress.py")
        with self.assertRaises(Refused):
            self.fresh()

    def test_commit_changed_even_if_source_is_same(self):
        self.drive(EDIT)
        self.decision("approve")
        (self.root / "unrelated.txt").write_text("new")
        self.commit()
        with self.assertRaises(Refused):
            self.decision("apply")
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)

    def test_hard_link_is_rejected(self):
        os.link(self.root / "progress.py", self.folder / "alias")
        with self.assertRaises(Refused):
            self.fresh()

    def test_symlink_source_and_checkout_refused(self):
        (self.root / "alias.py").symlink_to(self.root / "progress.py")
        self.commit()
        with self.assertRaises(Refused):
            relay.new(self.root, self.profile, demo.TASK, ["alias.py"], [], [], 1, None, [])
        with self.assertRaises(Refused), repository.checkout(self.root, self.fresh()):
            self.fail("Symlink reached checkout")

    def test_symlink_target_cannot_be_added(self):
        (self.root / "sub").symlink_to(self.folder, target_is_directory=True)
        with self.assertRaises(Refused):
            self.fresh(create=["sub/new.py"])

    def test_secret_in_context_blocks_before_request(self):
        (self.root / "check.py").write_text('password = "' + "p" * 31 + '"')
        self.commit()
        with self.assertRaises(Refused):
            self.fresh()

    def test_untracked_collision_before_apply(self):
        r = self.fresh(create=["lib/item.py"])
        answer = {"edits": [{"path": "lib/item.py", "old": "", "new": "x = 1\n"}]}
        self.drive(answer, run=r)
        self.decision("approve", r)
        (self.root / "lib").mkdir()
        collision = self.root / "lib/item.py"
        collision.write_text("newer")
        with self.assertRaises(Refused):
            self.decision("apply", r)
        self.assertEqual(collision.read_text(), "newer")

    def test_nested_new_file_with_spaces_and_unterminated_line(self):
        name = "new folder/note file.txt"
        run = self.fresh(create=[name])
        self.drive({"edits": [{"path": name, "old": "", "new": "Baton ✓"}]}, run=run)
        self.decision("approve", run)
        self.decision("apply", run)
        self.assertEqual((self.root / name).read_bytes(), "Baton ✓".encode())
        self.assertEqual(repository.git(self.root, "diff", "--cached"), b"")

    def test_existing_empty_file(self):
        (self.root / "progress.py").write_bytes(b"")
        self.commit()
        run = self.fresh()
        self.drive({"edits": [{"path": "progress.py", "old": "", "new": "# ready\n"}]}, run=run)
        self.decision("approve", run)
        self.decision("apply", run)
        self.assertEqual((self.root / "progress.py").read_text(), "# ready\n")

    def test_new_file_must_not_be_ignored(self):
        (self.root / ".gitignore").write_text("generated/\n")
        self.commit()
        with self.assertRaises(Refused):
            self.fresh(create=["generated/app.py"])

    def test_existing_crlf_and_mode_survive(self):
        f = self.root / "progress.py"
        f.write_bytes(b"# old\r\n# untouched")
        f.chmod(0o755)
        self.commit()
        run = self.fresh()
        self.drive({"edits": [{"path": "progress.py", "old": "old", "new": "new"}]}, run=run)
        self.decision("approve", run)
        self.decision("apply", run)
        self.assertEqual(f.read_bytes(), b"# new\r\n# untouched")
        self.assertTrue(f.stat().st_mode & stat.S_IXUSR)

    def test_unrelated_subdirectory_is_not_a_project_root(self):
        sub = self.root / "lib"
        sub.mkdir()
        with self.assertRaises(Refused):
            repository.head(sub)

    def test_stale_or_tampered_patch_not_applied(self):
        r = self.drive(EDIT)
        self.decision("approve")
        path = store.path_for(self.root, r["id"])
        saved = store.read(path)
        saved["diff"] = "not the proposed patch"
        store.save(path, saved)
        with self.assertRaises(Refused):
            self.decision("apply")
        self.assertEqual((self.root / "progress.py").read_text(), demo.START)

    def test_project_lock_and_private_storage(self):
        with store.owner(self.root), self.assertRaises(Refused), store.owner(self.root):
            self.fail("two writers")
        self.drive(EDIT)
        record = store.path_for(self.root, "latest")
        self.assertFalse(record.stat().st_mode & 0o077)
        self.assertFalse(record.is_relative_to(self.root))
        with self.assertRaises(Refused):
            store.path_for(self.root, "../x")

    def test_wrong_project_and_state_inside_project_are_rejected(self):
        run = self.drive(EDIT)
        with self.assertRaises(Refused):
            store.load(self.folder, run["id"])
        os.environ["BATON_HOME"] = str(self.root / "state")
        with self.assertRaises(Refused):
            store.directory(self.root)
