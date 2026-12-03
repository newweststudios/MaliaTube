#!/usr/bin/env python3
"""Local preview without Node or a YouTube API key.

Serves public/ at /, a fixture at /api/library, and the browser test page at /tests/.

    python3 scripts/dev_server.py                 # sample videos
    python3 scripts/dev_server.py --fixture empty # empty library
    python3 scripts/dev_server.py --fail          # API returns an error

For the real API locally, use `netlify dev` instead (needs Node + netlify-cli).
"""
import argparse
import http.server
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"


class Handler(http.server.SimpleHTTPRequestHandler):
    fixture = "library"
    fail = False

    def translate_path(self, path):
        clean = path.split("?", 1)[0].split("#", 1)[0]
        if clean.startswith(("/tests/", "/netlify/lib/")):
            return str(ROOT / clean.lstrip("/"))
        return str(ROOT / "public" / clean.lstrip("/"))

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/library":
            if self.fail:
                return self._json(502, {"error": "Could not load videos right now."})
            data = json.loads((FIXTURES / f"{self.fixture}.json").read_text())
            return self._json(200, data)
        return super().do_GET()

    def _json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        super().end_headers()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8888)
    ap.add_argument("--fixture", default="library")
    ap.add_argument("--fail", action="store_true")
    args = ap.parse_args()
    Handler.fixture, Handler.fail = args.fixture, args.fail
    Handler.extensions_map[".mjs"] = "text/javascript"
    with http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as srv:
        print(f"My Videos dev server: http://localhost:{args.port}  (tests: /tests/)")
        srv.serve_forever()


if __name__ == "__main__":
    main()
