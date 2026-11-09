# Mock of the "dash" edge function + static server, to develop the dashboard with no backend.
# Run:  python3 tools/mock_dash_api.py   then open http://127.0.0.1:8765/index.html
# On the login screen use API base  http://127.0.0.1:8765/api  and key  test
import json, math, random, time, datetime as D
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
random.seed(7)
now = time.time()
def iso(t): return D.datetime.fromtimestamp(t, D.timezone.utc).isoformat()
strats = [
 dict(magic=9999, name="ESCOBAR", sym="BTCUSD"), dict(magic=2001, name="SatoriReplica", sym="XAUUSD"),
 dict(magic=3001, name="SpikeFadeEA", sym="NAS100"), dict(magic=4001, name="VenusGridReplica", sym="XAUUSD"),
 dict(magic=0, name="Manual trades", sym="EURUSD")]
eq=[]; bal=50000; e=50000
for i in range(7*24*4):
    t = now - (7*24*4-i)*900
    bal += random.gauss(4, 30); e = bal + random.gauss(-60, 120)
    eq.append(dict(ts=iso(t), balance=round(bal,2), equity=round(e,2), eq_min=round(e-abs(random.gauss(0,60)),2), flt=round(e-bal,2)))
curve=[]
for s in strats[:4]:
    v=0
    for i in range(7*24):
        t=now-(7*24-i)*3600; v+=random.gauss(3 if s['magic']!=3001 else -2, 25)
        curve.append(dict(magic=s['magic'], ts=iso(t), real_all=v, flt=0, eq=v, eq_min=v-5))
daily=[]
for d in range(40):
    day=(D.date.today()-D.timedelta(days=40-d))
    if day.weekday()>=5: continue
    for s in strats[:4]:
        daily.append(dict(day=day.isoformat(), magic=s['magic'], net=round(random.gauss(30,120),2), n=random.randint(1,9), wins=random.randint(0,5)))
trades=[]
for i in range(120):
    s=random.choice(strats[:4]); ct=now-i*3600*1.3
    trades.append(dict(pos_id=1000+i, magic=s['magic'], strategy=s['name'], symbol=s['sym'], dir=random.choice([1,-1]), lots=0.1, close_time=iso(ct), hold_sec=random.randint(60,40000), mae=-abs(random.gauss(0,80)), net=round(random.gauss(15,90),2)))
def strat_json(s, i):
    pos = [3,5,0,2,1][i]
    return dict(magic=s['magic'], name=s['name'], ea=s['name'], link="symbol", cands="", status=["RUNNING","RUNNING","RUNNING","ORPHAN","MANUAL"][i],
      symbols=s['sym'], attached=i<3, pos=pos, lots_buy=0.3*pos, lots_sell=0.0, float=[185.2,-640.5,0,-210,12][i],
      best_day=[310,40,0,15,20][i], worst_day=[-95,-910,0,-300,-4][i], best_week=400, worst_week=-950, best_all=900, worst_all=-1450,
      max_pos_day=8, max_lots_day=0.8, max_pos=12, max_lots=1.2, real_day=[240,-120,0,0,0][i], real_prev_day=50, real_week=[800,300,-450,10,0][i],
      real_month=[2100,900,-600,40,25][i], real_all=[5400,2100,-300,80,25][i], commission=-55, swap=-12, trades=[124,300,58,20,3][i], wins=70, losses=54,
      win_rate=[58,71,41,60,66][i], pf=[1.62,1.31,0.82,1.1,2][i], avg_win=40, avg_loss=-35, expectancy=[12,4,-5,1,8][i], sharpe=[1.8,1.1,-0.6,0.4,0][i],
      peak=5600, cur_dd=[120,640,450,210,0][i], cur_dd_pct=[0.24,1.25,0.9,0.4,0][i], max_dd=[1450,2400,900,300,10][i], max_dd_pct=[2.9,4.8,1.8,0.6,0.02][i],
      days_since_peak=[3.2,8.1,12,1,0][i], consec_loss=[2,0,11,1,0][i], max_consec_loss=[7,5,11,3,1][i], avg_hold_min=45, avg_mae=-40, worst_mae=-400, avg_mfe=60,
      first_deal=0,last_deal=0,first_seen=0)
live = dict(v=1, ts=int(now), utc=int(now), account=dict(login=12345678, server="VantageInternational-Live 3", company="Vantage International Group Limited", currency="USD", name="Deep", srv_offset=7200, leverage=500),
  acct=dict(balance=51880, equity=51240.12, margin=820, free_margin=50420, margin_level=6248.8, float=-653.3, day_pnl=410.2, day_pnl_pct=0.82, day_start_equity=50830,
    day_max_dd=1050, day_max_dd_pct=2.06, real_day=120, real_prev_day=-80, real_week=1120, real_month=2960, dd_now=620, dd_now_pct=1.2, dd_max=2200, dd_max_pct=4.3,
    net_deposits=50000, fees_all=-12.5, connected=True, algo_enabled=True),
  strategies=[strat_json(s,i) for i,s in enumerate(strats)],
  exposure=[dict(symbol="XAUUSD", buy=1.05, sell=0.3, float=-850.5), dict(symbol="BTCUSD", buy=0.3, sell=0, float=185.2)],
  attached=[dict(chart=1,name="ESCOBAR",symbol="BTCUSD",tf="M5",linked=True), dict(chart=2,name="SatoriReplica",symbol="XAUUSD",tf="M15",linked=True), dict(chart=3,name="SpikeFadeEA",symbol="NAS100",tf="M1",linked=True), dict(chart=4,name="NewBot",symbol="EURUSD",tf="H1",linked=False)],
  positions=[dict(ticket=1,magic=9999,symbol="BTCUSD",type="BUY",lots=0.1,open_px=64210.5,sl=0,tp=0,open_time=int(now)-7200,pl=90.1,mae=-40,mfe=120,comment=""),
             dict(ticket=2,magic=2001,symbol="XAUUSD",type="BUY",lots=0.15,open_px=2381.2,sl=0,tp=2390,open_time=int(now)-17200,pl=-420.4,mae=-610,mfe=20,comment="")])
payload = dict(server_time=iso(now), login=12345678, accounts=[dict(login=12345678, company="Vantage", server="VantageInternational-Live 3")],
  live=dict(payload=live, updated_at=iso(now-40)), equity=eq, strategy_curve=curve, daily=daily,
  period_stats=[dict(magic=9999,strategy="ESCOBAR",n=30,wins=18,losses=12,gross_win=900,gross_loss=400,net=500),dict(magic=3001,strategy="SpikeFadeEA",n=20,wins=6,losses=14,gross_win=200,gross_loss=650,net=-450)],
  trades=trades, alerts=[dict(ts=iso(now-600),level="crit",text="ORPHAN POSITIONS: VenusGridReplica (#4001) has 2 open position(s)"),dict(ts=iso(now-3600),level="info",text="EA attached: \"NewBot\" on EURUSD H1")], errors=[])
class H(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/dash"):
            if self.headers.get("x-dash-token") != "test": self.send_response(401); self.end_headers(); self.wfile.write(b'{"error":"unauthorized"}'); return
            b=json.dumps(payload).encode(); self.send_response(200); self.send_header("Content-Type","application/json"); self.end_headers(); self.wfile.write(b); return
        return super().do_GET()
    def log_message(self,*a): pass
import os; os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "dashboard"))
ThreadingHTTPServer(("127.0.0.1",8765),H).serve_forever()
