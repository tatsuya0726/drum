"""初回だけ専用の Python 環境を用意して起動する。"""
import os
from pathlib import Path
import subprocess
import sys
import venv


def main():
    if sys.version_info < (3, 10):
        sys.exit("Python 3.11 または 3.12 をインストールしてください。")
    root = Path(__file__).resolve().parent
    os.chdir(root)
    env = root / ".venv"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        venv.create(env, with_pip=True)
    pip = [str(python), "-m", "pip", "install", "--disable-pip-version-check"]
    print("1  この PC で使う\n2  自宅 Wi-Fi のスマホでも使う（通信は暗号化されません）")
    print("3  ドラムとギターの分離を追加する（任意・数 GB）\n4  音声取得ツールを更新する")
    print("5  外出先から採譜（Google ドライブの依頼を待つ）")
    choice = input("番号を入力（Enter だけなら 1）: ").strip()
    marker = env / "ready"
    if not marker.exists() or choice == "4":
        subprocess.run([*pip, "--upgrade", "-r", "requirements.txt"], check=True)
        marker.touch()
    if choice == "3":
        if sys.platform != "darwin":
            subprocess.run([*pip, "--index-url", "https://download.pytorch.org/whl/cpu",
                            "torch==2.8.0", "torchaudio==2.8.0"], check=True)
        subprocess.run([*pip, "-r", "drums.txt"], check=True)
        choice = input("分離を追加しました。起動する番号（1・2・5）: ").strip()
    if choice == "5":
        subprocess.run([str(python), "-X", "utf8", "watch.py"], check=True)
        return
    subprocess.run([str(python), "server.py", *(["--wifi"] if choice == "2" else [])], check=True)


if __name__ == "__main__":
    main()
