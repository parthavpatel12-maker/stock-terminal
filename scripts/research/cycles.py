"""
Calendar-effect and cycle experiments (config/strategies/cycles_v1.json), predeclared, with a development/test split.
python -m research.cycles [--offline]   ->  $RESEARCH_OUT_CYCLES (default data/strat/cycles_v1)/summary.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from .core import holm

ROOT = Path(__file__).resolve().parents[2]
CFG = ROOT / "config" / "strategies" / "cycles_v1.json"
RAW = Path(os.environ.get("RESEARCH_RAW", ROOT / "data" / "research" / "raw"))
OUT = Path(os.environ.get("RESEARCH_OUT_CYCLES", ROOT / "data" / "strat" / "cycles_v1"))
BLOCK, REPS, SEED = 20, 2000, 11


def load_index(offline=False) -> pd.Series:
    path = RAW / "gspc.pkl"
    if offline or (path.exists() and (datetime.now().timestamp() - path.stat().st_mtime) < 6 * 86400):
        return pd.read_pickle(path)
    import yfinance as yf
    df = yf.download("^GSPC", start="1949-12-01", auto_adjust=False, progress=False, threads=False)
    c = df["Close"]
    c = (c.iloc[:, 0] if isinstance(c, pd.DataFrame) else c).dropna().astype(float)
    c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
    RAW.mkdir(parents=True, exist_ok=True)
    c.to_pickle(path)
    return c


# ------------------------------------------------------------------ calendar flags
def flags(idx: pd.DatetimeIndex) -> pd.DataFrame:
    d = pd.DataFrame(index=idx)
    ym = idx.year * 12 + idx.month
    s = pd.Series(ym, index=idx)
    last_of_month = (s != s.shift(-1)).to_numpy(copy=True)
    last_of_month[-1] = False                      # the series' final day is not known to be a month-end
    first_rank = s.groupby(s).cumcount().values    # 0,1,2,... within month
    if idx[0].day > 7:                             # partial first month: its opening days are not "first of month"
        first_rank = np.where(s.values == s.values[0], 99, first_rank)
    d["TOM"] = last_of_month | (first_rank < 3)
    d["MONDAY"] = idx.day_of_week == 0
    nxt = pd.Series(idx, index=idx).shift(-1)
    gap = (nxt - pd.Series(idx, index=idx)).dt.days
    wd_gap = np.array([np.busday_count(a.date(), b.date()) if pd.notna(b) else 1 for a, b in zip(idx, nxt)])
    d["PREHOLIDAY"] = (wd_gap >= 2) & gap.notna().values
    d["JANUARY"] = idx.month == 1
    dec = pd.Series(idx.month == 12, index=idx)
    rank_from_end = s.groupby(s).cumcount(ascending=False).values
    if idx[-1].day < 24:                           # partial last month: cannot rank from its end
        rank_from_end = np.where(s.values == s.values[-1], 99, rank_from_end)
    d["DEC_HALF2"] = dec.values & (rank_from_end < 10)
    return d


def block_resample_idx(n, rng, block=BLOCK):
    nb = int(np.ceil(n / block))
    st = rng.integers(0, max(1, n - block + 1), nb)
    return np.concatenate([np.arange(s, min(s + block, n)) for s in st])[:n]


def diff_test(r: np.ndarray, f: np.ndarray, reps=REPS, seed=SEED) -> dict:
    """mean(r | f) - mean(r | ~f), moving-block bootstrap CI and two-sided p (centered bootstrap)."""
    if f.sum() < 20 or (~f).sum() < 20:  # too few days in a group: no test, never "significant"
        return {"insufficient": True, "effect_daily": 0.0, "effect_bp": None, "ci": [None, None], "p_two_sided": 1.0,
                "p_one_sided_same_sign": 1.0, "n_in": int(f.sum()), "n_out": int((~f).sum())}
    est = r[f].mean() - r[~f].mean()
    rng = np.random.default_rng(seed)
    bs = np.empty(reps)
    for b in range(reps):
        ix = block_resample_idx(len(r), rng)
        rr, ff = r[ix], f[ix]
        bs[b] = rr[ff].mean() - rr[~ff].mean() if ff.any() and (~ff).any() else 0.0
    cen = bs - bs.mean()
    p2 = float((np.abs(cen) >= abs(est)).mean())
    p1 = float((cen >= est).mean()) if est > 0 else float((cen <= est).mean())
    return {"effect_daily": float(est), "effect_bp": float(est * 1e4), "ci": [float(np.quantile(bs, .025)), float(np.quantile(bs, .975))],
            "p_two_sided": max(p2, 1 / reps), "p_one_sided_same_sign": max(p1, 1 / reps), "n_in": int(f.sum()), "n_out": int((~f).sum()),
            "mean_in": float(r[f].mean()), "mean_out": float(r[~f].mean()), "hit_in": float((r[f] > 0).mean()), "hit_out": float((r[~f] > 0).mean())}


def halloween(c: pd.Series, lo, hi, reps=REPS, seed=SEED) -> dict:
    """Per-year difference: Nov(y-1)..Apr(y) return minus May(y)..Oct(y) return. Bootstrap over years."""
    m = c.resample("ME").last()
    rows = []
    for y in range(m.index.year.min() + 1, m.index.year.max() + 1):
        try:
            w = m.loc[f"{y-1}-10"].iloc[0], m.loc[f"{y}-04"].iloc[0], m.loc[f"{y}-10"].iloc[0]
        except (KeyError, IndexError):
            continue
        if not (lo <= f"{y}-10-31" <= hi):
            continue
        rows.append((y, w[1] / w[0] - 1, w[2] / w[1] - 1))
    if len(rows) < 5:
        return {"n_years": len(rows)}
    d = np.array([a - b for _, a, b in rows])
    rng = np.random.default_rng(seed)
    bs = np.array([d[rng.integers(0, len(d), len(d))].mean() for _ in range(reps)])
    cen = bs - bs.mean()
    est = d.mean()
    return {"effect_6m": float(est), "ci": [float(np.quantile(bs, .025)), float(np.quantile(bs, .975))], "n_years": len(rows),
            "p_two_sided": max(float((np.abs(cen) >= abs(est)).mean()), 1 / reps),
            "p_one_sided_same_sign": max(float((cen >= est).mean()) if est > 0 else float((cen <= est).mean()), 1 / reps),
            "winter_mean": float(np.mean([a for _, a, _ in rows])), "summer_mean": float(np.mean([b for _, _, b in rows])),
            "winter_beat_summer_years": int((d > 0).sum()), "by_year": [[y, round(a, 4), round(b, 4)] for y, a, b in rows]}


def periodogram(r: np.ndarray):
    x = r - r.mean()
    n = len(x)
    p = np.abs(np.fft.rfft(x)) ** 2 / n
    f = np.fft.rfftfreq(n)
    with np.errstate(divide="ignore"):
        per = np.where(f > 0, 1 / f, np.inf)
    ok = (per >= 5) & (per <= 1000)
    return per[ok], p[ok] / p[1:].mean(), f[ok]


def spectral(r_dev: np.ndarray, r_test: np.ndarray, reps=300, seed=SEED) -> dict:
    per, pw, fr = periodogram(r_dev)
    k = int(np.argmax(pw))
    peak_per, peak_pw = float(per[k]), float(pw[k])
    rng = np.random.default_rng(seed)
    null = np.array([periodogram(r_dev[block_resample_idx(len(r_dev), rng)])[1].max() for _ in range(reps)])
    p = max(float((null >= peak_pw).mean()), 1 / reps)
    top = np.argsort(pw)[::-1][:8]
    # predictive check: fit sin/cos at the dev peak frequency on dev, forecast the test period's sign
    w = 2 * np.pi * fr[k]
    t_dev = np.arange(len(r_dev))
    X = np.column_stack([np.ones_like(t_dev, float), np.sin(w * t_dev), np.cos(w * t_dev)])
    beta, *_ = np.linalg.lstsq(X, r_dev, rcond=None)
    t_te = np.arange(len(r_dev), len(r_dev) + len(r_test))
    fc = beta[1] * np.sin(w * t_te) + beta[2] * np.cos(w * t_te)
    hit = float(((fc > 0) == (r_test > 0)).mean())
    base_hit = float(max((r_test > 0).mean(), 1 - (r_test > 0).mean()))
    corr = float(np.corrcoef(fc, r_test)[0, 1])
    long_only = float((r_test[fc > 0]).mean() - r_test.mean()) if (fc > 0).any() else None
    # the test period's own top peaks (does the cycle reappear?)
    per2, pw2, _ = periodogram(r_test)
    top2 = np.argsort(pw2)[::-1][:5]
    return {"dev_peak_period_days": peak_per, "dev_peak_power": peak_pw, "null_p": p, "null_q95": float(np.quantile(null, .95)),
            "dev_top_peaks": [[round(float(per[i]), 1), round(float(pw[i]), 2)] for i in top],
            "test_top_peaks": [[round(float(per2[i]), 1), round(float(pw2[i]), 2)] for i in top2],
            "test_forecast": {"sign_hit_rate": hit, "always_up_hit_rate": base_hit, "corr": corr, "excess_mean_when_forecast_up": long_only},
            "spectrum_dev": [[round(float(a), 1), round(float(b), 3)] for a, b in zip(per[::max(1, len(per) // 400)], pw[::max(1, len(per) // 400)])]}


def variance_ratio(r: np.ndarray, q: int) -> dict:
    """Lo-MacKinlay (1988) VR(q) with heteroskedasticity-robust z*."""
    r = r - r.mean()
    n = len(r)
    var1 = (r ** 2).sum() / (n - 1)
    rq = np.convolve(r, np.ones(q), "valid")
    m = q * (n - q + 1) * (1 - q / n)
    varq = (rq ** 2).sum() / m
    vr = varq / var1
    den = ((r ** 2).sum()) ** 2
    theta = 0.0
    for j in range(1, q):
        dj = (r[j:] ** 2 * r[:-j] ** 2).sum() / den * n
        theta += (2 * (q - j) / q) ** 2 * dj / n
    z = (vr - 1) / np.sqrt(theta) if theta > 0 else 0.0
    from scipy.stats import norm
    return {"q": q, "vr": float(vr), "z": float(z), "p_two_sided": float(2 * (1 - norm.cdf(abs(z))))}


def rule_backtest(r: pd.Series, inside: pd.Series, cost=5e-4) -> dict:
    pos = inside.astype(float)
    sw = pos.diff().abs().fillna(pos.iloc[0])
    strat = pos * r - sw * cost
    yrs = len(r) / 252
    def stats(x):
        eq = (1 + x).cumprod()
        cagr = eq.iloc[-1] ** (1 / yrs) - 1
        vol = x.std() * np.sqrt(252)
        dd = float((eq / eq.cummax() - 1).min())
        return {"cagr": float(cagr), "vol": float(vol), "sharpe0": float(cagr / vol) if vol else None, "max_dd": dd}
    return {"rule": stats(strat), "buy_hold": stats(r), "time_invested": float(pos.mean()), "switches_per_year": float(sw.sum() / yrs)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args()
    cfg = json.loads(CFG.read_text())
    c = load_index(a.offline)
    r = np.log(c).diff().dropna()
    F = flags(r.index)
    d0, d1 = cfg["development"]
    t0 = cfg["test"][0]
    dev = (r.index >= d0) & (r.index <= d1)
    tst = r.index >= t0
    res = {}
    for k in ("TOM", "MONDAY", "PREHOLIDAY", "JANUARY", "DEC_HALF2"):
        res[k] = {"dev": diff_test(r.values[dev], F[k].values[dev]), "test": diff_test(r.values[tst], F[k].values[tst])}
    res["HALLOWEEN"] = {"dev": halloween(c, d0, d1), "test": halloween(c, t0, "2999-12-31")}
    res["SPECTRAL"] = spectral(r.values[dev], r.values[tst])
    vr = {"dev": [variance_ratio(r.values[dev], q) for q in (5, 20, 60)], "test": [variance_ratio(r.values[tst], q) for q in (5, 20, 60)]}
    res["VR"] = vr
    pdev = {k: res[k]["dev"]["p_two_sided"] for k in ("TOM", "MONDAY", "PREHOLIDAY", "JANUARY", "DEC_HALF2", "HALLOWEEN")}
    pdev["SPECTRAL"] = res["SPECTRAL"]["null_p"]
    pdev["VR"] = min(1.0, 3 * min(x["p_two_sided"] for x in vr["dev"]))
    adj = holm(pdev)
    for k, e in res.items():
        e["p_dev_holm"] = adj[k]
        if k == "SPECTRAL":
            tf = e["test_forecast"]
            confirmed = tf["sign_hit_rate"] > tf["always_up_hit_rate"] and tf["corr"] > 0
            sign_dev = True
        elif k == "VR":
            kmin = int(np.argmin([x["p_two_sided"] for x in vr["dev"]]))
            sd, tt = vr["dev"][kmin], vr["test"][kmin]
            confirmed = np.sign(sd["vr"] - 1) == np.sign(tt["vr"] - 1) and tt["p_two_sided"] / 2 < 0.05
        else:
            key = "effect_6m" if k == "HALLOWEEN" else "effect_daily"
            confirmed = np.sign(e["dev"][key]) == np.sign(e["test"][key]) and e["test"]["p_one_sided_same_sign"] < 0.05
        e["verdict"] = ("PERSISTED" if confirmed else "FADED") if adj[k] < 0.05 else "NO EVIDENCE"
        if k not in ("SPECTRAL", "VR") and e["dev"].get("insufficient"):
            e["verdict"] = "NOT TESTABLE"
    # trading-rule checks on the test period
    rt = pd.Series(np.expm1(r.values[tst]), index=r.index[tst])
    res["TOM"]["test_rule"] = rule_backtest(rt, pd.Series(F["TOM"].values[tst], index=rt.index))
    win = pd.Series(np.isin(rt.index.month, [11, 12, 1, 2, 3, 4]), index=rt.index)
    res["HALLOWEEN"]["test_rule"] = rule_backtest(rt, win)
    try:
        commit = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    except Exception:
        commit = os.environ.get("GITHUB_SHA", "")[:7]
    out = {"status": "ok", "generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "config_version": cfg["version"],
           "config_sha256_16": hashlib.sha256(CFG.read_bytes()).hexdigest()[:16], "code_commit": commit,
           "data": {"series": "^GSPC", "first": str(r.index[0].date()), "last": str(r.index[-1].date()), "n_dev": int(dev.sum()), "n_test": int(tst.sum())},
           "experiments": {e["id"]: {**e, **res[e["id"]]} for e in cfg["experiments"]}, "not_tested": cfg["not_tested"],
           "summary": {v: [k for k in res if res[k]["verdict"] == v] for v in ("PERSISTED", "FADED", "NO EVIDENCE", "NOT TESTABLE")}}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "summary.json").write_text(json.dumps(out, default=float))
    print(json.dumps(out["summary"]), {k: round(v, 4) for k, v in adj.items()})


if __name__ == "__main__":
    main()
