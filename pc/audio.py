"""YouTube 1曲の音声を一時フォルダ内で変換する。"""
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path


class ImportErrorMessage(Exception):
    pass


def validate(data):
    video = data.get("id")
    start = data.get("start", 0)
    split = data.get("split", False)
    if not isinstance(video, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video):
        raise ValueError
    if type(start) is not int or not 0 <= start < 900 or type(split) is not bool:
        raise ValueError
    return video, start, split


def run(args, folder, cancelled, timeout):
    deadline = time.monotonic() + timeout
    with subprocess.Popen(args, cwd=folder, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        try:
            while not cancelled.is_set():
                if time.monotonic() > deadline:
                    raise ImportErrorMessage("処理が時間切れになりました。短い動画で試してください。")
                try:
                    out = process.communicate(timeout=1)[0]
                except subprocess.TimeoutExpired:
                    continue
                if process.returncode:
                    raise ImportErrorMessage("処理に失敗しました。")
                return out.decode("utf-8", errors="replace").strip()
            raise ImportErrorMessage("中止しました。")
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def node_path():
    from nodejs_wheel.executable import ROOT_DIR
    return Path(ROOT_DIR) / ("node.exe" if os.name == "nt" else "bin/node")


def fetch_audio(video, folder, cancelled):
    node = node_path()
    args = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist", "--no-cache-dir",
        "--match-filters", "duration <= 900 & !is_live", "--max-filesize", "64M",
        "--js-runtimes", f"node:{node}", "--no-simulate", "--no-progress", "--encoding", "utf-8",
        "--socket-timeout", "15", "--retries", "2", "-f", "bestaudio",
        "--print", "after_move:%(title)j", "-o", "source.%(ext)s",
        f"https://www.youtube.com/watch?v={video}",
    ]
    try:
        title = run(args, folder, cancelled, 240)
    except ImportErrorMessage as exc:
        raise ImportErrorMessage("YouTube から音声を取得できませんでした。利用できる公開動画か確認し、タブ録音もお試しください。") from exc
    source = next(folder.glob("source.*"), None)
    if not source or not title or source.stat().st_size > 64 * 1024 * 1024:
        raise ImportErrorMessage("15分以内・音声64MB以内の公開動画を選んでください。ライブ配信は対象外です。")
    return source, json.loads(title)


def prepare(video, start, split, status, cancelled):
    import imageio_ffmpeg
    with tempfile.TemporaryDirectory(prefix="drum-") as tmp:
        folder = Path(tmp)
        status("YouTube から音声を取得しています…")
        source, title = fetch_audio(video, folder, cancelled)
        status("原曲を MP3 に変換しています…")

        def convert(path, output, offset=0):
            run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error",
                 "-protocol_whitelist", "file,pipe", "-i", str(path), "-ss", str(offset),
                 "-t", "899.9", "-vn", "-ar", "44100", "-ac", "2", "-b:a", "192k", output],
                folder, cancelled, 180)

        convert(source, "mix.mp3", start)
        drums = False
        if split:
            status("ドラムとギターを分離しています。初回はモデルを取得するため数分かかります…")
            try:
                run([sys.executable, "-m", "demucs", "-n", "htdemucs_6s",
                     "--shifts", "0", "-o", "parts", "mix.mp3"], folder, cancelled, 2400)
                parts = folder / "parts/htdemucs_6s/mix"
                convert(parts / "drums.wav", "drums.mp3")
                convert(parts / "guitar.wav", "guitar.mp3")
                mix = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error"]
                for part in ("vocals", "bass", "guitar", "piano", "other"):
                    mix.extend(["-i", str(parts / (part + ".wav"))])
                run([*mix, "-filter_complex", "amix=inputs=5:normalize=0,alimiter=latency=1",
                     "-b:a", "192k", "backing.mp3"], folder, cancelled, 180)
                drums = True
            except ImportErrorMessage:
                if cancelled.is_set():
                    raise
                # 分離モデルを取得できない場合なども、原曲を失わず採譜を続ける。
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED) as archive:
            archive.writestr("meta.json", json.dumps({"title": title}))
            archive.write(folder / "mix.mp3", "mix.mp3")
            if drums:
                archive.write(folder / "drums.mp3", "drums.mp3")
                archive.write(folder / "guitar.mp3", "guitar.mp3")
                archive.write(folder / "backing.mp3", "backing.mp3")
        return out.getvalue()
