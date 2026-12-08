//+------------------------------------------------------------------+
//|                                            PortfolioMonitor.mq5  |
//|  Monitors EVERY expert advisor running on this MT5 account.      |
//|                                                                  |
//|  - Auto-discovers EAs: scans all charts of this terminal and all |
//|    magic numbers in open positions + deal history. Nothing to    |
//|    configure when you add or remove bots.                        |
//|  - Per-strategy + account statistics (day/week/month P&L, best / |
//|    worst float, drawdowns, PF, win rate, streaks, MAE/MFE ...)   |
//|  - Telegram: status report every hour + instant alerts +         |
//|    daily / weekly / monthly reports.                             |
//|  - Pushes everything to the web dashboard (Supabase).            |
//|                                                                  |
//|  Attach to ONE chart only (any symbol / timeframe).              |
//|  Tools > Options > Expert Advisors > Allow WebRequest for:       |
//|     https://api.telegram.org                                     |
//|     https://nliyfpizsvrypakkiart.supabase.co                     |
//+------------------------------------------------------------------+
#property copyright   "EA Portfolio Monitor"
#property version     "1.16"
#property description "Attach to ONE chart. Auto-discovers every EA on this account,"
#property description "tracks performance, sends Telegram reports/alerts and feeds the web dashboard."

#include <Generic\HashMap.mqh>

//==================================================================== INPUTS
input group "=== Telegram ==="
input string InpTgToken        = "";     // Bot token (from @BotFather)
input string InpTgChatId       = "";     // Chat ID (user / group / channel)
input bool   InpStatusOnChange = true;   // Send status update when positions open or close (10s batched)
input int    InpReportEveryMin = 60;     // Status update every N minutes while open (0 = change-only)
input bool   InpSkipFlatReports = true;  // Skip periodic/startup status when flat with 0 positions
input bool   InpHourlyDetailed = false;  // Status report format: detailed (false = vital summary only)
input int    InpTzOffsetMin    = 330;    // Your time zone vs GMT in minutes (IST = 330)
input bool   InpDailyReport    = true;   // Daily close report (broker day)
input bool   InpWeeklyReport   = true;   // Weekly report
input bool   InpMonthlyReport  = true;   // Monthly report
input bool   InpMsgOnClose     = false;  // Message on every closed position (noisy with grids)
input int    InpMaxPosLines    = 5;      // List positions one by one if a strategy has <= N

input group "=== Web dashboard ==="
input string InpDashUrl        = "https://nliyfpizsvrypakkiart.supabase.co/functions/v1/ingest"; // Ingest URL
input string InpDashToken      = "";     // Ingest token
input int    InpPushSec        = 60;     // Push interval, seconds

input group "=== Alerts ==="
input double InpDailyLossPct   = 3.0;    // Daily loss alert, % of day-start equity (0 = off)
input double InpAcctDDPct      = 10.0;   // Account drawdown alert, % from equity peak (0 = off)
input double InpStratFloatPct  = 3.0;    // Strategy floating-loss alert, % of balance (0 = off)
input double InpMarginLvlPct   = 300;    // Margin level alert below %, (0 = off)
input int    InpCooldownMin    = 60;     // Repeat the same alert at most every N minutes

input group "=== Discovery ==="
input string InpNameOverrides  = "";     // Optional fixed names, e.g. 9999=ESCOBAR,2001=Satori (names set in the dashboard win)
input string InpMagicGroups    = "";     // Merge magics into one strategy, e.g. 2078-2096=Leo or 100-118=Leo@ChartEAName
input int    InpHideIdleDays   = 30;     // Hide stopped strategies idle > N days from Telegram

input group "=== Chart panel ==="
input bool   InpShowPanel      = true;   // Show panel on chart
input int    InpPanelX         = 8;      // Panel X
input int    InpPanelY         = 20;     // Panel Y
input int    InpFontSize       = 8;      // Panel font size

#define TRADE_BATCH 300

//==================================================================== STRATEGY RECORD
struct SStrat
{
   long     magic;
   string   name, link, cands, symbols, lastComment, status;
   bool     attached, orphanAlerted;
   datetime firstSeen, firstDeal, lastDeal;
   // live
   int      pos;
   double   lotsB, lotsS, flt;
   // floating extremes
   double   bestDay, worstDay, bestWeek, worstWeek, bestAll, worstAll;
   int      maxPosDay, maxPosAll;
   double   maxLotsDay, maxLotsAll;
   // realized (from history)
   double   rDay, rPrevDay, rWeek, rMonth, rAll, comm, swp;
   int      trades, tradesDay, wins, losses, consecL, maxConsecL, nExc;
   double   grossW, grossL, sumHold, sumMae, worstMae, sumMfe, sharpe;
   // drawdown on (realized + floating) curve
   double   peak, maxDD, curDD;
   datetime peakTime;
   // scratch for history pass
   double   hcum, hpeak, hdd;
   datetime hpeakTime;

   void Init(long m)
   {
      magic = m; name = ""; link = ""; cands = ""; symbols = ";"; lastComment = ""; status = "";
      attached = false; orphanAlerted = false; firstSeen = 0;
      pos = 0; lotsB = 0; lotsS = 0; flt = 0;
      bestDay = 0; worstDay = 0; bestWeek = 0; worstWeek = 0; bestAll = 0; worstAll = 0;
      maxPosDay = 0; maxPosAll = 0; maxLotsDay = 0; maxLotsAll = 0;
      peak = 0; maxDD = 0; curDD = 0; peakTime = 0;
      ResetHist();
   }
   void ResetHist()
   {
      firstDeal = 0; lastDeal = 0;
      rDay = 0; rPrevDay = 0; rWeek = 0; rMonth = 0; rAll = 0; comm = 0; swp = 0;
      trades = 0; tradesDay = 0; wins = 0; losses = 0; consecL = 0; maxConsecL = 0; nExc = 0;
      grossW = 0; grossL = 0; sumHold = 0; sumMae = 0; worstMae = 0; sumMfe = 0; sharpe = 0;
      hcum = 0; hpeak = 0; hdd = 0; hpeakTime = 0;
   }
};

//==================================================================== GLOBALS
SStrat               g_S[];
int                  g_nS = 0;
CHashMap<long,int>   g_sIdx;
CHashMap<long,string> g_ovr;
CHashMap<long,string> g_dashNames;        // names chosen in the dashboard (sent back by ingest)
string               g_dashNamesRaw = "";
bool                 g_dashKnown = false;   // the backend has answered with its name list at least once
long                 g_grpFrom[], g_grpTo[], g_grpCanon[];
string               g_grpName[], g_grpChart[];
int                  g_nGrp = 0;

// deals (time ordered) : strategy index, -1 = account-level fee/charge
datetime g_dTime[]; double g_dNet[]; int g_dS[]; int g_nd = 0;

// positions aggregated from history
long     g_pId[]; int g_pS[]; string g_pSym[]; int g_pDir[];
datetime g_pOpen[], g_pClose[];
double   g_pIn[], g_pOut[], g_pInPx[], g_pOutPx[], g_pNet[];
int      g_np = 0;
CHashMap<long,int> g_pIdx;
int      g_closed[]; int g_nc = 0;

// currently open positions
ulong    g_oTk[]; long g_oMagic[], g_oPid[]; string g_oSym[], g_oCmt[]; double g_oVol[], g_oPl[], g_oPx[], g_oSl[], g_oTp[];
int      g_oType[]; datetime g_oTime[]; int g_oN = 0;
CHashMap<long,int> g_openIds;
long     g_posSig = 0, g_prevSig = -1;

// MAE / MFE per position (persisted)
long     g_xId[], g_xMagic[]; double g_xMae[], g_xMfe[]; bool g_xDirty[];
CHashMap<long,int> g_xIdx;

// symbol exposure
string   g_eSym[]; double g_eB[], g_eSl[], g_eF[]; int g_eN = 0;

// attached EAs (chart scan)
long     g_aChart[]; string g_aName[], g_aSym[], g_aTf[]; int g_aN = 0;

// account
long     g_login = 0;
string   g_cur = "$";
double   g_bal = 0, g_eq = 0, g_margin = 0, g_freeMargin = 0, g_ml = 0, g_flt = 0;
double   g_cashAll = 0, g_cashToday = 0, g_feesAll = 0;
double   g_acctRealDay = 0, g_acctRealPrevDay = 0, g_acctRealWeek = 0, g_acctRealMonth = 0;
double   g_peakAdj = 0, g_maxDDAdj = 0, g_maxDDPct = 0, g_ddNow = 0, g_ddNowPct = 0;
datetime g_dayKey = 0, g_weekKey = 0, g_monthKey = 0;
double   g_dayStartEq = 0, g_dayPeakAdj = 0, g_dayMaxDD = 0, g_dayMaxDDPct = 0, g_dayPnl = 0, g_dayPnlPct = 0;
bool     g_dllAlerted = false;
int      g_srvOffset = 0;

// state
int      g_db = INVALID_HANDLE;
bool     g_initDone = false, g_dirty = true;
datetime g_lastRecalc = 0, g_ddHoldUntil = 0;
datetime g_lastScan = 0, g_lastSave = 0, g_lastPanel = 0, g_lastPush = 0, g_lastSnapSave = 0, g_quietUntil = 0;
long     g_lastSlot = 0, g_lastSnap5 = 0;
long     g_tgSig = 0; int g_tgClosed = 0;
bool     g_tgSeeded = false;
datetime g_tgFirstChg = 0, g_tgLastChg = 0;
datetime g_tradeCursor = 0;
int      g_pushEvery = 60, g_pushFail = 0;
bool     g_push4014 = false, g_tg4014 = false;
datetime g_discSince = 0; bool g_connAlert = false, g_algoAlert = false;
CHashMap<string,long> g_cool;
ulong    g_pendDeals[];

// telegram queue
string   g_tgQ[]; int g_tgTries[]; datetime g_tgNext = 0;
// alerts waiting to be pushed to the dashboard (JSON objects)
string   g_dashAlerts[];

// panel
int      g_rowH = 14; double g_cw = 7; int g_panelRows = 0;

// emoji
string E_RUN, E_STOP, E_WARN, E_MAN, E_UNK, E_CHART, E_CAL, E_SIREN, E_INFO, E_OK, E_X, E_UP, E_DN, E_DOT, E_LINE;

//==================================================================== SMALL HELPERS
string U(uint cp)
{
   if(cp < 0x10000) return ShortToString((ushort)cp);
   cp -= 0x10000;
   return ShortToString((ushort)(0xD800 + (cp >> 10))) + ShortToString((ushort)(0xDC00 + (cp & 0x3FF)));
}
void InitEmoji()
{
   E_RUN = U(0x25B6) + U(0xFE0F);  E_STOP = U(0x23F9) + U(0xFE0F); E_WARN = U(0x26A0) + U(0xFE0F);
   E_MAN = U(0x1F464);              E_UNK = U(0x2754);               E_CHART = U(0x1F4CA);
   E_CAL = U(0x1F5D3) + U(0xFE0F);  E_SIREN = U(0x1F6A8);            E_INFO = U(0x2139) + U(0xFE0F);
   E_OK = U(0x2705);                E_X = U(0x274C);                 E_UP = U(0x2191); E_DN = U(0x2193);
   E_DOT = U(0x2022);
   E_LINE = ""; for(int i = 0; i < 16; i++) E_LINE += U(0x2500);
}

datetime ServerNow() { datetime t = TimeTradeServer(); if(t == 0) t = TimeCurrent(); return t; }
datetime LocalNow()  { return TimeGMT() + InpTzOffsetMin * 60; }
datetime DayStart(datetime t)  { long x = (long)t; return (datetime)(x - x % 86400); }
datetime WeekStart(datetime t) { MqlDateTime d; TimeToStruct(t, d); return DayStart(t) - ((d.day_of_week + 6) % 7) * 86400; }
datetime MonthStart(datetime t){ MqlDateTime d; TimeToStruct(t, d); d.day = 1; d.hour = 0; d.min = 0; d.sec = 0; return StructToTime(d); }
bool     IsWeekday(datetime t) { MqlDateTime d; TimeToStruct(t, d); return d.day_of_week >= 1 && d.day_of_week <= 5; }
string   TzLabel()
{
   if(InpTzOffsetMin == 330) return "IST";
   int m = InpTzOffsetMin; string sg = m < 0 ? "-" : "+"; if(m < 0) m = -m;
   return "GMT" + sg + IntegerToString(m / 60) + (m % 60 != 0 ? ":" + StringFormat("%02d", m % 60) : "");
}
string LocalStr() { return TimeToString(LocalNow(), TIME_DATE | TIME_MINUTES) + " " + TzLabel(); }

string Thou(double v, int dig)
{
   string s = DoubleToString(MathAbs(v), dig);
   int dot = StringFind(s, ".");
   string ip = (dot >= 0) ? StringSubstr(s, 0, dot) : s;
   string fp = (dot >= 0) ? StringSubstr(s, dot) : "";
   string out = "";
   int n = StringLen(ip);
   for(int i = 0; i < n; i++)
   {
      out += StringSubstr(ip, i, 1);
      int rem = n - 1 - i;
      if(rem > 0 && rem % 3 == 0) out += ",";
   }
   return (v < 0 ? "-" : "") + out + fp;
}
string Money(double v, bool sign = true)
{
   if(!MathIsValidNumber(v)) return "n/a";
   if(MathAbs(v) < 0.005) v = 0;
   string s = g_cur + Thou(MathAbs(v), 2);
   if(v < 0) return "-" + s;
   if(sign && v > 0) return "+" + s;
   return s;
}
string Pct(double v, bool sign = true)
{
   if(!MathIsValidNumber(v)) return "n/a";
   return (sign && v > 0.004 ? "+" : "") + DoubleToString(v, 2) + "%";
}
double PctBal(double v) { return g_bal > 0 ? v / g_bal * 100.0 : 0; }
string Lots(double v)   { return DoubleToString(v, 2); }
string HoldStr(long sec)
{
   if(sec < 0) sec = 0;
   long d = sec / 86400, h = (sec % 86400) / 3600, m = (sec % 3600) / 60;
   if(d > 0) return IntegerToString(d) + "d " + IntegerToString(h) + "h";
   if(h > 0) return IntegerToString(h) + "h " + IntegerToString(m) + "m";
   return IntegerToString(m) + "m";
}
int SymbolDigits(const string sym)
{
   if(sym == "") return 5;
   long dgL = 5;
   if(!SymbolInfoInteger(sym, SYMBOL_DIGITS, dgL) || dgL < 0 || dgL > 8) return 5;
   return (int)dgL;
}
string UrlOrigin(const string url)
{
   string u = url; StringTrimLeft(u); StringTrimRight(u);
   int p = StringFind(u, "://");
   if(p < 0) return u;
   int s = StringFind(u, "/", p + 3);
   return (s >= 0) ? StringSubstr(u, 0, s) : u;
}
string PriceStr(string sym, double px)
{
   return DoubleToString(px, SymbolDigits(sym));
}
string TfStr(ENUM_TIMEFRAMES tf) { string s = EnumToString(tf); StringReplace(s, "PERIOD_", ""); return s; }
string HtmlEsc(string s) { StringReplace(s, "&", "&amp;"); StringReplace(s, "<", "&lt;"); StringReplace(s, ">", "&gt;"); return s; }
string Sq(string s) { StringReplace(s, "'", "''"); return s; }
string Norm(string s)
{
   StringToLower(s);
   StringReplace(s, " ", ""); StringReplace(s, "_", ""); StringReplace(s, "-", ""); StringReplace(s, ".", "");
   return s;
}
string StripTags(string s)
{
   string o = ""; bool inTag = false; int n = StringLen(s);
   for(int i = 0; i < n; i++)
   {
      ushort c = StringGetCharacter(s, i);
      if(c == '<') { inTag = true; continue; }
      if(c == '>' && inTag) { inTag = false; continue; }
      if(!inTag) o += ShortToString(c);
   }
   StringReplace(o, "&lt;", "<"); StringReplace(o, "&gt;", ">"); StringReplace(o, "&amp;", "&");
   return o;
}

