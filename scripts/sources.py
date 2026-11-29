"""Free data sources other than Yahoo: universe lists, SEC EDGAR, Treasury, FRED, Google News."""
from __future__ import annotations

import csv
import os
import io
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from common import DATA, ROOT, SEC_UA, RateLimiter, http_get, now_iso, read_json, write_json, age_hours

# ------------------------------------------------------------------ universe
ETFS = {
    "SPY": "SPDR S&P 500 ETF", "VOO": "Vanguard S&P 500 ETF", "IVV": "iShares Core S&P 500 ETF",
    "VTI": "Vanguard Total Stock Market ETF", "QQQ": "Invesco QQQ (Nasdaq-100)", "DIA": "SPDR Dow Jones Industrial ETF",
    "IWM": "iShares Russell 2000 ETF", "RSP": "Invesco S&P 500 Equal Weight ETF", "VEA": "Vanguard Developed Markets ETF",
    "VWO": "Vanguard Emerging Markets ETF", "EFA": "iShares MSCI EAFE ETF", "EEM": "iShares MSCI Emerging Markets ETF",
    "INDA": "iShares MSCI India ETF", "EWJ": "iShares MSCI Japan ETF", "FXI": "iShares China Large-Cap ETF",
    "EWZ": "iShares MSCI Brazil ETF", "KWEB": "KraneShares China Internet ETF", "AGG": "iShares Core US Aggregate Bond ETF",
    "BND": "Vanguard Total Bond Market ETF", "TLT": "iShares 20+ Year Treasury Bond ETF", "IEF": "iShares 7-10 Year Treasury ETF",
    "SHY": "iShares 1-3 Year Treasury ETF", "SGOV": "iShares 0-3 Month Treasury ETF", "TIP": "iShares TIPS Bond ETF",
    "LQD": "iShares Investment Grade Corporate Bond ETF", "HYG": "iShares High Yield Corporate Bond ETF",
    "GLD": "SPDR Gold Shares", "IAU": "iShares Gold Trust", "SLV": "iShares Silver Trust", "GDX": "VanEck Gold Miners ETF",
    "PPLT": "abrdn Platinum ETF", "CPER": "United States Copper Index Fund", "USO": "United States Oil Fund",
    "UNG": "United States Natural Gas Fund", "DBC": "Invesco DB Commodity Index", "XLK": "Technology Select Sector SPDR",
    "XLF": "Financial Select Sector SPDR", "XLV": "Health Care Select Sector SPDR", "XLE": "Energy Select Sector SPDR",
    "XLY": "Consumer Discretionary Select Sector SPDR", "XLP": "Consumer Staples Select Sector SPDR",
    "XLI": "Industrial Select Sector SPDR", "XLB": "Materials Select Sector SPDR", "XLU": "Utilities Select Sector SPDR",
    "XLRE": "Real Estate Select Sector SPDR", "XLC": "Communication Services Select Sector SPDR",
    "SMH": "VanEck Semiconductor ETF", "SOXX": "iShares Semiconductor ETF", "ARKK": "ARK Innovation ETF",
    "VNQ": "Vanguard Real Estate ETF", "VIG": "Vanguard Dividend Appreciation ETF", "SCHD": "Schwab US Dividend Equity ETF",
    "JEPI": "JPMorgan Equity Premium Income ETF", "VYM": "Vanguard High Dividend Yield ETF", "IBIT": "iShares Bitcoin Trust",
    "FBTC": "Fidelity Wise Origin Bitcoin Fund", "ETHA": "iShares Ethereum Trust", "TQQQ": "ProShares UltraPro QQQ",
    "SQQQ": "ProShares UltraPro Short QQQ", "VXX": "iPath S&P 500 VIX Short-Term Futures ETN",
}
NDX_FALLBACK = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "GOOG", "META", "AVGO", "TSLA", "COST", "NFLX", "ASML", "AMD",
                "PEP", "AZN", "LIN", "CSCO", "ADBE", "TMUS", "INTU", "QCOM", "TXN", "ISRG", "AMGN", "PDD", "BKNG", "CMCSA",
                "AMAT", "HON", "ARM", "PANW", "ADP", "VRTX", "GILD", "MU", "SBUX", "LRCX", "ADI", "MELI", "KLAC", "INTC",
                "CRWD", "MDLZ", "CEG", "ABNB", "SNPS", "CDNS", "CTAS", "MAR", "PYPL", "ORLY", "FTNT", "REGN", "MRVL", "WDAY",
                "CSX", "ADSK", "DASH", "TEAM", "ROP", "NXPI", "CHTR", "PCAR", "FAST", "CPRT", "PAYX", "AEP", "MNST", "ROST",
                "KDP", "ODFL", "DDOG", "TTD", "EA", "FANG", "BKR", "LULU", "VRSK", "GEHC", "XEL", "EXC", "KHC", "CTSH",
                "CCEP", "IDXX", "CSGP", "TTWO", "ANSS", "ZS", "DXCM", "ON", "MCHP", "CDW", "BIIB", "GFS", "WBD", "MDB", "PLTR"]


