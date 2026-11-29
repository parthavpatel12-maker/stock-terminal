"""EBSC evaluation: comparisons, walk-forward models, calibration, uncertainty, shrinkage, registry, portfolio, promotion."""
from __future__ import annotations

import math
from collections import Counter

import numpy as np
import pandas as pd

from .core import (outcome_stats, wilson, block_bootstrap, beta_binomial_prior, shrink, brier, log_loss, reliability,
                   holm, max_drawdown)

FEATURES = ["surprise_px", "rel_react", "vol60", "log_adv20", "mom63", "mkt_trend"]


def _r(x, nd=6):
    if x is None or (isinstance(x, float) and not math.isfinite(x)):
        return None
    return round(float(x), nd) if isinstance(x, (float, np.floating)) else x


def clean(o):
    if isinstance(o, dict):
        return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating, float)):
        return _r(float(o))
    if isinstance(o, np.bool_):
        return bool(o)
    return o


def group_report(d: pd.DataFrame, ret_col="net", label="") -> dict:
    d = d[d[ret_col].notna()]
    s = outcome_stats(d[ret_col].tolist())
    if not s.get("n"):
        return {"label": label, "n": 0}
    s["label"] = label
    s["win_ci_wilson"] = wilson(s["wins"], s["n"])
    lo, hi, _ = block_bootstrap(d[ret_col].values, d["week"].values, block_weeks=4, reps=1500)
    s["mean_ci_block4"] = (lo, hi)
    lo, hi, _ = block_bootstrap((d[ret_col] > 0).astype(float).values, d["week"].values, block_weeks=4, reps=1500)
    s["win_ci_block4"] = (lo, hi)
    if "excess" in d and d["excess"].notna().any():
        e = d[d["excess"].notna()]
        s["excess_mean"] = float(e["excess"].mean())
        s["excess_win_rate"] = float((e["excess"] > 0).mean())
        lo, hi, dist = block_bootstrap(e["excess"].values, e["week"].values, block_weeks=4, reps=1500)
        s["excess_ci_block4"] = (lo, hi)
        s["excess_p_le0"] = float((dist <= 0).mean()) if len(dist) else None
    for c in ("net_low", "net_stressed"):
        if c in d:
            s[f"mean_{c}"] = float(d[c].mean())
    years = (pd.to_datetime(d["decision_day"]).max() - pd.to_datetime(d["decision_day"]).min()).days / 365.25
    s["per_year"] = s["n"] / years if years > 0.25 else None
    s["period"] = [str(d["decision_day"].min()), str(d["decision_day"].max())]
    return s


def sector_matched(d: pd.DataFrame, costs: dict) -> pd.DataFrame:
    """Matched sector exposure: the sector ETF over the same windows, with the same cost assumptions."""
    m = d[d["bench_ret"].notna()].copy()
    f = lambda r, bps: ((1 + r) * (1 - bps / 1e4) - (1 + bps / 1e4)) / (1 + bps / 1e4)  # noqa: E731
    m["net"] = f(m["bench_ret"], costs["base"])
    m["net_low"] = f(m["bench_ret"], costs["low"])
    m["net_stressed"] = f(m["bench_ret"], costs["stressed"])
    m["excess"] = 0.0
    return m


# ------------------------------------------------------------- models
def _fit_predict(train, valid, test, feats, model="logit", seed=0):
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    X = train[feats].astype(float)
    lo, hi = X.quantile(0.01), X.quantile(0.99)             # winsorize with TRAINING percentiles only
    med = X.median()

    def prep(D):
        Z = D[feats].astype(float).clip(lo, hi, axis=1)
        return Z.fillna(med)

    Xt, yt = prep(train), train["win"].astype(int).values
    if model == "gbm":
        from sklearn.ensemble import HistGradientBoostingClassifier
        clf = HistGradientBoostingClassifier(max_depth=3, max_iter=150, learning_rate=0.05, min_samples_leaf=40, random_state=seed)
        clf.fit(Xt, yt)
        f = lambda D: clf.predict_proba(prep(D))[:, 1]  # noqa: E731
    else:
        sc = StandardScaler().fit(Xt)
        clf = LogisticRegression(C=0.5, max_iter=1000).fit(sc.transform(Xt), yt)
        f = lambda D: clf.predict_proba(sc.transform(prep(D)))[:, 1]  # noqa: E731
    pv, pt = f(valid), f(test)
    # Platt calibration on the validation window (separate from the test)
    from sklearn.linear_model import LogisticRegression as LR
    lv = np.log(np.clip(pv, 1e-4, 1 - 1e-4) / (1 - np.clip(pv, 1e-4, 1 - 1e-4))).reshape(-1, 1)
    cal = LR(C=1e6, max_iter=1000).fit(lv, valid["win"].astype(int).values) if len(set(valid["win"])) > 1 else None
    def calib(p):
        if cal is None:
            return p
        l = np.log(np.clip(p, 1e-4, 1 - 1e-4) / (1 - np.clip(p, 1e-4, 1 - 1e-4))).reshape(-1, 1)
        return cal.predict_proba(l)[:, 1]
    coef = None
    if model == "logit":
        coef = dict(zip(feats, clf.coef_[0].tolist()))
    return calib(pv), calib(pt), coef


