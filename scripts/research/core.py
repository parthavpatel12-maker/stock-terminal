"""
Deterministic research core: trading calendar, event timing, trade simulation, statistics.

Every function here is pure (no network, no randomness except where a seed is passed) so it can be
unit-tested with hand-calculated examples (see tests/test_core.py).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, asdict
from datetime import datetime, time

import numpy as np
import pandas as pd

NY = "America/New_York"
OPEN_T, CLOSE_T = time(9, 30), time(16, 0)


# ================================================================ calendar
class Calendar:
    """NYSE regular sessions, taken from a reference instrument's daily history (e.g. SPY).
    Holidays and unscheduled closures are respected automatically because they have no bar."""

    def __init__(self, sessions):
        idx = pd.DatetimeIndex(pd.to_datetime(sessions)).tz_localize(None).normalize().unique().sort_values()
        self.days = idx
        self.pos = {d: i for i, d in enumerate(idx)}

    def index_on_or_after(self, day) -> int | None:
        day = pd.Timestamp(day).tz_localize(None).normalize() if pd.Timestamp(day).tzinfo else pd.Timestamp(day).normalize()
        i = self.days.searchsorted(day, side="left")
        return int(i) if i < len(self.days) else None

    def is_session(self, day) -> bool:
        return pd.Timestamp(day).normalize() in self.pos

    def shift(self, i: int, n: int) -> int | None:
        j = i + n
        return j if 0 <= j < len(self.days) else None


def to_ny(ts) -> pd.Timestamp:
    t = pd.Timestamp(ts)
    return t.tz_localize(NY) if t.tzinfo is None else t.tz_convert(NY)


def time_known(ts) -> bool:
    t = to_ny(ts)
    return not (t.hour == 0 and t.minute == 0 and t.second == 0)


def confirmation_session(ts, cal: Calendar) -> int | None:
    """Index (in cal.days) of the first FULL regular session after publication.

    - before 09:30 on a trading day           -> that day
    - at/after 09:30 on a trading day (incl. intraday and after close) -> next trading day
    - on a non-trading day                     -> next trading day
    """
    t = to_ny(ts)
    day = pd.Timestamp(t.date())
    i = cal.index_on_or_after(day)
    if i is None:
        return None
    if cal.days[i] == day:  # published on a trading day
        if t.time() < OPEN_T:
            return i
        return cal.shift(i, 1)
    return i  # weekend / holiday -> next session


# ================================================================ trades
@dataclass
class Trade:
    filled: bool
    entry_day: str | None = None
    exit_day: str | None = None
    entry_px: float | None = None       # raw open (split-adjusted)
    exit_px: float | None = None        # raw close (split-adjusted)
    entry_fill: float | None = None     # incl. cost
    exit_fill: float | None = None      # incl. cost
    dividends: float = 0.0
    net_return: float | None = None
    gross_return: float | None = None
    win: bool | None = None
    sessions_held: int = 0
    flags: tuple = ()

    def as_dict(self):
        d = asdict(self)
        d["flags"] = list(self.flags)
        return d


def simulate_long(px: pd.DataFrame, divs: pd.Series | None, entry_i: int, hold: int, cal: Calendar,
                  cost_bps: float) -> Trade:
    """Long trade: buy at the open of session `entry_i`, sell at the close of session entry_i + hold - 1.

    px: DataFrame indexed by naive session dates with 'Open' and 'Close' (split-adjusted, not dividend-adjusted).
    divs: cash dividends per share indexed by ex-date (same split basis).
    """
    c = cost_bps / 1e4
    entry_day = cal.days[entry_i]
    flags = []
    if entry_day not in px.index or not np.isfinite(px.at[entry_day, "Open"]) or px.at[entry_day, "Open"] <= 0:
        return Trade(filled=False, entry_day=str(entry_day.date()), flags=("no_open_on_entry_session",))
    exit_i = cal.shift(entry_i, hold - 1)
    target_exit = cal.days[exit_i] if exit_i is not None else None
    window = px.loc[entry_day:target_exit] if target_exit is not None else px.loc[entry_day:]
    window = window[np.isfinite(window["Close"]) & (window["Close"] > 0)]
    if target_exit is None or target_exit not in window.index:
        flags.append("early_exit_data_ended" if target_exit is None or (len(window) and window.index[-1] < target_exit) else "missing_exit_close")
    if window.empty:
        return Trade(filled=False, entry_day=str(entry_day.date()), flags=tuple(flags + ["no_close_after_entry"]))
    exit_day = window.index[-1]
    entry_px = float(px.at[entry_day, "Open"])
    exit_px = float(window.at[exit_day, "Close"])
    dsum = 0.0
    if divs is not None and len(divs):
        d = divs[(divs.index > entry_day) & (divs.index <= exit_day)]
        dsum = float(d.sum())
    entry_fill = entry_px * (1 + c)
    exit_fill = exit_px * (1 - c)
    net = (exit_fill + dsum - entry_fill) / entry_fill
    gross = (exit_px + dsum - entry_px) / entry_px
    return Trade(True, str(entry_day.date()), str(exit_day.date()), entry_px, exit_px, entry_fill, exit_fill, dsum,
                 net, gross, net > 0, int(cal.pos[exit_day] - entry_i + 1) if exit_day in cal.pos else len(window), tuple(flags))


def window_return(px: pd.DataFrame, divs: pd.Series | None, start_day, end_day) -> float | None:
    """Open(start) -> Close(end) total return with the same dividend rule as trades, no costs (benchmark)."""
    if start_day not in px.index or end_day not in px.index:
        return None
    o, cl = px.at[start_day, "Open"], px.at[end_day, "Close"]
    if not (np.isfinite(o) and np.isfinite(cl) and o > 0):
        return None
    dsum = 0.0
    if divs is not None and len(divs):
        dsum = float(divs[(divs.index > start_day) & (divs.index <= end_day)].sum())
    return (cl + dsum - o) / o


def cc_return(px: pd.DataFrame, day, cal: Calendar) -> float | None:
    """Previous-close-to-close return on `day` (split-adjusted closes)."""
    i = cal.pos.get(day)
    if i is None or i == 0:
        return None
    prev = cal.days[i - 1]
    if day not in px.index or prev not in px.index:
        return None
    a, b = px.at[prev, "Close"], px.at[day, "Close"]
    return float(b / a - 1) if np.isfinite(a) and np.isfinite(b) and a > 0 else None


# ================================================================ statistics
def outcome_stats(r) -> dict:
    """Win rate, magnitude decomposition and tail for a vector of net returns."""
    r = np.asarray([x for x in r if x is not None and np.isfinite(x)], float)
    n = len(r)
    if n == 0:
        return {"n": 0}
    w, l = r[r > 0], r[r <= 0]
    pw = len(w) / n
    mw = float(w.mean()) if len(w) else 0.0
    ml = float(-l.mean()) if len(l) else 0.0
    k = max(1, int(math.ceil(0.05 * n)))
    cvar5 = float(np.sort(r)[:k].mean())
    return {"n": n, "wins": int(len(w)), "win_rate": pw, "mean": float(r.mean()), "median": float(np.median(r)),
            "avg_win": mw, "avg_loss": ml, "expected_from_parts": pw * mw - (1 - pw) * ml,
            "p10": float(np.quantile(r, 0.10)), "p90": float(np.quantile(r, 0.90)), "worst": float(r.min()),
            "best": float(r.max()), "cvar5": cvar5, "std": float(r.std(ddof=1)) if n > 1 else 0.0}


def wilson(k: int, n: int, z: float = 1.96):
    if n == 0:
        return (None, None)
    p = k / n
    den = 1 + z * z / n
    c = (p + z * z / (2 * n)) / den
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den
    return (c - h, c + h)


def block_bootstrap(values, weeks, stat=np.mean, block_weeks: int = 4, reps: int = 2000, seed: int = 7):
    """Moving-block bootstrap over calendar weeks: all observations in a week stay together and
    consecutive weeks are resampled as blocks, preserving clustering of signals in the same market move.
    Returns (lower 2.5%, upper 97.5%, bootstrap distribution)."""
    v = np.asarray(values, float)
    wk = np.asarray(weeks)
    uw = np.array(sorted(set(wk.tolist())))
    if len(uw) == 0:
        return (None, None, np.array([]))
    groups = {w: v[wk == w] for w in uw}
    nb = max(1, int(math.ceil(len(uw) / block_weeks)))
    starts_max = max(1, len(uw) - block_weeks + 1)
    rng = np.random.default_rng(seed)
    out = np.empty(reps)
    for b in range(reps):
        st = rng.integers(0, starts_max, nb)
        parts = [groups[uw[s + j]] for s in st for j in range(block_weeks) if s + j < len(uw)]
        sample = np.concatenate(parts) if parts else v
        out[b] = stat(sample)
    return (float(np.quantile(out, 0.025)), float(np.quantile(out, 0.975)), out)


def beta_binomial_prior(wins, ns):
    """Method-of-moments Beta(a, b) prior from group win counts (training data only)."""
    wins, ns = np.asarray(wins, float), np.asarray(ns, float)
    ok = ns > 0
    wins, ns = wins[ok], ns[ok]
    if len(ns) < 2:
        p = wins.sum() / max(ns.sum(), 1)
        return p * 20, (1 - p) * 20
    p = wins / ns
    m = float(np.average(p, weights=ns))
    # between-group variance net of binomial noise
    v = float(np.average((p - m) ** 2, weights=ns)) - m * (1 - m) * float(np.mean(1 / ns))
    v = max(v, 1e-5)
    k = m * (1 - m) / v - 1  # a + b
    k = float(min(max(k, 2.0), 5000.0))
    return m * k, (1 - m) * k


def shrink(wins, n, a, b):
    return (wins + a) / (n + a + b)


def brier(p, y):
    p, y = np.asarray(p, float), np.asarray(y, float)
    return float(np.mean((p - y) ** 2))


def log_loss(p, y, eps=1e-6):
    p = np.clip(np.asarray(p, float), eps, 1 - eps)
    y = np.asarray(y, float)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def reliability(p, y, edges=(0, .3, .4, .45, .5, .55, .6, .65, .7, .8, .9, .95, 1.0001)):
    p, y = np.asarray(p, float), np.asarray(y, float)
    rows = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p >= lo) & (p < hi)
        n = int(m.sum())
        k = int(y[m].sum()) if n else 0
        ci = wilson(k, n)
        rows.append({"lo": lo, "hi": min(hi, 1.0), "n": n, "wins": k, "forecast": float(p[m].mean()) if n else None,
                     "realized": k / n if n else None, "ci": ci})
    return rows


def holm(pvals: dict) -> dict:
    """Holm-Bonferroni adjusted p-values (step-down, family-wise error control)."""
    items = sorted(pvals.items(), key=lambda kv: kv[1])
    m = len(items)
    adj, running = {}, 0.0
    for i, (k, p) in enumerate(items):
        running = max(running, min(1.0, (m - i) * p))
        adj[k] = running
    return adj


def max_drawdown(equity) -> float:
    e = np.asarray(equity, float)
    if len(e) == 0:
        return 0.0
    peak = np.maximum.accumulate(e)
    return float(((e / peak) - 1).min())
