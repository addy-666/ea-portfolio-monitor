# Minimal PostgREST stand-in to run the ingest edge function locally (accepted ingest token: tok123 for login 12345678).
#   python3 tools/mock_postgrest.py &
#   SUPABASE_URL=http://127.0.0.1:9000 SUPABASE_SERVICE_ROLE_KEY=x deno run -A supabase/functions/ingest/index.ts &
#   curl -X POST localhost:8000 -H 'x-ingest-token: tok123' -H 'content-type: application/json' -d @tools/sample_ingest_payload.json
# Every write the function makes is logged to tools/mock_postgrest.log
import json
import hashlib
import os
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

H = hashlib.sha256(b"tok123").hexdigest()
LOGIN = int(os.environ.get("MOCK_LOGIN", "12345678"))
LOG_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mock_postgrest.log")
LOG = open(LOG_PATH, "w", encoding="utf-8")


class P(BaseHTTPRequestHandler):
    def _send(self, code, body=b""):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        if "/rest/v1/account_tokens" in parsed.path:
            tok_filters = qs.get("token_hash", [])
            if f"eq.{H}" in tok_filters:
                row = {
                    "id": "00000000-0000-0000-0000-000000000001",
                    "login": LOGIN,
                    "enabled": True,
                    "last_used_at": None,
                }
                return self._send(200, json.dumps(row).encode())
            return self._send(
                406,
                json.dumps(
                    {
                        "code": "PGRST116",
                        "details": "The result contains 0 rows",
                        "hint": None,
                        "message": "JSON object requested, multiple (or no) rows returned",
                    }
                ).encode(),
            )
        self._send(200, b"[]")

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n) if n > 0 else b"null"
        LOG.write(json.dumps({"method": "POST", "path": self.path, "prefer": self.headers.get("Prefer"), "body": json.loads(body)}) + "\n")
        LOG.flush()
        self._send(201, b"")

    def do_PATCH(self):
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n) if n > 0 else b"null"
        LOG.write(json.dumps({"method": "PATCH", "path": self.path, "prefer": self.headers.get("Prefer"), "body": json.loads(body)}) + "\n")
        LOG.flush()
        self._send(204, b"")

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 9000), P).serve_forever()
