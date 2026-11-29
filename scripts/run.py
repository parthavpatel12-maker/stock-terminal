#!/usr/bin/env python3
"""
PT Terminal data engine (runs hourly in GitHub Actions — free for public repos).

Phases
  1. universe + search index (weekly)
  2. FAST   — batch daily bars for every universe ticker → live-ish quote, technicals, signals
  3. OPTIONS — hourly chains for the most-traded names during U.S. market hours
  4. DEEP   — time-budgeted refresh of the stalest tickers: 5y history, financial statements
              (Yahoo + official SEC 10-K XBRL), analyst actions by firm, estimates, holders,
              dividends, ETF holdings, news, options
  5. MARKET — Treasury curve, FRED macro, market news, breadth/sectors, earnings calendar, index
The data/ folder is persisted between runs with actions/cache, so each run only adds what changed.
"""
from __future__ import annotations

import math
import os
import sys
import threading
import time
import traceback
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone

from common import DATA, age_hours, build_signals, clean, df_table, now_iso, num, read_json, technicals, write_json
import sources

DEEP_MINUTES = float(os.environ.get("DEEP_MINUTES", "22"))
DEEP_MAX_AGE_H = float(os.environ.get("DEEP_MAX_AGE_H", "20"))
WORKERS = int(os.environ.get("WORKERS", "3"))
HOT_OPTIONS = int(os.environ.get("HOT_OPTIONS", "100"))
START = time.monotonic()
HARD_MINUTES = float(os.environ.get("HARD_MINUTES", "38"))  # whole run must end by this


def log(*a):
    print(f"[{(time.monotonic() - START) / 60:5.1f}m]", *a, flush=True)

SCHEMA = 2  # bump when deep records gain fields; older records are refreshed first
STATE_PATH = DATA / "state.json"
state = read_json(STATE_PATH, {}) or {}
state.setdefault("deep", {})
state.setdefault("opt", {})
lock = threading.Lock()
rate_hits = 0


def tpath(s):
    return DATA / "t" / f"{s}.json"


def opath(s):
    return DATA / "o" / f"{s}.json"


def elapsed_min():
    return (time.monotonic() - START) / 60


def market_hours() -> bool:
    n = datetime.now(timezone.utc)
    return n.weekday() < 5 and 13 <= n.hour <= 21


def is_rate_limit(e: Exception) -> bool:
    s = f"{type(e).__name__} {e}".lower()
    return "too many requests" in s or "ratelimit" in s or "429" in s


# ================================================================= ASSETS
# Backup quotes/charts for non-equity assets (used when a TradingView widget refuses a symbol).
# id, yahoo symbol, label, group, tradingview symbol
ASSETS = [
    ("SPX", "^GSPC", "S&P 500", "Indices", "FOREXCOM:SPXUSD"), ("NDX", "^NDX", "Nasdaq-100", "Indices", "FOREXCOM:NSXUSD"),
    ("CCMP", "^IXIC", "Nasdaq Composite", "Indices", ""), ("DOW", "^DJI", "Dow Jones Industrial", "Indices", "FOREXCOM:DJI"),
    ("RUT", "^RUT", "Russell 2000", "Indices", "OANDA:US2000USD"), ("VIX", "^VIX", "CBOE Volatility (VIX)", "Indices", "CAPITALCOM:VIX"),
    ("FTSE", "^FTSE", "FTSE 100", "Indices", "FOREXCOM:UKXGBP"), ("DAX", "^GDAXI", "DAX 40", "Indices", "XETR:DAX"),
    ("CAC40", "^FCHI", "CAC 40", "Indices", "EURONEXT:PX1"), ("SX5E", "^STOXX50E", "Euro Stoxx 50", "Indices", "OANDA:EU50EUR"),
    ("NIKKEI", "^N225", "Nikkei 225", "Indices", "OANDA:JP225USD"), ("HSI", "^HSI", "Hang Seng", "Indices", "OANDA:HK33HKD"),
    ("SHCOMP", "000001.SS", "Shanghai Composite", "Indices", "SSE:000001"), ("NIFTY", "^NSEI", "Nifty 50", "Indices", ""),
    ("SENSEX", "^BSESN", "BSE Sensex", "Indices", "BSE:SENSEX"), ("AS51", "^AXJO", "S&P/ASX 200", "Indices", "OANDA:AU200AUD"),
    ("SPTSX", "^GSPTSE", "S&P/TSX Composite", "Indices", "TSX:TSX"), ("IBOV", "^BVSP", "Bovespa", "Indices", "BMFBOVESPA:IBOV"),
    ("US13W", "^IRX", "U.S. 13-week T-bill yield", "Rates", "FRED:DGS3MO"), ("US5Y", "^FVX", "U.S. 5-year yield", "Rates", "FRED:DGS5"),
    ("US10Y", "^TNX", "U.S. 10-year yield", "Rates", "FRED:DGS10"), ("US30Y", "^TYX", "U.S. 30-year yield", "Rates", "FRED:DGS30"),
    ("GOLD", "GC=F", "Gold (COMEX futures)", "Metals", "OANDA:XAUUSD"), ("SILVER", "SI=F", "Silver (COMEX futures)", "Metals", "OANDA:XAGUSD"),
    ("PLATINUM", "PL=F", "Platinum (NYMEX futures)", "Metals", "OANDA:XPTUSD"), ("PALLADIUM", "PA=F", "Palladium (NYMEX futures)", "Metals", "OANDA:XPDUSD"),
    ("COPPER", "HG=F", "Copper (COMEX futures)", "Metals", "OANDA:XCUUSD"), ("OIL", "CL=F", "WTI crude (NYMEX futures)", "Energy", "OANDA:WTICOUSD"),
    ("BRENT", "BZ=F", "Brent crude (ICE futures)", "Energy", "OANDA:BCOUSD"), ("NATGAS", "NG=F", "Natural gas (NYMEX futures)", "Energy", "OANDA:NATGASUSD"),
    ("DXY", "DX-Y.NYB", "U.S. dollar index", "FX", "CAPITALCOM:DXY"), ("EURUSD", "EURUSD=X", "EUR/USD", "FX", "FX:EURUSD"),
    ("GBPUSD", "GBPUSD=X", "GBP/USD", "FX", "FX:GBPUSD"), ("USDJPY", "JPY=X", "USD/JPY", "FX", "FX:USDJPY"),
    ("USDCHF", "CHF=X", "USD/CHF", "FX", "FX:USDCHF"), ("AUDUSD", "AUDUSD=X", "AUD/USD", "FX", "FX:AUDUSD"),
    ("USDCAD", "CAD=X", "USD/CAD", "FX", "FX:USDCAD"), ("USDINR", "INR=X", "USD/INR", "FX", "FX_IDC:USDINR"),
    ("USDCNY", "CNY=X", "USD/CNY", "FX", "FX_IDC:USDCNY"), ("BTC", "BTC-USD", "Bitcoin", "Crypto", "BITSTAMP:BTCUSD"),
    ("ETH", "ETH-USD", "Ethereum", "Crypto", "BITSTAMP:ETHUSD"), ("SOL", "SOL-USD", "Solana", "Crypto", "COINBASE:SOLUSD"),
    ("XRP", "XRP-USD", "XRP", "Crypto", "BITSTAMP:XRPUSD"), ("DOGE", "DOGE-USD", "Dogecoin", "Crypto", "BINANCE:DOGEUSDT"),
]


