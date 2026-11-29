"""Shared helpers: JSON IO, HTTP, technical indicators, signal scoring."""
from __future__ import annotations

import json
import math
import os
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("DATA_DIR", ROOT / "data"))
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
# SEC asks automated clients to identify themselves.
SEC_UA = "PT-Terminal github.com/parthavpatel12-maker/stock-terminal parthavpatel12-maker@users.noreply.github.com"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def age_hours(iso: str | None) -> float:
    if not iso:
        return 1e9
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(iso)).total_seconds() / 3600
    except Exception:
        return 1e9


def clean(v, nd: int = 6):
    """JSON-safe: NaN/inf -> None, numpy -> python, timestamps -> iso."""
    if v is None:
        return None
    try:
        import numpy as np

        if isinstance(v, np.generic):
            v = v.item()
        elif isinstance(v, np.ndarray):
            v = v.tolist()
    except Exception:
        pass
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        if math.isnan(v) or math.isinf(v):
            return None
        return round(v, nd)
    if isinstance(v, (int, str)):
        return v
    if isinstance(v, dict):
        return {str(k): clean(x, nd) for k, x in v.items()}
    if isinstance(v, (list, tuple, set)):
        return [clean(x, nd) for x in v]
    if hasattr(v, "isoformat"):
        try:
            import pandas as pd

            if v is pd.NaT:
                return None
        except Exception:
            pass
        s = v.isoformat()
        return s[:10] if s.endswith("T00:00:00") or len(s) == 10 else s
    try:
        import pandas as pd

        if pd.isna(v):
            return None
    except Exception:
        pass
    return str(v)