// ---- JSON helpers
string JEsc(const string s)
{
   string o = ""; int n = StringLen(s);
   for(int i = 0; i < n; i++)
   {
      ushort c = StringGetCharacter(s, i);
      if(c == '"')       o += "\\\"";
      else if(c == '\\') o += "\\\\";
      else if(c == '\n') o += "\\n";
      else if(c == '\r') o += "\\r";
      else if(c == '\t') o += "\\t";
      else if(c < 0x20)  o += StringFormat("\\u%04x", c);
      else               o += ShortToString(c);
   }
   return o;
}
string JS(string k, string v)            { return "\"" + k + "\":\"" + JEsc(v) + "\""; }
string JD(string k, double v, int d = 2) { return "\"" + k + "\":" + (MathIsValidNumber(v) ? DoubleToString(v, d) : "null"); }
string JI(string k, long v)              { return "\"" + k + "\":" + IntegerToString(v); }
string JB(string k, bool v)              { return "\"" + k + "\":" + (v ? "true" : "false"); }
// Reads a non-negative integer field from a flat JSON response; returns def if missing or not a number
long JGetLong(const string js, const string k, long def)
{
   int p = StringFind(js, "\"" + k + "\":");
   if(p < 0) return def;
   p += StringLen(k) + 3;
   int n = StringLen(js), e = p;
   while(e < n) { ushort c = StringGetCharacter(js, e); if(c < '0' || c > '9') break; e++; }
   if(e == p) return def;
   return StringToInteger(StringSubstr(js, p, e - p));
}
int HexVal(ushort c)
{
   if(c >= '0' && c <= '9') return c - '0';
   if(c >= 'a' && c <= 'f') return c - 'a' + 10;
   if(c >= 'A' && c <= 'F') return c - 'A' + 10;
   return -1;
}
// Reads a string field from a flat JSON response (handles \" \\ \/ \n \r \t \uXXXX). False if missing.
bool JGetStr(const string js, const string k, string &out)
{
   out = "";
   int p = StringFind(js, "\"" + k + "\":\"");
   if(p < 0) return false;
   p += StringLen(k) + 4;
   int n = StringLen(js);
   while(p < n)
   {
      ushort c = StringGetCharacter(js, p);
      if(c == '"') return true;
      if(c == '\\' && p + 1 < n)
      {
         ushort x = StringGetCharacter(js, p + 1);
         p += 2;
         if(x == 'n')      out += "\n";
         else if(x == 't') out += "\t";
         else if(x == 'r') out += "\r";
         else if(x == 'u' && p + 4 <= n)
         {
            int v = 0; bool ok = true;
            for(int i = 0; i < 4; i++) { int h = HexVal(StringGetCharacter(js, p + i)); if(h < 0) { ok = false; break; } v = v * 16 + h; }
            if(ok) { out += ShortToString((ushort)v); p += 4; }
         }
         else out += ShortToString(x);   // \" \\ \/ and anything else literally
         continue;
      }
      out += ShortToString(c);
      p++;
   }
   return false;   // unterminated string
}

//==================================================================== STRATEGY REGISTRY
void Notify(string level, string key, string text, int cooldownMin);

bool ParsePosLong(string s, long &out)
{
   StringTrimLeft(s); StringTrimRight(s);
   int len = StringLen(s);
   if(len == 0) return false;
   for(int i = 0; i < len; i++)
   {
      ushort c = StringGetCharacter(s, i);
      if(c < '0' || c > '9') return false;
   }
   out = StringToInteger(s);
   return out > 0;
}
long GroupMagic(long m)
{
   if(m <= 0) return m;
   for(int i = 0; i < g_nGrp; i++)
      if(m >= g_grpFrom[i] && m <= g_grpTo[i]) return g_grpCanon[i];
   return m;
}
bool FindGroupByCanon(long canon, string &name, string &chartName)
{
   for(int i = 0; i < g_nGrp; i++)
      if(g_grpCanon[i] == canon) { name = g_grpName[i]; chartName = g_grpChart[i]; return true; }
   return false;
}
bool GroupChartMatch(const string chartEa, const string grpName, const string grpChart)
{
   if(chartEa == "") return false;
   if(grpChart != "") return chartEa == grpChart;
   return chartEa == grpName || Norm(chartEa) == Norm(grpName);
}
void ParseMagicGroups()
{
   g_nGrp = 0;
   ArrayResize(g_grpFrom, 0); ArrayResize(g_grpTo, 0); ArrayResize(g_grpCanon, 0);
   ArrayResize(g_grpName, 0); ArrayResize(g_grpChart, 0);
   if(InpMagicGroups == "") return;
   string items[];
   int n = StringSplit(InpMagicGroups, ',', items);
   for(int i = 0; i < n; i++)
   {
      string item = items[i];
      StringTrimLeft(item); StringTrimRight(item);
      if(item == "") continue;
      int eq = StringFind(item, "=");
      if(eq <= 0) { PrintFormat("PortfolioMonitor: ignoring invalid InpMagicGroups entry \"%s\" (expected range=Name)", item); continue; }
      string lhs = StringSubstr(item, 0, eq), rhs = StringSubstr(item, eq + 1);
      StringTrimLeft(lhs); StringTrimRight(lhs); StringTrimLeft(rhs); StringTrimRight(rhs);
      if(lhs == "" || rhs == "") { PrintFormat("PortfolioMonitor: ignoring invalid InpMagicGroups entry \"%s\"", item); continue; }
      string disp = rhs, chart = "";
      int at = StringFind(rhs, "@");
      if(at >= 0)
      {
         disp = StringSubstr(rhs, 0, at);
         chart = StringSubstr(rhs, at + 1);
         StringTrimLeft(disp); StringTrimRight(disp);
         StringTrimLeft(chart); StringTrimRight(chart);
      }
      if(disp == "") { PrintFormat("PortfolioMonitor: ignoring InpMagicGroups entry \"%s\" (empty name)", item); continue; }

      long sharedCanon = 0;
      for(int g = 0; g < g_nGrp; g++)
      {
         if(g_grpName[g] == disp)
         {
            sharedCanon = g_grpCanon[g];
            if(chart == "" && g_grpChart[g] != "") chart = g_grpChart[g];
            break;
         }
      }

      string specs[];
      int ns = StringSplit(lhs, ';', specs);
      for(int j = 0; j < ns; j++)
      {
         string sp = specs[j];
         StringTrimLeft(sp); StringTrimRight(sp);
         if(sp == "") continue;
         long a = 0, b = 0;
         int dash = StringFind(sp, "-");
         if(dash < 0)
         {
            if(!ParsePosLong(sp, a)) { PrintFormat("PortfolioMonitor: ignoring bad magic \"%s\" in InpMagicGroups", sp); continue; }
            b = a;
         }
         else
         {
            if(!ParsePosLong(StringSubstr(sp, 0, dash), a) || !ParsePosLong(StringSubstr(sp, dash + 1), b))
            { PrintFormat("PortfolioMonitor: ignoring bad range \"%s\" in InpMagicGroups", sp); continue; }
            if(a > b) { long tmp = a; a = b; b = tmp; }
         }
         if(sharedCanon == 0) sharedCanon = a;
         int idx = g_nGrp++;
         ArrayResize(g_grpFrom, g_nGrp); ArrayResize(g_grpTo, g_nGrp); ArrayResize(g_grpCanon, g_nGrp);
         ArrayResize(g_grpName, g_nGrp); ArrayResize(g_grpChart, g_nGrp);
         g_grpFrom[idx] = a; g_grpTo[idx] = b; g_grpCanon[idx] = sharedCanon;
         g_grpName[idx] = disp; g_grpChart[idx] = chart;
      }
   }
   if(g_nGrp > 0) PrintFormat("PortfolioMonitor: loaded %d magic group rule(s)", g_nGrp);
}

int EnsureStrategy(long magic)
{
   magic = GroupMagic(magic);
   int i;
   if(g_sIdx.TryGetValue(magic, i)) return i;
   i = g_nS;
   ArrayResize(g_S, i + 1, 32);
   g_S[i].Init(magic);
   g_S[i].firstSeen = ServerNow();
   if(magic == 0) { g_S[i].name = "Manual trades"; g_S[i].link = "manual"; }
   g_nS++;
   g_sIdx.Add(magic, i);
   if(g_initDone && magic != 0)
   {
      string gn, gc;
      if(FindGroupByCanon(magic, gn, gc))
         Notify("info", "", "New strategy group detected: \"" + gn + "\" (#" + IntegerToString(magic) + ")", 0);
      else
         Notify("info", "", "New strategy detected: magic #" + IntegerToString(magic) + " - will be named once matched to its chart", 0);
   }
   return i;
}
void AddSymbol(int s, string sym)
{
   if(sym == "") return;
   if(StringFind(g_S[s].symbols, ";" + sym + ";") < 0) g_S[s].symbols += sym + ";";
}
string SymList(int s)
{
   string x = g_S[s].symbols;
   if(StringLen(x) <= 1) return "";
   x = StringSubstr(x, 1, StringLen(x) - 2);
   StringReplace(x, ";", ",");
   return x;
}
string SName(int s)
{
   if(g_S[s].name != "") return g_S[s].name;
   if(g_S[s].cands != "") return "? (" + g_S[s].cands + ")";
   return "Magic " + IntegerToString(g_S[s].magic);
}
int StatusRank(string st)
{
   if(st == "RUNNING") return 0; if(st == "RUNNING?") return 1; if(st == "ORPHAN") return 2;
   if(st == "MANUAL") return 3; return 4;
}
string StatusIcon(string st)
{
   if(st == "RUNNING") return E_RUN; if(st == "RUNNING?") return E_UNK; if(st == "ORPHAN") return E_WARN;
   if(st == "MANUAL") return E_MAN; return E_STOP;
}
double PF(int s)      { return g_S[s].grossL > 0 ? g_S[s].grossW / g_S[s].grossL : (g_S[s].grossW > 0 ? 999 : 0); }
double WinRate(int s) { return g_S[s].trades > 0 ? 100.0 * g_S[s].wins / g_S[s].trades : 0; }

void ParseOverrides()
{
   g_ovr.Clear();
   if(InpNameOverrides == "") return;
   string parts[];
   int n = StringSplit(InpNameOverrides, ',', parts);
   for(int i = 0; i < n; i++)
   {
      string kv[];
      if(StringSplit(parts[i], '=', kv) != 2) continue;
      string k = kv[0], v = kv[1];
      StringTrimLeft(k); StringTrimRight(k); StringTrimLeft(v); StringTrimRight(v);
      if(k == "" || v == "") continue;
      g_ovr.Add(StringToInteger(k), v);
   }
}

// Names chosen in the dashboard, as sent by ingest: one "magic<TAB>name" per line.
void LinkStrategies();
void UpdateStatus(int s);
void ApplyDashNames(const string raw)
{
   bool first = !g_dashKnown;
   g_dashKnown = true;
   if(!first && raw == g_dashNamesRaw) return;   // unchanged (the usual case: every upload returns the list)
   g_dashNamesRaw = raw;
   g_dashNames.Clear();
   string lines[];
   int n = StringSplit(raw, '\n', lines);
   for(int i = 0; i < n; i++)
   {
      int t = StringFind(lines[i], "\t");
      if(t <= 0) continue;
      long m = StringToInteger(StringSubstr(lines[i], 0, t));
      string v = StringSubstr(lines[i], t + 1);
      StringTrimLeft(v); StringTrimRight(v);
      if(m > 0 && v != "") g_dashNames.Add(m, v);
   }
   LinkStrategies();
   for(int s = 0; s < g_nS; s++) UpdateStatus(s);
}