def assets_phase() -> None:
    import pandas as pd
    import yfinance as yf

    ys = [a[1] for a in ASSETS]
    try:
        df = yf.download(ys, period="2y", interval="1d", auto_adjust=False, group_by="ticker", threads=True, progress=False, timeout=30)
    except Exception as e:
        log(f"assets: download failed: {e}")
        return
    items = []
    for aid, y, label, group, tvs in ASSETS:
        try:
            sub = df[y] if isinstance(df.columns, pd.MultiIndex) else df
            c = sub["Close"].dropna().astype(float)
            if len(c) < 2:
                continue
            t = technicals(c)
            p, pc = float(c.iloc[-1]), float(c.iloc[-2])
            it = {"id": aid, "y": y, "label": label, "group": group, "tv": tvs, "p": p, "pc": pc, "ch": p - pc,
                  "chp": (p / pc - 1) * 100 if pc else None, "asof": c.index[-1].strftime("%Y-%m-%d"),
                  "hi52": t.get("high52"), "lo52": t.get("low52"), "r1w": t.get("ret_1w"), "r1m": t.get("ret_1m"),
                  "ytd": t.get("ytd"), "r1y": t.get("ret_1y"), "sma50": t.get("sma50"), "sma200": t.get("sma200"),
                  "rsi": t.get("rsi14"), "spark": [round(float(v), 6) for v in c.iloc[-63:].tolist()]}
            items.append(it)
            write_json(DATA / "a" / f"{aid}.json", {**it, "src": "Yahoo Finance", "generated": now_iso(),
                                                    "d1y": [[d.strftime("%Y-%m-%d"), round(float(v), 6)] for d, v in c.iloc[-260:].items()]})
        except Exception as e:
            log(f"assets: {aid} failed: {e}")
    if items:
        write_json(DATA / "assets.json", {"generated": now_iso(), "src": "Yahoo Finance", "items": items})
    log(f"assets: {len(items)}/{len(ASSETS)} backup quotes")


# =================================================================== FAST
def fast_phase(members: dict) -> dict:
    import pandas as pd
    import yfinance as yf

    syms = sorted(members)
    bars = {}
    for i in range(0, len(syms), 100):
        chunk = syms[i:i + 100]
        try:
            df = yf.download(chunk, period="2y", interval="1d", auto_adjust=False, group_by="ticker", threads=True,
                             progress=False, actions=False, timeout=30)
        except Exception as e:
            log(f"fast: batch {i} failed: {e}")
            continue
        if df is None or df.empty:
            continue
        for s in chunk:
            try:
                sub = df[s] if isinstance(df.columns, pd.MultiIndex) else df
                sub = sub.dropna(subset=["Close"])
                if len(sub) >= 2:
                    bars[s] = sub
            except Exception:
                pass
        time.sleep(1)
    log(f"fast: bars for {len(bars)}/{len(syms)} tickers ({elapsed_min():.1f} min)")
    for s, sub in bars.items():
        try:
            update_fast(s, members[s], sub)
        except Exception as e:
            log(f"fast: {s} update failed: {e}")
    return bars


def update_fast(s: str, meta: dict, sub) -> None:
    rec = read_json(tpath(s), None) or {"s": s, "name": meta.get("n") or s, "type": meta.get("t"),
                                       "sector": meta.get("sec"), "industry": meta.get("ind")}
    c = sub["Close"].astype(float)
    adj = sub["Adj Close"].astype(float) if "Adj Close" in sub else c
    p, pc = float(c.iloc[-1]), float(c.iloc[-2])
    q = rec.get("quote") or {}
    q.update({"p": p, "pc": pc, "ch": p - pc, "chp": (p / pc - 1) * 100 if pc else None,
              "o": clean(sub["Open"].iloc[-1]), "h": clean(sub["High"].iloc[-1]), "l": clean(sub["Low"].iloc[-1]),
              "v": clean(sub["Volume"].iloc[-1]), "av": clean(sub["Volume"].iloc[-63:].mean()),
              "asof": c.index[-1].strftime("%Y-%m-%d")})
    if q.get("sh"):
        q["mc"] = q["sh"] * p
    rec["quote"] = q
    t = technicals(c, adj)
    rec["tech"] = t
    val = rec.get("val") or {}
    if val.get("eps_ttm") and val["eps_ttm"] > 0:
        val["trailing_pe"] = p / val["eps_ttm"]
    if val.get("eps_forward") and val["eps_forward"] > 0:
        val["forward_pe"] = p / val["eps_forward"]
    rec["val"] = val
    anr = rec.get("anr") or {}
    if (anr.get("targets") or {}).get("mean"):
        anr["upside"] = (anr["targets"]["mean"] / p - 1) * 100
    rec["anr"] = anr
    rec["sig"] = build_signals(t, val, anr, (rec.get("ee") or {}).get("sig"))
    px = rec.get("px") or {}
    px["d1y"] = [[d.strftime("%Y-%m-%d"), round(float(v), 4)] for d, v in c.iloc[-252:].items()]
    rec["px"] = px
    rec["gen_fast"] = now_iso()
    write_json(tpath(s), rec)