def choose_cutoff(pv, valid, min_per_year=40):
    """Predeclared rule (config): highest-mean-net cutoff on validation keeping >= 40 signals/year; else take all."""
    years = max((pd.to_datetime(valid["decision_day"]).max() - pd.to_datetime(valid["decision_day"]).min()).days / 365.25, 0.5)
    base_mean = valid["net"].mean()
    best = (None, base_mean)
    for c in np.arange(0.40, 0.96, 0.01):
        m = pv >= c
        if m.sum() / years < min_per_year:
            break
        mu = valid.loc[m, "net"].mean()
        if mu > best[1]:
            best = (float(round(c, 2)), float(mu))
    return best[0]


def split_fold(ev, val_start, val_end, test_start, test_end, embargo_days=7):
    dd = pd.to_datetime(ev["decision_day"])
    xd = pd.to_datetime(ev["exit_day"])
    train = ev[(xd < val_start - pd.Timedelta(days=embargo_days))]                      # purge: label must be known
    valid = ev[(dd >= val_start) & (dd < val_end) & (xd < test_start - pd.Timedelta(days=embargo_days))]
    test = ev[(dd >= test_start) & (dd < test_end)]
    return train, valid, test


def walk_forward(ev: pd.DataFrame, years, feats=FEATURES, model="logit"):
    preds, folds = [], []
    for y in years:
        ts, te = pd.Timestamp(f"{y}-01-01"), pd.Timestamp(f"{y + 1}-01-01")
        vs, ve = pd.Timestamp(f"{y - 1}-01-01"), ts
        tr, va, tt = split_fold(ev, vs, ve, ts, te)
        if len(tr) < 300 or len(va) < 100 or len(tt) == 0:
            folds.append({"year": y, "skipped": True, "n_train": len(tr), "n_valid": len(va), "n_test": len(tt)})
            continue
        if model == "gbm" and len(tr) < 2000:
            folds.append({"year": y, "skipped": True, "reason": "challenger needs >= 2000 training signals", "n_train": len(tr)})
            continue
        pv, pt, coef = _fit_predict(tr, va, tt, feats, model)
        cut = choose_cutoff(pv, va)
        base = float(tr["win"].mean())
        out = tt[["t", "decision_day", "net", "excess", "win", "week", "sector"]].copy()
        out["p"], out["p_base"], out["cut"], out["year"] = pt, base, cut, y
        preds.append(out)
        folds.append({"year": y, "n_train": len(tr), "n_valid": len(va), "n_test": len(tt), "cutoff": cut, "base_rate": base,
                      "coef": coef})
    return (pd.concat(preds) if preds else pd.DataFrame()), folds


def prob_metrics(P: pd.DataFrame, col="p") -> dict:
    if P.empty:
        return {"n": 0}
    y = P["win"].astype(int).values
    return {"n": len(P), "brier": brier(P[col], y), "brier_base": brier(P["p_base"], y), "logloss": log_loss(P[col], y),
            "logloss_base": log_loss(P["p_base"], y), "mean_forecast": float(P[col].mean()), "realized": float(y.mean()),
            "reliability": reliability(P[col].values, y)}


def selectivity(P: pd.DataFrame, col="p") -> list:
    rows = []
    if P.empty:
        return rows
    yrs = max((pd.to_datetime(P["decision_day"]).max() - pd.to_datetime(P["decision_day"]).min()).days / 365.25, 0.5)
    for c in np.arange(0.40, 0.96, 0.025):
        m = P[P[col] >= c]
        if len(m) == 0:
            rows.append({"cut": round(c, 3), "n": 0})
            continue
        rows.append({"cut": round(c, 3), "n": len(m), "per_year": len(m) / yrs, "win_rate": float(m["win"].mean()),
                     "mean_net": float(m["net"].mean()), "share_of_signals": len(m) / len(P),
                     "wait_rate": 1 - len(m) / len(P), "worst": float(m["net"].min())})
    return rows


