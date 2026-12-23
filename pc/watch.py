"""Google ドライブの非公開同期フォルダに届いた採譜依頼を1曲ずつ処理する。"""
import importlib.util
import io
import json
import re
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

import audio

ROOT = Path(__file__).resolve().parent
CONFIG = Path.home() / ".drum-level-up" / "watch-folder.txt"
TICKET = re.compile(r"drum-([0-9a-f]{16})\.txt")
LINK = re.compile(r"https://www\.youtube\.com/watch\?v=([A-Za-z0-9_-]{11})&t=([0-9]{1,3})(&visual=1)?")


def request(path):
    # パスやコマンドは受け付けない。取得先は audio.fetch_audio で動画 ID から組み立てる。
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 256:
        return None
    with path.open("rb") as src:
        raw = src.read(257)
    if len(raw) > 256:
        return None
    try:
        match = LINK.fullmatch(raw.decode("utf-8-sig").strip())
    except UnicodeError:
        return None
    if not match or int(match[2]) >= 900:
        return None
    return match[1], int(match[2]), bool(match[3])


def transcribe(video, start, visual, progress):
    import imageio_ffmpeg
    stop = threading.Event()
    separate = importlib.util.find_spec("demucs") is not None
    data = audio.prepare(video, start, separate, progress, stop, visual=visual)
    with tempfile.TemporaryDirectory(prefix="drum-score-") as tmp:
        work = Path(tmp)
        progress("ドラムとギターを採譜しています…")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            title = json.loads(archive.read("meta.json"))["title"]
            split = "guitar.mp3" in archive.namelist()
            motion = "motion.bin" in archive.namelist()
            if motion:
                for name in ("motion.bin", "cameras.json"):
                    (work / name).write_bytes(archive.read(name))
            elif visual:
                progress("映像の取得・解析ができなかったため音声だけで採譜しました。")
            inputs = [("mix", "mix", 22050), ("drums", "drums" if split else "mix", 44100)]
            if split:
                inputs.append(("guitar", "guitar", 22050))
            for target, source, rate in inputs:
                file = source + ".mp3"
                if not (work / file).exists():
                    (work / file).write_bytes(archive.read(file))
                audio.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error",
                           "-protocol_whitelist", "file,pipe", "-i", file, "-vn", "-ac", "1",
                           "-ar", str(rate), "-f", "f32le", target + ".raw"], work, stop, 180)
        (work / "input.json").write_text(json.dumps({"title": title, "split": split, "motion": motion}), encoding="utf-8")
        try:
            audio.run([str(audio.node_path()), str(ROOT / "transcribe.mjs")], work, stop, 2400)
        except audio.ImportErrorMessage as exc:
            raise audio.ImportErrorMessage("採譜できませんでした。曲の長さや楽器の音を確認してください。") from exc
        if motion:
            stats = json.loads((work / "stats.json").read_text(encoding="utf-8"))
            progress(f"画角 {stats['views']} 種類、音と動きの一致 {stats['confirmed']} 打、補った候補 {stats['added']} 打")
            changed = stats["changedBars"]
            if changed:
                progress(f"音声のみと異なる小節 {len(changed)} か所（小節番号 " +
                         "、".join(map(str, changed[:30])) + (" ほか" if len(changed) > 30 else "") + "）")
            else:
                progress("映像で補正できる打音がなく、音声のみの譜面と同じです。")
        return title, (work / "output.gp5").read_bytes(), split


def safe_title(title):
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', '_', title).strip(" .")
    return name[:50] or "楽譜"


def process(folder, path):
    match = TICKET.fullmatch(path.name)
    if not match or path.parent != folder:
        return False
    key = match[1]
    status = folder / "採譜状況"
    if status.is_symlink() or (status.exists() and status.resolve().parent != folder.resolve()):
        return False
    receipt = status / (key + ".txt")
    if receipt.exists():
        return False
    args = request(path)
    if not args:
        return False
    status.mkdir(exist_ok=True)
    # 受け付け時に新規作成。同じ依頼を再起動や同時起動で繰り返さない。
    try:
        log = receipt.open("x", encoding="utf-8")
    except FileExistsError:
        return False
    with log:
        def report(text):
            print(key, text, flush=True)
            print(time.strftime("%Y-%m-%d %H:%M:%S"), text, file=log, flush=True)

        report("受け付けました。")
        try:
            title, score, split = transcribe(*args, report)
            name = safe_title(title) + " [" + key + "].gp5"
            with (folder / name).open("xb") as output:
                output.write(score)
            report("完了（" + ("分離あり" if split else "原曲から採譜") + "） " + name)
        except KeyboardInterrupt:
            report("中断しました。新しい依頼を送ってください。")
            raise
        except audio.ImportErrorMessage as exc:
            report("失敗 " + str(exc) + " 再試行するときは新しい依頼を送ってください。")
        except Exception:
            report("失敗 保存先の空き容量や PC 版の設定を確認し、新しい依頼を送ってください。")
    return True


def scan(folder):
    try:
        paths = sorted(folder.glob("drum-*.txt"))
    except OSError:
        print("同期フォルダが見つかりません。", flush=True)
        return
    for path in paths:
        try:
            process(folder, path)
        except OSError:
            print("同期ファイルにアクセスできません。同期状態を確認してください。", flush=True)


def choose_folder():
    print("PC 版 Google ドライブの非公開の「楽譜」フォルダを選んでください。")
    print("このフォルダに書き込める人は、PC に採譜を依頼できます。共有フォルダは避けてください。")
    if CONFIG.is_file():
        old = Path(CONFIG.read_text(encoding="utf-8"))
        if old.is_dir() and input(f"前回の保存先「{old}」を使いますか？（Enter で使う、変更は n）: ").strip().lower() != "n":
            return old.resolve()
    try:
        from tkinter import Tk, filedialog
        window = Tk()
        window.withdraw()
        selected = filedialog.askdirectory(title="Google ドライブの「楽譜」を選択", mustexist=True)
        window.destroy()
    except Exception:
        selected = input("同期フォルダの場所を入力してください: ").strip().strip('"')
    if not selected or not Path(selected).is_dir():
        sys.exit("フォルダが選ばれなかったため終了します。")
    folder = Path(selected).resolve()
    CONFIG.parent.mkdir(exist_ok=True)
    CONFIG.write_text(str(folder), encoding="utf-8")
    return folder


def main():
    if "--once" in sys.argv or "--watch" in sys.argv:
        if not CONFIG.is_file():
            sys.exit("先に起動メニューの 5 で保存先を設定してください。")
        folder = Path(CONFIG.read_text(encoding="utf-8"))
    else:
        folder = choose_folder()
    print("採譜の依頼を確認します。保存先", folder, flush=True)
    print("スマホ用 https://tatsuya0726.github.io/drum/#request", flush=True)
    if "--once" not in sys.argv:
        print("待受中はこの画面を開いたままにしてください。終了は Ctrl+C です。", flush=True)
    while True:
        if folder.is_dir():
            scan(folder)
        else:
            print("同期フォルダの接続を待っています。", flush=True)
        if "--once" in sys.argv:
            break
        time.sleep(15)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("待受を終了しました。")