# ================================================================ OPTIONS
def options_for(s: str, max_exp: int) -> dict | None:
    import yfinance as yf

    tk = yf.Ticker(s)
    exps = list(tk.options or [])
    if not exps:
        return None
    spot = None
    rec = read_json(tpath(s), {})
    spot = (rec.get("quote") or {}).get("p")
    out = {"symbol": s, "generated": now_iso(), "underlying": spot, "expirations": exps, "chains": {}}
    for e in exps[:max_exp]:
        ch = tk.option_chain(e)
        out["chains"][e] = {"calls": opt_rows(ch.calls), "puts": opt_rows(ch.puts)}
        try:
            if spot is None and getattr(ch, "underlying", None):
                out["underlying"] = ch.underlying.get("regularMarketPrice")
        except Exception:
            pass
        time.sleep(0.15)
    return out


def opt_rows(df) -> list[list]:
    """[strike, last, bid, ask, change, volume, openInterest, iv, itm]"""
    if df is None or df.empty:
        return []
    rows = []
    for _, r in df.sort_values("strike").iterrows():
        rows.append([clean(r.get("strike")), clean(r.get("lastPrice")), clean(r.get("bid")), clean(r.get("ask")),
                     clean(r.get("change")), clean(r.get("volume")), clean(r.get("openInterest")),
                     clean(r.get("impliedVolatility"), 4), bool(r.get("inTheMoney"))])
    return rows


def options_phase(members: dict) -> None:
    if not market_hours():
        return
    ranked = []
    for s, m in members.items():
        q = (read_json(tpath(s), {}) or {}).get("quote") or {}
        ranked.append(((q.get("v") or 0) * (q.get("p") or 0), s))
    hot = [s for _, s in sorted(ranked, reverse=True)[:HOT_OPTIONS]]
    hot += [s for s, m in members.items() if m.get("x") and s not in hot]
    hot = [s for s in hot if age_hours(state["opt"].get(s)) > 0.75]
    done = 0
    ex = ThreadPoolExecutor(WORKERS)
    futs = {ex.submit(options_for, s, 4): s for s in hot}
    try:
        for f in as_completed(futs, timeout=max(60, min(12, HARD_MINUTES - elapsed_min() - 20) * 60)):
            s = futs[f]
            try:
                o = f.result()
                if o:
                    write_json(opath(s), o, 4)
                    with lock:
                        state["opt"][s] = now_iso()
                    done += 1
            except Exception as e:
                if is_rate_limit(e):
                    log("options: rate limited, stopping")
                    break
    except Exception:
        log("options: time budget used up")
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    log(f"options: refreshed {done}/{len(hot)} hot chains ({elapsed_min():.1f} min)")


# =================================================================== DEEP
_spy_weekly = None


def spy_weekly():
    global _spy_weekly
    if _spy_weekly is None:
        import yfinance as yf

        h = yf.Ticker("SPY").history(period="5y", interval="1d", auto_adjust=True)
        _spy_weekly = h["Close"].resample("W-FRI").last().dropna()
    return _spy_weekly


INCOME = [("Total Revenue", "Revenue"), ("Cost Of Revenue", "Cost of revenue"), ("Gross Profit", "Gross profit"),
          ("Research And Development", "R&D"), ("Selling General And Administration", "SG&A"),
          ("Operating Expense", "Operating expenses"), ("Operating Income", "Operating income"), ("EBITDA", "EBITDA"),
          ("Interest Expense", "Interest expense"), ("Pretax Income", "Pretax income"), ("Tax Provision", "Income tax"),
          ("Net Income", "Net income"), ("Basic EPS", "EPS (basic)"), ("Diluted EPS", "EPS (diluted)"),
          ("Diluted Average Shares", "Diluted shares")]
BALANCE = [("Total Assets", "Total assets"), ("Current Assets", "Current assets"),
           ("Cash And Cash Equivalents", "Cash & equivalents"), ("Cash Cash Equivalents And Short Term Investments", "Cash + ST investments"),
           ("Receivables", "Receivables"), ("Inventory", "Inventory"), ("Net PPE", "Net PP&E"), ("Goodwill", "Goodwill"),
           ("Total Liabilities Net Minority Interest", "Total liabilities"), ("Current Liabilities", "Current liabilities"),
           ("Long Term Debt", "Long-term debt"), ("Total Debt", "Total debt"), ("Net Debt", "Net debt"),
           ("Stockholders Equity", "Shareholders' equity"), ("Retained Earnings", "Retained earnings"),
           ("Working Capital", "Working capital"), ("Ordinary Shares Number", "Shares outstanding"),
           ("Minority Interest", "Minority interest"), ("Preferred Stock", "Preferred stock")]
CASH = [("Operating Cash Flow", "Operating cash flow"), ("Capital Expenditure", "Capital expenditure"),
        ("Free Cash Flow", "Free cash flow"), ("Depreciation And Amortization", "D&A"),
        ("Stock Based Compensation", "Stock-based comp"), ("Investing Cash Flow", "Investing cash flow"),
        ("Financing Cash Flow", "Financing cash flow"), ("Repurchase Of Capital Stock", "Share buybacks"),
        ("Cash Dividends Paid", "Dividends paid"), ("Issuance Of Debt", "Debt issued"), ("Repayment Of Debt", "Debt repaid")]


def stmt(df, rows, n, ttm=None):
    import pandas as pd

    if df is None or getattr(df, "empty", True):
        return None
    df = df.dropna(axis=1, how="all")
    if df.empty:
        return None
    df = df[sorted(df.columns, reverse=True)[:n]]
    if ttm is not None and not getattr(ttm, "empty", True):
        try:  # prepend trailing-twelve-months column
            t = ttm.iloc[:, :1].copy()
            t.columns = ["TTM"]
            df = pd.concat([t, df], axis=1)
        except Exception:
            pass
    out = [[label, key, [clean(v) for v in df.loc[key].tolist()]] for key, label in rows if key in df.index]
    if len(out) < 4:  # banks/insurers use other line items — show everything
        out = [[str(k), str(k), [clean(v) for v in df.loc[k].tolist()]] for k in df.index[:40]]
    out = [r for r in out if any(v is not None for v in r[2])]
    cols = list(df.columns)
    keep = [i for i in range(len(cols)) if sum(r[2][i] is not None for r in out) >= max(2, len(out) * 0.4)]
    out = [[a, b, [v[i] for i in keep]] for a, b, v in out]
    df = df[[cols[i] for i in keep]]
    return {"cols": [c.strftime("%Y-%m-%d") if hasattr(c, "strftime") else str(c) for c in df.columns], "rows": out}


