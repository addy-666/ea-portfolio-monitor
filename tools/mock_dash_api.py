# Mock of the "dash" + "admin" edge functions + static server, to develop the dashboard with no backend.
# Run:  python3 tools/mock_dash_api.py   then open http://127.0.0.1:8765/index.html
# On the login screen use API base  http://127.0.0.1:8765/api  and key  test  (or  share  for redacted % mode).
import copy
import datetime as D
import json
import os
import random
import secrets
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

random.seed(7)
now = time.time()


def iso(t):
    return D.datetime.fromtimestamp(t, D.timezone.utc).isoformat()


strats = [
    dict(magic=9999, name="ESCOBAR", sym="BTCUSD"),
    dict(magic=2001, name="SatoriReplica", sym="XAUUSD"),
    dict(magic=3001, name="SpikeFadeEA", sym="NAS100"),
    dict(magic=4001, name="VenusGridReplica", sym="XAUUSD"),
    dict(magic=0, name="Manual trades", sym="EURUSD"),
]

eq = []
bal = 50000
e = 50000
net_dep = 50000
N_EQ = 7 * 24 * 4
for i in range(N_EQ):
    t = now - (N_EQ - i) * 900
    if i == N_EQ // 2:  # a $5,000 withdrawal mid-week: must NOT show up as drawdown / negative return
        bal -= 5000
        net_dep -= 5000
    bal += random.gauss(4, 30)
    e = bal + random.gauss(-60, 120)
    eq_min = e - abs(random.gauss(0, 60))
    eq.append(dict(ts=iso(t), balance=round(bal, 2), equity=round(e, 2), eq_min=round(eq_min, 2), flt=round(e - bal, 2),
                   net_dep=net_dep if i >= 24 else None,  # the first rows predate the net_dep column
                   adj_min=round(eq_min - net_dep, 2) if i >= 24 else None))

curve = []
for s in strats[:4]:
    v = 0
    for i in range(7 * 24):
        t = now - (7 * 24 - i) * 3600
        v += random.gauss(3 if s["magic"] != 3001 else -2, 25)
        curve.append(dict(magic=s["magic"], ts=iso(t), real_all=v, flt=0, eq=v, eq_min=v - 5))

daily = []
for d in range(40):
    day = D.date.today() - D.timedelta(days=40 - d)
    if day.weekday() >= 5:
        continue
    for s in strats[:4]:
        daily.append(dict(day=day.isoformat(), magic=s["magic"], net=round(random.gauss(30, 120), 2), n=random.randint(1, 9), wins=random.randint(0, 5)))

trades = []
for i in range(120):
    s = random.choice(strats[:4])
    ct = now - i * 3600 * 1.3
    trades.append(dict(pos_id=1000 + i, magic=s["magic"], strategy=s["name"], symbol=s["sym"], dir=random.choice([1, -1]), lots=0.1, close_time=iso(ct), hold_sec=random.randint(60, 40000), mae=-abs(random.gauss(0, 80)), net=round(random.gauss(15, 90), 2)))


def strat_json(s, i):
    pos = [3, 5, 0, 2, 1][i]
    return dict(
        magic=s["magic"], name=s["name"], ea=s["name"], link="symbol", cands="",
        status=["RUNNING", "RUNNING", "RUNNING", "ORPHAN", "MANUAL"][i],
        symbols=s["sym"], attached=i < 3, pos=pos, lots_buy=0.3 * pos, lots_sell=0.0,
        float=[185.2, -640.5, 0, -210, 12][i], best_day=[310, 40, 0, 15, 20][i],
        worst_day=[-95, -910, 0, -300, -4][i], best_week=400, worst_week=-950,
        best_all=900, worst_all=-1450, max_pos_day=8, max_lots_day=0.8, max_pos=12, max_lots=1.2,
        real_day=[240, -120, 0, 0, 0][i], real_prev_day=50, real_week=[800, 300, -450, 10, 0][i],
        real_month=[2100, 900, -600, 40, 25][i], real_all=[5400, 2100, -300, 80, 25][i],
        commission=-55, swap=-12, trades=[124, 300, 58, 20, 3][i], wins=70, losses=54,
        win_rate=[58, 71, 41, 60, 66][i], pf=[1.62, 1.31, 0.82, 1.1, 2][i],
        avg_win=40, avg_loss=-35, expectancy=[12, 4, -5, 1, 8][i], sharpe=[1.8, 1.1, -0.6, 0.4, 0][i],
        peak=5600, cur_dd=[120, 640, 450, 210, 0][i], cur_dd_pct=[0.24, 1.25, 0.9, 0.4, 0][i],
        max_dd=[1450, 2400, 900, 300, 10][i], max_dd_pct=[2.9, 4.8, 1.8, 0.6, 0.02][i],
        days_since_peak=[3.2, 8.1, 12, 1, 0][i], consec_loss=[2, 0, 11, 1, 0][i],
        max_consec_loss=[7, 5, 11, 3, 1][i], avg_hold_min=45, avg_mae=-40, worst_mae=-400,
        avg_mfe=60, first_deal=0, last_deal=0, first_seen=0,
    )


