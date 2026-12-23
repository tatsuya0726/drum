"""YouTube 1曲の音声と任意の演奏映像を一時フォルダ内で変換する。"""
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
    visual = data.get("visual", False)
    if type(visual) is not bool:
        raise ValueError
    if type(start) is not int or not 0 <= start < 900 or type(split) is not bool:
        raise ValueError
    return video, start, split, visual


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


def fetch_audio(video, folder, cancelled, *, picture=False):
    node = node_path()
    stem = "picture" if picture else "source"
    limit = 128 if picture else 64
    fmt = "bestvideo[height<=480]/best[height<=480]" if picture else "bestaudio"
    args = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist", "--no-cache-dir",
        "--match-filters", "duration <= 900 & !is_live", "--max-filesize", f"{limit}M",
        "--js-runtimes", f"node:{node}", "--no-simulate", "--no-progress", "--encoding", "utf-8",
        "--socket-timeout", "15", "--retries", "2", "-f", fmt,
        "--print", "after_move:%(title)j", "-o", stem + ".%(ext)s",
        f"https://www.youtube.com/watch?v={video}",
    ]
    try:
        title = run(args, folder, cancelled, 240)
    except ImportErrorMessage as exc:
        raise ImportErrorMessage("YouTube から音声を取得できませんでした。利用できる公開動画か確認し、タブ録音もお試しください。") from exc
    source = next(folder.glob(stem + ".*"), None)
    if not source or not title or source.stat().st_size > limit * 1024 * 1024:
        raise ImportErrorMessage("15分以内・音声64MB以内の公開動画を選んでください。ライブ配信は対象外です。")
    return source, None if picture else json.loads(title)


def video_motion(video, folder, start, cancelled):
    import imageio_ffmpeg
    path, _ = fetch_audio(video, folder, cancelled, picture=True)
    # 最初の差分は 1/30 秒。ブラウザと同じ時刻・マス目にそろえる。
    args = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error",
            "-protocol_whitelist", "file,pipe", "-ss", str(start), "-i", str(path), "-an"]
    filters = ("[0:v]fps=30:start_time=0,scale=128:80:flags=area,format=gray,split=2[a][b];"
               "[a]tblend=all_mode=difference,scale=32:20:flags=area[delta];"
               "[b]select='not(mod(n,6))',scale=32:20:flags=area[views]")
    raw = ["-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray"]
    run([*args, "-filter_complex_threads", "1", "-filter_complex", filters,
         "-map", "[delta]", "-frames:v", "27000", *raw, "motion.bin",
         "-map", "[views]", "-frames:v", "4500", *raw, "views.bin"], folder, cancelled, 420)
    if (folder / "motion.bin").stat().st_size < 640 * 15:
        raise ImportErrorMessage("映像が短すぎます。")
    script = Path(__file__).resolve().with_name("cameras.mjs")
    cameras = json.loads(run([str(node_path()), str(script)], folder, cancelled, 60))
    (folder / "cameras.json").write_text(json.dumps(cameras), encoding="utf-8")
    if cameras["posters"]:
        select = "+".join(f"eq(n,{index})" for index in cameras["posters"])
        try:
            run([*args, "-vf", f"fps=30:start_time=0,select='{select}',scale=560:-2",
                 "-fps_mode", "passthrough", "-start_number", "0", "-frames:v", str(len(cameras["posters"])),
                 "kit-%d.jpg"], folder, cancelled, 240)
        except ImportErrorMessage:
            if cancelled.is_set():
                raise
            # 見本画像を作れなくても、自動判定には影響しない。


def prepare(video, start, split, status, cancelled, visual=False):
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
        motion = False
        if visual:
            status("演奏映像から楽器ごとの動きを調べています…")
            try:
                video_motion(video, folder, start, cancelled)
                motion = True
            except (ImportErrorMessage, OSError):
                if cancelled.is_set():
                    raise
                status("映像を解析できなかったため音声で続けます。")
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
            if motion:
                archive.write(folder / "motion.bin", "motion.bin")
                archive.write(folder / "cameras.json", "cameras.json")
                for image in folder.glob("kit-*.jpg"):
                    archive.write(image, image.name)
            if drums:
                archive.write(folder / "drums.mp3", "drums.mp3")
                archive.write(folder / "guitar.mp3", "guitar.mp3")
                archive.write(folder / "backing.mp3", "backing.mp3")
        return out.getvalue()