def safe(fn, default=None):
    try:
        v = fn()
        return default if v is None else v
    except Exception as e:
        if is_rate_limit(e):
            raise
        return default


def deep_one(s: str, meta: dict, cik: int | None, rf: float | None) -> None:
    import pandas as pd
    import yfinance as yf

    tk = yf.Ticker(s)
    info = safe(lambda: tk.info, {}) or {}
    start = (datetime.now(timezone.utc) - timedelta(days=5 * 365 + 21)).strftime("%Y-%m-%d")
    hist = tk.history(start=start, interval="1d", auto_adjust=False, actions=True)
    if hist is None or hist.empty:
        raise RuntimeError("no history")
    hist = hist[~hist.index.duplicated()]
    c = hist["Close"].astype(float).dropna()
    a = hist["Adj Close"].astype(float).dropna() if "Adj Close" in hist else c
    qt = (info.get("quoteType") or meta.get("t") or "EQUITY").upper()

    rec = read_json(tpath(s), None) or {"s": s}
    new: dict = {
        "s": s, "type": qt,
        "name": info.get("longName") or info.get("shortName") or meta.get("n") or s,
        "short": info.get("shortName"),
        "exch": info.get("fullExchangeName") or info.get("exchange"),
        "cur": info.get("currency") or "USD",
        "sector": info.get("sector") or meta.get("sec"), "industry": info.get("industry") or meta.get("ind"),
        "gics": [meta.get("sec"), meta.get("ind")], "idx": meta.get("idx") or [],
        "country": info.get("country"), "employees": info.get("fullTimeEmployees"),
        "website": info.get("website"), "summary": info.get("longBusinessSummary"),
        "hq": ", ".join(x for x in (info.get("city"), info.get("state"), info.get("country")) if x),
        "officers": [{"name": o.get("name"), "title": o.get("title"), "age": o.get("age"), "pay": o.get("totalPay")}
                     for o in (info.get("companyOfficers") or [])[:10]],
    }
    q = rec.get("quote") or {}
    p = q.get("p") or num(info, "currentPrice") or num(info, "regularMarketPrice") or float(c.iloc[-1])
    sh = num(info, "sharesOutstanding") or num(info, "impliedSharesOutstanding")
    q.update({"sh": sh, "float": num(info, "floatShares"), "mc": num(info, "marketCap") or (sh * p if sh else None),
              "beta": num(info, "beta"), "hi52": num(info, "fiftyTwoWeekHigh"), "lo52": num(info, "fiftyTwoWeekLow"),
              "short_pct": num(info, "shortPercentOfFloat"), "short_ratio": num(info, "shortRatio")})
    if not q.get("p"):
        q.update({"p": p, "pc": float(c.iloc[-2]), "asof": c.index[-1].strftime("%Y-%m-%d")})
        q["ch"] = q["p"] - q["pc"]
        q["chp"] = (q["p"] / q["pc"] - 1) * 100
    new["quote"] = q

    ev = num(info, "enterpriseValue")
    fcf = num(info, "freeCashflow")
    new["val"] = {
        "trailing_pe": (p / num(info, "trailingEps")) if (num(info, "trailingEps") or 0) > 0 else num(info, "trailingPE"),
        "forward_pe": (p / num(info, "forwardEps")) if (num(info, "forwardEps") or 0) > 0 else num(info, "forwardPE"),
        "peg": num(info, "trailingPegRatio") or num(info, "pegRatio"), "ev": ev,
        "ev_ebitda": num(info, "enterpriseToEbitda"), "ev_revenue": num(info, "enterpriseToRevenue"),
        "price_to_book": num(info, "priceToBook"), "price_to_sales": num(info, "priceToSalesTrailing12Months"),
        "p_fcf": (q["mc"] / fcf) if q.get("mc") and fcf and fcf > 0 else None,
        "fcf_yield": (fcf / q["mc"] * 100) if q.get("mc") and fcf else None,
        "eps_ttm": num(info, "trailingEps"), "eps_forward": num(info, "forwardEps"),
        "revenue_ttm": num(info, "totalRevenue"), "ebitda": num(info, "ebitda"), "fcf": fcf,
        "net_income": num(info, "netIncomeToCommon"), "cash": num(info, "totalCash"), "debt": num(info, "totalDebt"),
        "gross_margin": num(info, "grossMargins"), "operating_margin": num(info, "operatingMargins"),
        "profit_margin": num(info, "profitMargins"), "roe": num(info, "returnOnEquity"), "roa": num(info, "returnOnAssets"),
        "revenue_growth": num(info, "revenueGrowth"), "earnings_growth": num(info, "earningsGrowth"),
        "debt_to_equity": num(info, "debtToEquity"), "current_ratio": num(info, "currentRatio"),
        "quick_ratio": num(info, "quickRatio"), "book_value": num(info, "bookValue"),
        "expense_ratio": num(info, "netExpenseRatio") or num(info, "annualReportExpenseRatio"),
        "aum": num(info, "totalAssets"), "fund_yield": num(info, "yield"), "nav": num(info, "navPrice"),
    }

    # ---- performance & price history (5y)
    def back(series, years):
        tgt = series.index[-1] - pd.DateOffset(years=years)
        prior = series[series.index <= tgt]
        if len(prior):
            return float(prior.iloc[-1])
        return float(series.iloc[0]) if series.index[0] <= tgt + pd.Timedelta(days=7) else None

    last = float(a.iloc[-1])
    perf = {}
    for k, y in (("r1y", 1), ("r3y", 3), ("r5y", 5)):
        b = back(a, y)
        perf[k] = (last / b - 1) * 100 if b else None
        if b and y > 1:
            perf[f"cagr{y}"] = ((last / b) ** (1 / y) - 1) * 100
    years = []
    ye = a.groupby(a.index.year).last()
    first_year = a.index[0].year
    for y_ in ye.index:
        if y_ == first_year:
            continue
        years.append([int(y_), (float(ye[y_]) / float(ye[y_ - 1]) - 1) * 100, y_ == a.index[-1].year])
    peak = a.cummax()
    perf["mdd5y"] = float(((a / peak) - 1).min() * 100)
    try:
        dd = (a / peak) - 1
        trough = dd.idxmin()
        perf["mdd_date"] = trough.strftime("%Y-%m-%d")
    except Exception:
        pass
    try:
        w = a.resample("W-FRI").last().pct_change().dropna()
        spy = spy_weekly().pct_change().dropna()
        j = pd.concat([w, spy], axis=1, join="inner").dropna()
        j.columns = ["x", "m"]
        if len(j) > 50:
            perf["beta5y"] = float(j["x"].cov(j["m"]) / j["m"].var())
            perf["corr5y"] = float(j["x"].corr(j["m"]))
    except Exception:
        pass
    r1 = a.pct_change().dropna().iloc[-252:]
    if len(r1) > 100:
        vol = float(r1.std() * math.sqrt(252) * 100)
        perf["vol1y"] = vol
        if perf.get("r1y") is not None and rf is not None and vol:
            perf["sharpe1y"] = (perf["r1y"] - rf) / vol
    perf["years"] = years
    new["perf"] = perf
    wk = c.resample("W-FRI").last().dropna()
    mo_rule = "ME"
    try:
        c.resample(mo_rule)
    except Exception:
        mo_rule = "M"
    mo = pd.DataFrame({"o": hist["Open"].resample(mo_rule).first(), "h": hist["High"].resample(mo_rule).max(),
                       "l": hist["Low"].resample(mo_rule).min(), "c": hist["Close"].resample(mo_rule).last(),
                       "v": hist["Volume"].resample(mo_rule).sum()}).dropna()
    px = rec.get("px") or {}
    px["w5y"] = [[d.strftime("%Y-%m-%d"), round(float(v), 4)] for d, v in wk.items()]
    px["m5y"] = [[d.strftime("%Y-%m"), *(round(float(x), 4) for x in r[:4]), int(r[4])] for d, r in
                 zip(mo.index, mo[["o", "h", "l", "c", "v"]].values)]
    new["px"] = px

    # ---- dividends
    dv = hist["Dividends"] if "Dividends" in hist else None
    if dv is not None and (dv > 0).any():
        dv = dv[dv > 0]
        rate = num(info, "dividendRate")
        tyf = num(info, "trailingAnnualDividendYield")  # always a fraction
        ypct = (rate / p * 100) if rate and p else (tyf * 100 if tyf is not None else None)
        new["div"] = {
            "rate": rate, "yield": num(info, "dividendYield"), "ypct": ypct, "payout": num(info, "payoutRatio"),
            "ex": clean(datetime.fromtimestamp(info["exDividendDate"], timezone.utc).date()) if info.get("exDividendDate") else None,
            "avg5y": num(info, "fiveYearAvgDividendYield"), "trailing": num(info, "trailingAnnualDividendRate"),
            "hist": [[d.strftime("%Y-%m-%d"), round(float(v), 6)] for d, v in dv.items()],
            "annual": [[int(y_), round(float(v), 6)] for y_, v in dv.groupby(dv.index.year).sum().items()],
        }
    else:
        new["div"] = {"rate": None, "hist": []}
    sp = hist["Stock Splits"] if "Stock Splits" in hist else None
    if sp is not None and (sp > 0).any():
        new["splits"] = [[d.strftime("%Y-%m-%d"), float(v)] for d, v in sp[sp > 0].items()]

    is_fund = qt in ("ETF", "MUTUALFUND")
    # ---- financial statements
    if not is_fund:
        new["fin"] = {"annual": {"income": safe(lambda: stmt(tk.income_stmt, INCOME, 5, safe(lambda: tk.ttm_income_stmt))),
                                 "balance": safe(lambda: stmt(tk.balance_sheet, BALANCE, 5)),
                                 "cash": safe(lambda: stmt(tk.cashflow, CASH, 5, safe(lambda: tk.ttm_cashflow)))},
                      "quarterly": {"income": safe(lambda: stmt(tk.quarterly_income_stmt, INCOME, 6)),
                                    "balance": safe(lambda: stmt(tk.quarterly_balance_sheet, BALANCE, 6)),
                                    "cash": safe(lambda: stmt(tk.quarterly_cashflow, CASH, 6))}}
        if cik:
            try:
                new["sec"] = sources.sec_financials(cik)
            except Exception as e:
                log(f"  {s}: SEC failed: {e}")

    # ---- analysts
    if not is_fund:
        targets = safe(lambda: dict(tk.analyst_price_targets or {}), {})
        if not targets.get("mean"):
            targets = {"current": p, "low": num(info, "targetLowPrice"), "high": num(info, "targetHighPrice"),
                       "mean": num(info, "targetMeanPrice"), "median": num(info, "targetMedianPrice")}
        anr = {"key": info.get("recommendationKey"), "mean": num(info, "recommendationMean"),
               "n": info.get("numberOfAnalystOpinions"), "targets": {k: clean(targets.get(k)) for k in ("low", "mean", "median", "high")},
               "trend": [], "actions": []}
        if anr["targets"].get("mean") and p:
            anr["upside"] = (anr["targets"]["mean"] / p - 1) * 100
        rt = safe(lambda: tk.recommendations)
        if rt is not None and not rt.empty:
            anr["trend"] = [{k: clean(r.get(k)) for k in ("period", "strongBuy", "buy", "hold", "sell", "strongSell")}
                            for _, r in rt.iterrows()]
        ud = safe(lambda: tk.upgrades_downgrades)
        if ud is not None and not ud.empty:
            ud = ud.sort_index(ascending=False).head(200)
            cutoff = pd.Timestamp.now(tz=ud.index.tz) - pd.Timedelta(days=90) if getattr(ud.index, "tz", None) else pd.Timestamp.now() - pd.Timedelta(days=90)
            recent = ud[ud.index >= cutoff]
            anr["up90"] = int((recent.get("Action") == "up").sum()) if "Action" in recent else None
            anr["down90"] = int((recent.get("Action") == "down").sum()) if "Action" in recent else None
            for d, r in ud.iterrows():
                anr["actions"].append({"d": d.strftime("%Y-%m-%d"), "firm": r.get("Firm"), "to": r.get("ToGrade"),
                                       "from": r.get("FromGrade"), "act": r.get("Action"),
                                       "pta": clean(r.get("priceTargetAction")), "pt": clean(r.get("currentPriceTarget")),
                                       "ppt": clean(r.get("priorPriceTarget"))})
        new["anr"] = anr

        # ---- estimates
        ee = {"eps": safe(lambda: df_table(tk.earnings_estimate, "period")),
              "rev": safe(lambda: df_table(tk.revenue_estimate, "period")),
              "trend": safe(lambda: df_table(tk.eps_trend, "period")),
              "revisions": safe(lambda: df_table(tk.eps_revisions, "period")),
              "growth": safe(lambda: df_table(tk.growth_estimates, "period")),
              "hist": safe(lambda: df_table(tk.earnings_history, "quarter")), "sig": {}}
        cal = safe(lambda: tk.calendar, {}) or {}
        nxt = {}
        ed = cal.get("Earnings Date")
        if ed:
            ed = ed if isinstance(ed, (list, tuple)) else [ed]
            today = datetime.now(timezone.utc).date()
            fut = [d for d in ed if hasattr(d, "year") and d >= today - timedelta(days=1)]
            nxt["date"] = clean((fut or ed)[0])
        nxt.update({"eps_avg": clean(cal.get("Earnings Average")), "eps_low": clean(cal.get("Earnings Low")),
                    "eps_high": clean(cal.get("Earnings High")), "rev_avg": clean(cal.get("Revenue Average"))})
        if cal.get("Ex-Dividend Date"):
            nxt["ex_div"] = clean(cal.get("Ex-Dividend Date"))
        if cal.get("Dividend Date"):
            nxt["div_pay"] = clean(cal.get("Dividend Date"))
        ee["next"] = nxt
        try:  # signal inputs
            rv = ee["revisions"]
            if rv:
                cols = [c_.lower() for c_ in rv["cols"]]
                row = next((r for r in rv["rows"] if r[0] == "0y"), None)
                ui = next((i for i, c_ in enumerate(cols) if "up" in c_ and "30" in c_), None)
                di = next((i for i, c_ in enumerate(cols) if "down" in c_ and "30" in c_), None)
                if row and ui is not None and di is not None:
                    ee["sig"]["revisions"] = {"up": int(row[ui + 1] or 0), "down": int(row[di + 1] or 0)}
            eh = ee["hist"]
            if eh:
                cols = eh["cols"]
                ai, ei = cols.index("epsActual"), cols.index("epsEstimate")
                rows = [r for r in eh["rows"] if r[ai + 1] is not None and r[ei + 1] is not None][-4:]
                ee["sig"]["beats"] = {"b": sum(1 for r in rows if r[ai + 1] > r[ei + 1]), "n": len(rows)}
        except Exception:
            pass
        new["ee"] = ee

    # ---- holders
    mh = safe(lambda: tk.major_holders)
    major = {}
    if mh is not None and not mh.empty:
        try:
            col = mh.columns[0]
            major = {str(k): clean(v) for k, v in mh[col].items()}
        except Exception:
            pass
    new["hold"] = {
        "major": major,
        "inst": safe(lambda: df_table(tk.institutional_holders, "", ["Holder", "pctHeld", "Shares", "Value", "pctChange", "Date Reported"], 15)),
        "funds": safe(lambda: df_table(tk.mutualfund_holders, "", ["Holder", "pctHeld", "Shares", "Value", "pctChange", "Date Reported"], 15)),
        "insider": None if is_fund else safe(lambda: df_table(tk.insider_transactions, "", ["Start Date", "Insider", "Position", "Text", "Shares", "Value", "Ownership"], 40)),
        "insider_summary": None if is_fund else safe(lambda: df_table(tk.insider_purchases, "")),
    }

    # ---- ETF / fund data
    if is_fund:
        fd = safe(lambda: tk.funds_data)
        if fd is not None:
            th = safe(lambda: fd.top_holdings)
            new["fund"] = {
                "description": safe(lambda: fd.description), "overview": safe(lambda: dict(fd.fund_overview or {}), {}),
                "top": [[str(i), clean(r.get("Name")), clean(r.get("Holding Percent"))] for i, r in th.iterrows()] if th is not None and not th.empty else [],
                "sectors": safe(lambda: dict(fd.sector_weightings or {}), {}),
                "assets": safe(lambda: dict(fd.asset_classes or {}), {}),
                "category": info.get("category"), "family": info.get("fundFamily"),
                "ytd": num(info, "ytdReturn"), "r3y": num(info, "threeYearAverageReturn"), "r5y": num(info, "fiveYearAverageReturn"),
            }
            if not new.get("summary"):
                new["summary"] = new["fund"]["description"]

    # ---- news
    news = []
    try:
        nm = (info.get("shortName") or meta.get("n") or "").split(",")[0]
        for suf in (" Inc.", " Inc", " Corporation", " Corp.", " Corp", " Company", " Co.", " plc", " Ltd.", " N.V.", " Holdings"):
            nm = nm.replace(suf, "")
        q_ = f'"{nm.strip()}" OR "{s.replace("-", ".")} stock"' if nm and not is_fund else f'"{s}" ETF'
        news = sources.google_news(q_ + " when:30d", 50)
    except Exception as e:
        log(f"  {s}: news failed: {e}")
    seen = {n["title"].lower()[:80] for n in news}
    for n in safe(lambda: tk.news, []) or []:
        cn = n.get("content", n)
        link = (cn.get("canonicalUrl") or {}).get("url") or cn.get("link")
        title = cn.get("title")
        if title and link and title.lower()[:80] not in seen:
            news.append({"title": title, "link": link, "source": (cn.get("provider") or {}).get("displayName") or "Yahoo Finance",
                         "published": cn.get("pubDate")})
    news.sort(key=lambda x: x.get("published") or "", reverse=True)
    new["news"] = news[:50]

    # ---- merge (keep previous values for parts that failed this time)
    for k, v in new.items():
        if v is not None:
            rec[k] = v
    t = rec.get("tech") or technicals(c, a)
    rec["tech"] = t
    rec["sig"] = build_signals(t, rec.get("val"), rec.get("anr"), (rec.get("ee") or {}).get("sig"))
    rec["gen_deep"] = now_iso()
    rec["schema"] = SCHEMA
    write_json(tpath(s), rec)

    # ---- options (daily for everyone; hot names also refresh hourly)
    if age_hours(state["opt"].get(s)) > 6:
        try:
            o = options_for(s, 3)
            if o:
                write_json(opath(s), o, 4)
                with lock:
                    state["opt"][s] = now_iso()
        except Exception as e:
            if is_rate_limit(e):
                raise


