"""Local dev server with auto-reload.

    python3 dev.py            # http://localhost:8000
    python3 dev.py 8080       # another port

Serves this folder and reloads the browser whenever a .html/.js/.css/.gif file changes.
Only for local use: the reload snippet is injected on the fly, not written into index.html,
so the GitHub Pages site is unaffected.
"""
import http.server
import os
import socketserver
import sys
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
WATCH_EXT = (".html", ".js", ".css", ".gif", ".png", ".json")
SNIPPET = b"""<script>
new EventSource("/__reload").onmessage = (e) => { if (e.data === "reload") location.reload(); };
</script>"""


def snapshot():
    state = {}
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d != "node_modules"]
        for f in files:
            if f.endswith(WATCH_EXT):
                p = os.path.join(base, f)
                try:
                    state[p] = os.stat(p).st_mtime
                except FileNotFoundError:
                    pass
    return state


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/__reload":
            return self.stream_reload()
        if path in ("/", "/index.html"):
            with open(os.path.join(ROOT, "index.html"), "rb") as f:
                body = f.read().replace(b"</body>", SNIPPET + b"</body>")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def stream_reload(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        last = snapshot()
        try:
            while True:
                time.sleep(0.5)
                now = snapshot()
                if now != last:
                    self.wfile.write(b"data: reload\n\n")
                    self.wfile.flush()
                    return
                self.wfile.write(b": ping\n\n")  # keep-alive; also detects closed tabs
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, fmt, *args):
        if "/__reload" not in (args[0] if args else ""):
            super().log_message(fmt, *args)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    print(f"Serving with auto-reload at http://localhost:{PORT}  (Ctrl+C to stop)")
    Server(("", PORT), Handler).serve_forever()