//==================================================================== DATABASE
double KvGet(string k, double def)
{
   int r = DatabasePrepare(g_db, "SELECT v FROM kv WHERE k='" + k + "'");
   if(r == INVALID_HANDLE) return def;
   double v = def;
   if(DatabaseRead(r)) DatabaseColumnDouble(r, 0, v);
   DatabaseFinalize(r);
   return v;
}
void KvSet(string k, double v)
{
   DatabaseExecute(g_db, "INSERT OR REPLACE INTO kv(k,v) VALUES('" + k + "'," + StringFormat("%.12g", v) + ")");
}
bool DbOpen()
{
   string fn = "PortfolioMonitor_" + IntegerToString(g_login) + ".sqlite";
   g_db = DatabaseOpen(fn, DATABASE_OPEN_READWRITE | DATABASE_OPEN_CREATE | DATABASE_OPEN_COMMON);
   if(g_db == INVALID_HANDLE) { PrintFormat("PortfolioMonitor: database open failed, error %d", GetLastError()); return false; }
   DatabaseExecute(g_db, "CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v REAL)");
   DatabaseExecute(g_db, "CREATE TABLE IF NOT EXISTS strat(magic INTEGER PRIMARY KEY, name TEXT, link TEXT, symbols TEXT,"
                         " first_seen INTEGER, best_day REAL, worst_day REAL, best_week REAL, worst_week REAL, best_all REAL,"
                         " worst_all REAL, max_pos_day INTEGER, max_lots_day REAL, max_pos INTEGER, max_lots REAL,"
                         " peak REAL, peak_time INTEGER, max_dd REAL)");
   DatabaseExecute(g_db, "CREATE TABLE IF NOT EXISTS pos_exc(pos_id INTEGER PRIMARY KEY, magic INTEGER, mae REAL, mfe REAL)");
   DatabaseExecute(g_db, "CREATE TABLE IF NOT EXISTS eq_snap(ts INTEGER PRIMARY KEY, balance REAL, equity REAL, flt REAL)");
   return true;
}
void LoadState()
{
   if(g_db == INVALID_HANDLE) return;
   g_dayKey      = (datetime)(long)KvGet("day_key", 0);
   g_weekKey     = (datetime)(long)KvGet("week_key", 0);
   g_monthKey    = (datetime)(long)KvGet("month_key", 0);
   g_dayStartEq  = KvGet("day_start_eq", 0);
   g_dayPeakAdj  = KvGet("day_peak_adj", 0);
   g_dayMaxDD    = KvGet("day_max_dd", 0);
   g_dayMaxDDPct = KvGet("day_max_dd_pct", 0);
   g_peakAdj     = KvGet("peak_adj", 0);
   g_maxDDAdj    = KvGet("max_dd_adj", 0);
   g_maxDDPct    = KvGet("max_dd_pct", 0);
   g_tradeCursor = (datetime)(long)KvGet("trade_cursor", 0);
   g_dllAlerted  = KvGet("dll_alerted", 0) > 0.5;

   long absorbed[], affected[];
   int nAbs = 0, nAff = 0;
   int r = DatabasePrepare(g_db, "SELECT magic,name,link,symbols,first_seen,best_day,worst_day,best_week,worst_week,best_all,"
                                 "worst_all,max_pos_day,max_lots_day,max_pos,max_lots,peak,peak_time,max_dd FROM strat");
   if(r != INVALID_HANDLE)
   {
      while(DatabaseRead(r))
      {
         long m = 0, fs = 0, pt = 0; string nm = "", lk = "", sy = ""; int mpd = 0, mp = 0;
         double bd = 0, wd = 0, bw = 0, ww = 0, ba = 0, wa = 0, mld = 0, ml = 0, pk = 0, md = 0;
         DatabaseColumnLong(r, 0, m);    DatabaseColumnText(r, 1, nm);  DatabaseColumnText(r, 2, lk);
         DatabaseColumnText(r, 3, sy);   DatabaseColumnLong(r, 4, fs);  DatabaseColumnDouble(r, 5, bd);
         DatabaseColumnDouble(r, 6, wd); DatabaseColumnDouble(r, 7, bw); DatabaseColumnDouble(r, 8, ww);
         DatabaseColumnDouble(r, 9, ba); DatabaseColumnDouble(r, 10, wa); DatabaseColumnInteger(r, 11, mpd);
         DatabaseColumnDouble(r, 12, mld); DatabaseColumnInteger(r, 13, mp); DatabaseColumnDouble(r, 14, ml);
         DatabaseColumnDouble(r, 15, pk); DatabaseColumnLong(r, 16, pt); DatabaseColumnDouble(r, 17, md);
         long cm = GroupMagic(m);
         int s = EnsureStrategy(cm);
         if(fs > 0 && (g_S[s].firstSeen == 0 || (datetime)fs < g_S[s].firstSeen)) g_S[s].firstSeen = (datetime)fs;
         if(cm != m)
         {
            ArrayResize(absorbed, nAbs + 1); absorbed[nAbs++] = m;
            bool seenAff = false;
            for(int a = 0; a < nAff; a++) if(affected[a] == cm) { seenAff = true; break; }
            if(!seenAff) { ArrayResize(affected, nAff + 1); affected[nAff++] = cm; }
            continue;
         }
         if(m != 0) { g_S[s].name = nm; g_S[s].link = lk; }
         if(sy != "") g_S[s].symbols = sy;
         g_S[s].bestDay = bd; g_S[s].worstDay = wd; g_S[s].bestWeek = bw; g_S[s].worstWeek = ww;
         g_S[s].bestAll = ba; g_S[s].worstAll = wa; g_S[s].maxPosDay = mpd; g_S[s].maxLotsDay = mld;
         g_S[s].maxPosAll = mp; g_S[s].maxLotsAll = ml; g_S[s].peak = pk; g_S[s].peakTime = (datetime)pt; g_S[s].maxDD = md;
      }
      DatabaseFinalize(r);
   }
   if(nAbs > 0)
   {
      for(int i = 0; i < nAbs; i++)
         DatabaseExecute(g_db, "DELETE FROM strat WHERE magic=" + IntegerToString(absorbed[i]));
      for(int a = 0; a < nAff; a++)
      {
         int s = EnsureStrategy(affected[a]);
         g_S[s].bestDay = 0; g_S[s].worstDay = 0; g_S[s].bestWeek = 0; g_S[s].worstWeek = 0;
         g_S[s].bestAll = 0; g_S[s].worstAll = 0; g_S[s].maxPosDay = 0; g_S[s].maxLotsDay = 0;
         g_S[s].maxPosAll = 0; g_S[s].maxLotsAll = 0; g_S[s].peak = 0; g_S[s].peakTime = 0; g_S[s].maxDD = 0;
      }
      g_tradeCursor = 0;
      PrintFormat("PortfolioMonitor: merged %d sub-magic(s) into strategy group(s); re-syncing closed trades", nAbs);
   }
   r = DatabasePrepare(g_db, "SELECT pos_id,magic,mae,mfe FROM pos_exc");
   if(r != INVALID_HANDLE)
   {
      while(DatabaseRead(r))
      {
         long pid = 0, m = 0; double mae = 0, mfe = 0;
         DatabaseColumnLong(r, 0, pid); DatabaseColumnLong(r, 1, m); DatabaseColumnDouble(r, 2, mae); DatabaseColumnDouble(r, 3, mfe);
         int i = ArraySize(g_xId);
         ArrayResize(g_xId, i + 1, 1024); ArrayResize(g_xMagic, i + 1, 1024); ArrayResize(g_xMae, i + 1, 1024);
         ArrayResize(g_xMfe, i + 1, 1024); ArrayResize(g_xDirty, i + 1, 1024);
         g_xId[i] = pid; g_xMagic[i] = m; g_xMae[i] = mae; g_xMfe[i] = mfe; g_xDirty[i] = false;
         g_xIdx.Add(pid, i);
      }
      DatabaseFinalize(r);
   }
}
void SaveState()
{
   if(g_db == INVALID_HANDLE) return;
   DatabaseTransactionBegin(g_db);
   KvSet("day_key", (double)(long)g_dayKey);   KvSet("week_key", (double)(long)g_weekKey);
   KvSet("month_key", (double)(long)g_monthKey);
   KvSet("day_start_eq", g_dayStartEq); KvSet("day_peak_adj", g_dayPeakAdj);
   KvSet("day_max_dd", g_dayMaxDD);     KvSet("day_max_dd_pct", g_dayMaxDDPct);
   KvSet("peak_adj", g_peakAdj);        KvSet("max_dd_adj", g_maxDDAdj); KvSet("max_dd_pct", g_maxDDPct);
   KvSet("trade_cursor", (double)(long)g_tradeCursor);
   KvSet("dll_alerted", g_dllAlerted ? 1 : 0);
   for(int s = 0; s < g_nS; s++)
   {
      string sql = StringFormat("INSERT OR REPLACE INTO strat VALUES(%s,'%s','%s','%s',%s,%.4f,%.4f,%.4f,%.4f,%.4f,%.4f,%d,%.4f,%d,%.4f,%.4f,%s,%.4f)",
                   IntegerToString(g_S[s].magic), Sq(g_S[s].name), Sq(g_S[s].link), Sq(g_S[s].symbols),
                   IntegerToString((long)g_S[s].firstSeen), g_S[s].bestDay, g_S[s].worstDay, g_S[s].bestWeek, g_S[s].worstWeek,
                   g_S[s].bestAll, g_S[s].worstAll, g_S[s].maxPosDay, g_S[s].maxLotsDay, g_S[s].maxPosAll, g_S[s].maxLotsAll,
                   g_S[s].peak, IntegerToString((long)g_S[s].peakTime), g_S[s].maxDD);
      DatabaseExecute(g_db, sql);
   }
   int nx = ArraySize(g_xId);
   for(int i = 0; i < nx; i++)
   {
      if(!g_xDirty[i]) continue;
      DatabaseExecute(g_db, StringFormat("INSERT OR REPLACE INTO pos_exc VALUES(%s,%s,%.4f,%.4f)",
                      IntegerToString(g_xId[i]), IntegerToString(g_xMagic[i]), g_xMae[i], g_xMfe[i]));
      g_xDirty[i] = false;
   }
   datetime nowL = TimeLocal();
   if(nowL - g_lastSnapSave >= 300)
   {
      DatabaseExecute(g_db, StringFormat("INSERT OR REPLACE INTO eq_snap VALUES(%s,%.2f,%.2f,%.2f)",
                      IntegerToString((long)ServerNow()), g_bal, g_eq, g_flt));
      g_lastSnapSave = nowL;
   }
   DatabaseTransactionCommit(g_db);
}

//==================================================================== OPEN POSITIONS
void CollectPositions()
{
   int n = PositionsTotal();
   ArrayResize(g_oTk, n); ArrayResize(g_oMagic, n); ArrayResize(g_oPid, n); ArrayResize(g_oSym, n);
   ArrayResize(g_oCmt, n); ArrayResize(g_oVol, n); ArrayResize(g_oPl, n); ArrayResize(g_oPx, n);
   ArrayResize(g_oSl, n);  ArrayResize(g_oTp, n);  ArrayResize(g_oType, n); ArrayResize(g_oTime, n);
   g_openIds.Clear();
   int k = 0; long sig = 0;
   for(int i = 0; i < n; i++)
   {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      g_oTk[k]    = tk;
      g_oMagic[k] = PositionGetInteger(POSITION_MAGIC);
      g_oPid[k]   = PositionGetInteger(POSITION_IDENTIFIER);
      g_oSym[k]   = PositionGetString(POSITION_SYMBOL);
      g_oCmt[k]   = PositionGetString(POSITION_COMMENT);
      g_oVol[k]   = PositionGetDouble(POSITION_VOLUME);
      g_oPl[k]    = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      g_oPx[k]    = PositionGetDouble(POSITION_PRICE_OPEN);
      g_oSl[k]    = PositionGetDouble(POSITION_SL);
      g_oTp[k]    = PositionGetDouble(POSITION_TP);
      g_oType[k]  = (int)PositionGetInteger(POSITION_TYPE);
      g_oTime[k]  = (datetime)PositionGetInteger(POSITION_TIME);
      g_openIds.Add(g_oPid[k], k);
      sig += g_oPid[k] * 31 + (long)MathRound(g_oVol[k] * 1000);
      k++;
   }
   g_oN = k;
   g_posSig = sig * 7 + k;
}

void UpdateExc(long pid, long magic, double pl)
{
   int i;
   if(!g_xIdx.TryGetValue(pid, i))
   {
      i = ArraySize(g_xId);
      ArrayResize(g_xId, i + 1, 1024); ArrayResize(g_xMagic, i + 1, 1024); ArrayResize(g_xMae, i + 1, 1024);
      ArrayResize(g_xMfe, i + 1, 1024); ArrayResize(g_xDirty, i + 1, 1024);
      g_xId[i] = pid; g_xMagic[i] = magic; g_xMae[i] = MathMin(0, pl); g_xMfe[i] = MathMax(0, pl); g_xDirty[i] = true;
      g_xIdx.Add(pid, i);
      return;
   }
   if(pl < g_xMae[i]) { g_xMae[i] = pl; g_xDirty[i] = true; }
   if(pl > g_xMfe[i]) { g_xMfe[i] = pl; g_xDirty[i] = true; }
}

//==================================================================== HISTORY (incremental)
// The full deal history is read once (start-up, day/week/month rollover, every 6h).
// In between, only NEW deals are processed - cheap even on accounts with 100k+ deals.
datetime g_bdS = 0, g_bwS = 0, g_bmS = 0, g_bpdS = 0;      // period boundaries used by the running sums
ulong    g_hLastTicket = 0;
datetime g_hLastTime = 0, g_lastFull = 0, g_lastSharpe = 0;
double   g_hBal = 0, g_hPeakAdj = 0;
bool     g_hAny = false;
bool     g_pDone[];
bool     g_histOk = false, g_histFailLogged = false;   // history loaded at least once / failure already logged
bool     g_acctReady = false;                          // account loaded + history known -> account stats valid

void GrowDeals(int need)
{
   int cap = ArraySize(g_dTime);
   if(need <= cap) return;
   int nc = MathMax(need, cap * 2 + 1024);
   ArrayResize(g_dTime, nc); ArrayResize(g_dNet, nc); ArrayResize(g_dS, nc);
}
void GrowPos(int need)
{
   int cap = ArraySize(g_pId);
   if(need <= cap) return;
   int nc = MathMax(need, cap * 2 + 512);
   ArrayResize(g_pId, nc);   ArrayResize(g_pS, nc);    ArrayResize(g_pSym, nc);  ArrayResize(g_pDir, nc);
   ArrayResize(g_pOpen, nc); ArrayResize(g_pClose, nc); ArrayResize(g_pIn, nc);  ArrayResize(g_pOut, nc);
   ArrayResize(g_pInPx, nc); ArrayResize(g_pOutPx, nc); ArrayResize(g_pNet, nc); ArrayResize(g_pDone, nc);
   ArrayResize(g_closed, nc);
}

// a position just became fully closed -> trade statistics (called in close-time order)
void AddClosed(int p)
{
   g_pDone[p] = true;
   g_closed[g_nc++] = p;
   int s = g_pS[p];
   double n = g_pNet[p];
   g_S[s].trades++;
   if(g_pClose[p] >= g_bdS) g_S[s].tradesDay++;
   if(n > 0)      { g_S[s].wins++;   g_S[s].grossW += n;  g_S[s].consecL = 0; }
   else if(n < 0) { g_S[s].losses++; g_S[s].grossL += -n; g_S[s].consecL++;
                    if(g_S[s].consecL > g_S[s].maxConsecL) g_S[s].maxConsecL = g_S[s].consecL; }
   g_S[s].sumHold += (double)(g_pClose[p] - g_pOpen[p]);
   int xi;
   if(g_xIdx.TryGetValue(g_pId[p], xi))
   {
      g_S[s].nExc++; g_S[s].sumMae += g_xMae[xi]; g_S[s].sumMfe += g_xMfe[xi];
      if(g_xMae[xi] < g_S[s].worstMae) g_S[s].worstMae = g_xMae[xi];
   }
}

void ApplyDeal(ulong tk)
{
   ENUM_DEAL_TYPE type = (ENUM_DEAL_TYPE)HistoryDealGetInteger(tk, DEAL_TYPE);
   datetime t = (datetime)HistoryDealGetInteger(tk, DEAL_TIME);
   double cm  = HistoryDealGetDouble(tk, DEAL_COMMISSION) + HistoryDealGetDouble(tk, DEAL_FEE);
   double sw  = HistoryDealGetDouble(tk, DEAL_SWAP);
   double net = HistoryDealGetDouble(tk, DEAL_PROFIT) + sw + cm;
   g_hBal += net;
   if(tk > g_hLastTicket) g_hLastTicket = tk;
   if(t > g_hLastTime) g_hLastTime = t;

   if(type != DEAL_TYPE_BUY && type != DEAL_TYPE_SELL)
   {
      if(type == DEAL_TYPE_BALANCE || type == DEAL_TYPE_CREDIT || type == DEAL_TYPE_BONUS)
      {
         g_cashAll += net;
         if(t >= g_bdS) g_cashToday += net;
      }
      else
      {
         g_feesAll += net;
         if(t >= g_bdS) g_acctRealDay += net;
         if(t >= g_bpdS && t < g_bdS) g_acctRealPrevDay += net;
         if(t >= g_bwS) g_acctRealWeek += net;
         if(t >= g_bmS) g_acctRealMonth += net;
         GrowDeals(g_nd + 1);
         g_dTime[g_nd] = t; g_dNet[g_nd] = net; g_dS[g_nd] = -1; g_nd++;
      }
   }
   else
   {
      ENUM_DEAL_ENTRY entry = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(tk, DEAL_ENTRY);
      long   pid  = HistoryDealGetInteger(tk, DEAL_POSITION_ID);
      double vol  = HistoryDealGetDouble(tk, DEAL_VOLUME);
      double px   = HistoryDealGetDouble(tk, DEAL_PRICE);
      int p;
      if(!g_pIdx.TryGetValue(pid, p))
      {
         GrowPos(g_np + 1);
         p = g_np++;
         g_pIdx.Add(pid, p);
         g_pId[p] = pid; g_pS[p] = EnsureStrategy(HistoryDealGetInteger(tk, DEAL_MAGIC));
         g_pSym[p] = HistoryDealGetString(tk, DEAL_SYMBOL);
         g_pOpen[p] = t; g_pClose[p] = 0; g_pIn[p] = 0; g_pOut[p] = 0; g_pInPx[p] = 0; g_pOutPx[p] = 0; g_pNet[p] = 0; g_pDone[p] = false;
         bool opening = (entry == DEAL_ENTRY_IN || entry == DEAL_ENTRY_INOUT);
         g_pDir[p] = opening ? (type == DEAL_TYPE_BUY ? 1 : -1) : (type == DEAL_TYPE_BUY ? -1 : 1);
      }
      if(entry == DEAL_ENTRY_IN) { g_pIn[p] += vol; g_pInPx[p] += px * vol; }
      else                       { g_pOut[p] += vol; g_pOutPx[p] += px * vol; g_pClose[p] = t; }   // OUT, OUT_BY, INOUT
      g_pNet[p] += net;

      int s = g_pS[p];
      AddSymbol(s, g_pSym[p]);
      g_S[s].rAll += net;
      if(t >= g_bdS) g_S[s].rDay += net;
      if(t >= g_bpdS && t < g_bdS) g_S[s].rPrevDay += net;
      if(t >= g_bwS) g_S[s].rWeek += net;
      if(t >= g_bmS) g_S[s].rMonth += net;
      g_S[s].comm += cm; g_S[s].swp += sw;
      g_S[s].hcum += net;
      if(g_S[s].hcum > g_S[s].hpeak) { g_S[s].hpeak = g_S[s].hcum; g_S[s].hpeakTime = t; }
      if(g_S[s].hpeak - g_S[s].hcum > g_S[s].hdd) g_S[s].hdd = g_S[s].hpeak - g_S[s].hcum;
      if(g_S[s].firstDeal == 0 || t < g_S[s].firstDeal) g_S[s].firstDeal = t;
      if(t > g_S[s].lastDeal) g_S[s].lastDeal = t;
      if(entry == DEAL_ENTRY_IN)
      {
         string c = HistoryDealGetString(tk, DEAL_COMMENT);
         if(c != "") g_S[s].lastComment = c;
      }
      if(t >= g_bdS) g_acctRealDay += net;
      if(t >= g_bpdS && t < g_bdS) g_acctRealPrevDay += net;
      if(t >= g_bwS) g_acctRealWeek += net;
      if(t >= g_bmS) g_acctRealMonth += net;
      GrowDeals(g_nd + 1);
      g_dTime[g_nd] = t; g_dNet[g_nd] = net; g_dS[g_nd] = s; g_nd++;

      if(!g_pDone[p] && g_pIn[p] > 0 && g_pOut[p] >= g_pIn[p] - 1e-8) AddClosed(p);
   }
   // account curve with deposits / withdrawals removed
   double adj = g_hBal - g_cashAll;
   if(!g_hAny) { g_hPeakAdj = adj; g_hAny = true; }
   if(adj > g_hPeakAdj) g_hPeakAdj = adj;
   double dd = g_hPeakAdj - adj;
   if(dd > g_maxDDAdj) g_maxDDAdj = dd;
   double base = g_hPeakAdj + g_cashAll;
   if(base > 0 && dd / base * 100.0 > g_maxDDPct) g_maxDDPct = dd / base * 100.0;
}