def deep_phase(members: dict, cikmap: dict, rf: float | None) -> None:
    global rate_hits
    schema = {s: (read_json(tpath(s), {}) or {}).get("schema", 0) for s in members}
    queue = sorted(members, key=lambda s: (schema[s] >= SCHEMA, state["deep"].get(s) or ""))
    fails = state.setdefault("deep_fail", {})
    # a symbol that failed twice in a row (e.g. delisted after an acquisition) waits 7 days before the next try
    queue = [s for s in queue if (schema[s] < SCHEMA or age_hours(state["deep"].get(s)) > DEEP_MAX_AGE_H)
             and not (fails.get(s, {}).get("n", 0) >= 2 and age_hours(fails[s].get("at")) < 24 * 7)]
    budget = min(DEEP_MINUTES, HARD_MINUTES - elapsed_min() - 5)
    log(f"deep: {len(queue)} tickers due; budget {budget:.1f} min")
    if budget <= 1 or not queue:
        return
    submit_until = time.monotonic() + budget * 60
    hard_until = submit_until + 120          # in-flight work gets 2 more minutes, then is abandoned
    done = fail = 0
    it = iter(queue)
    stop = False
    ex = ThreadPoolExecutor(WORKERS)
    running = {}

    def submit_next():
        for s in it:
            running[ex.submit(timed_deep, s, members[s], cikmap.get(s), rf)] = s
            return True
        return False

    for _ in range(WORKERS):
        submit_next()
    try:
        while running:
            left = hard_until - time.monotonic()
            if left <= 0:
                log(f"deep: abandoning {len(running)} stuck tasks: {', '.join(running.values())}")
                break
            try:
                f = next(as_completed(list(running), timeout=left))
            except Exception:
                continue
            s = running.pop(f)
            try:
                f.result()
                done += 1
                with lock:
                    state["deep"][s] = now_iso()
                    state["deep_fail"].pop(s, None)
            except Exception as e:
                fail += 1
                if is_rate_limit(e):
                    rate_hits += 1
                    log(f"deep: rate limited on {s} (hit {rate_hits}); cooling down 45s")
                    time.sleep(45)
                    if rate_hits >= 3:
                        stop = True
                else:
                    log(f"deep: {s} failed: {str(e)[:160]}")
                    with lock:  # don't retry a broken symbol every hour
                        state["deep"][s] = (datetime.now(timezone.utc) - timedelta(hours=DEEP_MAX_AGE_H - 6)).isoformat()
                        f_ = state["deep_fail"].get(s, {})
                        state["deep_fail"][s] = {"n": f_.get("n", 0) + 1, "at": now_iso()}
            if (done + fail) % 25 == 0:
                log(f"deep: {done} ok / {fail} failed")
                write_json(STATE_PATH, state)
            if not stop and time.monotonic() < submit_until:
                submit_next()
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    log(f"deep: finished {done} ok, {fail} failed, {len(queue) - done - fail} left for later")


