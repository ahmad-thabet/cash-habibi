"""Tiny OCR sidecar: POST /ocr?lang=eng+ara with an image or PDF body, reply {"text": "..."}.
Single job at a time, size and time limits, no files kept."""
import json, os, re, subprocess, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

MAX = 10 * 1024 * 1024
TIMEOUT = int(os.environ.get("OCR_TIMEOUT_SECONDS", "50"))
EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf"}


def run(cmd):
    return subprocess.run(cmd, capture_output=True, timeout=TIMEOUT, check=True)


class H(BaseHTTPRequestHandler):
    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        self.reply(200, {"ok": True}) if self.path == "/health" else self.reply(404, {})

    def do_POST(self):
        u = urlparse(self.path)
        ctype = self.headers.get("content-type", "")
        n = int(self.headers.get("content-length", "0"))
        lang = parse_qs(u.query).get("lang", ["eng"])[0]
        if u.path != "/ocr" or ctype not in EXT or not 0 < n <= MAX or not re.fullmatch(r"[a-z]{3}(\+[a-z]{3})*", lang):
            return self.reply(400, {"error": "bad request"})
        data = self.rfile.read(n)
        try:
            with tempfile.TemporaryDirectory() as d:
                src = os.path.join(d, "in." + EXT[ctype])
                open(src, "wb").write(data)
                if ctype == "application/pdf":
                    run(["pdftoppm", "-r", "200", "-png", "-l", "2", src, os.path.join(d, "p")])
                    pages = sorted(f for f in os.listdir(d) if f.startswith("p") and f.endswith(".png"))
                else:
                    pages = [os.path.basename(src)]
                text = "\n".join(
                    run(["tesseract", os.path.join(d, p), "stdout", "-l", lang]).stdout.decode("utf-8", "replace")
                    for p in pages
                )
            self.reply(200, {"text": text})
        except Exception:
            self.reply(500, {"error": "ocr failed"})

    def log_message(self, *a):
        pass


HTTPServer(("0.0.0.0", 8080), H).serve_forever()