// daily-return Sharpe per strategy (weekdays + any traded weekend day), annualised with sqrt(252)
void ComputeSharpe()
{
   datetime cd[]; double cs[], sm[], sq[]; int cn[];
   ArrayResize(cd, g_nS); ArrayResize(cs, g_nS); ArrayResize(sm, g_nS); ArrayResize(sq, g_nS); ArrayResize(cn, g_nS);
   ArrayInitialize(cd, 0); ArrayInitialize(cs, 0); ArrayInitialize(sm, 0); ArrayInitialize(sq, 0); ArrayInitialize(cn, 0);
   for(int d = 0; d < g_nd; d++)
   {
      int s = g_dS[d];
      if(s < 0) continue;
      datetime day = DayStart(g_dTime[d]);
      if(cd[s] == 0) { cd[s] = day; cs[s] = 0; }
      else if(day != cd[s])
      {
         cn[s]++; sm[s] += cs[s]; sq[s] += cs[s] * cs[s];
         for(datetime x = cd[s] + 86400; x < day; x += 86400) if(IsWeekday(x)) cn[s]++;
         cd[s] = day; cs[s] = 0;
      }
      cs[s] += g_dNet[d];
   }
   datetime today = DayStart(ServerNow());
   for(int s = 0; s < g_nS; s++)
   {
      g_S[s].sharpe = 0;
      if(cd[s] == 0) continue;
      cn[s]++; sm[s] += cs[s]; sq[s] += cs[s] * cs[s];
      for(datetime x = cd[s] + 86400; x <= today; x += 86400) if(IsWeekday(x)) cn[s]++;
      if(cn[s] >= 10)
      {
         double mean = sm[s] / cn[s];
         double var  = (sq[s] - cn[s] * mean * mean) / (cn[s] - 1);
         g_S[s].sharpe = var > 0 ? mean / MathSqrt(var) * MathSqrt(252.0) : 0;
      }
   }
   g_lastSharpe = TimeLocal();
}

// fold history-curve peaks into the persisted float-inclusive peaks
void MergePeaks()
{
   datetime now = ServerNow();
   for(int s = 0; s < g_nS; s++)
   {
      if(g_S[s].hpeak > g_S[s].peak) { g_S[s].peak = g_S[s].hpeak; g_S[s].peakTime = g_S[s].hpeakTime; }
      if(g_S[s].hdd > g_S[s].maxDD) g_S[s].maxDD = g_S[s].hdd;
      if(g_S[s].peakTime == 0) g_S[s].peakTime = (g_S[s].firstDeal > 0 ? g_S[s].firstDeal : now);
   }
   if(g_hAny && g_hPeakAdj > g_peakAdj) g_peakAdj = g_hPeakAdj;
}

// Returns false (and leaves the previous state untouched) if the history cannot be read.
// Resetting first and failing afterwards would zero every sum while the persisted peaks stay -
// the next Sample() would then record a huge false drawdown and save it to SQLite for good.
bool FullRebuild()
{
   datetime now = ServerNow();
   if(!HistorySelect(0, now + 2 * 86400))
   {
      if(!g_histFailLogged) PrintFormat("PortfolioMonitor: HistorySelect failed (error %d) - keeping previous statistics, retrying", GetLastError());
      g_histFailLogged = true;
      return false;
   }
   if(g_histFailLogged) Print("PortfolioMonitor: deal history readable again");
   g_histFailLogged = false;
   g_bdS = DayStart(now); g_bwS = WeekStart(now); g_bmS = MonthStart(now); g_bpdS = g_bdS - 86400;
   for(int s = 0; s < g_nS; s++) g_S[s].ResetHist();
   g_pIdx.Clear(); g_np = 0; g_nd = 0; g_nc = 0;
   g_cashAll = 0; g_cashToday = 0; g_feesAll = 0;
   g_acctRealDay = 0; g_acctRealPrevDay = 0; g_acctRealWeek = 0; g_acctRealMonth = 0;
   g_hBal = 0; g_hPeakAdj = 0; g_hAny = false; g_hLastTicket = 0; g_hLastTime = 0;
   int total = HistoryDealsTotal();
   GrowDeals(total); GrowPos(total / 2 + 16);
   for(int i = 0; i < total; i++)
   {
      ulong tk = HistoryDealGetTicket(i);
      if(tk > 0) ApplyDeal(tk);
   }
   MergePeaks();
   ComputeSharpe();
   g_lastRecalc = now; g_lastFull = TimeLocal();
   g_dirty = false;
   g_histOk = true;
   return true;
}

void IncrementalUpdate()
{
   datetime now = ServerNow();
   datetime from = (g_hLastTime > 0) ? g_hLastTime - 60 : 0;
   if(!HistorySelect(from, now + 2 * 86400)) return;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong tk = HistoryDealGetTicket(i);
      if(tk > g_hLastTicket) ApplyDeal(tk);
   }
   MergePeaks();
   g_lastRecalc = now;
   g_dirty = false;
}


//==================================================================== CHART SCAN + LINKING
bool InList(string &arr[], int n, string v) { for(int i = 0; i < n; i++) if(arr[i] == v) return true; return false; }

void UpdateStatus(int s)
{
   string prev = g_S[s].status, st;
   if(g_S[s].magic == 0)        st = "MANUAL";
   else if(g_S[s].attached)     st = (g_S[s].link == "?" || g_S[s].link == "") ? "RUNNING?" : "RUNNING";
   else if(g_S[s].pos > 0)      st = "ORPHAN";
   else                         st = "STOPPED";
   g_S[s].status = st;
   if(st != "ORPHAN") g_S[s].orphanAlerted = false;
   if(g_initDone && prev != st && st == "ORPHAN" && !g_S[s].orphanAlerted)
   {
      Notify("crit", "", "ORPHAN POSITIONS: " + SName(s) + " (#" + IntegerToString(g_S[s].magic) + ") has " +
             IntegerToString(g_S[s].pos) + " open position(s), float " + Money(g_S[s].flt) +
             ", but its EA is no longer attached to any chart. Nobody is managing these trades.", 0);
      g_S[s].orphanAlerted = true;
   }
}

void LinkStrategies()
{
   for(int s = 0; s < g_nS; s++)
   {
      long m = g_S[s].magic;
      if(m == 0) { g_S[s].attached = false; continue; }

      string cand[]; int nc = 0;
      for(int a = 0; a < g_aN; a++)
         if(g_aName[a] != "" && StringFind(g_S[s].symbols, ";" + g_aSym[a] + ";") >= 0 && !InList(cand, nc, g_aName[a]))
         { ArrayResize(cand, nc + 1); cand[nc++] = g_aName[a]; }

      // Priority: name set in the dashboard > InpMagicGroups > InpNameOverrides > automatic detection
      string ov, grpName = "", grpChart = "";
      bool isGrp = FindGroupByCanon(m, grpName, grpChart);
      bool fixedName = false;
      if(g_dashNames.TryGetValue(m, ov))
      {
         if(g_initDone && (g_S[s].name != ov || g_S[s].link != "dash"))
            Notify("info", "", "Magic #" + IntegerToString(m) + " (" + SymList(s) + ") named \"" + ov + "\" from the dashboard", 0);
         g_S[s].name = ov; g_S[s].link = "dash"; g_S[s].cands = ""; fixedName = true;
      }
      else if(isGrp) { g_S[s].name = grpName; g_S[s].link = "group"; g_S[s].cands = ""; fixedName = true; }
      else if(g_ovr.TryGetValue(m, ov)) { g_S[s].name = ov; g_S[s].link = "config"; g_S[s].cands = ""; fixedName = true; }
      // a fixed name that has been removed since: detect again (dashboard names only once the backend has answered,
      // so a restart without network keeps the last names instead of flapping)
      else if(g_S[s].link == "config" || g_S[s].link == "group" || (g_S[s].link == "dash" && g_dashKnown)) { g_S[s].name = ""; g_S[s].link = ""; }

      if(!fixedName && (g_S[s].link == "" || g_S[s].link == "?"))
      {
         string pick = "", how = "";
         if(nc == 1) { pick = cand[0]; how = "symbol"; }
         else if(nc > 1)
         {
            // 1) order comment contains the EA name (many EAs put their name in the comment)
            string ncm = Norm(g_S[s].lastComment); int hits = 0; string hit = "";
            if(StringLen(ncm) >= 3)
               for(int c = 0; c < nc; c++)
               {
                  string nn = Norm(cand[c]);
                  if(StringFind(ncm, nn) >= 0 || (StringLen(ncm) >= 5 && StringFind(nn, ncm) >= 0)) { hits++; hit = cand[c]; }
               }
            if(hits == 1) { pick = hit; how = "comment"; }
            else
            {
               // 2) magic within +-10 of a strategy already linked to one of the candidates (pyramid / basket magics)
               long bestD = 11; string nearName = "";
               for(int o = 0; o < g_nS; o++)
               {
                  if(o == s || g_S[o].magic == 0 || g_S[o].link == "" || g_S[o].link == "?") continue;
                  long d = g_S[o].magic - m; if(d < 0) d = -d;
                  if(d <= 10 && d < bestD && InList(cand, nc, g_S[o].name)) { bestD = d; nearName = g_S[o].name; }
               }
               if(nearName != "") { pick = nearName; how = "magic"; }
            }
         }
         if(pick != "")
         {
            g_S[s].name = pick; g_S[s].link = how; g_S[s].cands = "";
            if(g_initDone)
               Notify("info", "", "Matched magic #" + IntegerToString(m) + " (" + SymList(s) + ") to EA \"" + pick + "\" (by " + how + ")", 0);
         }
         else
         {
            g_S[s].link = (nc > 1 ? "?" : "");
            string j = "";
            for(int c = 0; c < nc; c++) j += (c > 0 ? " / " : "") + cand[c];
            g_S[s].cands = j;
         }
      }

      bool att = false;
      if(g_S[s].link != "" && g_S[s].link != "?")
      {
         for(int a = 0; a < g_aN && !att; a++)
         {
            bool nameOk = (g_S[s].link == "group") ? GroupChartMatch(g_aName[a], grpName, grpChart) : (g_aName[a] == g_S[s].name);
            if(nameOk && StringFind(g_S[s].symbols, ";" + g_aSym[a] + ";") >= 0) att = true;
         }
         // multi-symbol EA: attached on a chart whose symbol it has not traded yet
         if(!att && g_S[s].link != "symbol")
            for(int a = 0; a < g_aN && !att; a++)
               if((g_S[s].link == "group") ? GroupChartMatch(g_aName[a], grpName, grpChart) : (g_aName[a] == g_S[s].name)) att = true;
      }
      else att = (nc > 0);
      g_S[s].attached = att;
   }
}

void ScanCharts()
{
   long ids[]; string nm[], sy[], tf[]; int n = 0;
   long me = ChartID();
   long id = ChartFirst();
   int guard = 0;
   while(id >= 0 && guard++ < 1000)
   {
      if(id != me)
      {
         string ea = ChartGetString(id, CHART_EXPERT_NAME);
         if(ea == NULL) ea = "";
         StringTrimLeft(ea);
         StringTrimRight(ea);
         if(StringLen(ea) > 0)
         {
            ArrayResize(ids, n + 1); ArrayResize(nm, n + 1); ArrayResize(sy, n + 1); ArrayResize(tf, n + 1);
            ids[n] = id; nm[n] = ea; sy[n] = ChartSymbol(id); tf[n] = TfStr(ChartPeriod(id)); n++;
         }
      }
      id = ChartNext(id);
   }
   bool loud = g_initDone && TimeLocal() >= g_quietUntil;
   if(loud)
   {
      for(int i = 0; i < g_aN; i++)
      {
         bool f = false;
         for(int j = 0; j < n && !f; j++) if(ids[j] == g_aChart[i] && nm[j] == g_aName[i]) f = true;
         if(!f) Notify("warn", "", "EA REMOVED: \"" + g_aName[i] + "\" is no longer running on " + g_aSym[i] + " " + g_aTf[i], 0);
      }
      for(int j = 0; j < n; j++)
      {
         bool f = false;
         for(int i = 0; i < g_aN && !f; i++) if(ids[j] == g_aChart[i] && nm[j] == g_aName[i]) f = true;
         if(!f) Notify("info", "", "EA attached: \"" + nm[j] + "\" on " + sy[j] + " " + tf[j], 0);
      }
   }
   g_aN = n;
   ArrayResize(g_aChart, n); ArrayResize(g_aName, n); ArrayResize(g_aSym, n); ArrayResize(g_aTf, n);
   for(int j = 0; j < n; j++) { g_aChart[j] = ids[j]; g_aName[j] = nm[j]; g_aSym[j] = sy[j]; g_aTf[j] = tf[j]; }
   LinkStrategies();
   for(int s = 0; s < g_nS; s++) UpdateStatus(s);
}

bool EaIsLinked(string name, string sym)
{
   for(int s = 0; s < g_nS; s++)
   {
      if(g_S[s].magic == 0) continue;
      if(g_S[s].link == "group")
      {
         string gn, gc;
         if(FindGroupByCanon(g_S[s].magic, gn, gc) && GroupChartMatch(name, gn, gc)) return true;
      }
      if(g_S[s].name == name && g_S[s].link != "?" && g_S[s].link != "") return true;
      if((g_S[s].link == "?" || g_S[s].link == "") && StringFind(g_S[s].symbols, ";" + sym + ";") >= 0) return true;
   }
   return false;
}