def timed_deep(s, meta, cik, rf):
    t0 = time.monotonic()
    deep_one(s, meta, cik, rf)
    dt = time.monotonic() - t0
    if dt > 40:
        log(f"deep: {s} slow ({dt:.0f}s)")


# ================================================================= MARKET
YAHOO_TO_GICS = {"Technology": "Information Technology", "Healthcare": "Health Care", "Financial Services": "Financials",
                 "Consumer Cyclical": "Consumer Discretionary", "Consumer Defensive": "Consumer Staples", "Basic Materials": "Materials"}


def div_pct(r: dict):
    d = r.get("div") or {}
    if d.get("ypct") is not None:
        p = (r.get("quote") or {}).get("p")
        return (d["rate"] / p * 100) if d.get("rate") and p else d["ypct"]
    y = d.get("yield")
    return None if y is None else (y * 100 if y < 0.2 else y)


def gics(r: dict, m: dict) -> str | None:
    sec = m.get("sec") or r.get("sector")
    return YAHOO_TO_GICS.get(sec, sec)


def build_index(members: dict) -> None:
    rows, earn, breadth = {}, [], {"adv": 0, "dec": 0, "unch": 0, "a50": 0, "a200": 0, "n50": 0, "n200": 0, "hi": 0, "lo": 0, "n": 0}
    sectors: dict[str, dict] = {}
    movers = []
    for s, m in members.items():
        r = read_json(tpath(s))
        if not r:
            continue
        q, v, t, an, sg = r.get("quote") or {}, r.get("val") or {}, r.get("tech") or {}, r.get("anr") or {}, r.get("sig") or {}
        nx = ((r.get("ee") or {}).get("next") or {})
        rows[s] = [r.get("name"), r.get("type"), gics(r, m), m.get("ind") or r.get("industry"),
                   q.get("p"), q.get("chp"), q.get("mc"), v.get("trailing_pe"), v.get("forward_pe"), v.get("ev_ebitda"),
                   v.get("price_to_sales"), v.get("profit_margin"), v.get("revenue_growth"), div_pct(r),
                   t.get("ret_1m"), t.get("ytd"), t.get("ret_1y"), sg.get("verdict"), sg.get("score"), an.get("key"),
                   an.get("mean"), an.get("upside"), nx.get("date"), q.get("v"), t.get("rsi14"), (r.get("perf") or {}).get("r5y"),
                   q.get("beta") or (r.get("perf") or {}).get("beta5y"), m.get("idx") or [], q.get("asof"), r.get("gen_deep")]
        if nx.get("date"):
            eh = ((r.get("ee") or {}).get("sig") or {}).get("beats")
            earn.append({"s": s, "n": r.get("name"), "d": nx["date"], "eps": nx.get("eps_avg"), "rev": nx.get("rev_avg"),
                         "mc": q.get("mc"), "beats": eh})
        if "SPX" in (m.get("idx") or []) and q.get("chp") is not None:
            breadth["n"] += 1
            c = q["chp"]
            breadth["adv" if c > 0 else "dec" if c < 0 else "unch"] += 1
            p = q.get("p")
            if t.get("sma50") and p:
                breadth["n50"] += 1
                breadth["a50"] += p > t["sma50"]
            if t.get("sma200") and p:
                breadth["n200"] += 1
                breadth["a200"] += p > t["sma200"]
            if t.get("high52") and p and p >= t["high52"] * 0.995:
                breadth["hi"] += 1
            if t.get("low52") and p and p <= t["low52"] * 1.005:
                breadth["lo"] += 1
            sec = gics(r, m) or "Other"
            g = sectors.setdefault(sec, {"sector": sec, "w": 0.0, "c": 0.0, "m1": 0.0, "y1": 0.0, "wy": 0.0, "n": 0})
            w = q.get("mc") or 1e9
            g["w"] += w
            g["c"] += w * c
            g["n"] += 1
            if t.get("ret_1m") is not None:
                g["m1"] += w * t["ret_1m"]
            if t.get("ret_1y") is not None:
                g["y1"] += w * t["ret_1y"]
                g["wy"] += w
            movers.append((c, s, r.get("name"), p, q.get("mc"), (q.get("v") or 0) * (p or 0)))
    sec_out = [{"sector": g["sector"], "chp": g["c"] / g["w"], "r1m": g["m1"] / g["w"], "r1y": g["y1"] / g["wy"] if g["wy"] else None,
                "n": g["n"]} for g in sectors.values() if g["w"]]
    sec_out.sort(key=lambda x: -x["chp"])
    movers.sort()
    mk = lambda x: {"s": x[1], "n": x[2], "p": x[3], "chp": x[0], "mc": x[4]}  # noqa: E731
    write_json(DATA / "market.json", {"generated": now_iso(), "breadth": breadth, "sectors": sec_out,
                                      "losers": [mk(x) for x in movers[:15]], "gainers": [mk(x) for x in movers[::-1][:15]],
                                      "active": [mk(x) for x in sorted(movers, key=lambda x: -x[5])[:15]]}, 4)
    today = datetime.now(timezone.utc).date().isoformat()
    earn.sort(key=lambda e: e["d"])
    write_json(DATA / "earnings.json", {"generated": now_iso(),
                                        "upcoming": [e for e in earn if e["d"] >= today][:250],
                                        "recent": [e for e in earn if e["d"] < today][-60:]})
    cols = ["name", "type", "sector", "industry", "p", "chp", "mc", "pe", "fpe", "eveb", "ps", "pm", "rg", "dy", "r1m", "ytd",
            "r1y", "verdict", "score", "rating", "rmean", "upside", "earn", "vol", "rsi", "r5y", "beta", "idx", "asof", "deep"]
    write_json(DATA / "index.json", {"generated": now_iso(), "cols": cols, "rows": rows}, 4)
    log(f"index: {len(rows)} tickers, {len(earn)} with earnings dates")


