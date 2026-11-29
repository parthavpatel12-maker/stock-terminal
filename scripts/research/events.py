"""Build the EBSC event table from cached raw data according to the frozen config. Deterministic."""
from __future__ import annotations

import math
from collections import Counter

import numpy as np
import pandas as pd

from .core import Calendar, confirmation_session, time_known, simulate_long, window_return, cc_return, to_ny
from .data import is_member


def _col(df, *names):
    for n in names:
        if n in df.columns:
            return n
    return None


def build_events(cfg: dict, mem: dict, px: dict[str, pd.DataFrame], earn: dict[str, pd.DataFrame]):
    spy = px["SPY"]
    cal = Calendar(spy.index)
    spy_c = spy["Close"]
    spy_sma200 = spy_c.rolling(200).mean()
    sector_map = cfg["confirmation"]["sector_benchmark"]
    hold = cfg["exit"]["hold_sessions"]
    costs = cfg["execution"]["costs_bps_per_side"]
    uni = cfg["universe"]
    names = mem.get("names", {})
    cur = mem["current"]
    rows, excl = [], Counter()
    last_day = cal.days[-1]

    def divs_of(df):
        if "Dividends" in df:
            d = df["Dividends"]
            return d[d > 0]
        return None

    etf_div = {e: divs_of(px[e]) for e in set(sector_map.values()) | {"SPY"} if e in px}

    for t, ed in earn.items():
        if t not in px or t in sector_map.values() or t == "SPY":
            continue
        p = px[t]
        dv = divs_of(p)
        ivs = mem["intervals"].get(t, [])
        sector = (cur.get(t) or {}).get("sector")
        etf = sector_map.get(sector) if sector else None
        est_c = _col(ed, "EPS Estimate", "epsEstimate")
        rep_c = _col(ed, "Reported EPS", "epsActual", "Reported")
        if not est_c or not rep_c:
            excl["no_eps_columns"] += len(ed)
            continue
        close = p["Close"]
        ret = close.pct_change()
        dollar_vol = (close * p["Volume"]) if "Volume" in p else None
        for ts, r in ed.iterrows():
            est, rep = r.get(est_c), r.get(rep_c)
            if pd.isna(rep) or pd.isna(est):
                excl["eps_missing_or_future"] += 1
                continue
            ts_ny = to_ny(ts)
            if ts_ny < pd.Timestamp("2015-06-01", tz="America/New_York"):
                continue
            if not time_known(ts_ny):
                excl["unknown_time"] += 1
                continue
            ci = confirmation_session(ts_ny, cal)
            if ci is None or ci < 210:
                excl["outside_calendar"] += 1
                continue
            cday = cal.days[ci]
            cday_s = str(cday.date())
            if not ivs or not is_member(ivs, cday_s):
                excl["not_sp500_member_on_event_date"] += 1
                continue
            prev = cal.days[ci - 1]
            if prev not in p.index or cday not in p.index:
                excl["no_price_on_event"] += 1
                continue
            pc = float(p.at[prev, "Close"])
            if not np.isfinite(pc) or pc < uni["min_price_usd"]:
                excl["below_min_price"] += 1
                continue
            hist = p.loc[:prev]
            if dollar_vol is None or len(hist) < 70:
                excl["insufficient_history"] += 1
                continue
            adv20 = float(dollar_vol.loc[:prev].iloc[-uni["liquidity_window_sessions"]:].mean())
            if not np.isfinite(adv20) or adv20 < uni["min_avg_dollar_volume_usd"]:
                excl["below_liquidity"] += 1
                continue
            s_ret = cc_return(p, cday, cal)
            b_etf = etf if etf and etf in px and cday in px[etf].index and prev in px[etf].index else "SPY"
            b_ret = cc_return(px[b_etf], cday, cal)
            if s_ret is None or b_ret is None:
                excl["no_confirmation_prices"] += 1
                continue
            surprise = float(rep) - float(est)
            beat = surprise > 0
            rel = s_ret - b_ret
            # open-to-close variant (registered alternative convention)
            o_c = float(p.at[cday, "Close"] / p.at[cday, "Open"] - 1) if p.at[cday, "Open"] > 0 else None
            bo = px[b_etf]
            b_oc = float(bo.at[cday, "Close"] / bo.at[cday, "Open"] - 1) if bo.at[cday, "Open"] > 0 else None
            rel_oc = (o_c - b_oc) if o_c is not None and b_oc is not None else None
            entry_i = ci + 1
            row = {"t": t, "name": names.get(t) or (cur.get(t) or {}).get("name"), "sector": sector, "bench": b_etf,
                   "bench_fallback": b_etf != etf, "published": ts_ny.isoformat(), "decision_day": cday_s,
                   "eps_est": float(est), "eps_rep": float(rep), "surprise_px": surprise / pc * 100, "beat": beat,
                   "stock_cc": s_ret, "bench_cc": b_ret, "rel_react": rel, "rel_react_oc": rel_oc, "confirmed": bool(beat and rel > 0),
                   "vol60": float(ret.loc[:prev].iloc[-60:].std()), "log_adv20": math.log(adv20),
                   "mom63": float(close.loc[:prev].iloc[-1] / close.loc[:prev].iloc[-64] - 1) if len(hist) > 64 else None,
                   "mkt_trend": int(spy_c.at[cday] > spy_sma200.at[cday]) if cday in spy_c.index and np.isfinite(spy_sma200.at[cday]) else None}
            if entry_i >= len(cal.days):
                row["status"] = "awaiting_entry"
                rows.append(row)
                continue
            exit_i = cal.shift(entry_i, hold - 1)
            if exit_i is None:
                row["status"] = "open"
                rows.append(row)
                continue
            for name, bps in costs.items():
                tr = simulate_long(p, dv, entry_i, hold, cal, bps)
                if name == "base":
                    row.update({"filled": tr.filled, "entry_day": tr.entry_day, "exit_day": tr.exit_day, "entry_px": tr.entry_px,
                                "exit_px": tr.exit_px, "div": tr.dividends, "net": tr.net_return, "gross": tr.gross_return,
                                "win": tr.win, "flags": list(tr.flags)})
                else:
                    row[f"net_{name}"] = tr.net_return
            if row.get("filled"):
                ed_, xd_ = pd.Timestamp(row["entry_day"]), pd.Timestamp(row["exit_day"])
                row["bench_ret"] = window_return(px[b_etf], etf_div.get(b_etf), ed_, xd_)
                row["spy_ret"] = window_return(spy, etf_div.get("SPY"), ed_, xd_)
                row["excess"] = row["net"] - row["bench_ret"] if row["bench_ret"] is not None else None
                row["excess_spy"] = row["net"] - row["spy_ret"] if row["spy_ret"] is not None else None
                # 5 and 20 session variants for the experiment registry (same entry, base cost)
                for h in (5, 20):
                    if cal.shift(entry_i, h - 1) is not None:
                        v = simulate_long(p, dv, entry_i, h, cal, costs["base"])
                        row[f"net_h{h}"] = v.net_return
                        xd = pd.Timestamp(v.exit_day) if v.exit_day else None
                        br = window_return(px[b_etf], etf_div.get(b_etf), ed_, xd) if xd is not None else None
                        row[f"excess_h{h}"] = (v.net_return - br) if (v.net_return is not None and br is not None) else None
            row["status"] = "closed" if row.get("filled") else "unfilled"
            iso = pd.Timestamp(cday_s).isocalendar()
            row["week"] = int(iso[0]) * 100 + int(iso[1])
            rows.append(row)
    df = pd.DataFrame(rows)
    return df, dict(excl), cal
