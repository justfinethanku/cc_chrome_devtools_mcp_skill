import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.comment_ratchet import check, count_comments


class CommentRatchetTest(unittest.TestCase):
    def test_python_strings_and_directives(self):
        source = b'#!/usr/bin/env python3\n# coding: utf-8\nvalue = "# text"  # noqa: F401\n'
        self.assertEqual(count_comments(source), (0, 0))

    def test_new_file_budget_and_tightening(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            budget = root / ".comment-ratchet.json"
            budget.write_text('{"existing.py": [1, 1]}')
            existing = root / "existing.py"
            existing.write_text("# one\n")
            self.assertEqual(check(root), [])
            existing.write_text("# one\n# two\n")
            self.assertEqual(len(check(root)), 1)
            existing.write_text("pass\n")
            fresh = root / "new.py"
            fresh.write_text("# ordinary\n")
            self.assertEqual(len(check(root, tighten=True)), 1)
            fresh.write_text("pass\n")
            self.assertEqual(check(root, tighten=True), [])
            self.assertEqual(budget.read_text(), "{}\n")

    def test_repository_budget(self):
        self.assertEqual(check(Path(__file__).resolve().parents[1]), [])
