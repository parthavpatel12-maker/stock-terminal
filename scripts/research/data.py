"""
Research data layer (network). Everything fetched is cached under data/research/raw so the analysis is reproducible
from the cache alone (python -m research.run --offline).

Sources
  - S&P 500 membership: current list + dated change log (Wikipedia "List of S&P 500 companies")
  - Daily prices, dividends, splits: Yahoo Finance via yfinance (auto_adjust=False -> split-adjusted OHLC, cash dividends)
  - Earnings calendar (timestamp, consensus EPS, reported EPS): Yahoo Finance via yfinance get_earnings_dates
"""
from __future__ import annotations

import io
import json
import re
import os
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
RAW = Path(os.environ.get("RESEARCH_RAW", ROOT / "data" / "research" / "raw"))
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
SECTOR_ETFS = ["XLK", "XLF", "XLV", "XLE", "XLY", "XLP", "XLI", "XLB", "XLU", "XLRE", "XLC", "SPY"]
START = "2014-06-01"


def log(*a):
    print(f"[{datetime.now(timezone.utc):%H:%M:%S}]", *a, flush=True)


def _get(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


# ------------------------------------------------------------- membership
def membership(refresh=False) -> dict:
    """Returns {"current": {ticker: {name, sector, industry}}, "intervals": {ticker: [[start, end|None], ...]},
    "changes": n, "earliest_change": date}. Reconstructed backward from today's list using dated changes."""
    path = RAW / "sp500_membership.json"
    if path.exists() and not refresh:
        return json.loads(path.read_text())
    html = _get("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies").decode("utf-8", "ignore")
    tables = pd.read_html(io.StringIO(html))
    cur_t = next(t for t in tables if "Symbol" in [str(c) for c in t.columns])
    current = {}
    for _, r in cur_t.iterrows():
        s = str(r["Symbol"]).strip().replace(".", "-")
        current[s] = {"name": r.get("Security"), "sector": r.get("GICS Sector"), "industry": r.get("GICS Sub-Industry")}
    # the dated change log lives in its own article since 2026
    hist_html = _get("https://en.wikipedia.org/wiki/Historical_components_of_the_S%26P_500").decode("utf-8", "ignore")
    cand = pd.read_html(io.StringIO(hist_html)) + tables

    def flat(t):
        t = t.copy()
        if isinstance(t.columns, pd.MultiIndex):
            t.columns = [" ".join(str(x) for x in c if "Unnamed" not in str(x)).strip() for c in t.columns]
        else:
            t.columns = [str(c) for c in t.columns]
        return t
    ch_t = None
    for t in cand:
        t = flat(t)
        cols = t.columns
        if any(c.startswith("Added") for c in cols) and any(c.startswith("Removed") for c in cols) and any("date" in c.lower() for c in cols):
            ch_t = t
            break
    if ch_t is None:
        raise RuntimeError("S&P 500 change log table not found")
    dcol = next(c for c in ch_t.columns if "date" in c.lower())
    acol = next(c for c in ch_t.columns if c.startswith("Added") and ("Ticker" in c or "Symbol" in c))
    rcol = next(c for c in ch_t.columns if c.startswith("Removed") and ("Ticker" in c or "Symbol" in c))
    rname = next((c for c in ch_t.columns if c.startswith("Removed") and "Security" in c), None)
    changes = []
    for _, r in ch_t.iterrows():
        d = pd.to_datetime(str(r[dcol]), errors="coerce")
        if pd.isna(d):
            continue
        add = re.sub(r"\[.*?\]", "", r[acol]).strip().replace(".", "-") or None if isinstance(r[acol], str) else None
        rem = re.sub(r"\[.*?\]", "", r[rcol]).strip().replace(".", "-") or None if isinstance(r[rcol], str) else None
        changes.append((d.strftime("%Y-%m-%d"), add, rem, r.get(rname) if rname else None))
    changes.sort(key=lambda x: x[0], reverse=True)
    # walk backward: members today; a change on date d (added A, removed R) means before d: A not member, R member
    intervals: dict[str, list] = {s: [[None, None]] for s in current}   # [start, end) ; None = open
    names = {s: v["name"] for s, v in current.items()}
    for d, add, rem, rnm in changes:
        if add and add in intervals and intervals[add] and intervals[add][-1][0] is None:
            intervals[add][-1][0] = d
        if rem:
            intervals.setdefault(rem, []).append([None, d])
            if rnm and rem not in names:
                names[rem] = rnm
    out = {"generated": datetime.now(timezone.utc).isoformat(), "current": current, "intervals": intervals,
           "names": names, "changes": len(changes), "earliest_change": changes[-1][0] if changes else None}
    RAW.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out))
    return out