live = dict(
    v=1, ts=int(now), utc=int(now),
    account=dict(login=12345678, server="VantageInternational-Live 3", company="Vantage International Group Limited", currency="USD", name="Deep", srv_offset=7200, leverage=500),
    acct=dict(
        balance=51880, equity=51240.12, margin=820, free_margin=50420, margin_level=6248.8, float=-653.3,
        day_pnl=410.2, day_pnl_pct=0.82, day_start_equity=50830, day_max_dd=1050, day_max_dd_pct=2.06,
        real_day=120, real_prev_day=-80, real_week=1120, real_month=2960,
        dd_now=620, dd_now_pct=1.2, dd_max=2200, dd_max_pct=4.3,
        net_deposits=45000, fees_all=-12.5, connected=True, algo_enabled=True,
    ),
    strategies=[strat_json(s, i) for i, s in enumerate(strats)],
    exposure=[dict(symbol="XAUUSD", buy=1.05, sell=0.3, float=-850.5), dict(symbol="BTCUSD", buy=0.3, sell=0, float=185.2)],
    attached=[
        dict(chart=1, name="ESCOBAR", symbol="BTCUSD", tf="M5", linked=True),
        dict(chart=2, name="SatoriReplica", symbol="XAUUSD", tf="M15", linked=True),
        dict(chart=3, name="SpikeFadeEA", symbol="NAS100", tf="M1", linked=True),
        dict(chart=4, name="NewBot", symbol="EURUSD", tf="H1", linked=False),
    ],
    positions=[
        dict(ticket=1, magic=9999, symbol="BTCUSD", type="BUY", lots=0.1, open_px=64210.5, sl=0, tp=0, open_time=int(now) - 7200, pl=90.1, mae=-40, mfe=120, comment=""),
        dict(ticket=2, magic=2001, symbol="XAUUSD", type="BUY", lots=0.15, open_px=2381.2, sl=0, tp=2390, open_time=int(now) - 17200, pl=-420.4, mae=-610, mfe=20, comment=""),
    ],
)

ADMIN_STATE = dict(
    accounts=[dict(login=12345678, company="Vantage", server="VantageInternational-Live 3", label="Mock Vantage 50k", updated_at=iso(now - 40))],
    account_tokens=[dict(id=str(uuid.uuid4()), login=12345678, label="Local Mock", token_prefix="pm_ing_mock123...", enabled=True, created_at=iso(now - 3600), last_used_at=iso(now - 40))],
    share_links=[dict(id=str(uuid.uuid4()), label="Mock Shared (%)", token_prefix="pm_shr_mock123...", allowed_logins=[12345678], show_balances=False, show_name=False, enabled=True, expires_at=None, created_at=iso(now - 3600), last_used_at=None)],
)

payload = dict(
    server_time=iso(now),
    auth=dict(role="admin", label="Master Admin", hide_balances=False),
    login=12345678,
    accounts=ADMIN_STATE["accounts"],
    live=dict(payload=live, updated_at=iso(now - 40)),
    equity=eq,
    strategy_curve=curve,
    daily=daily,
    period_stats=[
        dict(magic=9999, strategy="ESCOBAR", n=30, wins=18, losses=12, gross_win=900, gross_loss=400, net=500),
        dict(magic=3001, strategy="SpikeFadeEA", n=20, wins=6, losses=14, gross_win=200, gross_loss=650, net=-450),
    ],
    trades=trades,
    alerts=[
        dict(ts=iso(now - 600), level="crit", text="ORPHAN POSITIONS: VenusGridReplica (#4001) has 2 open position(s)"),
        dict(ts=iso(now - 3600), level="info", text='EA attached: "NewBot" on EURUSD H1'),
    ],
    errors=[],
)


