"""
Live EBSC alert ledger (runs inside the hourly data job).

For S&P 500 companies reporting recently, applies the frozen EBSC v1 rules to the newest data and records every
alert and every state change in an append-only JSONL ledger, stamped with the time OUR system first observed it:

  UPCOMING -> WATCH (awaiting confirmation session) -> ENTRY_CANDIDATE (buy next open) -> POSITION_OPEN (session k/10)
  -> EXIT_DUE -> CLOSED (net return)        or  NO_SIGNAL (miss / no sector confirmation) / UNFILLED / EXPIRED (seen too late)

Nothing in the ledger is edited: corrections are new records. Probabilities are only attached if the research
promotion test passed; otherwise the record says probability unavailable.
"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from research.core import Calendar, confirmation_session, time_known, to_ny

ROOT = Path(__file__).resolve().parent.parent
CFG = ROOT / "config" / "strategies" / "ebsc_v1.json"


def _now_ny():
    return pd.Timestamp.now(tz="America/New_York")


def run_live(members: dict, bars: dict, data_dir: Path, ledger_dir: Path | None, log=print) -> dict:
    import yfinance as yf

    cfg = json.loads(CFG.read_text())
    cfg_hash = hashlib.sha256(CFG.read_bytes()).hexdigest()[:16]
    smap = cfg["confirmation"]["sector_benchmark"]
    hold = cfg["exit"]["hold_sessions"]
    cost = cfg["execution"]["costs_bps_per_side"]["base"] / 1e4
    if "SPY" not in bars:
        log("strat-live: no SPY bars; skipping")
        return {}
    now = _now_ny()
    spy = bars["SPY"]
    sessions = list(pd.DatetimeIndex(spy.index).tz_localize(None).normalize())
    cal = Calendar(sessions)
    day_done = lambda d: (d.date() < now.date()) or (d.date() == now.date() and now.time() >= pd.Timestamp("16:20").time())  # noqa: E731

    # candidates: S&P 500 members with an earnings date in the last 25 calendar days or the next 3 (from the hourly index)
    idx = json.loads((data_dir / "index.json").read_text()) if (data_dir / "index.json").exists() else {"cols": [], "rows": {}}
    ci_ = idx["cols"].index("earn") if "earn" in idx["cols"] else None
    state_path = data_dir / "strat_live_state.json"
    st = json.loads(state_path.read_text()) if state_path.exists() else {"events": {}}
    cands = set(k.split("|")[0] for k, v in st["events"].items() if v["state"] not in ("CLOSED", "NO_SIGNAL", "UNFILLED", "EXPIRED"))
    lo, hi = (now - timedelta(days=25)).strftime("%Y-%m-%d"), (now + timedelta(days=3)).strftime("%Y-%m-%d")
    for s, m in members.items():
        if "SPX" not in (m.get("idx") or []):
            continue
        r = idx["rows"].get(s)
        e = r[ci_] if r and ci_ is not None else None
        if e and lo <= e <= hi:
            cands.add(s)
    log(f"strat-live: {len(cands)} candidates")
    new_records = []
    for s in sorted(cands):
        try:
            ed = yf.Ticker(s).get_earnings_dates(limit=4)
        except Exception as ex:
            log(f"strat-live: {s} earnings fetch failed: {ex}")
            continue
        if ed is None or ed.empty or s not in bars:
            continue
        px = bars[s].copy()
        px.index = pd.DatetimeIndex(px.index).tz_localize(None).normalize()
        sector = members[s].get("sec")
        etf = smap.get(sector, "SPY")
        bpx = bars.get(etf if etf in bars else "SPY").copy()
        bpx.index = pd.DatetimeIndex(bpx.index).tz_localize(None).normalize()
        for ts, row in ed.iterrows():
            t = to_ny(ts)
            if t < now - pd.Timedelta(days=30) or t > now + pd.Timedelta(days=4):
                continue
            eid = f"{s}|{t.isoformat()}"
            prev = st["events"].get(eid, {})
            rec = {"id": eid, "ticker": s, "name": members[s].get("n"), "sector": sector, "bench": etf, "published": t.isoformat(),
                   "source": "Yahoo Finance earnings calendar", "eps_est": None if pd.isna(row.get("EPS Estimate")) else float(row["EPS Estimate"]),
                   "eps_rep": None if pd.isna(row.get("Reported EPS")) else float(row["Reported EPS"]),
                   "first_seen": prev.get("first_seen") or datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
                   "strategy": "EBSC", "config_version": cfg["version"], "config_sha256_16": cfg_hash,
                   "probability": None, "probability_note": "Probability unavailable: model not promoted by the research test"}
            if not time_known(t):
                state, note = "NO_SIGNAL", "Announcement time unknown (excluded by rule)"
            elif t > now:
                state, note = "UPCOMING", "Earnings not yet published"
            elif rec["eps_rep"] is None or rec["eps_est"] is None:
                state, note = "WATCH", "Published; waiting for reported EPS"
            else:
                ci = confirmation_session(t, cal)
                if ci is None:  # confirmation session is in the future (not yet in the calendar)
                    state, note = "WATCH", "Waiting for the first full session after publication"
                else:
                    cday = cal.days[ci]
                    rec["confirmation_day"] = str(cday.date())
                    beat = rec["eps_rep"] > rec["eps_est"]
                    rec["surprise_px"] = None
                    if not day_done(cday) or cday not in px.index:
                        state, note = ("WATCH", f"Confirmation session {cday.date()} in progress") if beat else ("NO_SIGNAL", "Missed or matched the estimate")
                    else:
                        p_prev = px.loc[:cday].iloc[-2]["Close"]
                        s_ret = float(px.at[cday, "Close"] / p_prev - 1)
                        b_prev = bpx.loc[:cday].iloc[-2]["Close"]
                        b_ret = float(bpx.at[cday, "Close"] / b_prev - 1) if cday in bpx.index else None
                        rec.update({"surprise_px": (rec["eps_rep"] - rec["eps_est"]) / float(p_prev) * 100, "stock_cc": s_ret, "bench_cc": b_ret,
                                    "rel_react": (s_ret - b_ret) if b_ret is not None else None})
                        if not beat:
                            state, note = "NO_SIGNAL", "Missed or matched the estimate"
                        elif rec["rel_react"] is None or rec["rel_react"] <= 0:
                            state, note = "NO_SIGNAL", "Beat, but no sector-relative confirmation"
                        else:
                            ei = ci + 1
                            entry_day = cal.days[ei] if ei < len(cal.days) else None
                            # signal observable at the confirmation close; was it seen before the entry open?
                            seen = pd.Timestamp(rec["first_seen"]).tz_convert("America/New_York")
                            if entry_day is None:
                                state, note = "ENTRY_CANDIDATE", "Signal confirmed: paper entry at the next regular-session open"
                                rec["entry_rule"] = "Buy at the next session's open (+10 bps cost)"
                            else:
                                entry_open_ts = pd.Timestamp(f"{entry_day.date()} 09:30", tz="America/New_York")
                                if seen > entry_open_ts and not prev.get("entry_day"):
                                    state, note = "EXPIRED", "Our system first observed this signal after the entry open; not a valid live alert"
                                elif entry_day not in px.index or not np.isfinite(px.at[entry_day, "Open"]):
                                    state, note = ("ENTRY_CANDIDATE", f"Paper entry at the open on {entry_day.date()}") if not day_done(entry_day) and now.date() <= entry_day.date() else ("UNFILLED", "No opening price on the entry session")
                                else:
                                    o = float(px.at[entry_day, "Open"])
                                    rec.update({"entry_day": str(entry_day.date()), "entry_px": o, "entry_fill": o * (1 + cost)})
                                    xi = cal.shift(ei, hold - 1)
                                    exit_day = cal.days[xi] if xi is not None else None
                                    rec["exit_rule"] = "Sell at the close of the 10th session counting entry day as 1 (-10 bps cost)"
                                    k = len([d for d in cal.days[ei:] if d <= cal.days[-1]])
                                    last = px.iloc[-1]
                                    if exit_day is not None and exit_day in px.index and day_done(exit_day):
                                        xc = float(px.at[exit_day, "Close"])
                                        dv = px["Dividends"] if "Dividends" in px else None
                                        dsum = float(dv[(dv.index > entry_day) & (dv.index <= exit_day)].sum()) if dv is not None else 0.0
                                        net = (xc * (1 - cost) + dsum - o * (1 + cost)) / (o * (1 + cost))
                                        rec.update({"exit_day": str(exit_day.date()), "exit_px": xc, "dividends": dsum, "net_return": net, "win": net > 0})
                                        state, note = "CLOSED", f"Closed: net return {net * 100:+.2f}%"
                                    elif exit_day is not None and str(exit_day.date()) == str(now.date()):
                                        rec.update({"exit_day": str(exit_day.date()), "mark": float(last["Close"]), "unrealized": float(last["Close"]) * (1 - cost) / (o * (1 + cost)) - 1})
                                        state, note = "EXIT_DUE", "Exit at today's close"
                                    else:
                                        rec.update({"exit_day": str(exit_day.date()) if exit_day is not None else None, "session": min(k, hold),
                                                    "mark": float(last["Close"]), "unrealized": float(last["Close"]) * (1 - cost) / (o * (1 + cost)) - 1})
                                        state, note = "POSITION_OPEN", f"Paper position open (session {min(k, hold)} of {hold})"
            rec["state"], rec["note"] = state, note
            rec["observed_at"] = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
            changed = prev.get("state") != state or (state in ("POSITION_OPEN", "EXIT_DUE") and prev.get("session") != rec.get("session"))
            st["events"][eid] = {**rec}
            if changed:
                new_records.append(rec)
    # current view (prune finished events older than 45 days)
    cutoff = (now - timedelta(days=45)).isoformat()
    st["events"] = {k: v for k, v in st["events"].items() if v["published"] >= cutoff or v["state"] not in ("CLOSED", "NO_SIGNAL", "UNFILLED", "EXPIRED")}
    state_path.write_text(json.dumps(st))
    current = sorted(st["events"].values(), key=lambda v: v["published"], reverse=True)
    out = {"generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "strategy": "EBSC", "config_version": cfg["version"],
           "config_sha256_16": cfg_hash, "events": current}
    (data_dir / "strat_live.json").write_text(json.dumps(out, default=str))
    if ledger_dir is not None and new_records:
        ld = ledger_dir / "alerts"
        ld.mkdir(parents=True, exist_ok=True)
        with open(ld / "ebsc_v1.jsonl", "a") as f:
            for r in new_records:
                f.write(json.dumps(r, default=str) + "\n")
        (ld / "ebsc_v1_current.json").write_text(json.dumps(out, default=str))
    log(f"strat-live: {len(current)} tracked, {len(new_records)} new ledger records")
    return out
