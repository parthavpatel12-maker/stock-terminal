#!/usr/bin/env python3
"""
Free data pipeline for the stock terminal.

Runs inside GitHub Actions (free for public repos) and writes static JSON files
that the website reads. Sources (all free, no API key):
  - Yahoo Finance via the open-source `yfinance` library: quotes, valuation,
    analyst consensus + price targets, income statements, options chains,
    price history (for moving averages / RSI / MACD).
  - Google News RSS: latest headlines per ticker.
  - U.S. Treasury daily par yield curve CSV (fallback: FRED public CSV).

If a source fails for a ticker, the previous run's file is re-used from the
live site (marked "stale") so the website never goes blank.
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import sys
import time
import traceback
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get("DATA_DIR", ROOT / "data"))
SITE_URL = os.environ.get("SITE_URL", "").rstrip("/")
MAX_EXPIRATIONS = int(os.environ.get("MAX_EXPIRATIONS", "4"))
NEWS_COUNT = 50
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

INCOME_ROWS = [
    ("Total Revenue", "Revenue"),
    ("Cost Of Revenue", "Cost of Revenue"),
    ("Gross Profit", "Gross Profit"),
    ("Research And Development", "R&D"),
    ("Selling General And Administration", "SG&A"),
    ("Operating Expense", "Operating Expenses"),
    ("Operating Income", "Operating Income"),
    ("EBITDA", "EBITDA"),
    ("Interest Expense", "Interest Expense"),
    ("Pretax Income", "Pretax Income"),
    ("Tax Provision", "Income Tax"),
    ("Net Income", "Net Income"),
    ("Basic EPS", "EPS (Basic)"),
    ("Diluted EPS", "EPS (Diluted)"),
    ("Diluted Average Shares", "Diluted Shares"),
]


# ----------------------------------------------------------------- helpers
def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def clean(v):
    """Make a value JSON-safe (NaN/inf -> None, numpy -> python)."""
    if v is None:
        return None
    try:
        import numpy as np  # noqa: WPS433

        if isinstance(v, np.generic):
            v = v.item()
    except Exception:  # pragma: no cover
        pass
    if isinstance(v, float):
        if math.isnan(v) or math.isinf(v):
            return None
        return round(v, 6)
    if isinstance(v, (int, str, bool)):
        return v
    if isinstance(v, dict):
        return {str(k): clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [clean(x) for x in v]
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return str(v)


def num(d: dict, key: str):
    v = d.get(key) if d else None
    if isinstance(v, (int, float)) and not (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return float(v)
    return None


def http_get(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(clean(obj), separators=(",", ":")), encoding="utf-8")


def previous(rel: str):
    """Fetch the previously published version of a data file from the live site."""
    if not SITE_URL:
        return None
    try:
        return json.loads(http_get(f"{SITE_URL}/data/{rel}", timeout=20))
    except Exception:
        return None


def load_watchlist() -> list[str]:
    out = []
    for line in (ROOT / "watchlist.txt").read_text().splitlines():
        line = line.split("#", 1)[0].strip().upper()
        if line and line not in out:
            out.append(line)
    return out


# -------------------------------------------------------------- technicals
def technicals(close):
    """Moving averages, RSI(14), MACD(12,26,9), 52w range, momentum from a close series."""
    import pandas as pd

    close = close.dropna()
    if len(close) < 30:
        return {}
    last = float(close.iloc[-1])
    sma50 = close.rolling(50).mean().iloc[-1] if len(close) >= 50 else None
    sma200 = close.rolling(200).mean().iloc[-1] if len(close) >= 200 else None

    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    avg_loss = loss.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    rs = avg_gain / avg_loss.replace(0, float("nan"))
    rsi = 100 - 100 / (1 + rs)
    rsi_last = rsi.iloc[-1]
    if pd.isna(rsi_last) and avg_loss.iloc[-1] == 0:
        rsi_last = 100.0

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    sig = macd.ewm(span=9, adjust=False).mean()

    yr = close.iloc[-252:]

    def ret(n):
        return (last / float(close.iloc[-n - 1]) - 1) * 100 if len(close) > n else None

    return {
        "price": last,
        "sma50": float(sma50) if sma50 is not None else None,
        "sma200": float(sma200) if sma200 is not None else None,
        "rsi14": float(rsi_last) if rsi_last is not None else None,
        "macd": float(macd.iloc[-1]),
        "macd_signal": float(sig.iloc[-1]),
        "macd_hist": float(macd.iloc[-1] - sig.iloc[-1]),
        "high52": float(yr.max()),
        "low52": float(yr.min()),
        "ret_1m": ret(21),
        "ret_3m": ret(63),
        "ret_6m": ret(126),
        "ret_1y": ret(252),
        "last_date": close.index[-1].strftime("%Y-%m-%d"),
    }


def build_signals(t: dict, val: dict, an: dict) -> dict:
    """Transparent rule-based score. Each rule is +1 (bull), -1 (bear) or 0."""
    items = []

    def add(name, sig, value, detail):
        items.append({"name": name, "signal": sig, "value": value, "detail": detail})

    p, s50, s200 = t.get("price"), t.get("sma50"), t.get("sma200")
    if p and s50:
        diff = (p / s50 - 1) * 100
        add("Price vs 50-day MA", "bull" if p > s50 else "bear", f"{diff:+.1f}%",
            f"{'Above' if p > s50 else 'Below'} 50-day average ({s50:,.2f})")
    if p and s200:
        diff = (p / s200 - 1) * 100
        add("Price vs 200-day MA", "bull" if p > s200 else "bear", f"{diff:+.1f}%",
            f"{'Above' if p > s200 else 'Below'} 200-day average ({s200:,.2f})")
    if s50 and s200:
        gc = s50 > s200
        add("50/200 MA cross", "bull" if gc else "bear", "Golden cross" if gc else "Death cross",
            "50-day MA is " + ("above" if gc else "below") + " the 200-day MA")
    r = t.get("rsi14")
    if r is not None:
        if r >= 70:
            add("RSI (14)", "bear", f"{r:.1f}", "Overbought (≥70) — pullback risk")
        elif r <= 30:
            add("RSI (14)", "bull", f"{r:.1f}", "Oversold (≤30) — rebound potential")
        else:
            add("RSI (14)", "neutral", f"{r:.1f}", "Neutral zone (30–70)")
    if t.get("macd") is not None and t.get("macd_signal") is not None:
        up = t["macd"] > t["macd_signal"]
        add("MACD (12,26,9)", "bull" if up else "bear", f"{t['macd_hist']:+.2f}",
            "MACD " + ("above" if up else "below") + " signal line")
    m3 = t.get("ret_3m")
    if m3 is not None:
        sig = "bull" if m3 > 5 else "bear" if m3 < -5 else "neutral"
        add("3-month momentum", sig, f"{m3:+.1f}%", "Price change over ~63 trading days")
    hi, lo = t.get("high52"), t.get("low52")
    if p and hi and lo and hi > lo:
        pos = (p - lo) / (hi - lo) * 100
        sig = "bull" if p >= hi * 0.9 else "bear" if p <= lo * 1.1 else "neutral"
        add("52-week range", sig, f"{pos:.0f}% of range",
            f"Low {lo:,.2f} — High {hi:,.2f}")
    rm = an.get("recommendation_mean")
    if rm:
        sig = "bull" if rm <= 2.0 else "bear" if rm >= 3.0 else "neutral"
        add("Analyst consensus", sig, f"{rm:.2f} / 5",
            f"{(an.get('recommendation_key') or '').replace('_', ' ').title()} · "
            f"{an.get('num_analysts') or '?'} analysts (1 = Strong Buy, 5 = Sell)")
    up = an.get("upside_pct")
    if up is not None:
        sig = "bull" if up > 10 else "bear" if up < 0 else "neutral"
        add("Upside to mean target", sig, f"{up:+.1f}%",
            f"Mean analyst target {an['targets'].get('mean'):,.2f}")
    tpe, fpe = val.get("trailing_pe"), val.get("forward_pe")
    if tpe and fpe and tpe > 0 and fpe > 0:
        sig = "bull" if fpe < tpe else "bear"
        add("Forward vs trailing P/E", sig, f"{fpe:.1f} vs {tpe:.1f}",
            "Earnings expected to " + ("grow" if fpe < tpe else "shrink") + " next 12 months")

    bulls = sum(1 for i in items if i["signal"] == "bull")
    bears = sum(1 for i in items if i["signal"] == "bear")
    score = bulls - bears
    if score >= 5:
        verdict = "STRONG BULLISH"
    elif score >= 2:
        verdict = "BULLISH"
    elif score <= -5:
        verdict = "STRONG BEARISH"
    elif score <= -2:
        verdict = "BEARISH"
    else:
        verdict = "NEUTRAL"
    return {"verdict": verdict, "score": score, "bulls": bulls, "bears": bears,
            "count": len(items), "items": items}


# -------------------------------------------------------------------- news
def google_news(query: str, limit: int = NEWS_COUNT) -> list[dict]:
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
        {"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"})
    root = ET.fromstring(http_get(url))
    out = []
    for item in root.iter("item"):
        title = (item.findtext("title") or "").strip()
        src_el = item.find("source")
        source = src_el.text.strip() if src_el is not None and src_el.text else ""
        if source and title.endswith(" - " + source):
            title = title[: -len(source) - 3]
        pub = item.findtext("pubDate")
        try:
            pub_iso = parsedate_to_datetime(pub).astimezone(timezone.utc).isoformat() if pub else None
        except Exception:
            pub_iso = None
        out.append({"title": title, "link": item.findtext("link"), "source": source, "published": pub_iso})
    out.sort(key=lambda x: x["published"] or "", reverse=True)
    return out[:limit]


def yahoo_news(tk) -> list[dict]:
    out = []
    try:
        for n in tk.news or []:
            c = n.get("content", n)
            link = (c.get("canonicalUrl") or {}).get("url") or c.get("link")
            title = c.get("title")
            if not title or not link:
                continue
            out.append({
                "title": title, "link": link,
                "source": (c.get("provider") or {}).get("displayName") or c.get("publisher") or "Yahoo Finance",
                "published": c.get("pubDate") or (
                    datetime.fromtimestamp(c["providerPublishTime"], timezone.utc).isoformat()
                    if c.get("providerPublishTime") else None),
            })
    except Exception:
        pass
    return out


# ------------------------------------------------------------- per ticker
def fetch_ticker(sym: str) -> tuple[dict, dict | None]:
    import yfinance as yf

    tk = yf.Ticker(sym)
    info = {}
    try:
        info = tk.info or {}
    except Exception as e:
        print(f"  info failed: {e}")

    hist = tk.history(period="2y", interval="1d", auto_adjust=True)
    if hist is None or hist.empty:
        raise RuntimeError("no price history")
    tech = technicals(hist["Close"])

    price = num(info, "currentPrice") or num(info, "regularMarketPrice") or tech.get("price")
    prev = num(info, "regularMarketPreviousClose") or num(info, "previousClose")
    if prev is None and len(hist) > 1:
        prev = float(hist["Close"].iloc[-2])
    tech["price"] = price

    quote = {
        "price": price,
        "prev_close": prev,
        "change": (price - prev) if price and prev else None,
        "change_pct": ((price / prev - 1) * 100) if price and prev else None,
        "currency": info.get("currency"),
        "exchange": info.get("fullExchangeName") or info.get("exchange"),
        "market_cap": num(info, "marketCap"),
        "volume": num(info, "regularMarketVolume") or num(info, "volume"),
        "avg_volume": num(info, "averageVolume"),
        "day_high": num(info, "dayHigh"),
        "day_low": num(info, "dayLow"),
        "open": num(info, "open"),
        "quote_type": info.get("quoteType"),
    }
    valuation = {
        "trailing_pe": num(info, "trailingPE"),
        "forward_pe": num(info, "forwardPE"),
        "peg": num(info, "trailingPegRatio") or num(info, "pegRatio"),
        "ev": num(info, "enterpriseValue"),
        "ev_ebitda": num(info, "enterpriseToEbitda"),
        "ev_revenue": num(info, "enterpriseToRevenue"),
        "price_to_book": num(info, "priceToBook"),
        "price_to_sales": num(info, "priceToSalesTrailing12Months"),
        "eps_ttm": num(info, "trailingEps"),
        "eps_forward": num(info, "forwardEps"),
        "dividend_yield": num(info, "dividendYield"),
        "beta": num(info, "beta"),
        "profit_margin": num(info, "profitMargins"),
        "operating_margin": num(info, "operatingMargins"),
        "roe": num(info, "returnOnEquity"),
        "revenue_growth": num(info, "revenueGrowth"),
        "earnings_growth": num(info, "earningsGrowth"),
        "debt_to_equity": num(info, "debtToEquity"),
        "free_cash_flow": num(info, "freeCashflow"),
        "expense_ratio": num(info, "netExpenseRatio"),
        "total_assets": num(info, "totalAssets"),
    }

    # analyst consensus + targets
    analyst = {
        "recommendation_key": info.get("recommendationKey"),
        "recommendation_mean": num(info, "recommendationMean"),
        "num_analysts": info.get("numberOfAnalystOpinions"),
        "targets": {},
        "trend": [],
    }
    try:
        pt = tk.analyst_price_targets or {}
        analyst["targets"] = {k: clean(pt.get(k)) for k in ("current", "low", "high", "mean", "median")}
    except Exception:
        pass
    if not analyst["targets"].get("mean"):
        analyst["targets"] = {
            "current": price, "low": num(info, "targetLowPrice"), "high": num(info, "targetHighPrice"),
            "mean": num(info, "targetMeanPrice"), "median": num(info, "targetMedianPrice"),
        }
    if analyst["targets"].get("mean") and price:
        analyst["upside_pct"] = (analyst["targets"]["mean"] / price - 1) * 100
    try:
        rec = tk.recommendations
        if rec is not None and not rec.empty:
            for _, r in rec.iterrows():
                analyst["trend"].append({k: clean(r.get(k)) for k in
                                         ("period", "strongBuy", "buy", "hold", "sell", "strongSell")})
    except Exception:
        pass

    # income statement (annual)
    income = {"columns": [], "rows": []}
    try:
        df = tk.income_stmt
        if df is not None and not df.empty:
            df = df.dropna(axis=1, how="all")
            df = df[sorted(df.columns, reverse=True)[:5]]
            income["columns"] = [c.strftime("%Y-%m-%d") if hasattr(c, "strftime") else str(c) for c in df.columns]
            for key, label in INCOME_ROWS:
                if key in df.index:
                    income["rows"].append({"label": label, "key": key,
                                           "values": [clean(v) for v in df.loc[key].tolist()]})
    except Exception as e:
        print(f"  income failed: {e}")

    # news: Google News RSS (up to 50) merged with Yahoo's feed
    news = []
    try:
        name = info.get("shortName") or ""
        q = f"{sym.replace('-', '.')} stock" if not name else f'"{sym.replace("-", ".")}" OR "{name.split(",")[0]}" stock'
        news = google_news(q)
    except Exception as e:
        print(f"  google news failed: {e}")
    seen = {n["title"].lower() for n in news}
    for n in yahoo_news(tk):
        if n["title"].lower() not in seen:
            news.append(n)
    news.sort(key=lambda x: x.get("published") or "", reverse=True)
    news = news[:NEWS_COUNT]

    signals = build_signals(tech, valuation, analyst)

    record = {
        "symbol": sym,
        "name": info.get("longName") or info.get("shortName") or sym,
        "sector": info.get("sector"),
        "industry": info.get("industry"),
        "website": info.get("website"),
        "generated": now_iso(),
        "stale": False,
        "quote": quote,
        "valuation": valuation,
        "technicals": tech,
        "signals": signals,
        "analyst": analyst,
        "income": income,
        "news": news,
        "spark": [[d.strftime("%Y-%m-%d"), round(float(c), 4)]
                  for d, c in hist["Close"].iloc[-126:].items()],
    }

    # options chain: nearest expirations, every strike
    options = None
    try:
        exps = list(tk.options or [])
        if exps:
            options = {"symbol": sym, "generated": now_iso(), "underlying": price,
                       "expirations": exps, "chains": {}}
            for exp in exps[:MAX_EXPIRATIONS]:
                ch = tk.option_chain(exp)
                options["chains"][exp] = {"calls": opt_rows(ch.calls), "puts": opt_rows(ch.puts)}
                time.sleep(0.25)
    except Exception as e:
        print(f"  options failed: {e}")

    return record, options


def opt_rows(df) -> list[list]:
    """Compact rows: [strike, last, bid, ask, change, volume, openInterest, iv, itm]."""
    rows = []
    if df is None or df.empty:
        return rows
    for _, r in df.sort_values("strike").iterrows():
        rows.append([clean(r.get("strike")), clean(r.get("lastPrice")), clean(r.get("bid")),
                     clean(r.get("ask")), clean(r.get("change")), clean(r.get("volume")),
                     clean(r.get("openInterest")), clean(r.get("impliedVolatility")),
                     bool(r.get("inTheMoney"))])
    return rows


# ------------------------------------------------------------ yield curve
def maturity_years(label: str):
    m = re.match(r"\s*([\d.]+)\s*(mo|month|yr|year)", label, re.I)
    if not m:
        return None
    n = float(m.group(1))
    return n / 12 if m.group(2).lower().startswith("mo") else n


def parse_treasury_csv(text: str) -> list[dict]:
    rows = []
    reader = csv.DictReader(io.StringIO(text))
    for r in reader:
        d = r.get("Date")
        if not d:
            continue
        try:
            date = datetime.strptime(d.strip(), "%m/%d/%Y").strftime("%Y-%m-%d")
        except ValueError:
            continue
        pts = []
        for k, v in r.items():
            if k == "Date" or v in (None, "", "N/A"):
                continue
            yrs = maturity_years(k)
            if yrs is None:
                continue
            try:
                pts.append({"label": k.strip(), "years": round(yrs, 4), "yield": float(v)})
            except ValueError:
                pass
        pts.sort(key=lambda x: x["years"])
        if pts:
            rows.append({"date": date, "points": pts})
    return rows


FRED_IDS = [("DGS1MO", "1 Mo", 1 / 12), ("DGS3MO", "3 Mo", 0.25), ("DGS6MO", "6 Mo", 0.5),
            ("DGS1", "1 Yr", 1), ("DGS2", "2 Yr", 2), ("DGS3", "3 Yr", 3), ("DGS5", "5 Yr", 5),
            ("DGS7", "7 Yr", 7), ("DGS10", "10 Yr", 10), ("DGS20", "20 Yr", 20), ("DGS30", "30 Yr", 30)]


def fred_curves(start: str) -> list[dict]:
    ids = ",".join(i for i, _, _ in FRED_IDS)
    text = http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={ids}&cosd={start}").decode()
    reader = csv.DictReader(io.StringIO(text))
    rows = []
    for r in reader:
        date = r.get("observation_date") or r.get("DATE")
        pts = []
        for fid, label, yrs in FRED_IDS:
            v = r.get(fid)
            try:
                pts.append({"label": label, "years": round(yrs, 4), "yield": float(v)})
            except (TypeError, ValueError):
                pass
        if date and len(pts) >= 6:
            rows.append({"date": date, "points": pts})
    return rows


def build_yields() -> dict:
    today = datetime.now(timezone.utc)
    rows, source = [], "U.S. Department of the Treasury — Daily Par Yield Curve Rates"
    try:
        for yr in (today.year - 1, today.year):
            url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/"
                   f"daily-treasury-rates.csv/{yr}/all?type=daily_treasury_yield_curve"
                   f"&field_tdr_date_value={yr}&page&_format=csv")
            rows += parse_treasury_csv(http_get(url).decode("utf-8-sig"))
    except Exception as e:
        print(f"treasury failed: {e}; trying FRED")
        rows = []
    if len(rows) < 20:
        rows = fred_curves((today - timedelta(days=400)).strftime("%Y-%m-%d"))
        source = "Federal Reserve Bank of St. Louis (FRED) — Treasury constant maturity"
    rows.sort(key=lambda x: x["date"])
    if not rows:
        raise RuntimeError("no yield data")

    def nearest(days_back):
        target = (datetime.strptime(rows[-1]["date"], "%Y-%m-%d") - timedelta(days=days_back)).strftime("%Y-%m-%d")
        cands = [r for r in rows if r["date"] <= target]
        return cands[-1] if cands else None

    def y(row, yrs):
        for p in row["points"]:
            if abs(p["years"] - yrs) < 1e-3:
                return p["yield"]
        return None

    spreads = []
    for r in rows:
        a, b, c = y(r, 10), y(r, 2), y(r, 0.25)
        spreads.append([r["date"], round(a - b, 3) if a is not None and b is not None else None,
                        round(a - c, 3) if a is not None and c is not None else None])
    return {
        "generated": now_iso(),
        "source": source,
        "latest": rows[-1],
        "week_ago": nearest(7),
        "month_ago": nearest(30),
        "year_ago": nearest(365),
        "spreads": spreads[-260:],
        "ten_year": [[r["date"], y(r, 10)] for r in rows[-260:]],
    }


# -------------------------------------------------------------------- main
def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    watch = load_watchlist()
    only = [s.strip().upper() for s in os.environ.get("ONLY", "").split(",") if s.strip()]
    if only:
        watch = [s for s in watch if s in only] or only
    print(f"Watchlist: {len(watch)} symbols")

    index = {"generated": now_iso(), "watchlist": watch, "tickers": {}, "errors": []}
    ok = 0
    for i, sym in enumerate(watch, 1):
        print(f"[{i}/{len(watch)}] {sym}")
        rec = opts = None
        try:
            rec, opts = fetch_ticker(sym)
            ok += 1
        except Exception as e:
            print(f"  FAILED: {e}")
            traceback.print_exc(limit=1)
            index["errors"].append({"symbol": sym, "error": str(e)[:200]})
        if rec is None:
            rec = previous(f"tickers/{sym}.json")
            if rec:
                rec["stale"] = True
        if opts is None:
            opts = previous(f"options/{sym}.json")
            if opts:
                opts["stale"] = True
        if rec:
            write_json(OUT / "tickers" / f"{sym}.json", rec)
            q, s = rec.get("quote", {}), rec.get("signals", {})
            index["tickers"][sym] = {
                "name": rec.get("name"), "price": q.get("price"), "change_pct": q.get("change_pct"),
                "market_cap": q.get("market_cap"), "verdict": s.get("verdict"), "score": s.get("score"),
                "pe": (rec.get("valuation") or {}).get("trailing_pe"),
                "rating": (rec.get("analyst") or {}).get("recommendation_key"),
                "upside": (rec.get("analyst") or {}).get("upside_pct"),
                "has_options": bool(opts), "stale": rec.get("stale", False),
                "type": q.get("quote_type"),
            }
        if opts:
            write_json(OUT / "options" / f"{sym}.json", opts)
        time.sleep(0.4)

    try:
        write_json(OUT / "yields.json", build_yields())
        print("yields: ok")
    except Exception as e:
        print(f"yields FAILED: {e}")
        prev = previous("yields.json")
        if prev:
            prev["stale"] = True
            write_json(OUT / "yields.json", prev)

    write_json(OUT / "index.json", index)
    print(f"Done: {ok}/{len(watch)} fresh, {len(index['tickers'])} published")
    # Fail the job only if nothing at all could be published.
    return 0 if index["tickers"] else 1


if __name__ == "__main__":
    sys.exit(main())