def num(d, key):
    v = d.get(key) if isinstance(d, dict) else None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)) and not (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return float(v)
    return None


def read_json(path: Path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path: Path, obj, nd: int = 6) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(clean(obj, nd), separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def http_get(url: str, timeout: int = 30, headers: dict | None = None, retries: int = 2) -> bytes:
    h = {"User-Agent": UA, "Accept": "*/*"}
    if headers:
        h.update(headers)
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=h)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: PERF203
            last = e
            code = getattr(e, "code", None)
            if code in (400, 401, 403, 404):
                break
            time.sleep(1.5 * (i + 1))
    raise last


class RateLimiter:
    """Simple thread-safe limiter: at most `rate` calls per second."""

    def __init__(self, rate: float):
        self.min_gap = 1.0 / rate
        self.lock = threading.Lock()
        self.last = 0.0

    def wait(self):
        with self.lock:
            gap = time.monotonic() - self.last
            if gap < self.min_gap:
                time.sleep(self.min_gap - gap)
            self.last = time.monotonic()


def df_table(df, index_name="", keep=None, limit=None, rename=None):
    """DataFrame -> {"cols":[...], "rows":[[idx, v1, ...], ...]} (generic, robust to API changes)."""
    if df is None or getattr(df, "empty", True):
        return None
    d = df.copy()
    if keep:
        cols = [c for c in keep if c in d.columns]
        if not cols:
            return None
        d = d[cols]
    if limit:
        d = d.head(limit)
    cols = [str(rename.get(c, c)) if rename else str(c) for c in d.columns]
    rows = []
    for idx, r in d.iterrows():
        rows.append([clean(idx)] + [clean(x) for x in r.tolist()])
    return {"index": index_name, "cols": cols, "rows": rows}


# ------------------------------------------------------------- technicals
def technicals(close, adj=None) -> dict:
    """Moving averages, RSI(14), MACD(12,26,9), 52w range and momentum."""
    import pandas as pd

    close = close.dropna()
    adj = adj.dropna() if adj is not None else close
    if len(close) < 30:
        return {}
    last = float(close.iloc[-1])
    sma20 = close.rolling(20).mean().iloc[-1]
    sma50 = close.rolling(50).mean().iloc[-1] if len(close) >= 50 else None
    sma200 = close.rolling(200).mean().iloc[-1] if len(close) >= 200 else None

    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    ag = gain.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    al = loss.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()
    rs = ag / al.replace(0, float("nan"))
    rsi = (100 - 100 / (1 + rs)).iloc[-1]
    if pd.isna(rsi):
        rsi = 100.0 if al.iloc[-1] == 0 else None

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    sig = macd.ewm(span=9, adjust=False).mean()
    yr = close.iloc[-252:]

    def ret(n):
        return (float(adj.iloc[-1]) / float(adj.iloc[-n - 1]) - 1) * 100 if len(adj) > n else None

    ytd = None
    try:
        this_year = adj.index[-1].year
        prev = adj[adj.index.year < this_year]
        if len(prev):
            ytd = (float(adj.iloc[-1]) / float(prev.iloc[-1]) - 1) * 100
    except Exception:
        pass
    rets = adj.pct_change().dropna().iloc[-252:]
    vol = float(rets.std() * math.sqrt(252) * 100) if len(rets) > 20 else None
    return {
        "price": last,
        "sma20": float(sma20),
        "sma50": float(sma50) if sma50 is not None else None,
        "sma200": float(sma200) if sma200 is not None else None,
        "rsi14": float(rsi) if rsi is not None else None,
        "macd": float(macd.iloc[-1]),
        "macd_signal": float(sig.iloc[-1]),
        "macd_hist": float(macd.iloc[-1] - sig.iloc[-1]),
        "high52": float(yr.max()),
        "low52": float(yr.min()),
        "ret_1w": ret(5),
        "ret_1m": ret(21),
        "ret_3m": ret(63),
        "ret_6m": ret(126),
        "ret_1y": ret(251),
        "ytd": ytd,
        "vol_1y": vol,
        "last_date": close.index[-1].strftime("%Y-%m-%d"),
    }


def build_signals(t: dict, val: dict, an: dict, est: dict | None = None) -> dict:
    """Transparent rule-based score: each rule is +1 (bull), -1 (bear) or 0."""
    items = []

    def add(name, sig, value, detail, group):
        items.append({"name": name, "signal": sig, "value": value, "detail": detail, "group": group})

    p, s50, s200 = t.get("price"), t.get("sma50"), t.get("sma200")
    if p and s50:
        add("Price vs 50-day MA", "bull" if p > s50 else "bear", f"{(p / s50 - 1) * 100:+.1f}%",
            f"{'Above' if p > s50 else 'Below'} the 50-day average ({s50:,.2f})", "Trend")
    if p and s200:
        add("Price vs 200-day MA", "bull" if p > s200 else "bear", f"{(p / s200 - 1) * 100:+.1f}%",
            f"{'Above' if p > s200 else 'Below'} the 200-day average ({s200:,.2f})", "Trend")
    if s50 and s200:
        gc = s50 > s200
        add("50/200-day cross", "bull" if gc else "bear", "Golden cross" if gc else "Death cross",
            "50-day MA is " + ("above" if gc else "below") + " the 200-day MA", "Trend")
    r = t.get("rsi14")
    if r is not None:
        if r >= 70:
            add("RSI (14)", "bear", f"{r:.1f}", "Overbought (≥70): pullback risk", "Momentum")
        elif r <= 30:
            add("RSI (14)", "bull", f"{r:.1f}", "Oversold (≤30): rebound potential", "Momentum")
        else:
            add("RSI (14)", "neutral", f"{r:.1f}", "Neutral zone (30–70)", "Momentum")
    if t.get("macd") is not None and t.get("macd_signal") is not None:
        up = t["macd"] > t["macd_signal"]
        add("MACD (12,26,9)", "bull" if up else "bear", f"{t['macd_hist']:+.2f}",
            "MACD is " + ("above" if up else "below") + " its signal line", "Momentum")
    m3 = t.get("ret_3m")
    if m3 is not None:
        add("3-month momentum", "bull" if m3 > 5 else "bear" if m3 < -5 else "neutral", f"{m3:+.1f}%",
            "Total return over ~63 trading days (±5% threshold)", "Momentum")
    hi, lo = t.get("high52"), t.get("low52")
    if p and hi and lo and hi > lo:
        pos = (p - lo) / (hi - lo) * 100
        add("52-week range", "bull" if p >= hi * 0.9 else "bear" if p <= lo * 1.1 else "neutral",
            f"{pos:.0f}% of range", f"Low {lo:,.2f}, high {hi:,.2f} (within 10% of an extreme counts)", "Momentum")
    an = an or {}
    rm = an.get("mean")
    if rm:
        add("Analyst consensus", "bull" if rm <= 2.0 else "bear" if rm >= 3.0 else "neutral", f"{rm:.2f} / 5",
            f"{(an.get('key') or '').replace('_', ' ').title()} · {an.get('n') or '?'} analysts (1 = Strong Buy, 5 = Sell)",
            "Street")
    up = an.get("upside")
    if up is not None and (an.get("targets") or {}).get("mean"):
        add("Upside to mean target", "bull" if up > 10 else "bear" if up < 0 else "neutral", f"{up:+.1f}%",
            f"Mean 12-month target {an['targets']['mean']:,.2f} (>10% bullish, <0% bearish)", "Street")
    est = est or {}
    rev = est.get("revisions")
    if rev and (rev.get("up") or rev.get("down")) is not None:
        u, d = rev.get("up") or 0, rev.get("down") or 0
        if u + d > 0:
            add("EPS revisions (30d)", "bull" if u > d else "bear" if d > u else "neutral", f"{u}↑ {d}↓",
                "Analysts raising vs cutting this year's EPS estimate in the last 30 days", "Street")
    beats = est.get("beats")
    if beats and beats.get("n"):
        b, n = beats["b"], beats["n"]
        add("Earnings surprises", "bull" if b >= n - 1 and n >= 3 else "bear" if b <= n / 2 - 0.5 else "neutral",
            f"{b}/{n} beats", "EPS beat the consensus estimate in recent quarters", "Fundamental")
    val = val or {}
    tpe, fpe = val.get("trailing_pe"), val.get("forward_pe")
    if tpe and fpe and tpe > 0 and fpe > 0:
        add("Forward vs trailing P/E", "bull" if fpe < tpe else "bear", f"{fpe:.1f} vs {tpe:.1f}",
            "Earnings expected to " + ("grow" if fpe < tpe else "shrink") + " over the next 12 months", "Fundamental")

    bulls = sum(1 for i in items if i["signal"] == "bull")
    bears = sum(1 for i in items if i["signal"] == "bear")
    score = bulls - bears
    verdict = ("STRONG BULLISH" if score >= 6 else "BULLISH" if score >= 2 else
               "STRONG BEARISH" if score <= -6 else "BEARISH" if score <= -2 else "NEUTRAL")
    return {"verdict": verdict, "score": score, "bulls": bulls, "bears": bears, "count": len(items), "items": items}
