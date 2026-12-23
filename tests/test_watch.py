"""待受は指定したフォルダだけを確認し、外部通信は行わずテストする。"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pc"))
import watch


class WatchTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.key = "12ab34cd56789012"
        self.path = self.folder / ("drum-" + self.key + ".txt")
        self.receipt = self.folder / "採譜状況" / (self.key + ".txt")
        self.link = "https://www.youtube.com/watch?v=abCD-123_45&t=15"
        self.path.write_text(self.link + "\n", encoding="utf-8-sig")

    def test_watch_once(self):
        with patch.object(watch, "transcribe", return_value=("../a:b", b"score", False)) as run:
            watch.scan(self.folder)
            watch.scan(self.folder)
            run.assert_called_once()
            self.assertEqual(run.call_args.args[:2], ("abCD-123_45", 15))
        self.assertIn("完了", self.receipt.read_text(encoding="utf-8"))
        self.assertEqual(next(self.folder.glob("*.gp5")).read_bytes(), b"score")
        self.assertTrue(self.path.exists())

    def test_visual_flag(self):
        self.assertEqual(watch.request(self.path), ("abCD-123_45", 15, False))
        self.path.write_text(self.link + "&visual=1")
        self.assertEqual(watch.request(self.path), ("abCD-123_45", 15, True))
        self.path.write_text(self.link + "&visual=1&extra=2")
        self.assertIsNone(watch.request(self.path))

    def test_skip_unrelated_invalid_or_partial(self):
        (self.folder / "notes.txt").write_text(self.link)
        nested = self.folder / "other"
        nested.mkdir()
        (nested / self.path.name).write_text(self.link)
        with patch.object(watch, "transcribe") as run:
            for value in [self.link.replace("www.youtube.com", "example.com"),
                          self.link + "\nsecond", self.link.replace("=15", "=900"),
                          "a" * 257, "", "file:///example", self.link.replace("abCD", "x/..")]:
                self.path.write_text(value)
                watch.scan(self.folder)
            run.assert_not_called()
        self.assertFalse(self.receipt.exists())

    def test_existing_score_never_overwritten(self):
        out = self.folder / ("song [" + self.key + "].gp5")
        out.write_bytes(b"old")
        with patch.object(watch, "transcribe", return_value=("song", b"new", True)):
            watch.scan(self.folder)
        self.assertEqual(out.read_bytes(), b"old")
        self.assertIn("失敗", self.receipt.read_text(encoding="utf-8"))

    def test_error_reported_without_infinite_retries(self):
        with patch.object(watch, "transcribe", side_effect=watch.audio.ImportErrorMessage("取得失敗")) as run:
            watch.scan(self.folder)
            watch.scan(self.folder)
            run.assert_called_once()
        self.assertIn("取得失敗", self.receipt.read_text(encoding="utf-8"))
        self.assertFalse(list(self.folder.glob("*.gp5")))
