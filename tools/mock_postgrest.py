# Minimal PostgREST stand-in to run the ingest edge function locally (accepted ingest token: tok123).
#   python3 tools/mock_postgrest.py &
#   SUPABASE_URL=http://127.0.0.1:9000 SUPABASE_SERVICE_ROLE_KEY=x deno run -A supabase/functions/ingest/index.ts &
#   curl -X POST localhost:8000 -H 'x-ingest-token: tok123' -H 'content-type: application/json' -d @tools/sample_ingest_payload.json
# Every write the function makes is logged to tools/mock_postgrest.log
import json, hashlib, os
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
H = hashlib.sha256(b"tok123").hexdigest()
LOG = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "mock_postgrest.log"), "w")
class P(BaseHTTPRequestHandler):
    def _send(self, code, body=b""):
        self.send_response(code); self.send_header("Content-Type","application/json"); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if "/rest/v1/config" in self.path: return self._send(200, json.dumps({"value": H}).encode())
        self._send(200, b"[]")
    def do_POST(self):
        n = int(self.headers.get("Content-Length",0)); body = self.rfile.read(n)
        LOG.write(json.dumps({"path": self.path, "prefer": self.headers.get("Prefer"), "body": json.loads(body)})+"\n"); LOG.flush()
        self._send(201, b"")
    def log_message(self,*a): pass
ThreadingHTTPServer(("127.0.0.1",9000),P).serve_forever()
