"""
Reproducible research command for strategy EBSC v1.

    cd scripts && python -m research.run              # fetch/refresh raw data, then analyse
    cd scripts && python -m research.run --offline    # analyse from the cached raw data only

Outputs (small JSON) go to $RESEARCH_OUT (default data/strat/ebsc_v1):
    summary.json   all metrics, promotion verdict, lineage
    trades.json    every event with outcome (development + untouched test), compact columns
    registry.json  every variant evaluated, with multiple-testing adjustment
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from . import data as D
from .events import build_events
from .evaluate import (FEATURES, clean, group_report, sector_matched, walk_forward, _fit_predict, choose_cutoff, split_fold,
                       prob_metrics, selectivity, band_report, paper_portfolio)
from .core import outcome_stats, block_bootstrap, beta_binomial_prior, shrink, brier, holm

ROOT = Path(__file__).resolve().parents[2]
CFG_PATH = ROOT / "config" / "strategies" / "ebsc_v1.json"
OUT = Path(os.environ.get("RESEARCH_OUT", ROOT / "data" / "strat" / "ebsc_v1"))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()[:16]


def git_commit():
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    except Exception:
        return os.environ.get("GITHUB_SHA", "unknown")[:7]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--earn-budget", type=float, default=float(os.environ.get("EARN_BUDGET_S", 1500)))
    a = ap.parse_args()
    t0 = time.time()
    cfg = json.loads(CFG_PATH.read_text())
    mem = D.membership(refresh=not a.offline)
    # universe: everyone who was a member at any point since 2015 (removed members included if Yahoo still has data)
    tickers = sorted(t for t, iv in mem["intervals"].items() if any(e is None or e >= "2015-06-01" for _, e in iv))
    etfs = D.SECTOR_ETFS
    if a.offline:
        px = {f.stem: pd.read_pickle(f) for f in (D.RAW / "px").glob("*.pkl")}
        earn = {f.stem: pd.read_pickle(f) for f in (D.RAW / "earn").glob("*.pkl")}
        earn = {k: v for k, v in earn.items() if not v.empty}
    else:
        px = D.prices(tickers + etfs)
        earn = D.earnings([t for t in tickers if t in px], budget_s=a.earn_budget)
    cover = {"universe_tickers_since_2015": len(tickers), "with_prices": sum(1 for t in tickers if t in px),
             "with_earnings_history": sum(1 for t in tickers if t in earn),
             "current_members": len(mem["current"]), "current_with_earnings": sum(1 for t in mem["current"] if t in earn),
             "removed_members_without_prices": sorted(t for t in tickers if t not in px and t not in mem["current"])[:400]}
    D.log(f"coverage: {cover['with_prices']}/{len(tickers)} with prices, {cover['with_earnings_history']} with earnings history")
    if cover["current_with_earnings"] < 0.9 * cover["current_members"]:
        D.log("earnings history incomplete; writing coverage only (re-run to continue fetching)")
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / "summary.json").write_text(json.dumps(clean({"status": "collecting_data", "coverage": cover, "generated": datetime.now(timezone.utc).isoformat()})))
        return

    ev, excl, cal = build_events(cfg, mem, px, earn)
    D.log(f"events: {len(ev)} rows; exclusions {excl}")
    closed = ev[ev["status"] == "closed"].copy()
    dev_end, test_start = "2025-01-01", "2025-01-01"
    dev = closed[(closed["decision_day"] >= "2016-01-01") & (closed["decision_day"] < dev_end)]
    test = closed[closed["decision_day"] >= test_start]
    base_bps = cfg["execution"]["costs_bps_per_side"]["base"]

    def groups(P):
        allg = P
        beat = P[P["beat"]]
        ebsc = P[P["confirmed"]]
        return {"ALL": group_report(allg, label="All earnings releases"),
                "BEAT": group_report(beat, label="Positive surprise, no confirmation"),
                "EBSC": group_report(ebsc, label="Positive surprise + sector confirmation (primary)"),
                "SECTOR": group_report(sector_matched(ebsc, cfg["execution"]["costs_bps_per_side"]), label="Sector ETF over the same windows (matched exposure)")}

    res = {"dev": groups(dev), "test": groups(test)}

    # block-length sensitivity (primary, excess return)
    sens = {}
    for name, P in (("dev", dev[dev["confirmed"]]), ("test", test[test["confirmed"]])):
        P = P[P["excess"].notna()]
        sens[name] = {f"{bw}w": block_bootstrap(P["excess"].values, P["week"].values, block_weeks=bw, reps=1500)[:2] for bw in (1, 4, 13)} if len(P) else {}
    # regimes (predeclared): year and market trend
    reg = {}
    for name, P in (("dev", dev[dev["confirmed"]]), ("test", test[test["confirmed"]])):
        P = P.copy()
        P["year"] = P["decision_day"].str[:4]
        reg[name] = {"by_year": {y: outcome_stats(g["net"].tolist()) | {"excess_mean": float(g["excess"].mean())} for y, g in P.groupby("year")},
                     "by_trend": {("SPY above 200d" if k == 1 else "SPY below 200d"): outcome_stats(g["net"].tolist()) | {"excess_mean": float(g["excess"].mean())}
                                  for k, g in P.groupby("mkt_trend")}}
    # tail sensitivity
    tails = {}
    for name, P in (("dev", dev[dev["confirmed"]]), ("test", test[test["confirmed"]])):
        if len(P) < 20:
            continue
        cut = P["net"].quantile(0.99)
        tails[name] = {"mean_all": float(P["net"].mean()), "mean_without_top1pct": float(P[P["net"] < cut]["net"].mean()),
                       "mean_without_top5_trades": float(P.sort_values("net")["net"].iloc[:-5].mean())}
    # concentration
    conc = {}
    for name, P in (("dev", dev[dev["confirmed"]]), ("test", test[test["confirmed"]])):
        if len(P) == 0:
            continue
        top_i = P["t"].value_counts()
        top_s = P["sector"].fillna("Unknown").value_counts()
        per_day = P["decision_day"].value_counts()
        conc[name] = {"top_issuers": [[k, int(v), v / len(P)] for k, v in top_i.head(5).items()],
                      "sector_share": [[k, int(v), v / len(P)] for k, v in top_s.items()],
                      "max_signals_one_day": int(per_day.max()), "days_with_5plus": int((per_day >= 5).sum()),
                      "bench_fallback_share": float(P["bench_fallback"].mean())}

    # ---------------- models: walk-forward on development, then frozen model on the untouched test
    E = closed[closed["confirmed"] & closed["win"].notna()].copy()
    E_dev = E[(E["decision_day"] >= "2016-01-01") & (E["decision_day"] < dev_end)]
    wf_years = list(range(2019, 2025))
    P_lr, folds_lr = walk_forward(E_dev, wf_years, FEATURES, "logit")
    P_gb, folds_gb = walk_forward(E_dev, wf_years, FEATURES, "gbm")
    models = {"logit": {"oos": prob_metrics(P_lr), "folds": folds_lr, "selectivity": selectivity(P_lr), "band_90_95": band_report(P_lr)},
              "gbm": {"oos": prob_metrics(P_gb), "folds": folds_gb}}
    # ablation (development OOS only; the test is not used to choose features)
    abl = {}
    for f in FEATURES:
        fs = [x for x in FEATURES if x != f]
        Pa, _ = walk_forward(E_dev, wf_years, fs, "logit")
        if len(Pa):
            abl[f] = {"brier": brier(Pa["p"], Pa["win"].astype(int)), "brier_full": models["logit"]["oos"].get("brier"),
                      "delta_brier": brier(Pa["p"], Pa["win"].astype(int)) - (models["logit"]["oos"].get("brier") or 0)}
    models["ablation_logit"] = abl
    # frozen final model: train < 2024 (purged), calibrate + cutoff on 2024, predict untouched test
    tr, va, tt = split_fold(E, pd.Timestamp("2024-01-01"), pd.Timestamp(dev_end), pd.Timestamp(test_start), pd.Timestamp("2100-01-01"))
    final = {"n_train": len(tr), "n_valid": len(va), "n_test": len(tt)}
    P_test = pd.DataFrame()
    if len(tr) >= 300 and len(va) >= 100 and len(tt) > 0:
        pv, pt, coef = _fit_predict(tr, va, tt, FEATURES, "logit")
        cut = choose_cutoff(pv, va)
        P_test = tt[["t", "decision_day", "net", "excess", "win", "week", "sector"]].copy()
        P_test["p"], P_test["p_base"] = pt, float(tr["win"].mean())
        final.update({"cutoff": cut, "coef": coef, "base_rate_train": float(tr["win"].mean()), "metrics": prob_metrics(P_test),
                      "band_90_95": band_report(P_test), "selected": outcome_stats(P_test[P_test["p"] >= cut]["net"].tolist()) if cut else None,
                      "selected_share": float((P_test["p"] >= cut).mean()) if cut else 1.0})
    models["final_logit_on_test"] = final

    # ---------------- shrinkage by sector (prior from development only, applied to test counts)
    shr = {}
    Ed = E_dev.groupby(E_dev["sector"].fillna("Unknown"))["win"].agg(["sum", "count"])
    a_, b_ = beta_binomial_prior(Ed["sum"].values, Ed["count"].values)
    Et = E[E["decision_day"] >= test_start].groupby(E[E["decision_day"] >= test_start]["sector"].fillna("Unknown"))["win"].agg(["sum", "count"])
    for sct, r in Et.iterrows():
        shr[sct] = {"wins": int(r["sum"]), "n": int(r["count"]), "raw": r["sum"] / r["count"], "shrunk": shrink(r["sum"], r["count"], a_, b_),
                    "shrunk_half_prior": shrink(r["sum"], r["count"], a_ / 2, b_ / 2), "shrunk_double_prior": shrink(r["sum"], r["count"], a_ * 2, b_ * 2)}
    shrinkage = {"prior": {"a": a_, "b": b_, "mean": a_ / (a_ + b_), "strength": a_ + b_, "fit_on": "development signals by sector"}, "test_by_sector": shr,
                 "note": "Shrinkage reduces noise in small groups; it does not fix dependence between signals in the same market move (see block bootstrap)."}

    # ---------------- experiment registry (development only) + Holm adjustment
    variants = []
    D_ = dev.copy()
    def add(vid, desc, P, col="excess"):
        P = P[P[col].notna()]
        if len(P) < 30:
            variants.append({"id": vid, "desc": desc, "n": len(P)}); return
        lo, hi, dist = block_bootstrap(P[col].values, P["week"].values, block_weeks=4, reps=1500)
        variants.append({"id": vid, "desc": desc, "n": len(P), "mean_excess": float(P[col].mean()), "ci": (lo, hi),
                         "p_one_sided": float((dist <= 0).mean()), "win_rate": float((P["net"] > 0).mean())})
    add("EBSC-v1", "PRIMARY: beat + prev-close-to-close sector confirmation, 10 sessions", D_[D_["confirmed"]])
    add("BEAT-10", "beat, no confirmation, 10 sessions", D_[D_["beat"]])
    add("ALL-10", "all releases, 10 sessions", D_)
    add("EBSC-OC", "beat + open-to-close sector confirmation, 10 sessions", D_[D_["beat"] & (D_["rel_react_oc"] > 0)])
    add("EBSC-H5", "beat + confirmation, 5 sessions", D_[D_["confirmed"]], "excess_h5")
    add("EBSC-H20", "beat + confirmation, 20 sessions", D_[D_["confirmed"]], "excess_h20")
    q = D_[D_["beat"]]["surprise_px"].quantile(2 / 3) if len(D_) else 0
    add("EBSC-TOP3", "beat in top surprise tercile + confirmation, 10 sessions", D_[D_["confirmed"] & (D_["surprise_px"] >= q)])
    add("MISS-NEG", "miss + negative sector reaction, 10 sessions (control)", D_[(~D_["beat"]) & (D_["rel_react"] < 0)])
    pv = {v["id"]: v["p_one_sided"] for v in variants if v.get("p_one_sided") is not None}
    adj = holm(pv)
    for v in variants:
        v["p_holm"] = adj.get(v["id"])
    registry = {"strategy": "EBSC", "config_version": cfg["version"], "evaluated_on": "development period only",
                "method": "Holm step-down adjustment of one-sided 4-week block-bootstrap p-values for mean excess return > 0",
                "variants": variants, "n_variants": len(variants), "models_tried": ["base rate", "logistic (C=0.5)", "gradient-boosted trees (challenger)"],
                "feature_sets_tried": [FEATURES] + [[x for x in FEATURES if x != f] for f in FEATURES]}

    # ---------------- portfolio
    port = {"dev": paper_portfolio(ev[ev["confirmed"]], px, cal, cfg, "2016-01-01", dev_end),
            "test": paper_portfolio(ev[ev["confirmed"]], px, cal, cfg, test_start, "2100-01-01")}

    # ---------------- promotion (untouched test, predeclared)
    T = res["test"]["EBSC"]
    crit = []
    def c(id_, ok, val):
        crit.append({"id": id_, "pass": bool(ok) if ok is not None else None, "value": val})
    c("sample", T.get("n", 0) >= 100, T.get("n", 0))
    lo = (T.get("excess_ci_block4") or (None, None))[0]
    c("edge", (T.get("excess_mean") or -1) > 0 and lo is not None and lo > 0, {"mean_excess": T.get("excess_mean"), "ci_low": lo})
    c("costs", (T.get("mean_net_stressed") or -1) > 0, T.get("mean_net_stressed"))
    fm = final.get("metrics") or {}
    c("calibration", (fm.get("brier") is not None and fm["brier"] <= fm["brier_base"] and abs(fm["mean_forecast"] - fm["realized"]) <= 0.05) if fm else None,
      {k: fm.get(k) for k in ("brier", "brier_base", "mean_forecast", "realized")})
    ct = conc.get("test", {})
    mx_i = max([x[2] for x in ct.get("top_issuers", [])] or [0])
    mx_s = max([x[2] for x in ct.get("sector_share", [])] or [0])
    c("concentration", mx_i <= 0.05 and mx_s <= 0.40, {"max_issuer_share": mx_i, "max_sector_share": mx_s})
    pt = port.get("test", {})
    c("portfolio", (pt.get("max_drawdown", -1) >= -0.25 and (pt.get("total_return") or -1) >= (pt.get("spy_total_return") or 0)) if pt.get("n_days", 1) else None,
      {k: pt.get(k) for k in ("total_return", "spy_total_return", "max_drawdown")})
    tt_ = tails.get("test", {})
    c("tails", (tt_.get("mean_without_top1pct") or -1) > 0, tt_.get("mean_without_top1pct"))
    passed = all(x["pass"] for x in crit if x["pass"] is not None) and all(x["pass"] is not None for x in crit)
    verdict = ("PROMOTED (paper trading)" if passed else
               "INSUFFICIENT EVIDENCE" if not crit[0]["pass"] else "NOT PROMOTED (research only)")

    # ---------------- 90-95% target answer
    b_dev, b_test = models["logit"].get("band_90_95", {}), final.get("band_90_95", {})
    target = ("UNSUPPORTED" if (b_dev.get("n", 0) == 0 and b_test.get("n", 0) == 0) else
              "UNMEASURED (too few forecasts in band)" if (b_test.get("n", 0) < 30) else
              ("SUPPORTED" if b_test["ci_wilson"][0] >= 0.90 else "UNSUPPORTED"))

    lineage = {"config": str(CFG_PATH.relative_to(ROOT)), "config_sha256_16": sha(CFG_PATH), "code_commit": git_commit(),
               "generated": datetime.now(timezone.utc).isoformat(), "runtime_s": round(time.time() - t0),
               "sources": {"membership": f"Wikipedia S&P 500 list + {mem['changes']} dated changes (earliest {mem['earliest_change']})",
                           "prices": "Yahoo Finance daily, auto_adjust=False (split-adjusted OHLC, cash dividends)",
                           "earnings": "Yahoo Finance earnings calendar (timestamp, consensus EPS, reported EPS) via yfinance"},
               "known_biases": ["Survivorship: removed S&P 500 members without Yahoo price history cannot be tested (listed in coverage).",
                                "Consensus EPS and announcement timestamps come from Yahoo and are not verified against the original releases.",
                                "Sector classification uses today's GICS sector for each company."],
               "coverage": cover, "exclusions": excl}
    summary = clean({"status": "ok", "strategy": cfg["id"], "version": cfg["version"], "name": cfg["name"], "hypothesis": cfg["hypothesis"],
                     "periods": {"development": ["2016-01-01", "2024-12-31"], "untouched_test": [test_start, str(cal.days[-1].date())]},
                     "groups": res, "block_sensitivity": sens, "regimes": reg, "tails": tails, "concentration": conc, "models": models,
                     "shrinkage": shrinkage, "portfolio": port, "promotion": {"verdict": verdict, "criteria": crit},
                     "target_90_95": {"answer": target, "dev_band": b_dev, "test_band": b_test}, "lineage": lineage})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "summary.json").write_text(json.dumps(summary, separators=(",", ":")))
    cols = ["t", "sector", "published", "decision_day", "entry_day", "exit_day", "eps_est", "eps_rep", "surprise_px", "rel_react", "beat",
            "confirmed", "status", "entry_px", "exit_px", "div", "net", "net_low", "net_stressed", "bench", "bench_ret", "excess", "win", "flags"]
    tr_out = ev[[c_ for c_ in cols if c_ in ev]].copy()
    tr_out["period"] = np.where(tr_out["decision_day"] >= test_start, "test", "dev")
    (OUT / "trades.json").write_text(json.dumps(clean({"cols": list(tr_out.columns), "rows": tr_out.astype(object).where(tr_out.notna(), None).values.tolist()}), separators=(",", ":")))
    (OUT / "registry.json").write_text(json.dumps(clean(registry), separators=(",", ":")))
    D.log(f"done: verdict={verdict}; target={target}; test EBSC n={T.get('n')}; wrote {OUT}")


if __name__ == "__main__":
    main()
