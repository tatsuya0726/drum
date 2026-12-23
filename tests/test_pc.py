"""外部通信なしで音声取得ツールの入力制限と一時ファイルの扱いを確認する。"""
import io
import json
import sys
import threading
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pc"))
import audio
import server


class TestPC(unittest.TestCase):
    def test_only_video_ids(self):
        valid = {"id": "abCD-123_45", "start": 12, "split": True}
        self.assertEqual(audio.validate(valid), ("abCD-123_45", 12, True, False))
        self.assertEqual(audio.validate({**valid, "visual": True}), ("abCD-123_45", 12, True, True))
        for invalid in [{"id": "https://example.org/"}, {"id": "a/bcdefghij"},
                        {"start": 900}, {"start": -1}, {"split": "true"}, {"visual": "true"}]:
            with self.assertRaises(ValueError):
                audio.validate({**valid, **invalid})

    def test_origin_key_and_host(self):
        request = object.__new__(server.Handler)
        request.server = Mock(server_address=("127.0.0.1", 8736), app=server.App())
        request.client_address = ("127.0.0.1", 34567)
        request.send = Mock()
        headers = {"Host": "127.0.0.1:8736", "Origin": "http://127.0.0.1:8736",
                   "Authorization": "Bearer " + request.server.app.secret, "Content-Length": "2"}
        request.path = "/pc/info"
        for field in ["Host", "Origin", "Authorization"]:
            request.headers = {**headers, field: "other"}
            request.do_POST()
            request.send.assert_called_with(403)
        request.headers = headers
        request.rfile = io.BytesIO(b"{}")
        request.do_POST()
        self.assertEqual(request.send.call_args.args[0], 200)

    def test_split_and_fallback(self):
        def fetch(video, folder, cancelled):
            return folder / "source.m4a", "練習"

        for success in (True, False):
            outputs = []

            def run(args, folder, cancelled, timeout):
                if "demucs" in args:
                    if not success:
                        raise audio.ImportErrorMessage("分離失敗")
                else:
                    path = folder / args[-1]
                    path.write_bytes(b"mp3")
                    outputs.append(path)

            with patch.dict(sys.modules, {"imageio_ffmpeg": Mock()}), \
                    patch.object(audio, "fetch_audio", fetch), patch.object(audio, "run", run):
                result = audio.prepare("abCD-123_45", 0, True, Mock(), threading.Event())
            with zipfile.ZipFile(io.BytesIO(result)) as archive:
                self.assertEqual(json.loads(archive.read("meta.json"))["title"], "練習")
                self.assertIn("mix.mp3", archive.namelist())
                self.assertEqual("drums.mp3" in archive.namelist(), success)
                self.assertEqual("guitar.mp3" in archive.namelist(), success)
                self.assertEqual("backing.mp3" in archive.namelist(), success)
            self.assertTrue(all(not p.exists() for p in outputs))

    def test_visual_and_audio_fallback(self):
        for success in (True, False):
            def get(video, folder, cancelled, *, picture=False):
                if picture and not success:
                    raise audio.ImportErrorMessage("映像なし")
                return folder / "source.mp4", "練習"

            def run(args, folder, cancelled, timeout):
                if "motion.bin" in args:
                    (folder / "motion.bin").write_bytes(bytes(640 * 30))
                if args[-1].endswith("cameras.mjs"):
                    return json.dumps({"shots": [{"start": 0, "previous": 0, "view": 0}], "posters": [12]})
                (folder / args[-1].replace("%d", "0")).write_bytes(bytes(640 * 30))

            with patch.dict(sys.modules, {"imageio_ffmpeg": Mock()}), \
                    patch.object(audio, "node_path", return_value="node"), patch.object(audio, "fetch_audio", get), patch.object(audio, "run", run):
                result = audio.prepare("abCD-123_45", 8, False, Mock(), threading.Event(), visual=True)
            with zipfile.ZipFile(io.BytesIO(result)) as archive:
                self.assertIn("mix.mp3", archive.namelist())
                self.assertEqual("motion.bin" in archive.namelist(), success)
                self.assertEqual("kit-0.jpg" in archive.namelist(), success)
                self.assertEqual("cameras.json" in archive.namelist(), success)
                self.assertNotIn("views.bin", archive.namelist())
                self.assertNotIn("source.mp4", archive.namelist())

    def test_private_addresses_only(self):
        with patch.object(server.socket, "socket") as sock:
            sock.return_value.__enter__.return_value.getsockname.return_value = ("192.168.1.3", 1)
            self.assertEqual(server.lan_address(), "192.168.1.3")
            sock.return_value.__enter__.return_value.getsockname.return_value = ("8.8.8.8", 1)
            with self.assertRaises(OSError):
                server.lan_address()