def redacted_payload():
    p = copy.deepcopy(payload)
    bal = p["live"]["payload"]["acct"]["balance"]
    p["auth"] = dict(role="share", label="Mock Shared (%)", hide_balances=True, hide_name=True)
    ac = p["live"]["payload"]["acct"]
    ac["float_pct"] = ac["float"] / bal * 100
    ac["real_day_pct"] = ac["real_day"] / bal * 100
    ac["real_prev_day_pct"] = ac["real_prev_day"] / bal * 100
    ac["real_week_pct"] = ac["real_week"] / bal * 100
    ac["real_month_pct"] = ac["real_month"] / bal * 100
    for k in ("balance", "equity", "margin", "free_margin", "float", "day_pnl", "day_start_equity", "day_max_dd", "real_day", "real_prev_day", "real_week", "real_month", "dd_now", "dd_max", "net_deposits", "fees_all"):
        ac[k] = None
    for s in p["live"]["payload"]["strategies"]:
        for k in ("float", "real_day", "real_prev_day", "real_week", "real_month", "real_all", "best_day", "worst_day", "worst_all", "expectancy"):
            s[k + "_pct"] = (s[k] / bal * 100) if s.get(k) is not None else None
            s[k] = None
        for k in ("lots_buy", "lots_sell", "best_week", "worst_week", "best_all", "max_lots_day", "max_lots", "commission", "swap", "avg_win", "avg_loss", "peak", "cur_dd", "max_dd", "avg_mae", "worst_mae", "avg_mfe"):
            s[k] = None
    for ex in p["live"]["payload"]["exposure"]:
        b, sl = ex["buy"], ex["sell"]
        ex["bias"] = "HEDGED" if b > 0 and sl > 0 and abs(b - sl) < 1e-8 else ("LONG" if b >= sl else "SHORT")
        ex["hedged"] = b > 0 and sl > 0
        ex["float_pct"] = ex["float"] / bal * 100
        ex["buy"] = ex["sell"] = ex["float"] = None
    for pos in p["live"]["payload"]["positions"]:
        pos["pl_pct"] = pos["pl"] / bal * 100
        pos["lots"] = pos["pl"] = pos["mae"] = pos["mfe"] = None
    # same deposit-adjusted maths as supabase/functions/dash redactResponse()
    p["accounts"] = [{k: v for k, v in a.items() if k != "name"} for a in p["accounts"]]
    p["live"]["payload"]["account"].pop("name", None)
    known = [pt["net_dep"] for pt in p["equity"] if pt.get("net_dep") is not None]
    last = None
    nds = []
    for pt in p["equity"]:
        if pt.get("net_dep") is not None:
            last = pt["net_dep"]
        nds.append(last if last is not None else (known[0] if known else 0))
    base_eq = p["equity"][0]["equity"]
    pk = float("-inf")
    for pt, nd in zip(p["equity"], nds):
        flow = nd - nds[0]
        adj = pt["equity"] - nd
        low = min(pt["adj_min"] if pt.get("adj_min") is not None else pt["eq_min"] - nd, adj)
        pk = max(pk, adj)
        pt["eq_ret_pct"] = (pt["equity"] - flow - base_eq) / base_eq * 100
        pt["bal_ret_pct"] = (pt["balance"] - flow - base_eq) / base_eq * 100
        pt["dd_pct"] = (low - pk) / (pk + nd) * 100 if pk + nd > 0 else 0
        pt["balance"] = pt["equity"] = pt["eq_min"] = pt["flt"] = pt["net_dep"] = pt["adj_min"] = None
    first_c = {}
    for c in p["strategy_curve"]:
        first_c.setdefault(c["magic"], c["eq"])
        c["eq_pct"] = (c["eq"] - first_c[c["magic"]]) / bal * 100
        c["real_all"] = c["flt"] = c["eq"] = c["eq_min"] = None
    for d in p["daily"]:
        d["net_pct"] = d["net"] / bal * 100
        d["net"] = None
    for ps in p["period_stats"]:
        ps["pf"] = ps["gross_win"] / ps["gross_loss"] if ps["gross_loss"] > 0 else 999
        ps["net_pct"] = ps["net"] / bal * 100
        for k in ("gross_win", "gross_loss", "net"):
            ps[k] = None
    for tr in p["trades"]:
        tr["result"] = "win" if tr["net"] > 0 else ("loss" if tr["net"] < 0 else "flat")
        tr["net_pct"] = tr["net"] / bal * 100
        tr["lots"] = tr["net"] = tr["mae"] = None
    return p