def band_report(P: pd.DataFrame, lo=0.90, hi=0.95, col="p") -> dict:
    m = P[(P[col] >= lo) & (P[col] <= hi)] if not P.empty else P
    if m is None or len(m) == 0:
        return {"n": 0, "note": "No calibrated forecast fell in this band. The band is left empty rather than relabelling top-ranked signals."}
    k = int(m["win"].sum())
    lo_b, hi_b, _ = block_bootstrap(m["win"].astype(float).values, m["week"].values, block_weeks=4, reps=1500)
    s = outcome_stats(m["net"].tolist())
    return {"n": len(m), "wins": k, "avg_forecast": float(m[col].mean()), "realized": k / len(m), "ci_wilson": wilson(k, len(m)),
            "ci_block4": (lo_b, hi_b), "mean_net": s["mean"], "avg_loss": s["avg_loss"], "worst": s["worst"]}


# ------------------------------------------------------------- portfolio
def paper_portfolio(trades: pd.DataFrame, px: dict, cal, cfg: dict, start: str, end: str) -> dict:
    """Event-driven, long-only, equal-weight paper portfolio with position/sector/cash limits, marked to market daily."""
    pc = cfg["portfolio"]
    cash, eq0 = float(pc["start_cash"]), float(pc["start_cash"])
    c = cfg["execution"]["costs_bps_per_side"]["base"] / 1e4
    T = trades[(trades["status"] == "closed") & (trades["decision_day"] >= start) & (trades["decision_day"] < end)].copy()
    T = T.sort_values(["entry_day", "t"])
    by_entry = {d: g for d, g in T.groupby("entry_day")}
    days = [d for d in cal.days if start <= str(d.date()) < end]
    pos = []  # dicts: t, sector, shares, exit_day, cost_basis
    curve, skipped, taken, turnover = [], Counter(), 0, 0.0
    for d in days:
        ds = str(d.date())
        # mark to market with yesterday's positions at today's open is approximated by close-to-close marking
        for g in [by_entry.get(ds)]:
            if g is None:
                continue
            equity = cash + sum(p["shares"] * float(px[p["t"]]["Close"].get(d, np.nan) if d in px[p["t"]].index else p["last"]) for p in pos)
            for _, r in g.iterrows():
                if len(pos) >= pc["max_positions"]:
                    skipped["capacity"] += 1; continue
                if sum(1 for p in pos if p["sector"] == r["sector"]) >= pc["max_per_sector"]:
                    skipped["sector_limit"] += 1; continue
                alloc = min(0.10 * equity, cash)
                if alloc < 0.02 * equity:
                    skipped["cash"] += 1; continue
                fill = r["entry_px"] * (1 + c)
                sh = alloc / fill
                cash -= alloc
                turnover += alloc
                pos.append({"t": r["t"], "sector": r["sector"], "shares": sh, "exit_day": r["exit_day"], "last": r["entry_px"], "divs": r["div"] or 0.0})
                taken += 1
        # exits at today's close
        keep = []
        for p in pos:
            dfp = px[p["t"]]
            if d in dfp.index and np.isfinite(dfp.at[d, "Close"]):
                p["last"] = float(dfp.at[d, "Close"])
            if p["exit_day"] == ds:
                proceeds = p["shares"] * (p["last"] * (1 - c) + p["divs"])
                cash += proceeds
                turnover += proceeds
            else:
                keep.append(p)
        pos = keep
        invested = sum(p["shares"] * p["last"] for p in pos)
        equity = cash + invested
        curve.append([ds, equity, len(pos), invested / equity if equity else 0.0])
    if not curve:
        return {"n_days": 0}
    eq = np.array([x[1] for x in curve])
    spy = px["SPY"]
    spx = spy["Close"]
    sdiv = spy["Dividends"] if "Dividends" in spy else pd.Series(dtype=float)
    # SPY total return index (reinvest dividends on ex-date)
    tr_idx, level = [], 1.0
    prev = None
    for ds, *_ in curve:
        d = pd.Timestamp(ds)
        if d not in spx.index:
            tr_idx.append(level); continue
        if prev is not None:
            level *= (spx.at[d] + float(sdiv.get(d, 0.0))) / spx.at[prev]
        prev = d
        tr_idx.append(level)
    rets = np.diff(eq) / eq[:-1]
    k = max(1, int(math.ceil(0.05 * len(rets))))
    return {"start": curve[0][0], "end": curve[-1][0], "start_equity": eq0, "end_equity": float(eq[-1]),
            "total_return": float(eq[-1] / eq0 - 1), "spy_total_return": float(tr_idx[-1] / tr_idx[0] - 1) if tr_idx else None,
            "max_drawdown": max_drawdown(eq), "spy_max_drawdown": max_drawdown(tr_idx), "trades_taken": taken,
            "skipped": dict(skipped), "avg_positions": float(np.mean([x[2] for x in curve])),
            "avg_exposure": float(np.mean([x[3] for x in curve])),
            "turnover_x": turnover / eq0, "daily_cvar5": float(np.sort(rets)[:k].mean()) if len(rets) else None,
            "curve": [[x[0], round(x[1], 2), x[2], round(tr_idx[i] * eq0, 2)] for i, x in enumerate(curve)][::3]}