def _norm(t: str) -> str:
    return t.strip().upper().replace(".", "-")


def build_universe(force: bool = False) -> dict:
    """S&P 500 + Nasdaq-100 + major ETFs + user extras (watchlist.txt). Refreshed weekly."""
    path = DATA / "universe.json"
    cur = read_json(path, {})
    if cur and not force and age_hours(cur.get("generated")) < 24 * 7:
        return _add_extras(cur)
    members: dict[str, dict] = {}
    try:
        raw = http_get("https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv").decode()
        for r in csv.DictReader(io.StringIO(raw)):
            s = _norm(r.get("Symbol", ""))
            if s:
                members[s] = {"s": s, "n": r.get("Security"), "sec": r.get("GICS Sector"), "ind": r.get("GICS Sub-Industry"),
                              "idx": ["SPX"], "t": "EQUITY"}
        print(f"universe: S&P 500 list {len(members)}")
    except Exception as e:
        print(f"universe: S&P 500 list failed: {e}")
        for s, m in (cur.get("members") or {}).items():
            if "SPX" in (m.get("idx") or []):
                members[s] = m
    ndx = []
    try:
        import pandas as pd

        html = http_get("https://en.wikipedia.org/wiki/Nasdaq-100").decode("utf-8", "ignore")
        for tbl in pd.read_html(io.StringIO(html)):
            col = next((c for c in tbl.columns if str(c).lower() in ("ticker", "symbol")), None)
            if col is not None and len(tbl) > 80:
                ndx = [_norm(str(x)) for x in tbl[col].tolist() if isinstance(x, str)]
                break
        print(f"universe: Nasdaq-100 list {len(ndx)}")
    except Exception as e:
        print(f"universe: Nasdaq-100 list failed: {e}")
    if len(ndx) < 80:
        ndx = NDX_FALLBACK
    for s in ndx:
        m = members.setdefault(s, {"s": s, "n": None, "sec": None, "ind": None, "idx": [], "t": "EQUITY"})
        if "NDX" not in m["idx"]:
            m["idx"].append("NDX")
    for s, n in ETFS.items():
        members.setdefault(s, {"s": s, "n": n, "sec": None, "ind": None, "idx": [], "t": "ETF"})
    out = {"generated": now_iso(), "members": members}
    write_json(path, out)
    return _add_extras(out)


def _add_extras(u: dict) -> dict:
    members = u["members"]
    for line in (ROOT / "watchlist.txt").read_text().splitlines():
        s = _norm(line.split("#", 1)[0])
        if s and s not in members:
            members[s] = {"s": s, "n": None, "sec": None, "ind": None, "idx": [], "t": "ETF" if s in ETFS else "EQUITY", "x": 1}
    return u