//==================================================================== TELEGRAM
void PushTg(string text)
{
   int n = ArraySize(g_tgQ);
   if(n >= 200) { ArrayRemove(g_tgQ, 0, 1); ArrayRemove(g_tgTries, 0, 1); n--; }
   ArrayResize(g_tgQ, n + 1); ArrayResize(g_tgTries, n + 1);
   g_tgQ[n] = text; g_tgTries[n] = 0;
}
void QueueTg(string text)
{
   if(InpTgToken == "" || InpTgChatId == "" || text == "") return;
   while(StringLen(text) > 3800)
   {
      int p = -1, from = 0;
      while(true) { int q = StringFind(text, "\n", from); if(q < 0 || q > 3800) break; p = q; from = q + 1; }
      if(p < 200) { PushTg(StringSubstr(text, 0, 3800)); text = StringSubstr(text, 3800); }
      else        { PushTg(StringSubstr(text, 0, p));    text = StringSubstr(text, p + 1); }
   }
   if(StringLen(text) > 0) PushTg(text);
}
// 1 = sent, 2 = rejected (bad request), 3 = config error (drop), 0 = retry later
int TgSend(string text, bool html)
{
   string url  = "https://api.telegram.org/bot" + InpTgToken + "/sendMessage";
   string body = "{\"chat_id\":\"" + JEsc(InpTgChatId) + "\",\"text\":\"" + JEsc(text) + "\",\"disable_web_page_preview\":true" +
                 (html ? ",\"parse_mode\":\"HTML\"" : "") + "}";
   char data[], res[]; string rh;
   int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(data, len - 1);
   ResetLastError();
   int code = WebRequest("POST", url, "Content-Type: application/json\r\n", 5000, data, res, rh);
   if(code == -1)
   {
      int e = GetLastError();
      if(e == 4014) { if(!g_tg4014) Print("PortfolioMonitor: add https://api.telegram.org to Tools > Options > Expert Advisors > Allow WebRequest"); g_tg4014 = true; }
      else PrintFormat("PortfolioMonitor: Telegram WebRequest error %d", e);
      return 0;
   }
   if(code == 200) { g_tg4014 = false; return 1; }
   PrintFormat("PortfolioMonitor: Telegram HTTP %d: %s", code, CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8));
   if(code == 400) return 2;
   if(code == 401 || code == 403 || code == 404) return 3;
   return 0;
}
void ProcessTg()
{
   if(ArraySize(g_tgQ) == 0 || TimeLocal() < g_tgNext) return;
   int r = TgSend(g_tgQ[0], true);
   if(r == 2)
   {
      // HTML rejected -> plain text. A network failure here is retried later instead of dropping the message.
      int r2 = TgSend(StripTags(g_tgQ[0]), false);
      r = (r2 == 1) ? 1 : (r2 == 0 ? 0 : 3);
   }
   if(r == 1 || r == 3) { ArrayRemove(g_tgQ, 0, 1); ArrayRemove(g_tgTries, 0, 1); g_tgNext = TimeLocal() + 1; return; }
   g_tgTries[0]++;
   if(g_tgTries[0] >= 30) { ArrayRemove(g_tgQ, 0, 1); ArrayRemove(g_tgTries, 0, 1); }
   g_tgNext = TimeLocal() + (g_tg4014 ? 120 : 20);
}

//==================================================================== ALERTS
void Notify(string level, string key, string text, int cooldownMin)
{
   datetime nowL = TimeLocal();
   if(key != "")
   {
      long last;
      if(g_cool.TryGetValue(key, last))
      {
         if(nowL - (datetime)last < cooldownMin * 60) return;
         g_cool.Remove(key);
      }
      g_cool.Add(key, (long)nowL);
   }
   string icon = (level == "crit") ? E_SIREN : (level == "warn" ? E_WARN : E_INFO);
   PrintFormat("PortfolioMonitor [%s] %s", level, text);
   QueueTg(icon + " " + HtmlEsc(text));
   int n = ArraySize(g_dashAlerts);
   if(n >= 300) { ArrayRemove(g_dashAlerts, 0, 1); n--; }
   ArrayResize(g_dashAlerts, n + 1);
   g_dashAlerts[n] = "{" + JI("ts", (long)ServerNow()) + "," + JS("level", level) + "," + JS("text", text) + "}";
}

void CheckAlerts()
{
   bool conn = (bool)TerminalInfoInteger(TERMINAL_CONNECTED);
   if(!conn)
   {
      if(g_discSince == 0) g_discSince = TimeLocal();
      if(!g_connAlert && TimeLocal() - g_discSince >= 60)
      { Notify("crit", "", "Terminal DISCONNECTED from the broker server for over 1 minute", 0); g_connAlert = true; }
   }
   else
   {
      if(g_connAlert) Notify("info", "", "Terminal reconnected to the broker server", 0);
      g_connAlert = false; g_discSince = 0;
   }
   bool algo = (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED);
   if(!algo && !g_algoAlert) { Notify("crit", "", "Algo Trading is switched OFF in the terminal - no EA can open or manage trades", 0); g_algoAlert = true; }
   else if(algo && g_algoAlert) { Notify("info", "", "Algo Trading is back ON", 0); g_algoAlert = false; }

   if(!g_acctReady) return;   // money-based alerts need a loaded account and history

   if(InpMarginLvlPct > 0 && g_margin > 0 && g_ml > 0 && g_ml < InpMarginLvlPct)
      Notify("crit", "margin", "MARGIN LEVEL " + DoubleToString(g_ml, 0) + "% (alert below " + DoubleToString(InpMarginLvlPct, 0) +
             "%) - equity " + Money(g_eq, false) + ", margin " + Money(g_margin, false), 30);

   if(InpDailyLossPct > 0 && g_dayStartEq > 0 && !g_dllAlerted && g_dayPnl <= -InpDailyLossPct / 100.0 * g_dayStartEq)
   {
      Notify("crit", "", "DAILY LOSS LIMIT: today " + Money(g_dayPnl) + " (" + Pct(g_dayPnlPct) + ") - limit is -" +
             DoubleToString(InpDailyLossPct, 1) + "% of day-start equity " + Money(g_dayStartEq, false), 0);
      g_dllAlerted = true;
   }
   if(InpAcctDDPct > 0 && g_ddNowPct >= InpAcctDDPct)
      Notify("crit", "acctdd", "ACCOUNT DRAWDOWN " + DoubleToString(g_ddNowPct, 2) + "% from equity peak (" + Money(-g_ddNow) +
             ") - alert level " + DoubleToString(InpAcctDDPct, 1) + "%", InpCooldownMin);

   if(InpStratFloatPct > 0 && g_bal > 0)
      for(int s = 0; s < g_nS; s++)
         if(g_S[s].pos > 0 && g_S[s].flt <= -InpStratFloatPct / 100.0 * g_bal)
            Notify("warn", "flt" + IntegerToString(g_S[s].magic), "FLOATING LOSS " + SName(s) + " #" + IntegerToString(g_S[s].magic) +
                   ": " + Money(g_S[s].flt) + " (" + Pct(PctBal(g_S[s].flt)) + " of balance) - " + IntegerToString(g_S[s].pos) +
                   " pos, " + Lots(g_S[s].lotsB + g_S[s].lotsS) + " lots", InpCooldownMin);
}

//==================================================================== ROLLOVER (day / week / month)
string BuildPeriod(string title, datetime from, datetime to, int kind);

void ResetDay()
{
   // 0 while the account is not loaded -> Sample() fills it in from balance once it is
   g_dayStartEq = MathMax(0.0, AccountInfoDouble(ACCOUNT_EQUITY));
   g_dayPeakAdj = g_dayStartEq; g_dayMaxDD = 0; g_dayMaxDDPct = 0; g_dllAlerted = false;
   for(int s = 0; s < g_nS; s++) { g_S[s].bestDay = 0; g_S[s].worstDay = 0; g_S[s].maxPosDay = 0; g_S[s].maxLotsDay = 0; }
}
void CheckRollover(datetime now)
{
   datetime dS = DayStart(now), wS = WeekStart(now), mS = MonthStart(now);
   bool dayCh = (dS != g_dayKey), wkCh = (wS != g_weekKey), moCh = (mS != g_monthKey);
   if(!dayCh && !wkCh && !moCh) return;
   if(!FullRebuild()) return;          // keys unchanged -> the rollover is retried next second
   if(dayCh)
   {
      if(g_initDone && InpDailyReport) QueueTg(BuildPeriod("DAILY CLOSE", g_dayKey, dS, 0));
      g_dayKey = dS; ResetDay();
   }
   if(wkCh)
   {
      if(g_initDone && InpWeeklyReport) QueueTg(BuildPeriod("WEEKLY REPORT", g_weekKey, wS, 1));
      g_weekKey = wS;
      for(int s = 0; s < g_nS; s++) { g_S[s].bestWeek = 0; g_S[s].worstWeek = 0; }
   }
   if(moCh)
   {
      if(g_initDone && InpMonthlyReport) QueueTg(BuildPeriod("MONTHLY REPORT", g_monthKey, mS, 2));
      g_monthKey = mS;
   }
   SaveState();
}

//==================================================================== SAMPLING (every second)
void Sample()
{
   datetime now = ServerNow();
   CheckRollover(now);
   int nBefore = g_nS;
   CollectPositions();
   bool changed = (g_posSig != g_prevSig);
   if(changed && g_prevSig != -1) { g_ddHoldUntil = now + 3; g_dirty = true; }
   if(changed || (g_dirty && now - g_lastRecalc >= 2) || now - g_lastRecalc >= 300) IncrementalUpdate();
   g_prevSig = g_posSig;

   g_bal = AccountInfoDouble(ACCOUNT_BALANCE);   g_eq = AccountInfoDouble(ACCOUNT_EQUITY);
   g_margin = AccountInfoDouble(ACCOUNT_MARGIN); g_freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   g_ml = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);

   for(int s = 0; s < g_nS; s++) { g_S[s].pos = 0; g_S[s].lotsB = 0; g_S[s].lotsS = 0; g_S[s].flt = 0; }
   g_eN = 0; ArrayResize(g_eSym, 0); ArrayResize(g_eB, 0); ArrayResize(g_eSl, 0); ArrayResize(g_eF, 0);
   double fltAll = 0;
   for(int k = 0; k < g_oN; k++)
   {
      int s = EnsureStrategy(g_oMagic[k]);
      AddSymbol(s, g_oSym[k]);
      g_S[s].pos++;
      if(g_oType[k] == POSITION_TYPE_BUY) g_S[s].lotsB += g_oVol[k]; else g_S[s].lotsS += g_oVol[k];
      g_S[s].flt += g_oPl[k];
      fltAll += g_oPl[k];
      int e = -1;
      for(int x = 0; x < g_eN; x++) if(g_eSym[x] == g_oSym[k]) { e = x; break; }
      if(e < 0)
      {
         e = g_eN++;
         ArrayResize(g_eSym, g_eN); ArrayResize(g_eB, g_eN); ArrayResize(g_eSl, g_eN); ArrayResize(g_eF, g_eN);
         g_eSym[e] = g_oSym[k]; g_eB[e] = 0; g_eSl[e] = 0; g_eF[e] = 0;
      }
      if(g_oType[k] == POSITION_TYPE_BUY) g_eB[e] += g_oVol[k]; else g_eSl[e] += g_oVol[k];
      g_eF[e] += g_oPl[k];
      UpdateExc(g_oPid[k], g_oMagic[k], g_oPl[k]);
   }
   g_flt = fltAll;
   if(g_initDone)
   {
      bool needScan = (g_nS > nBefore);
      for(int s = 0; s < g_nS && !needScan; s++)
         if(g_S[s].magic != 0 && g_S[s].pos > 0 && !g_S[s].attached && g_S[s].status != "ORPHAN")
            needScan = true;
      if(needScan) { ScanCharts(); g_lastScan = TimeLocal(); }
   }

   bool holdDD = (now < g_ddHoldUntil);
   for(int s = 0; s < g_nS; s++)
   {
      if(g_S[s].pos > 0)
      {
         double f = g_S[s].flt, lots = g_S[s].lotsB + g_S[s].lotsS;
         if(f > g_S[s].bestDay)  g_S[s].bestDay = f;   if(f < g_S[s].worstDay)  g_S[s].worstDay = f;
         if(f > g_S[s].bestWeek) g_S[s].bestWeek = f;  if(f < g_S[s].worstWeek) g_S[s].worstWeek = f;
         if(f > g_S[s].bestAll)  g_S[s].bestAll = f;   if(f < g_S[s].worstAll)  g_S[s].worstAll = f;
         if(g_S[s].pos > g_S[s].maxPosDay) g_S[s].maxPosDay = g_S[s].pos;
         if(g_S[s].pos > g_S[s].maxPosAll) g_S[s].maxPosAll = g_S[s].pos;
         if(lots > g_S[s].maxLotsDay) g_S[s].maxLotsDay = lots;
         if(lots > g_S[s].maxLotsAll) g_S[s].maxLotsAll = lots;
      }
      if(!holdDD && g_histOk)
      {
         double eqS = g_S[s].rAll + g_S[s].flt;
         if(eqS > g_S[s].peak) { g_S[s].peak = eqS; g_S[s].peakTime = now; }
         g_S[s].curDD = g_S[s].peak - eqS;
         if(g_S[s].curDD > g_S[s].maxDD) g_S[s].maxDD = g_S[s].curDD;
      }
      UpdateStatus(s);
   }

   // Account figures are only trusted once the terminal has loaded the account (balance/equity > 0)
   // and the deal history (deposits) is known; otherwise peaks and drawdowns would be corrupted for good.
   g_acctReady = g_histOk && (g_bal > 0 || g_eq > 0);
   if(!g_acctReady) { if(g_initDone) CheckAlerts(); return; }
   if(g_dayStartEq <= 0)
   {
      // first run today, or the day rolled over before the account was loaded
      g_dayStartEq = g_bal - g_acctRealDay - g_cashToday;
      g_dayPeakAdj = MathMax(g_dayStartEq, g_eq - g_cashToday);
   }
   // (no seeding of g_peakAdj here: MergePeaks() takes it from history, and an account that was never
   //  in profit legitimately has a deposit-adjusted peak of 0 - seeding it lower would hide its drawdown)

   // account level (deposits / withdrawals removed)
   if(!holdDD)
   {
      double adj = g_eq - g_cashAll;
      if(adj > g_peakAdj) g_peakAdj = adj;
      g_ddNow = g_peakAdj - adj;
      double base = g_peakAdj + g_cashAll;
      g_ddNowPct = base > 0 ? g_ddNow / base * 100.0 : 0;
      if(g_ddNow > g_maxDDAdj) g_maxDDAdj = g_ddNow;
      if(g_ddNowPct > g_maxDDPct) g_maxDDPct = g_ddNowPct;
   }
   double dayAdj = g_eq - g_cashToday;
   g_dayPnl = dayAdj - g_dayStartEq;
   g_dayPnlPct = g_dayStartEq > 0 ? g_dayPnl / g_dayStartEq * 100.0 : 0;
   if(dayAdj > g_dayPeakAdj) g_dayPeakAdj = dayAdj;
   double ddd = g_dayPeakAdj - dayAdj;
   if(ddd > g_dayMaxDD) { g_dayMaxDD = ddd; g_dayMaxDDPct = g_dayPeakAdj > 0 ? ddd / g_dayPeakAdj * 100.0 : 0; }

   if(g_initDone) CheckAlerts();
}

//==================================================================== REPORTS
void SortIdx(int &idx[], int n, double &key[], bool desc)
{
   for(int i = 1; i < n; i++)
   {
      int v = idx[i]; double kv = key[v]; int j = i - 1;
      while(j >= 0 && (desc ? key[idx[j]] < kv : key[idx[j]] > kv)) { idx[j + 1] = idx[j]; j--; }
      idx[j + 1] = v;
   }
}

bool Visible(int s, datetime now)
{
   if(g_S[s].pos > 0 || g_S[s].attached || MathAbs(g_S[s].rDay) > 0.001) return true;
   if(g_S[s].magic == 0) return MathAbs(g_S[s].rMonth) > 0.001;
   return g_S[s].lastDeal > 0 && now - g_S[s].lastDeal < (long)InpHideIdleDays * 86400;
}

bool HourlyVisible(int s, datetime now)
{
   if(g_S[s].pos > 0 || g_S[s].tradesDay > 0 || MathAbs(g_S[s].rDay) > 0.001) return true;
   if(g_S[s].status == "RUNNING") return true;
   if(g_S[s].status == "RUNNING?")
      return InpHideIdleDays > 0 && g_S[s].lastDeal > 0 && now - g_S[s].lastDeal < (long)MathMin(InpHideIdleDays, 14) * 86400;
   return false;
}