class H(SimpleHTTPRequestHandler):
    def _send(self, code, data):
        b = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        tok = self.headers.get("x-dash-token")
        if self.path.startswith("/api/dash"):
            if tok == "share":
                return self._send(200, redacted_payload())
            if tok != "test":
                return self._send(401, {"error": "unauthorized"})
            if "redact=1" in self.path:  # Master Admin privacy mode
                p = redacted_payload()
                p["auth"] = dict(role="admin", label="Master Admin", hide_balances=True, hide_name="hide_name=1" in self.path)
                return self._send(200, p)
            return self._send(200, payload)
        if self.path.startswith("/api/admin"):
            if tok != "test":
                return self._send(401, {"error": "unauthorized"})
            return self._send(200, ADMIN_STATE)
        return super().do_GET()

    def do_POST(self):
        if not self.path.startswith("/api/admin"):
            return self._send(404, {"error": "not found"})
        if self.headers.get("x-dash-token") != "test":
            return self._send(401, {"error": "unauthorized"})
        n = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(n) if n > 0 else b"{}")
        act = body.get("action")
        if act == "create_ingest_token":
            tok = "pm_ing_" + secrets.token_hex(16)
            rec = dict(id=str(uuid.uuid4()), login=int(body["login"]), label=body.get("label", ""), token_prefix=tok[:14] + "...", enabled=True, created_at=iso(time.time()), last_used_at=None)
            ADMIN_STATE["account_tokens"].insert(0, rec)
            return self._send(201, {"ok": True, "token": tok, "record": rec})
        if act == "toggle_ingest_token":
            for t in ADMIN_STATE["account_tokens"]:
                if t["id"] == body.get("id"):
                    t["enabled"] = bool(body.get("enabled"))
                    return self._send(200, {"ok": True, "record": t})
            return self._send(404, {"error": "not found"})
        if act == "delete_ingest_token":
            ADMIN_STATE["account_tokens"] = [t for t in ADMIN_STATE["account_tokens"] if t["id"] != body.get("id")]
            return self._send(200, {"ok": True})
        if act == "create_share_link":
            tok = "pm_shr_" + secrets.token_hex(14)
            rec = dict(id=str(uuid.uuid4()), label=body.get("label", ""), token_prefix=tok[:14] + "...", allowed_logins=body.get("allowed_logins", []), show_balances=bool(body.get("show_balances")), enabled=True, expires_at=None, created_at=iso(time.time()), last_used_at=None)
            ADMIN_STATE["share_links"].insert(0, rec)
            return self._send(201, {"ok": True, "token": tok, "record": rec})
        if act == "update_share_link":
            for sh in ADMIN_STATE["share_links"]:
                if sh["id"] == body.get("id"):
                    if "show_balances" in body:
                        sh["show_balances"] = bool(body["show_balances"])
                    if "enabled" in body:
                        sh["enabled"] = bool(body["enabled"])
                    return self._send(200, {"ok": True, "record": sh})
            return self._send(404, {"error": "not found"})
        if act == "delete_share_link":
            ADMIN_STATE["share_links"] = [sh for sh in ADMIN_STATE["share_links"] if sh["id"] != body.get("id")]
            return self._send(200, {"ok": True})
        if act == "update_account_label":
            for a in ADMIN_STATE["accounts"]:
                if a["login"] == int(body.get("login", 0)):
                    a["label"] = body.get("label", "") or None
                    return self._send(200, {"ok": True, "record": a})
            return self._send(404, {"error": "account not found"})
        return self._send(400, {"error": "unknown action"})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dashboard"))
    ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
