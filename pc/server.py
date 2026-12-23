"""自宅 PC 用。既定はループバックのみ。アプリと API を同じ場所から配信。"""
import importlib.util
import io
import ipaddress
import json
import secrets
import socket
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from mimetypes import guess_type

from audio import ImportErrorMessage, prepare, validate

ROOT = Path(__file__).resolve().parent
WWW = ROOT / "web" if (ROOT / "web").is_dir() else ROOT.parent / "dist"
PORT = 8736


class Job:
    def __init__(self, params):
        self.id = secrets.token_hex(16)
        self.cancelled = threading.Event()
        self.status = "準備中…"
        self.error = None
        self.data = None
        self.thread = threading.Thread(target=self.work, args=params, daemon=True)
        self.thread.start()

    def work(self, video, start, split, visual):
        try:
            self.data = prepare(video, start, split, self.update, self.cancelled, visual=visual)
            if self.cancelled.is_set():
                self.expire()
        except ImportErrorMessage as exc:
            self.error = str(exc)
        except Exception:
            self.error = "PC 側の処理に失敗しました。必要なソフトを確認してください。"
        finally:
            timer = threading.Timer(300, self.expire)
            timer.daemon = True
            timer.start()

    def update(self, text):
        self.status = text

    def expire(self):
        self.data = None


class App:
    def __init__(self):
        self.secret = secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.job = None
        self.qr = None
        self.split = importlib.util.find_spec("demucs") is not None

    def api(self, path, body, local):
        if path == "/pc/info":
            return {"split": self.split, "wifi": local and self.qr is not None}
        if path == "/pc/qr" and local and self.qr:
            return self.qr
        with self.lock:
            if path == "/pc/start":
                params = validate(body)
                if params[2] and not self.split:
                    raise ValueError
                if self.job and (self.job.thread.is_alive() or self.job.data):
                    return {"error": "別の曲を処理中です。少し待ってから試してください。"}
                self.job = Job(params)
                return {"job": self.job.id}
            job = self.job
            if not job or body.get("job") != job.id:
                raise ValueError
            if path == "/pc/cancel":
                job.cancelled.set()
                job.expire()
                return {}
            if path == "/pc/result":
                if job.thread.is_alive():
                    return {"status": job.status}
                self.job = None
                result = job.data or {"error": job.error or "保存期限が切れました。もう一度試してください。"}
                job.expire()
                return result
            raise ValueError


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send(self, status, data=b"", mime="text/plain"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        host, port = self.server.server_address
        return self.headers.get("Host") == f"{host}:{port}" and ipaddress.ip_address(self.client_address[0]).is_private

    def do_GET(self):
        if not self.allowed():
            return self.send(403)
        name = urlsplit(self.path).path.lstrip("/") or "index.html"
        file = (WWW / name).resolve()
        if not file.is_relative_to(WWW) or not file.is_file():
            return self.send(404)
        mime = {".wasm": "application/wasm", ".js": "text/javascript", ".css": "text/css"}.get(file.suffix)
        data = file.read_bytes()
        if name == "index.html" and WWW.name == "dist":
            data = data.replace(b"<head>", b'<head><meta name="drum-pc" content="local">', 1)
        self.send(200, data, mime or guess_type(name)[0] or "application/octet-stream")

    def do_POST(self):
        app = self.server.app
        if (not self.allowed() or self.headers.get("Origin") != "http://" + self.headers["Host"]
                or not secrets.compare_digest(self.headers.get("Authorization", "").encode(),
                                              ("Bearer " + app.secret).encode())):
            return self.send(403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 512:
                raise ValueError
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError
            result = app.api(self.path, body, self.server.server_address[0] == "127.0.0.1")
        except ValueError:
            return self.send(400)
        if isinstance(result, bytes):
            return self.send(200, result, "image/svg+xml" if self.path == "/pc/qr" else "application/zip")
        self.send(200, json.dumps(result).encode(), "application/json")


def lan_address():
    # ルーティングを確認するだけで、パケットは送らない。
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect(("192.0.2.1", 80))
        host = sock.getsockname()[0]
    if not any(ipaddress.ip_address(host) in ipaddress.ip_network(net)
               for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise OSError("自宅 Wi-Fi のアドレスを確認できません")
    return host


def main(wifi):
    app = App()

    def serve(host):
        server = ThreadingHTTPServer((host, PORT), Handler)
        server.app = app
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return f"http://{host}:{PORT}/#pc={app.secret}"

    local = serve("127.0.0.1")
    if wifi:
        import qrcode
        from qrcode.image.svg import SvgPathImage
        try:
            url = serve(lan_address())
            print("同じ Wi-Fi のスマホ専用（共有しないでください）", url)
            buf = io.BytesIO()
            qrcode.make(url, image_factory=SvgPathImage).save(buf)
            app.qr = buf.getvalue()
        except OSError:
            print("Wi-Fi に接続できないため、この PC だけで起動します。")
    print("PC 用", local, flush=True)
    webbrowser.open(local)
    try:
        input("起動中はこの画面を開いたままにしてください。終了するには Enter を押します。")
    finally:
        if app.job:
            app.job.cancelled.set()
            app.job.thread.join(4)


if __name__ == "__main__":
    import sys
    main("--wifi" in sys.argv)