string PositionLines(int s)
{
   string out = "";
   long m = g_S[s].magic;
   if(g_S[s].pos == 0) return out;
   if(g_S[s].pos <= InpMaxPosLines)
   {
      for(int k = 0; k < g_oN; k++)
      {
         if(GroupMagic(g_oMagic[k]) != m) continue;
         out += "   " + E_DOT + " " + (g_oType[k] == POSITION_TYPE_BUY ? "BUY " : "SELL ") + Lots(g_oVol[k]) + " " + g_oSym[k] +
                " @" + PriceStr(g_oSym[k], g_oPx[k]) + " " + Money(g_oPl[k]) +
                (g_oSl[k] > 0 ? " SL " + PriceStr(g_oSym[k], g_oSl[k]) : "") +
                (g_oTp[k] > 0 ? " TP " + PriceStr(g_oSym[k], g_oTp[k]) : "") +
                (g_oMagic[k] != m ? " [#" + IntegerToString(g_oMagic[k]) + "]" : "") + "\n";
      }
      return out;
   }
   // summarise per symbol & side
   string ks[]; int kn[]; double kl[], kpx[], kpl[]; int n = 0;
   for(int k = 0; k < g_oN; k++)
   {
      if(GroupMagic(g_oMagic[k]) != m) continue;
      string key = g_oSym[k] + (g_oType[k] == POSITION_TYPE_BUY ? "|B" : "|S");
      int e = -1;
      for(int x = 0; x < n; x++) if(ks[x] == key) { e = x; break; }
      if(e < 0)
      {
         e = n++;
         ArrayResize(ks, n); ArrayResize(kn, n); ArrayResize(kl, n); ArrayResize(kpx, n); ArrayResize(kpl, n);
         ks[e] = key; kn[e] = 0; kl[e] = 0; kpx[e] = 0; kpl[e] = 0;
      }
      kn[e]++; kl[e] += g_oVol[k]; kpx[e] += g_oPx[k] * g_oVol[k]; kpl[e] += g_oPl[k];
   }
   for(int x = 0; x < n; x++)
   {
      string sym = StringSubstr(ks[x], 0, StringLen(ks[x]) - 2);
      bool buy = StringSubstr(ks[x], StringLen(ks[x]) - 1) == "B";
      out += "   " + E_DOT + " " + (buy ? "BUY " : "SELL ") + IntegerToString(kn[x]) + "x " + Lots(kl[x]) + " L " + sym +
             " avg " + PriceStr(sym, kl[x] > 0 ? kpx[x] / kl[x] : 0) + " " + Money(kpl[x]) + "\n";
   }
   return out;
}

string StrategyBlock(int s, datetime now)
{
   string t = StatusIcon(g_S[s].status) + " <b>" + HtmlEsc(SName(s)) + "</b> · " + HtmlEsc(SymList(s)) +
              (g_S[s].magic != 0 ? " · #" + IntegerToString(g_S[s].magic) : "") +
              (g_S[s].status == "ORPHAN" ? " · <b>EA NOT RUNNING</b>" : (g_S[s].status == "STOPPED" ? " · stopped" : "")) + "\n";
   if(g_S[s].pos > 0)
      t += IntegerToString(g_S[s].pos) + " pos · B " + Lots(g_S[s].lotsB) + " / S " + Lots(g_S[s].lotsS) +
           " · Float <b>" + Money(g_S[s].flt) + "</b> (" + Pct(PctBal(g_S[s].flt)) + ")\n";
   else t += "Flat\n";
   t += "Day " + Money(g_S[s].rDay) + " · Wk " + Money(g_S[s].rWeek) + " · Mo " + Money(g_S[s].rMonth) + " · All " + Money(g_S[s].rAll) + "\n";
   t += "Float today " + E_UP + Money(g_S[s].bestDay) + " " + E_DN + Money(g_S[s].worstDay) + " · max " + IntegerToString(g_S[s].maxPosDay) + " pos\n";
   double days = (double)(now - g_S[s].peakTime) / 86400.0;
   t += "DD " + Money(-g_S[s].curDD) + " (" + DoubleToString(PctBal(g_S[s].curDD), 2) + "%) · Max " + Money(-g_S[s].maxDD) +
        " (" + DoubleToString(PctBal(g_S[s].maxDD), 2) + "%)" + (g_S[s].curDD > 0.01 ? " · " + DoubleToString(days, 1) + "d since peak" : " · at peak") + "\n";
   if(g_S[s].trades > 0)
      t += IntegerToString(g_S[s].trades) + " tr · WR " + DoubleToString(WinRate(s), 0) + "% · PF " + DoubleToString(PF(s), 2) +
           " · L-streak " + IntegerToString(g_S[s].consecL) + " (max " + IntegerToString(g_S[s].maxConsecL) + ")\n";
   t += PositionLines(s);
   return t;
}

string StrategyBlockCompact(int s)
{
   string t = StatusIcon(g_S[s].status) + " <b>" + HtmlEsc(SName(s)) + "</b>" +
              (g_S[s].magic != 0 ? " #" + IntegerToString(g_S[s].magic) : "") +
              (g_S[s].pos > 0 ? " · " + IntegerToString(g_S[s].pos) + " open (" + Money(g_S[s].flt) + ")" : "") +
              (g_S[s].status == "ORPHAN" ? " · <b>EA NOT RUNNING</b>" : "") + "\n";
   t += "Today " + Money(g_S[s].rDay) + " (" + IntegerToString(g_S[s].tradesDay) + " tr) · Wk " +
        Money(g_S[s].rWeek) + " · Mo " + Money(g_S[s].rMonth) + "\n";
   return t;
}

string BuildStatus()
{
   datetime now = ServerNow();
   bool conn = (bool)TerminalInfoInteger(TERMINAL_CONNECTED), algo = (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED);
   bool compact = !InpHourlyDetailed;
   string t = E_CHART + " <b>EA PORTFOLIO</b> · " + LocalStr() + (compact ? " · #" + IntegerToString(g_login) + "\n" : "\n");
   if(compact)
   {
      t += "Eq <b>" + Money(g_eq, false) + "</b> · Bal " + Money(g_bal, false) + " · Float " + Money(g_flt) + " (" + Pct(PctBal(g_flt)) + ")\n";
      t += "Day <b>" + Money(g_dayPnl) + "</b> (" + Pct(g_dayPnlPct) + ") · Wk " + Money(g_acctRealWeek) + " · Mo " + Money(g_acctRealMonth) + " · DD " + DoubleToString(g_ddNowPct, 2) + "%\n";
   }
   else
   {
      t += HtmlEsc(AccountInfoString(ACCOUNT_COMPANY)) + " · #" + IntegerToString(g_login) + "\n";
      t += "Equity <b>" + Money(g_eq, false) + "</b> · Bal " + Money(g_bal, false) + "\n";
      t += "Float " + Money(g_flt) + " (" + Pct(PctBal(g_flt)) + ")" + (g_margin > 0 ? " · ML " + Thou(g_ml, 0) + "%" : " · no margin used") + "\n";
      t += "Day <b>" + Money(g_dayPnl) + "</b> (" + Pct(g_dayPnlPct) + ") · Wk " + Money(g_acctRealWeek) + " · Mo " + Money(g_acctRealMonth) + " (closed)\n";
      t += "DD now " + DoubleToString(g_ddNowPct, 2) + "% · Max " + DoubleToString(g_maxDDPct, 2) + "% · Day worst " + DoubleToString(g_dayMaxDDPct, 2) + "%\n";
      if(g_eN > 0)
      {
         t += "Exposure:";
         for(int e = 0; e < g_eN; e++)
         {
            double net = g_eB[e] - g_eSl[e];
            t += (e > 0 ? " ·" : "") + " " + g_eSym[e] + " " + (net > 0 ? "+" : "") + Lots(net) + (g_eB[e] > 0 && g_eSl[e] > 0 ? " (hedged " + Lots(MathMin(g_eB[e], g_eSl[e])) + ")" : "");
         }
         t += "\n";
      }
   }
   if(!conn || !algo) t += E_SIREN + " " + (!conn ? "DISCONNECTED " : "") + (!algo ? "ALGO TRADING OFF" : "") + "\n";
   t += E_LINE + "\n";

   int idx[]; double key[]; int n = 0;
   ArrayResize(idx, g_nS); ArrayResize(key, g_nS);
   for(int s = 0; s < g_nS; s++)
   {
      bool keep = compact ? HourlyVisible(s, now) : Visible(s, now);
      if(!keep) continue;
      key[s] = compact
         ? StatusRank(g_S[s].status) * 1e9 - MathAbs(g_S[s].rDay) - g_S[s].pos * 1000.0
         : StatusRank(g_S[s].status) * 1e9 + g_S[s].flt;
      idx[n++] = s;
   }
   SortIdx(idx, n, key, false);
   for(int i = 0; i < n; i++) t += (compact ? StrategyBlockCompact(idx[i]) : StrategyBlock(idx[i], now)) + "\n";
   if(n == 0) t += "No active strategies.\n";

   if(!compact)
   {
      string idle = "";
      for(int a = 0; a < g_aN; a++)
         if(!EaIsLinked(g_aName[a], g_aSym[a])) idle += (idle != "" ? ", " : "") + HtmlEsc(g_aName[a]) + " (" + g_aSym[a] + " " + g_aTf[a] + ")";
      if(idle != "") t += E_STOP + " Attached, no trades yet: " + idle + "\n";
   }
   return t;
}

string BuildPeriod(string title, datetime from, datetime to, int kind)
{
   if(from <= 0 || to <= from) return "";
   double real[]; int tr[], w[]; double gw[], gl[];
   ArrayResize(real, g_nS); ArrayResize(tr, g_nS); ArrayResize(w, g_nS); ArrayResize(gw, g_nS); ArrayResize(gl, g_nS);
   ArrayInitialize(real, 0); ArrayInitialize(tr, 0); ArrayInitialize(w, 0); ArrayInitialize(gw, 0); ArrayInitialize(gl, 0);
   double acct = 0, fees = 0; int deals = 0;
   for(int d = 0; d < g_nd; d++)
   {
      if(g_dTime[d] < from || g_dTime[d] >= to) continue;
      deals++; acct += g_dNet[d];
      if(g_dS[d] < 0) fees += g_dNet[d]; else real[g_dS[d]] += g_dNet[d];
   }
   int T = 0, W = 0; double GW = 0, GL = 0;
   for(int k = 0; k < g_nc; k++)
   {
      int p = g_closed[k];
      if(g_pClose[p] < from || g_pClose[p] >= to) continue;
      int s = g_pS[p]; double n = g_pNet[p];
      tr[s]++; T++;
      if(n > 0) { w[s]++; W++; gw[s] += n; GW += n; } else { gl[s] += -n; GL += -n; }
   }
   if(kind == 0)
   {
      MqlDateTime md; TimeToStruct(from, md);
      bool weekend = (md.day_of_week == 0 || md.day_of_week == 6);
      if(deals == 0 && (g_oN == 0 || weekend)) return "";
   }
   string range = TimeToString(from, TIME_DATE) + ((to - from) > 86400 ? " - " + TimeToString(to - 1, TIME_DATE) : "");
   string t = E_CAL + " <b>" + title + "</b> · " + range + " (broker time)\n";
   double startBal = g_bal - acct;
   t += "Closed P&amp;L <b>" + Money(acct) + "</b>" + (startBal > 0 ? " (" + Pct(acct / startBal * 100.0) + ")" : "") + " · Equity " + Money(g_eq, false) + "\n";
   if(kind == 0)
      t += "Equity change " + Money(g_dayPnl) + " (" + Pct(g_dayPnlPct) + ") · Day max DD " + Money(-g_dayMaxDD) + " (" + DoubleToString(g_dayMaxDDPct, 2) + "%)\n";
   t += IntegerToString(T) + " trades closed" + (T > 0 ? " · WR " + DoubleToString(100.0 * W / T, 0) + "% · PF " + (GL > 0 ? DoubleToString(GW / GL, 2) : (GW > 0 ? "inf" : "0")) : "") + "\n";
   t += "Open now: " + IntegerToString(g_oN) + " pos · float " + Money(g_flt) + " · acct DD " + DoubleToString(g_ddNowPct, 2) + "% (max " + DoubleToString(g_maxDDPct, 2) + "%)\n";
   t += E_LINE + "\n";

   int idx[]; int n = 0; ArrayResize(idx, g_nS);
   for(int s = 0; s < g_nS; s++)
      if(MathAbs(real[s]) > 0.001 || tr[s] > 0 || (kind == 0 && g_S[s].maxPosDay > 0) || (kind == 1 && g_S[s].worstWeek < 0))
         idx[n++] = s;
   SortIdx(idx, n, real, true);
   for(int i = 0; i < n; i++)
   {
      int s = idx[i];
      t += "<b>" + HtmlEsc(SName(s)) + "</b> · " + HtmlEsc(SymList(s)) + (g_S[s].magic != 0 ? " #" + IntegerToString(g_S[s].magic) : "") + "\n";
      t += "   " + Money(real[s]) + " · " + IntegerToString(tr[s]) + " tr";
      if(tr[s] > 0) t += " · WR " + DoubleToString(100.0 * w[s] / tr[s], 0) + "% · PF " + (gl[s] > 0 ? DoubleToString(gw[s] / gl[s], 2) : (gw[s] > 0 ? "inf" : "0"));
      t += "\n";
      if(kind == 0) t += "   Float " + E_UP + Money(g_S[s].bestDay) + " " + E_DN + Money(g_S[s].worstDay) + " · max " + IntegerToString(g_S[s].maxPosDay) + " pos / " + Lots(g_S[s].maxLotsDay) + " L\n";
      if(kind == 1) t += "   Float " + E_UP + Money(g_S[s].bestWeek) + " " + E_DN + Money(g_S[s].worstWeek) + "\n";
      if(kind == 2) t += "   Max DD " + Money(-g_S[s].maxDD) + " · Sharpe " + DoubleToString(g_S[s].sharpe, 2) + "\n";
   }
   if(MathAbs(fees) > 0.001) t += "Account charges/fees: " + Money(fees) + "\n";
   return t;
}

void ProcessDeals()
{
   int n = ArraySize(g_pendDeals);
   if(n == 0) return;
   double sumNet[]; int cnt[]; string one[];
   ArrayResize(sumNet, g_nS); ArrayResize(cnt, g_nS); ArrayResize(one, g_nS);
   ArrayInitialize(sumNet, 0); ArrayInitialize(cnt, 0);
   for(int i = 0; i < n; i++)
   {
      ulong tk = g_pendDeals[i];
      if(!HistoryDealSelect(tk)) continue;
      ENUM_DEAL_ENTRY e = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(tk, DEAL_ENTRY);
      if(e != DEAL_ENTRY_OUT && e != DEAL_ENTRY_OUT_BY) continue;
      long pid = HistoryDealGetInteger(tk, DEAL_POSITION_ID);
      int p;
      if(!g_pIdx.TryGetValue(pid, p) || !g_pDone[p]) continue;   // partial close -> skip
      int s = g_pS[p];
      if(s >= ArraySize(cnt)) continue;
      cnt[s]++; sumNet[s] += g_pNet[p];
      one[s] = g_pSym[p] + " " + (g_pDir[p] > 0 ? "BUY " : "SELL ") + Lots(g_pIn[p]) + " · held " + HoldStr((long)(g_pClose[p] - g_pOpen[p]));
   }
   ArrayResize(g_pendDeals, 0);
   for(int s = 0; s < ArraySize(cnt); s++)
   {
      if(cnt[s] == 0) continue;
      string head = (sumNet[s] >= 0 ? E_OK : E_X) + " Closed <b>" + HtmlEsc(SName(s)) + "</b> · ";
      if(cnt[s] == 1) QueueTg(head + one[s] + " · net <b>" + Money(sumNet[s]) + "</b>");
      else            QueueTg(head + IntegerToString(cnt[s]) + " positions · net <b>" + Money(sumNet[s]) + "</b>");
   }
}