def main() -> int:
    (DATA / "t").mkdir(parents=True, exist_ok=True)
    (DATA / "o").mkdir(parents=True, exist_ok=True)
    u = sources.build_universe()
    members = u["members"]
    only = [x.strip().upper() for x in os.environ.get("ONLY", "").split(",") if x.strip()]
    if only:
        members = {s: members.get(s, {"s": s, "t": "EQUITY"}) for s in only}
    log(f"universe: {len(members)} tickers")
    global DEEP_MINUTES
    if len(state["deep"]) < len(members) * 0.5:  # bootstrap: fill the cache faster
        DEEP_MINUTES = max(DEEP_MINUTES, 26)
        log(f"bootstrap mode: deep budget {DEEP_MINUTES} min")
    cikmap = {}
    try:
        cikmap = sources.build_search_index(u)
    except Exception as e:
        log(f"search index failed: {e}")
        traceback.print_exc()

    rf = rf10 = None
    try:
        y = sources.build_yields()
        write_json(DATA / "yields.json", y)
        rf = next((p["yield"] for p in y["latest"]["points"] if abs(p["years"] - 0.25) < 1e-3), None)
        rf10 = next((p["yield"] for p in y["latest"]["points"] if abs(p["years"] - 10) < 1e-3), None)
        log(f"yields: ok ({y['latest']['date']})")
    except Exception as e:
        log(f"yields failed: {e}")

    bars = fast_phase(members)
    write_json(STATE_PATH, state)
    assets_phase()
    build_index(members)
    try:  # Strategies: live EBSC alert ledger (append-only)
        from strat_live import run_live
        ld = os.environ.get("LEDGER_DIR")
        run_live(members, bars, DATA, Path(ld) if ld else None, log, google_news=sources.google_news)
    except Exception as e:
        log(f"strat-live failed: {e}")
        traceback.print_exc()
    if age_hours((read_json(DATA / "macro.json", {}) or {}).get("generated")) > 6:
        try:
            mac = sources.build_macro()
            if len(mac["series"]) >= 5:
                write_json(DATA / "macro.json", mac)
            log(f"macro: {len(mac['series'])} series")
        except Exception as e:
            log(f"macro failed: {e}")
    try:
        mn = sources.build_market_news()
        if mn["topics"]:
            write_json(DATA / "news.json", mn)
        log(f"market news: {len(mn['topics'])} topics")
    except Exception as e:
        log(f"market news failed: {e}")
    try:
        options_phase(members)
    except Exception as e:
        log(f"options phase failed: {e}")
    write_json(STATE_PATH, state)
    try:
        deep_phase(members, cikmap, rf)
    except Exception as e:
        log(f"deep phase failed: {e}")
        traceback.print_exc()
    write_json(STATE_PATH, state)
    build_index(members)
    try:  # Strategies: value engine (pure computation over stored statements)
        from value_engine import run_value
        run_value(DATA, rf10 / 100 if rf10 else None, log)  # Treasury yields are in percent
    except Exception as e:
        log(f"value engine failed: {e}")
        traceback.print_exc()
    log("done")
    return 0


if __name__ == "__main__":
    code = 1
    try:
        code = main()
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(code)  # don't wait on abandoned network threads