# -------------------------------------------------------------------- SEC
sec_limiter = RateLimiter(8)


SEC_UAS = [SEC_UA, "PT Terminal parthavpatel12-maker@users.noreply.github.com",
           "Mozilla/5.0 (compatible; PT-Terminal/2.0; +https://github.com/parthavpatel12-maker/stock-terminal) parthavpatel12-maker@users.noreply.github.com"]
_sec_ua = None
_sec_blocked = False


def sec_get(url: str) -> bytes:
    """SEC EDGAR with fair-access identification; probes UA formats once, then reuses the one that works."""
    global _sec_ua, _sec_blocked
    import urllib.error
    import urllib.request

    if _sec_blocked:
        raise RuntimeError("SEC unreachable from this runner")
    host = urllib.parse.urlparse(url).netloc
    for ua in ([_sec_ua] if _sec_ua else SEC_UAS):
        sec_limiter.wait()
        req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Encoding": "identity", "Host": host, "Accept": "application/json,text/html,*/*"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if _sec_ua is None:
                _sec_ua = ua
                print(f"SEC: access OK with user agent #{SEC_UAS.index(ua) + 1}")
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise
            body = e.read()[:300].decode("utf-8", "ignore").replace("\n", " ")
            print(f"SEC: HTTP {e.code} with UA #{SEC_UAS.index(ua) + 1 if ua in SEC_UAS else '?'}: {body[:220]}")
            if _sec_ua:
                raise
    _sec_blocked = True
    raise RuntimeError("SEC refused every user agent (likely blocks this runner's IP range)")


def build_search_index(universe: dict, force: bool = False) -> dict:
    """Search list of every SEC-registered ticker + ETFs, and a ticker->CIK map. Refreshed weekly."""
    cikmap = read_json(DATA / "sec_cik.json", {})
    prev = read_json(DATA / "search.json", {}) or {}
    if cikmap and not force and age_hours(prev.get("generated")) < 24 * 7 and len(prev.get("rows", [])) > 3000:
        return cikmap
    rows, cikmap = [], {}
    try:
        j = json.loads(sec_get("https://www.sec.gov/files/company_tickers_exchange.json"))
        f = j["fields"]
        ci, ni, ti, ei = f.index("cik"), f.index("name"), f.index("ticker"), f.index("exchange")
        seen = set()
        for r in j["data"]:
            t = _norm(str(r[ti] or ""))
            if not t or t in seen:
                continue
            seen.add(t)
            cikmap[t] = int(r[ci])
            rows.append([t, r[ni], r[ei] or ""])
        print(f"search: {len(rows)} SEC tickers")
    except Exception as e:
        print(f"search: SEC tickers failed: {e}")
    if len(rows) < 3000:  # fallback / complement: Nasdaq Trader symbol directory (all US-listed stocks & ETFs)
        have = {r[0] for r in rows}
        for url, tcol, ncol, ecol in (("https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt", "Symbol", "Security Name", None),
                                      ("https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt", "ACT Symbol", "Security Name", "Exchange")):
            try:
                text = http_get(url, timeout=30).decode("utf-8", "ignore")
                for r in csv.DictReader(io.StringIO(text), delimiter="|"):
                    t = _norm((r.get(tcol) or "").replace("$", "-P"))
                    if not t or t in have or r.get("Test Issue") == "Y" or "File Creation" in t:
                        continue
                    nm = (r.get(ncol) or "").split(" - ")[0].strip()
                    ex = {"N": "NYSE", "A": "NYSE American", "P": "NYSEArca", "Z": "CBOE", "V": "IEX"}.get(r.get(ecol) or "", "Nasdaq")
                    rows.append([t, nm, "ETF" if r.get("ETF") == "Y" else ex])
                    have.add(t)
                print(f"search: +nasdaqtrader {url.rsplit('/', 1)[-1]} → {len(rows)} rows")
            except Exception as e:
                print(f"search: nasdaqtrader failed: {e}")
    if not rows:
        rows = (read_json(DATA / "search.json", {}) or {}).get("rows", [])
    have = {r[0] for r in rows}
    for s_, m in universe["members"].items():
        if s_ not in have and m.get("n"):
            rows.append([s_, m["n"], "ETF" if m.get("t") == "ETF" else ""])
            have.add(s_)
    for s, n in ETFS.items():
        if s not in have:
            rows.append([s, n, "ETF"])
    inu = set(universe["members"])
    # universe members first (they have full data), then by exchange prominence
    rank = {"Nasdaq": 0, "NYSE": 0, "CBOE": 1, "NYSEArca": 1, "ETF": 0, "OTC": 3}
    rows.sort(key=lambda r: (0 if r[0] in inu else 1, rank.get(r[2], 2), len(r[0])))
    write_json(DATA / "search.json", {"generated": now_iso(), "rows": rows})
    if cikmap:
        write_json(DATA / "sec_cik.json", cikmap)
    return cikmap


SEC_FLOW = {  # duration concepts (annual 10-K values), first match per year wins
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "RevenuesNetOfInterestExpense"],
    "cost_of_revenue": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
    "gross_profit": ["GrossProfit"],
    "rnd": ["ResearchAndDevelopmentExpense", "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
    "sga": ["SellingGeneralAndAdministrativeExpense"],
    "operating_income": ["OperatingIncomeLoss"],
    "pretax_income": ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
                      "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
    "income_tax": ["IncomeTaxExpenseBenefit"],
    "net_income": ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    "eps_basic": ["EarningsPerShareBasic"],
    "eps_diluted": ["EarningsPerShareDiluted"],
    "shares_diluted": ["WeightedAverageNumberOfDilutedSharesOutstanding"],
    "dna": ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet"],
    "sbc": ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
    "dividends_paid": ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"],
    "buybacks": ["PaymentsForRepurchaseOfCommonStock"],
}
SEC_INSTANT = {
    "total_assets": ["Assets"],
    "current_assets": ["AssetsCurrent"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
    "total_liabilities": ["Liabilities"],
    "current_liabilities": ["LiabilitiesCurrent"],
    "long_term_debt": ["LongTermDebtNoncurrent", "LongTermDebt"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
}
ANNUAL_FORMS = {"10-K", "10-K/A", "10-KT"}


def _days(a: str, b: str) -> int:
    return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).days


def sec_financials(cik: int, years: int = 6) -> dict | None:
    """Annual figures from 10-K XBRL company facts (official, as filed/restated)."""
    j = json.loads(sec_get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"))
    gaap = (j.get("facts") or {}).get("us-gaap") or {}
    if not gaap:
        return None

    def series(concept: str, unit_pref=("USD", "USD/shares", "shares"), duration=True) -> dict:
        c = gaap.get(concept)
        if not c:
            return {}
        units = c.get("units") or {}
        unit = next((u for u in unit_pref if u in units), None)
        if not unit:
            return {}
        best: dict[str, tuple] = {}
        for f in units[unit]:
            if f.get("form") not in ANNUAL_FORMS or f.get("val") is None:
                continue
            end = f.get("end")
            if duration:
                if not f.get("start") or not (340 <= _days(f["start"], end) <= 390):
                    continue
            prev = best.get(end)
            if prev is None or (f.get("filed") or "") > prev[1]:
                best[end] = (f["val"], f.get("filed") or "")
        return {k: v[0] for k, v in best.items()}

    flows = {}
    for key, cands in SEC_FLOW.items():
        merged = {}
        for cnd in cands:
            for end, v in series(cnd).items():
                merged.setdefault(end, v)
        flows[key] = merged
    ends = sorted(set(flows["revenue"]) | set(flows["net_income"]), reverse=True)
    # collapse near-duplicate ends (52/53-week fiscal years differ by a few days)
    picked = []
    for e in ends:
        if all(abs(_days(e, p)) > 300 for p in picked):
            picked.append(e)
    picked = picked[:years]
    if len(picked) < 2:
        return None

    def at(m: dict, e: str):
        if e in m:
            return m[e]
        for k, v in m.items():
            if abs(_days(k, e)) <= 10:
                return v
        return None

    rows = {k: [at(flows[k], e) for e in picked] for k in SEC_FLOW}
    for key, cands in SEC_INSTANT.items():
        merged = {}
        for cnd in cands:
            for end, v in series(cnd, duration=False).items():
                merged.setdefault(end, v)
        rows[key] = [at(merged, e) for e in picked]
    # derived
    rows["fcf"] = [(a - b) if a is not None and b is not None else None for a, b in zip(rows["cfo"], rows["capex"])]
    if all(v is None for v in rows["gross_profit"]):
        rows["gross_profit"] = [(r - c) if r is not None and c is not None else None
                                for r, c in zip(rows["revenue"], rows["cost_of_revenue"])]
    rows = {k: v for k, v in rows.items() if any(x is not None for x in v)}
    return {"src": "SEC EDGAR 10-K (XBRL company facts)", "cik": cik, "entity": j.get("entityName"),
            "ends": picked, "rows": rows,
            "url": f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={cik}&type=10-K"}


# ---------------------------------------------------------------- yields
def _maturity(label: str):
    m = re.match(r"\s*([\d.]+)\s*(mo|month|yr|year)", label, re.I)
    if not m:
        return None
    n = float(m.group(1))
    return n / 12 if m.group(2).lower().startswith("mo") else n


def _treasury_rows(text: str) -> list[dict]:
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        d = r.get("Date")
        try:
            date = datetime.strptime((d or "").strip(), "%m/%d/%Y").strftime("%Y-%m-%d")
        except ValueError:
            continue
        pts = []
        for k, v in r.items():
            if k == "Date" or v in (None, "", "N/A"):
                continue
            y = _maturity(k)
            if y is None:
                continue
            try:
                pts.append({"label": k.strip(), "years": round(y, 4), "yield": float(v)})
            except ValueError:
                pass
        if pts:
            out.append({"date": date, "points": sorted(pts, key=lambda p: p["years"])})
    return out


FRED_CURVE = [("DGS1MO", "1 Mo", 1 / 12), ("DGS3MO", "3 Mo", 0.25), ("DGS6MO", "6 Mo", 0.5), ("DGS1", "1 Yr", 1),
              ("DGS2", "2 Yr", 2), ("DGS3", "3 Yr", 3), ("DGS5", "5 Yr", 5), ("DGS7", "7 Yr", 7), ("DGS10", "10 Yr", 10),
              ("DGS20", "20 Yr", 20), ("DGS30", "30 Yr", 30)]


def build_yields() -> dict:
    today = datetime.now(timezone.utc)
    rows, source = [], "U.S. Department of the Treasury: Daily Par Yield Curve Rates"
    try:
        for yr in (today.year - 1, today.year):
            url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/"
                   f"{yr}/all?type=daily_treasury_yield_curve&field_tdr_date_value={yr}&page&_format=csv")
            rows += _treasury_rows(http_get(url).decode("utf-8-sig"))
    except Exception as e:
        print(f"yields: treasury failed ({e}); using FRED")
        rows = []
    if len(rows) < 20:
        ids = ",".join(i for i, _, _ in FRED_CURVE)
        text = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={ids}&cosd={(today - timedelta(days=400)).date()}").decode()
        rows = []
        for r in csv.DictReader(io.StringIO(text)):
            pts = []
            for fid, label, y in FRED_CURVE:
                try:
                    pts.append({"label": label, "years": round(y, 4), "yield": float(r.get(fid))})
                except (TypeError, ValueError):
                    pass
            if len(pts) >= 6:
                rows.append({"date": r.get("observation_date") or r.get("DATE"), "points": pts})
        source = "Federal Reserve Bank of St. Louis (FRED): Treasury constant maturity"
    rows.sort(key=lambda x: x["date"])

    def nearest(days):
        tgt = (datetime.fromisoformat(rows[-1]["date"]) - timedelta(days=days)).strftime("%Y-%m-%d")
        c = [r for r in rows if r["date"] <= tgt]
        return c[-1] if c else None

    def y(row, yrs):
        return next((p["yield"] for p in row["points"] if abs(p["years"] - yrs) < 1e-3), None)

    sp = []
    for r in rows:
        a, b, c = y(r, 10), y(r, 2), y(r, 0.25)
        sp.append([r["date"], round(a - b, 3) if None not in (a, b) else None, round(a - c, 3) if None not in (a, c) else None])
    return {"generated": now_iso(), "source": source, "latest": rows[-1], "week_ago": nearest(7), "month_ago": nearest(30),
            "year_ago": nearest(365), "spreads": sp[-260:],
            "history": {lbl: [[r["date"], y(r, yrs)] for r in rows[-260:]] for lbl, yrs in (("2Y", 2), ("10Y", 10), ("30Y", 30), ("3M", 0.25))}}


# ----------------------------------------------------------------- macro
MACRO = [  # id, label, transform, unit, group, good direction (for colour only)
    ("DFEDTARU", "Fed funds target (upper)", "level", "%", "Policy & rates"),
    ("DGS2", "2-year Treasury", "level", "%", "Policy & rates"),
    ("DGS10", "10-year Treasury", "level", "%", "Policy & rates"),
    ("T10Y2Y", "10Y − 2Y spread", "level", "pp", "Policy & rates"),
    ("MORTGAGE30US", "30-year mortgage rate", "level", "%", "Policy & rates"),
    ("T10YIE", "10-year breakeven inflation", "level", "%", "Inflation"),
    ("CPIAUCSL", "CPI inflation (YoY)", "yoy", "%", "Inflation"),
    ("CPILFESL", "Core CPI (YoY)", "yoy", "%", "Inflation"),
    ("PCEPILFE", "Core PCE (YoY) — Fed's target gauge", "yoy", "%", "Inflation"),
    ("UNRATE", "Unemployment rate", "level", "%", "Labor"),
    ("PAYEMS", "Nonfarm payrolls (monthly change)", "diff", "K", "Labor"),
    ("ICSA", "Initial jobless claims", "level", "", "Labor"),
    ("A191RL1Q225SBEA", "Real GDP growth (q/q annualized)", "level", "%", "Growth"),
    ("INDPRO", "Industrial production (YoY)", "yoy", "%", "Growth"),
    ("RSAFS", "Retail sales (YoY)", "yoy", "%", "Growth"),
    ("HOUST", "Housing starts (annual rate)", "level", "K", "Growth"),
    ("UMCSENT", "Consumer sentiment (UMich)", "level", "", "Growth"),
    ("VIXCLS", "VIX volatility index", "level", "", "Risk & money"),
    ("BAMLH0A0HYM2", "High-yield credit spread", "level", "pp", "Risk & money"),
    ("DTWEXBGS", "Broad U.S. dollar index", "level", "", "Risk & money"),
    ("WALCL", "Fed balance sheet", "level", "$B", "Risk & money"),
    ("M2SL", "M2 money supply (YoY)", "yoy", "%", "Risk & money"),
    ("DCOILWTICO", "WTI crude oil", "level", "$", "Risk & money"),
]


def _fred_series(sid: str, start) -> list[tuple]:
    key = os.environ.get("FRED_API_KEY")
    if key:  # official API (free key) — works where the public CSV endpoint is blocked
        j = json.loads(http_get(f"https://api.stlouisfed.org/fred/series/observations?series_id={sid}&api_key={key}"
                                f"&file_type=json&observation_start={start}", timeout=20, retries=1))
        return [(o["date"], float(o["value"])) for o in j.get("observations", []) if o.get("value") not in (".", None, "")]
    text = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}", timeout=15, retries=0,
                    headers={"Accept": "text/csv,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9"}).decode()
    pts = []
    for r in csv.DictReader(io.StringIO(text)):
        try:
            pts.append((r.get("observation_date") or r.get("DATE"), float(r[sid])))
        except (TypeError, ValueError, KeyError):
            pass
    return pts


BLS_MAP = {  # FRED id -> BLS series id (official BLS public API v1, no key)
    "CPIAUCSL": "CUSR0000SA0", "CPILFESL": "CUSR0000SA0L1E", "UNRATE": "LNS14000000", "PAYEMS": "CES0000000001",
}
YAHOO_MAP = {"VIXCLS": "^VIX", "DTWEXBGS": "DX-Y.NYB", "DCOILWTICO": "CL=F"}
YAHOO_LABEL = {"DTWEXBGS": "U.S. dollar index (DXY)", "DCOILWTICO": "WTI crude oil (front-month future)"}


def _bls_series(ids: list[str]) -> dict:
    now = datetime.now(timezone.utc).year
    body = json.dumps({"seriesid": ids, "startyear": str(now - 6), "endyear": str(now)}).encode()
    import urllib.request

    req = urllib.request.Request("https://api.bls.gov/publicAPI/v1/timeseries/data/", data=body,
                                 headers={"Content-Type": "application/json", "User-Agent": "PT-Terminal research"})
    with urllib.request.urlopen(req, timeout=30) as r:
        j = json.loads(r.read())
    out = {}
    for ser in (j.get("Results") or {}).get("series", []):
        pts = []
        for d in ser.get("data", []):
            if d.get("period", "").startswith("M") and d["period"] != "M13":
                try:
                    pts.append((f"{d['year']}-{d['period'][1:]}-01", float(d["value"])))
                except ValueError:
                    pass
        out[ser["seriesID"]] = sorted(pts)
    return out


def _yahoo_series(sym: str, start) -> list[tuple]:
    import yfinance as yf

    h = yf.Ticker(sym).history(start=str(start), interval="1d", auto_adjust=False)
    c = h["Close"].dropna()
    return [(d.strftime("%Y-%m-%d"), float(v)) for d, v in c.items()]


def build_macro() -> dict:
    start = (datetime.now(timezone.utc) - timedelta(days=365 * 6)).date()
    raw: dict[str, list] = {}
    src = {}
    fred_ok = True
    fails = 0
    for sid, *_ in MACRO:
        if not fred_ok:
            break
        try:
            raw[sid] = _fred_series(sid, start)
            src[sid] = "FRED"
        except Exception as e:
            fails += 1
            print(f"macro {sid} via FRED failed: {e}")
            if fails >= 2 and len(raw) == 0:
                fred_ok = False
                print("macro: FRED unreachable from this runner; using BLS, Yahoo and Treasury instead")
    # fallbacks for anything missing
    missing_bls = [BLS_MAP[k] for k in BLS_MAP if k not in raw]
    if missing_bls:
        try:
            got = _bls_series(missing_bls)
            for fid, bid in BLS_MAP.items():
                if got.get(bid):
                    raw[fid], src[fid] = got[bid], "BLS"
        except Exception as e:
            print(f"macro: BLS failed: {e}")
    for fid, ysym in YAHOO_MAP.items():
        if fid not in raw:
            try:
                raw[fid], src[fid] = _yahoo_series(ysym, start), "Yahoo Finance"
            except Exception as e:
                print(f"macro: Yahoo {ysym} failed: {e}")
    yl = read_json(DATA / "yields.json", {}) or {}
    hist = yl.get("history") or {}
    for fid, key in (("DGS2", "2Y"), ("DGS10", "10Y")):
        if fid not in raw and hist.get(key):
            raw[fid], src[fid] = [(d, v) for d, v in hist[key] if v is not None], "U.S. Treasury"
    if "T10Y2Y" not in raw and hist.get("10Y") and hist.get("2Y"):
        m2 = dict(hist["2Y"])
        raw["T10Y2Y"] = [(d, v - m2[d]) for d, v in hist["10Y"] if v is not None and m2.get(d) is not None]
        src["T10Y2Y"] = "U.S. Treasury"

    out = []
    for sid, label, tf, unit, group in MACRO:
        pts = raw.get(sid)
        if not pts or len(pts) < 2:
            continue
        if tf in ("yoy", "diff"):
            gap = _days(pts[-2][0], pts[-1][0])
            lag = 1 if tf == "diff" else 12 if 25 <= gap <= 35 else 52 if gap <= 8 else 4 if gap >= 80 else 12
            ser = [(pts[i][0], (pts[i][1] / pts[i - lag][1] - 1) * 100 if tf == "yoy" else pts[i][1] - pts[i - lag][1])
                   for i in range(lag, len(pts))]
        else:
            ser = pts
        if sid == "WALCL":
            ser = [(d, v / 1000) for d, v in ser]
        if not ser:
            continue
        last, prev = ser[-1], ser[-2] if len(ser) > 1 else None
        yr = next((v for d, v in reversed(ser) if _days(d, last[0]) >= 360), None)
        out.append({"id": sid, "label": YAHOO_LABEL.get(sid, label) if src.get(sid) == "Yahoo Finance" else label,
                    "unit": unit, "group": group, "date": last[0], "value": last[1], "prev": prev[1] if prev else None,
                    "year_ago": yr, "src": src.get(sid), "series": [[d, round(v, 4)] for d, v in ser[-260:]]})
    srcs = sorted({x["src"] for x in out if x.get("src")})
    return {"generated": now_iso(), "source": ", ".join(srcs) or "FRED", "series": out}


# ------------------------------------------------------------------ news
def google_news(query: str, limit: int = 50) -> list[dict]:
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"})
    root = ET.fromstring(http_get(url, timeout=20))
    out, seen = [], set()
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        src_el = item.find("source")
        source = src_el.text.strip() if src_el is not None and src_el.text else ""
        if source and title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        key = title.lower()[:80]
        if not title or key in seen:
            continue
        seen.add(key)
        pub = item.findtext("pubDate")
        try:
            pub = parsedate_to_datetime(pub).astimezone(timezone.utc).replace(microsecond=0).isoformat() if pub else None
        except Exception:
            pub = None
        out.append({"title": title, "link": item.findtext("link"), "source": source, "published": pub})
    out.sort(key=lambda x: x["published"] or "", reverse=True)
    return out[:limit]


NEWS_TOPICS = [
    ("markets", "Markets", "stock market today Wall Street"),
    ("fed", "Fed & rates", "Federal Reserve interest rates Treasury yields"),
    ("economy", "Economy", "US economy inflation jobs report GDP"),
    ("earnings", "Earnings", "earnings results quarterly profit guidance"),
    ("tech", "Tech & AI", "tech stocks AI chips Nvidia"),
    ("commod", "Commodities", "gold price silver oil prices"),
    ("fx", "Forex", "dollar currency forex yen euro"),
    ("crypto", "Crypto", "bitcoin crypto market"),
    ("deals", "M&A / IPO", "merger acquisition deal IPO"),
]


def build_market_news() -> dict:
    topics = []
    for key, label, q in NEWS_TOPICS:
        try:
            topics.append({"key": key, "label": label, "items": google_news(q + " when:2d", 40)})
        except Exception as e:
            print(f"news {key} failed: {e}")
    return {"generated": now_iso(), "topics": topics}