//==================================================================== DASHBOARD PUSH
string StrategyJson(int s, datetime now)
{
   double avgW = g_S[s].wins > 0 ? g_S[s].grossW / g_S[s].wins : 0;
   double avgL = g_S[s].losses > 0 ? g_S[s].grossL / g_S[s].losses : 0;
   double exp_ = g_S[s].trades > 0 ? (g_S[s].grossW - g_S[s].grossL) / g_S[s].trades : 0;
   string j = "{";
   j += JI("magic", g_S[s].magic) + "," + JS("name", SName(s)) + "," + JS("ea", g_S[s].name) + "," + JS("link", g_S[s].link) + ",";
   j += JS("cands", g_S[s].cands) + "," + JS("status", g_S[s].status) + "," + JS("symbols", SymList(s)) + "," + JB("attached", g_S[s].attached) + ",";
   j += JI("pos", g_S[s].pos) + "," + JD("lots_buy", g_S[s].lotsB) + "," + JD("lots_sell", g_S[s].lotsS) + "," + JD("float", g_S[s].flt) + ",";
   j += JD("best_day", g_S[s].bestDay) + "," + JD("worst_day", g_S[s].worstDay) + "," + JD("best_week", g_S[s].bestWeek) + ",";
   j += JD("worst_week", g_S[s].worstWeek) + "," + JD("best_all", g_S[s].bestAll) + "," + JD("worst_all", g_S[s].worstAll) + ",";
   j += JI("max_pos_day", g_S[s].maxPosDay) + "," + JD("max_lots_day", g_S[s].maxLotsDay) + "," + JI("max_pos", g_S[s].maxPosAll) + "," + JD("max_lots", g_S[s].maxLotsAll) + ",";
   j += JD("real_day", g_S[s].rDay) + "," + JD("real_prev_day", g_S[s].rPrevDay) + "," + JD("real_week", g_S[s].rWeek) + ",";
   j += JD("real_month", g_S[s].rMonth) + "," + JD("real_all", g_S[s].rAll) + "," + JD("commission", g_S[s].comm) + "," + JD("swap", g_S[s].swp) + ",";
   j += JI("trades", g_S[s].trades) + "," + JI("wins", g_S[s].wins) + "," + JI("losses", g_S[s].losses) + ",";
   j += JD("win_rate", WinRate(s), 1) + "," + JD("pf", PF(s), 3) + "," + JD("avg_win", avgW) + "," + JD("avg_loss", avgL) + "," + JD("expectancy", exp_) + ",";
   j += JD("sharpe", g_S[s].sharpe, 3) + "," + JD("peak", g_S[s].peak) + "," + JD("cur_dd", g_S[s].curDD) + "," + JD("cur_dd_pct", PctBal(g_S[s].curDD), 3) + ",";
   j += JD("max_dd", g_S[s].maxDD) + "," + JD("max_dd_pct", PctBal(g_S[s].maxDD), 3) + "," + JD("days_since_peak", (double)(now - g_S[s].peakTime) / 86400.0, 2) + ",";
   j += JI("consec_loss", g_S[s].consecL) + "," + JI("max_consec_loss", g_S[s].maxConsecL) + ",";
   j += JD("avg_hold_min", g_S[s].trades > 0 ? g_S[s].sumHold / g_S[s].trades / 60.0 : 0, 1) + ",";
   j += JD("avg_mae", g_S[s].nExc > 0 ? g_S[s].sumMae / g_S[s].nExc : 0) + "," + JD("worst_mae", g_S[s].worstMae) + ",";
   j += JD("avg_mfe", g_S[s].nExc > 0 ? g_S[s].sumMfe / g_S[s].nExc : 0) + ",";
   j += JI("first_deal", (long)g_S[s].firstDeal) + "," + JI("last_deal", (long)g_S[s].lastDeal) + "," + JI("first_seen", (long)g_S[s].firstSeen);
   return j + "}";
}

string BuildPayload(datetime srv, bool snap5, int &nT, datetime &maxClose)
{
   string j = "{" + JI("v", 1) + "," + JI("ts", (long)srv) + "," + JB("snap5", snap5) + "," + JI("utc", (long)TimeGMT()) + ",";
   j += "\"account\":{" + JI("login", g_login) + "," + JS("server", AccountInfoString(ACCOUNT_SERVER)) + "," +
        JS("company", AccountInfoString(ACCOUNT_COMPANY)) + "," + JS("currency", AccountInfoString(ACCOUNT_CURRENCY)) + "," +
        JS("name", AccountInfoString(ACCOUNT_NAME)) + "," + JI("srv_offset", g_srvOffset) + "," +
        JI("leverage", AccountInfoInteger(ACCOUNT_LEVERAGE)) + "," + JI("tz_offset_min", InpTzOffsetMin) + "},";
   j += "\"acct\":{" + JD("balance", g_bal) + "," + JD("equity", g_eq) + "," + JD("margin", g_margin) + "," + JD("free_margin", g_freeMargin) + "," +
        JD("margin_level", g_ml, 1) + "," + JD("float", g_flt) + "," + JD("day_pnl", g_dayPnl) + "," + JD("day_pnl_pct", g_dayPnlPct, 3) + "," +
        JD("day_start_equity", g_dayStartEq) + "," + JD("day_max_dd", g_dayMaxDD) + "," + JD("day_max_dd_pct", g_dayMaxDDPct, 3) + "," +
        JD("real_day", g_acctRealDay) + "," + JD("real_prev_day", g_acctRealPrevDay) + "," + JD("real_week", g_acctRealWeek) + "," + JD("real_month", g_acctRealMonth) + "," +
        JD("dd_now", g_ddNow) + "," + JD("dd_now_pct", g_ddNowPct, 3) + "," + JD("dd_max", g_maxDDAdj) + "," + JD("dd_max_pct", g_maxDDPct, 3) + "," +
        JD("net_deposits", g_cashAll) + "," + JD("fees_all", g_feesAll) + "," +
        JB("connected", (bool)TerminalInfoInteger(TERMINAL_CONNECTED)) + "," + JB("algo_enabled", (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED)) + "," +
        JI("day_key", (long)g_dayKey) + "," + JI("week_key", (long)g_weekKey) + "," + JI("month_key", (long)g_monthKey) + "},";

   j += "\"strategies\":[";
   for(int s = 0; s < g_nS; s++) j += (s > 0 ? "," : "") + StrategyJson(s, srv);
   j += "],\"exposure\":[";
   for(int e = 0; e < g_eN; e++)
      j += (e > 0 ? "," : "") + "{" + JS("symbol", g_eSym[e]) + "," + JD("buy", g_eB[e]) + "," + JD("sell", g_eSl[e]) + "," + JD("float", g_eF[e]) + "}";
   j += "],\"attached\":[";
   for(int a = 0; a < g_aN; a++)
      j += (a > 0 ? "," : "") + "{" + JI("chart", g_aChart[a]) + "," + JS("name", g_aName[a]) + "," + JS("symbol", g_aSym[a]) + "," + JS("tf", g_aTf[a]) + "," + JB("linked", EaIsLinked(g_aName[a], g_aSym[a])) + "}";
   j += "],\"positions\":[";
   for(int k = 0; k < g_oN; k++)
   {
      int xi; double mae = 0, mfe = 0;
      if(g_xIdx.TryGetValue(g_oPid[k], xi)) { mae = g_xMae[xi]; mfe = g_xMfe[xi]; }
      int dg = SymbolDigits(g_oSym[k]);
      long pm = GroupMagic(g_oMagic[k]);
      j += (k > 0 ? "," : "") + "{" + JI("ticket", (long)g_oTk[k]) + "," + JI("magic", pm) + "," +
           (pm != g_oMagic[k] ? JI("raw_magic", g_oMagic[k]) + "," : "") + JS("symbol", g_oSym[k]) + "," +
           JS("type", g_oType[k] == POSITION_TYPE_BUY ? "BUY" : "SELL") + "," + JD("lots", g_oVol[k]) + "," + JD("open_px", g_oPx[k], dg) + "," +
           JD("sl", g_oSl[k], dg) + "," + JD("tp", g_oTp[k], dg) + "," + JI("open_time", (long)g_oTime[k]) + "," + JD("pl", g_oPl[k]) + "," +
           JD("mae", mae) + "," + JD("mfe", mfe) + "," + JS("comment", g_oCmt[k]) + "}";
   }
   j += "],\"trades\":[";
   nT = 0; maxClose = g_tradeCursor;
   // g_closed is in close-time order -> binary search the first trade at/after the cursor
   int lo = 0, hi = g_nc;
   while(lo < hi) { int mid = (lo + hi) / 2; if(g_pClose[g_closed[mid]] < g_tradeCursor) lo = mid + 1; else hi = mid; }
   int start = lo;
   for(int k = start; k < g_nc && nT < TRADE_BATCH; k++)
   {
      int p = g_closed[k], s = g_pS[p];
      int xi; double mae = 0, mfe = 0; bool hasX = g_xIdx.TryGetValue(g_pId[p], xi);
      if(hasX) { mae = g_xMae[xi]; mfe = g_xMfe[xi]; }
      int dg = SymbolDigits(g_pSym[p]);
      j += (nT > 0 ? "," : "") + "{" + JI("pos_id", g_pId[p]) + "," + JI("magic", g_S[s].magic) + "," + JS("name", SName(s)) + "," +
           JS("symbol", g_pSym[p]) + "," + JI("dir", g_pDir[p]) + "," + JD("lots", g_pIn[p]) + "," +
           JI("open_time", (long)g_pOpen[p]) + "," + JI("close_time", (long)g_pClose[p]) + "," +
           JD("open_px", g_pIn[p] > 0 ? g_pInPx[p] / g_pIn[p] : 0, dg) + "," + JD("close_px", g_pOut[p] > 0 ? g_pOutPx[p] / g_pOut[p] : 0, dg) + "," +
           JD("net", g_pNet[p]) + "," + (hasX ? JD("mae", mae) + "," + JD("mfe", mfe) : "\"mae\":null,\"mfe\":null") + "}";
      if(g_pClose[p] > maxClose) maxClose = g_pClose[p];
      nT++;
   }
   j += "],\"alerts\":[";
   for(int i = 0; i < ArraySize(g_dashAlerts); i++) j += (i > 0 ? "," : "") + g_dashAlerts[i];
   j += "]}";
   return j;
}

void Push()
{
   string dashUrl = InpDashUrl, dashTok = InpDashToken;
   StringTrimLeft(dashUrl); StringTrimRight(dashUrl);
   StringTrimLeft(dashTok); StringTrimRight(dashTok);
   if(dashUrl == "" || dashTok == "") return;
   if(!g_acctReady) return;   // never push zeroed statistics while history / account are not loaded
   datetime nowL = TimeLocal();
   if(nowL - g_lastPush < g_pushEvery) return;
   g_lastPush = nowL;
   datetime srv = ServerNow();
   g_srvOffset = (int)MathRound((double)(TimeTradeServer() - TimeGMT()) / 900.0) * 900;
   long slot5 = (long)srv / 300;
   bool snap5 = (slot5 != g_lastSnap5);
   int nT = 0; datetime maxClose = 0;
   int nAlerts = ArraySize(g_dashAlerts);
   string body = BuildPayload(srv, snap5, nT, maxClose);

   char data[], res[]; string rh;
   int len = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(len > 0) ArrayResize(data, len - 1);
   ResetLastError();
   int code = WebRequest("POST", dashUrl, "Content-Type: application/json\r\nx-ingest-token: " + dashTok + "\r\n", 10000, data, res, rh);
   if(code == 200)
   {
      if(snap5) g_lastSnap5 = slot5;
      if(nT > 0)
      {
         if(nT >= TRADE_BATCH && maxClose == g_tradeCursor) maxClose++;
         g_tradeCursor = maxClose;
      }
      if(nAlerts > 0) ArrayRemove(g_dashAlerts, 0, nAlerts);
      g_pushEvery = (nT >= TRADE_BATCH) ? 3 : InpPushSec;
      // The backend reports the newest trade it holds. If that is well behind our cursor, its history
      // was wiped (account deleted in Admin) or this is a new backend: re-send from there.
      // The 6 h margin absorbs broker DST offset changes.
      string resp = CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8);
      // strategy names chosen in the dashboard (absent on older backends: keep what we have)
      string dn;
      if(JGetStr(resp, "names", dn)) ApplyDashNames(dn);
      long thru = JGetLong(resp, "trades_through", -1);
      if(thru >= 0 && thru + 6 * 3600 < (long)g_tradeCursor)
      {
         PrintFormat("PortfolioMonitor: dashboard holds trades only up to %s - re-sending trade history from there",
                     thru > 0 ? TimeToString((datetime)thru, TIME_DATE | TIME_MINUTES) : "the beginning");
         g_tradeCursor = (datetime)thru;
         g_pushEvery = 3;
      }
      if(g_pushFail >= 3) Print("PortfolioMonitor: dashboard push recovered");
      g_pushFail = 0; g_push4014 = false;
      return;
   }
   g_pushFail++;
   g_pushEvery = (int)MathMin(600, InpPushSec * (1 + g_pushFail));
   if(code == -1)
   {
      int e = GetLastError();
      if(e == 4014) { if(!g_push4014) PrintFormat("PortfolioMonitor: add %s to Tools > Options > Expert Advisors > Allow WebRequest", UrlOrigin(dashUrl)); g_push4014 = true; }
      else if(g_pushFail <= 3 || g_pushFail % 20 == 0) PrintFormat("PortfolioMonitor: dashboard push WebRequest error %d", e);
   }
   else if(g_pushFail <= 3 || g_pushFail % 20 == 0)
      PrintFormat("PortfolioMonitor: dashboard push HTTP %d: %s", code, CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8));
}

//==================================================================== CHART PANEL
// Objects are only touched when their text/colour changed (cached), and no synchronous
// chart queries (ObjectFind/ObjectGet) are used, so the panel costs almost nothing.
CHashMap<string,string> g_cell;
bool g_panelChanged = false, g_bgMade = false;
int  g_bgW = 0, g_bgH = 0;