def is_member(intervals: list, day: str) -> bool:
    for s, e in intervals:
        if (s is None or day >= s) and (e is None or day < e):
            return True
    return False


# ------------------------------------------------------------- prices
def prices(tickers: list[str], refresh_days: float = 1.0) -> dict[str, pd.DataFrame]:
    """Daily split-adjusted OHLCV + Dividends per ticker, cached as one pickle per ticker."""
    import yfinance as yf

    pdir = RAW / "px"
    pdir.mkdir(parents=True, exist_ok=True)
    need = []
    for t in tickers:
        f = pdir / f"{t}.pkl"
        if not f.exists() or (time.time() - f.stat().st_mtime) / 86400 > refresh_days:
            need.append(t)
    log(f"prices: {len(tickers)} tickers, {len(need)} to download")
    for i in range(0, len(need), 80):
        chunk = need[i:i + 80]
        try:
            df = yf.download(chunk, start=START, interval="1d", auto_adjust=False, actions=True, group_by="ticker",
                             threads=True, progress=False, timeout=60)
        except Exception as e:
            log(f"prices: chunk {i} failed: {e}")
            continue
        for t in chunk:
            try:
                sub = df[t] if isinstance(df.columns, pd.MultiIndex) else df
                sub = sub.dropna(subset=["Close"])
                if len(sub) < 30:
                    continue
                sub.index = pd.DatetimeIndex(sub.index).tz_localize(None).normalize()
                keep = [c for c in ["Open", "High", "Low", "Close", "Volume", "Dividends", "Stock Splits"] if c in sub]
                sub[keep].to_pickle(pdir / f"{t}.pkl")
            except Exception:
                pass
        time.sleep(1.0)
    out = {}
    for t in tickers:
        f = pdir / f"{t}.pkl"
        if f.exists():
            out[t] = pd.read_pickle(f)
    return out


# ------------------------------------------------------------- earnings
def earnings(tickers: list[str], budget_s: float = 1500, refresh_days: float = 20) -> dict[str, pd.DataFrame]:
    """Earnings calendar per ticker (timestamp, EPS Estimate, Reported EPS). Time-budgeted, incremental."""
    import yfinance as yf

    edir = RAW / "earn"
    edir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    todo = sorted(tickers, key=lambda t: (edir / f"{t}.pkl").stat().st_mtime if (edir / f"{t}.pkl").exists() else 0)
    todo = [t for t in todo if not (edir / f"{t}.pkl").exists() or (time.time() - (edir / f"{t}.pkl").stat().st_mtime) / 86400 > refresh_days]
    got = fails = 0
    for t in todo:
        if time.time() - t0 > budget_s:
            break
        try:
            df = yf.Ticker(t).get_earnings_dates(limit=60)
            if df is not None and not df.empty:
                df.to_pickle(edir / f"{t}.pkl")
                got += 1
            else:
                pd.DataFrame().to_pickle(edir / f"{t}.pkl")
        except Exception as e:
            fails += 1
            msg = str(e).lower()
            if "too many" in msg or "rate" in msg:
                log(f"earnings: rate limited after {got}; pausing 60s")
                time.sleep(60)
            if fails > 25 and got == 0:
                break
        time.sleep(0.6)
    log(f"earnings: fetched {got}, failed {fails}, {len(todo) - got} still due")
    out = {}
    for t in tickers:
        f = edir / f"{t}.pkl"
        if f.exists():
            try:
                df = pd.read_pickle(f)
                if not df.empty:
                    out[t] = df
            except Exception:
                pass
    return out