void Cell(int row, int id, double xChars, string text, color clr)
{
   string nm = "PM_c" + IntegerToString(row) + "_" + IntegerToString(id);
   if(text == "") text = " ";
   text = StringSubstr(text, 0, 62);                       // OBJ_LABEL limit is 63 chars
   string sig = text + "|" + IntegerToString((long)clr) + "|" + DoubleToString(xChars, 1);
   string old;
   bool known = g_cell.TryGetValue(nm, old);
   if(known && old == sig) return;
   if(!known)
   {
      ObjectCreate(0, nm, OBJ_LABEL, 0, 0, 0);
      ObjectSetInteger(0, nm, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetString(0, nm, OBJPROP_FONT, "Consolas");
      ObjectSetInteger(0, nm, OBJPROP_FONTSIZE, InpFontSize);
      ObjectSetInteger(0, nm, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, nm, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, nm, OBJPROP_BACK, false);
      ObjectSetInteger(0, nm, OBJPROP_YDISTANCE, InpPanelY + 4 + row * g_rowH);
      g_cell.Add(nm, sig);
   }
   else { g_cell.Remove(nm); g_cell.Add(nm, sig); }
   ObjectSetInteger(0, nm, OBJPROP_XDISTANCE, InpPanelX + 6 + (int)MathRound(xChars * g_cw));
   ObjectSetString(0, nm, OBJPROP_TEXT, text);
   ObjectSetInteger(0, nm, OBJPROP_COLOR, clr);
   g_panelChanged = true;
}
void DropCell(int row, int id)
{
   string nm = "PM_c" + IntegerToString(row) + "_" + IntegerToString(id);
   if(g_cell.ContainsKey(nm)) { ObjectDelete(0, nm); g_cell.Remove(nm); g_panelChanged = true; }
}
string Pad(string s, int w)  { if(StringLen(s) > w) return StringSubstr(s, 0, w); while(StringLen(s) < w) s += " "; return s; }
string PadL(string s, int w) { if(StringLen(s) > w) return StringSubstr(s, 0, w); while(StringLen(s) < w) s = " " + s; return s; }
string M0(double v) { if(MathAbs(v) < 0.5) return "0"; return (v > 0 ? "+" : "-") + Thou(MathAbs(v), 0); }
color  PnlClr(double v) { return v > 0.005 ? clrMediumSeaGreen : (v < -0.005 ? clrTomato : clrSilver); }

void DrawPanel()
{
   int widths[] = {3, 18, 8, 10, 4, 7, 10, 9, 9, 10, 11, 9, 9, 9, 9};
   string heads[] = {"", "Strategy", "Magic", "Symbol", "Pos", "Lots", "Float", "Day", "Week", "Month", "Total", "BestD", "WorstD", "DD", "MaxDD"};
   int nc = ArraySize(widths);
   double xs[]; ArrayResize(xs, nc); double x = 0;
   for(int c = 0; c < nc; c++) { xs[c] = x; x += widths[c] + 1; }
   double totalChars = x;

   if(!g_bgMade)
   {
      string bg = "PM_bg";
      ObjectCreate(0, bg, OBJ_RECTANGLE_LABEL, 0, 0, 0);
      ObjectSetInteger(0, bg, OBJPROP_CORNER, CORNER_LEFT_UPPER);
      ObjectSetInteger(0, bg, OBJPROP_BGCOLOR, C'16,20,28');
      ObjectSetInteger(0, bg, OBJPROP_BORDER_TYPE, BORDER_FLAT);
      ObjectSetInteger(0, bg, OBJPROP_COLOR, C'60,70,90');
      ObjectSetInteger(0, bg, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, bg, OBJPROP_HIDDEN, true);
      ObjectSetInteger(0, bg, OBJPROP_BACK, false);
      ObjectSetInteger(0, bg, OBJPROP_XDISTANCE, InpPanelX);
      ObjectSetInteger(0, bg, OBJPROP_YDISTANCE, InpPanelY);
      g_bgMade = true; g_bgW = 0; g_bgH = 0;
   }

   int row = 0;
   bool conn = (bool)TerminalInfoInteger(TERMINAL_CONNECTED), algo = (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED);
   Cell(row, 0, 0, "EA PORTFOLIO MONITOR  #" + IntegerToString(g_login), clrGold);
   Cell(row, 1, 40, LocalStr(), clrSilver);
   Cell(row, 2, 70, conn ? "CONNECTED" : "DISCONNECTED", conn ? clrMediumSeaGreen : clrTomato);
   Cell(row, 3, 85, algo ? "ALGO ON" : "ALGO OFF", algo ? clrMediumSeaGreen : clrTomato);
   row++;
   Cell(row, 0, 0, "Equity " + Thou(g_eq, 2) + "   Bal " + Thou(g_bal, 2), clrWhite);
   Cell(row, 1, 40, "Float " + Money(g_flt), PnlClr(g_flt));
   Cell(row, 2, 70, g_margin > 0 ? "ML " + Thou(g_ml, 0) + "%" : "ML -", (g_margin > 0 && g_ml < InpMarginLvlPct) ? clrTomato : clrSilver);
   DropCell(row, 3);
   row++;
   Cell(row, 0, 0, "Day " + Money(g_dayPnl) + " (" + Pct(g_dayPnlPct) + ")", PnlClr(g_dayPnl));
   Cell(row, 1, 40, "Week " + Money(g_acctRealWeek), PnlClr(g_acctRealWeek));
   Cell(row, 2, 70, "Month " + Money(g_acctRealMonth), PnlClr(g_acctRealMonth));
   DropCell(row, 3);
   row++;
   Cell(row, 0, 0, "DD now " + DoubleToString(g_ddNowPct, 2) + "%   max " + DoubleToString(g_maxDDPct, 2) + "%", g_ddNowPct > 0.01 ? clrOrange : clrSilver);
   Cell(row, 1, 40, "Day worst DD " + DoubleToString(g_dayMaxDDPct, 2) + "%", clrSilver);
   Cell(row, 2, 70, "EAs on charts: " + IntegerToString(g_aN) + " (+Monitor)", clrSilver);
   DropCell(row, 3);
   row++;
   for(int c = 0; c < nc; c++)
      Cell(row, c, xs[c], c >= 4 ? PadL(heads[c], widths[c]) : Pad(heads[c], widths[c]), clrDarkGray);
   row++;

   datetime now = ServerNow();
   int idx[]; double key[]; int n = 0;
   ArrayResize(idx, g_nS); ArrayResize(key, g_nS);
   for(int s = 0; s < g_nS; s++) { key[s] = StatusRank(g_S[s].status) * 1e9 - g_S[s].rAll; if(Visible(s, now)) idx[n++] = s; }
   SortIdx(idx, n, key, false);
   for(int i = 0; i < n && i < 30; i++)
   {
      int s = idx[i];
      string st = g_S[s].status;
      color sc = st == "RUNNING" ? clrMediumSeaGreen : (st == "ORPHAN" ? clrTomato : (st == "RUNNING?" ? clrGold : clrGray));
      string tag = st == "RUNNING" ? "ON" : (st == "ORPHAN" ? "!!" : (st == "RUNNING?" ? "?" : (st == "MANUAL" ? "M" : "--")));
      Cell(row, 0, xs[0], tag, sc);
      Cell(row, 1, xs[1], Pad(SName(s), widths[1]), clrWhite);
      Cell(row, 2, xs[2], Pad(g_S[s].magic != 0 ? IntegerToString(g_S[s].magic) : "-", widths[2]), clrSilver);
      Cell(row, 3, xs[3], Pad(SymList(s), widths[3]), clrSilver);
      Cell(row, 4, xs[4], PadL(IntegerToString(g_S[s].pos), widths[4]), clrSilver);
      Cell(row, 5, xs[5], PadL(Lots(g_S[s].lotsB + g_S[s].lotsS), widths[5]), clrSilver);
      Cell(row, 6, xs[6], PadL(M0(g_S[s].flt), widths[6]), PnlClr(g_S[s].flt));
      Cell(row, 7, xs[7], PadL(M0(g_S[s].rDay), widths[7]), PnlClr(g_S[s].rDay));
      Cell(row, 8, xs[8], PadL(M0(g_S[s].rWeek), widths[8]), PnlClr(g_S[s].rWeek));
      Cell(row, 9, xs[9], PadL(M0(g_S[s].rMonth), widths[9]), PnlClr(g_S[s].rMonth));
      Cell(row, 10, xs[10], PadL(M0(g_S[s].rAll), widths[10]), PnlClr(g_S[s].rAll));
      Cell(row, 11, xs[11], PadL(M0(g_S[s].bestDay), widths[11]), PnlClr(g_S[s].bestDay));
      Cell(row, 12, xs[12], PadL(M0(g_S[s].worstDay), widths[12]), PnlClr(g_S[s].worstDay));
      Cell(row, 13, xs[13], PadL(M0(-g_S[s].curDD), widths[13]), g_S[s].curDD > 0.5 ? clrOrange : clrSilver);
      Cell(row, 14, xs[14], PadL(M0(-g_S[s].maxDD), widths[14]), clrSilver);
      row++;
   }
   string idle = "";
   for(int a = 0; a < g_aN; a++) if(!EaIsLinked(g_aName[a], g_aSym[a])) idle += (idle != "" ? ", " : "") + g_aName[a] + "/" + g_aSym[a];
   if(idle != "")
   {
      Cell(row, 0, 0, "Idle: " + StringSubstr(idle, 0, 55), clrGray);
      for(int c = 1; c < nc; c++) DropCell(row, c);
      row++;
   }
   for(int r = row; r < g_panelRows; r++)
      for(int c = 0; c < nc; c++) DropCell(r, c);
   g_panelRows = row;

   int w = (int)MathRound(totalChars * g_cw) + 14, h = row * g_rowH + 8;
   if(w != g_bgW || h != g_bgH)
   {
      ObjectSetInteger(0, "PM_bg", OBJPROP_XSIZE, w);
      ObjectSetInteger(0, "PM_bg", OBJPROP_YSIZE, h);
      g_bgW = w; g_bgH = h; g_panelChanged = true;
   }
   if(g_panelChanged) { ChartRedraw(); g_panelChanged = false; }
}

void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
{
   // a panel object was deleted by hand -> forget it so it is recreated on the next refresh
   if(id == CHARTEVENT_OBJECT_DELETE && StringFind(sparam, "PM_") == 0)
   {
      if(sparam == "PM_bg") g_bgMade = false;
      else if(g_cell.ContainsKey(sparam)) g_cell.Remove(sparam);
   }
}


//==================================================================== EVENT HANDLERS
bool g_waitLogin = false;

int OnInit()
{
   if(MQLInfoInteger(MQL_TESTER)) { Print("PortfolioMonitor is a live tool - it does nothing in the Strategy Tester."); return INIT_SUCCEEDED; }
   // When the terminal starts with this EA already on a chart, OnInit can run before the account is
   // logged in (login 0): that would open PortfolioMonitor_0.sqlite and push for login 0. Wait instead.
   if(AccountInfoInteger(ACCOUNT_LOGIN) == 0)
   {
      Print("PortfolioMonitor: waiting for the terminal to log in to the trading account...");
      g_waitLogin = true;
      EventSetTimer(1);
      return INIT_SUCCEEDED;
   }
   return StartMonitor();
}

int StartMonitor()
{
   InitEmoji();
   g_login = AccountInfoInteger(ACCOUNT_LOGIN);
   string cur = AccountInfoString(ACCOUNT_CURRENCY);
   g_cur = (cur == "USD" || cur == "") ? "$" : cur + " ";
   g_pushEvery = (int)MathMax(10, InpPushSec);
   ChartSetInteger(0, CHART_EVENT_OBJECT_DELETE, true);
   ParseOverrides();
   ParseMagicGroups();

   TextSetFont("Consolas", -InpFontSize * 10);
   uint tw = 0, th = 0;
   if(TextGetSize("MMMMMMMMMMMMMMMMMMMM", tw, th) && tw > 0) { g_cw = tw / 20.0; g_rowH = (int)MathMax((double)th + 3.0, InpFontSize * 1.8); }
   else { g_cw = InpFontSize * 0.9; g_rowH = (int)(InpFontSize * 1.9); }

   DbOpen();
   LoadState();

   datetime now = ServerNow();
   bool newDay = (g_dayKey != DayStart(now));
   if(newDay) { g_dayKey = DayStart(now); g_dayStartEq = 0; g_dayPeakAdj = 0; g_dayMaxDD = 0; g_dayMaxDDPct = 0; g_dllAlerted = false;
                for(int s = 0; s < g_nS; s++) { g_S[s].bestDay = 0; g_S[s].worstDay = 0; g_S[s].maxPosDay = 0; g_S[s].maxLotsDay = 0; } }
   if(g_weekKey != WeekStart(now)) { g_weekKey = WeekStart(now); for(int s = 0; s < g_nS; s++) { g_S[s].bestWeek = 0; g_S[s].worstWeek = 0; } }
   if(g_monthKey != MonthStart(now)) g_monthKey = MonthStart(now);

   CollectPositions();
   FullRebuild();
   // day-start equity / equity peak fallbacks are applied in Sample() once the account is loaded
   ScanCharts();
   Sample();
   ScanCharts();

   g_initDone = true;
   g_quietUntil = TimeLocal() + 60;
   g_lastScan = TimeLocal(); g_lastSave = TimeLocal();
   if(InpReportEveryMin > 0) g_lastSlot = (long)LocalNow() / (InpReportEveryMin * 60);

   int nStrat = 0; for(int s = 0; s < g_nS; s++) if(g_S[s].magic != 0) nStrat++;
   g_tgSig = g_posSig; g_tgClosed = g_nc; g_tgSeeded = g_histOk; g_tgFirstChg = 0; g_tgLastChg = 0;
   QueueTg(E_OK + " <b>Portfolio monitor started</b> · " + LocalStr() + "\n" + IntegerToString(g_aN) + " EA chart(s) found, " +
           IntegerToString(nStrat) + " strateg" + (nStrat == 1 ? "y" : "ies") + " in history, " + IntegerToString(g_nd) + " deals loaded.");
   if(!InpSkipFlatReports || g_oN > 0) QueueTg(BuildStatus());

   EventSetTimer(1);
   if(InpShowPanel) DrawPanel();
   PrintFormat("PortfolioMonitor started: %d EA charts, %d strategies, %d deals, %d closed positions", g_aN, g_nS, g_nd, g_nc);
   if(InpTgToken == "" || InpTgChatId == "") Print("PortfolioMonitor: Telegram not configured (token / chat id empty)");
   if(InpDashToken == "") Print("PortfolioMonitor: dashboard token empty - web dashboard disabled");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   if(!g_initDone) return;
   SaveState();
   ObjectsDeleteAll(0, "PM_");
   g_cell.Clear(); g_bgMade = false;
   if(reason == REASON_REMOVE || reason == REASON_CHARTCLOSE || reason == REASON_CLOSE || reason == REASON_ACCOUNT)
      TgSend(E_STOP + " <b>Portfolio monitor stopped</b> (reason " + IntegerToString(reason) + ") · " + LocalStr() + " - no more reports or alerts until restarted.", true);
   if(g_db != INVALID_HANDLE) DatabaseClose(g_db);
   g_db = INVALID_HANDLE;
}

void OnTimer()
{
   if(g_waitLogin)
   {
      if(AccountInfoInteger(ACCOUNT_LOGIN) == 0) return;
      g_waitLogin = false;
      EventKillTimer();
      StartMonitor();
      return;
   }
   if(!g_initDone) return;
   datetime nowL = TimeLocal();
   if(nowL - g_lastFull >= 6 * 3600)        FullRebuild();     // periodic consistency pass
   else if(nowL - g_lastSharpe >= 3600)     ComputeSharpe();
   Sample();
   if(nowL - g_lastScan >= 10) { ScanCharts(); g_lastScan = nowL; }
   if(!g_dirty && ArraySize(g_pendDeals) > 0)
   {
      if(InpMsgOnClose) ProcessDeals(); else ArrayResize(g_pendDeals, 0);
   }
   long slot = (InpReportEveryMin > 0) ? (long)LocalNow() / (InpReportEveryMin * 60) : 0;
   if(InpStatusOnChange)
   {
      if(!g_tgSeeded)
      {
         if(g_histOk && !g_dirty) { g_tgSig = g_posSig; g_tgClosed = g_nc; g_tgSeeded = true; }
      }
      else
      {
         if((g_posSig != g_tgSig || g_nc != g_tgClosed) && !g_dirty)
         {
            if(g_tgFirstChg == 0) g_tgFirstChg = nowL;
            g_tgLastChg = nowL;
            g_tgSig = g_posSig; g_tgClosed = g_nc;
         }
         if(g_tgFirstChg > 0 && !g_dirty && (nowL - g_tgLastChg >= 10 || nowL - g_tgFirstChg >= 30))
         {
            g_tgFirstChg = 0; g_tgLastChg = 0;
            if(InpReportEveryMin > 0) g_lastSlot = slot;   // avoid immediate back-to-back periodic send
            QueueTg(BuildStatus());
         }
      }
   }
   if(InpReportEveryMin > 0 && slot != g_lastSlot)
   {
      g_lastSlot = slot;
      if(!InpSkipFlatReports || g_oN > 0) QueueTg(BuildStatus());
   }
   ProcessTg();
   Push();
   if(nowL - g_lastSave >= 30) { SaveState(); g_lastSave = nowL; }
   if(InpShowPanel && nowL - g_lastPanel >= 2) { DrawPanel(); g_lastPanel = nowL; }
}

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD) return;
   g_dirty = true;
   if(InpMsgOnClose && g_initDone && trans.deal > 0)
   {
      int n = ArraySize(g_pendDeals);
      if(n < 1000) { ArrayResize(g_pendDeals, n + 1); g_pendDeals[n] = trans.deal; }
   }
}

void OnTick() { }
//+------------------------------------------------------------------+
