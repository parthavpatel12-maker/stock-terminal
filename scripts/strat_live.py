"""
Live alert ledgers (run inside the hourly data job), append-only.

EBSC (strategy 1): S&P 500 earnings beat + sector-relative confirmation (frozen config ebsc_v1.json).
GRC  (strategy 2): S&P 500 full-year guidance RAISE found in press-release headlines + sector-relative confirmation.
                   Forward-only: there is no free timestamped guidance history, so it is never backtested.

Shared state machine, stamped with the time OUR system first observed each event:
  UPCOMING -> WATCH -> ENTRY_CANDIDATE -> POSITION_OPEN (session k/10) -> EXIT_DUE -> CLOSED
  or NO_SIGNAL (condition not met) / UNFILLED (no open on entry day) / EXPIRED (we saw it only after the entry open)

Nothing in the ledger is edited: state changes are appended as new records. Headlines are untrusted data:
they are only matched against fixed regular expressions and never interpreted as instructions.
"""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from research.core import Calendar, confirmation_session, time_known, to_ny

ROOT = Path(__file__).resolve().parent.parent
CFG = ROOT / "config" / "strategies" / "ebsc_v1.json"
GRC_CFG = ROOT / "config" / "strategies" / "grc_v1.json"
FINAL = ("CLOSED", "NO_SIGNAL", "UNFILLED", "EXPIRED")


def _now_ny():
    return pd.Timestamp.now(tz="America/New_York")


def _utc_now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _norm_px(df):
    df = df.copy()
    df.index = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
    return df


# ------------------------------------------------------------------ shared state machine
def advance(rec: dict, prev: dict, t: pd.Timestamp, qualifies, fail_note: str, px, bpx, cal: Calendar, now, cost: float, hold: int,
            pending_note: str = "Waiting for the event details") -> tuple[str, str]:
    """qualifies: True/False, or None if the event's own condition is not yet known (e.g. EPS not reported)."""
    day_done = lambda d: (d.date() < now.date()) or (d.date() == now.date() and now.time() >= pd.Timestamp("16:20").time())  # noqa: E731
    if not time_known(t):
        return "NO_SIGNAL", "Announcement time unknown (excluded by rule)"
    if t > now:
        return "UPCOMING", "Not yet published"
    if qualifies is None:
        return "WATCH", pending_note
    ci = confirmation_session(t, cal)
    if ci is None:
        return ("WATCH", "Waiting for the first full session after publication") if qualifies else ("NO_SIGNAL", fail_note)
    cday = cal.days[ci]
    rec["confirmation_day"] = str(cday.date())
    if not qualifies:
        return "NO_SIGNAL", fail_note
    if not day_done(cday) or cday not in px.index:
        return "WATCH", f"Confirmation session {cday.date()} in progress"
    p_prev = float(px.loc[:cday].iloc[-2]["Close"])
    s_ret = float(px.at[cday, "Close"]) / p_prev - 1
    b_ret = None
    if cday in bpx.index:
        b_ret = float(bpx.at[cday, "Close"]) / float(bpx.loc[:cday].iloc[-2]["Close"]) - 1
    rec.update({"stock_cc": s_ret, "bench_cc": b_ret, "rel_react": (s_ret - b_ret) if b_ret is not None else None, "prev_close": p_prev})
    if rec["rel_react"] is None or rec["rel_react"] <= 0:
        return "NO_SIGNAL", "No sector-relative confirmation in the first full session"
    ei = ci + 1
    entry_day = cal.days[ei] if ei < len(cal.days) else None
    seen = pd.Timestamp(rec["first_seen"]).tz_convert("America/New_York")
    if entry_day is None:  # entry session is after the last session we have data for
        return "ENTRY_CANDIDATE", "Signal confirmed: paper entry at the next regular-session open (+10 bps)"
    entry_open_ts = pd.Timestamp(f"{entry_day.date()} 09:30", tz="America/New_York")
    if seen > entry_open_ts and not prev.get("entry_day"):
        return "EXPIRED", "Our system first observed this signal after the entry open; not a valid live alert"
    if entry_day not in px.index or not np.isfinite(px.at[entry_day, "Open"]):
        if now.date() <= entry_day.date() and not day_done(entry_day):
            return "ENTRY_CANDIDATE", f"Paper entry at the open on {entry_day.date()}"
        return "UNFILLED", "No opening price on the entry session"
    o = float(px.at[entry_day, "Open"])
    rec.update({"entry_day": str(entry_day.date()), "entry_px": o, "entry_fill": o * (1 + cost)})
    xi = cal.shift(ei, hold - 1)
    exit_day = cal.days[xi] if xi is not None else None
    rec["exit_rule"] = f"Sell at the close of session {hold} counting entry day as 1 (-{cost * 1e4:.0f} bps)"
    last = float(px.iloc[-1]["Close"])
    k = sum(1 for d in cal.days[ei:] if d <= px.index[-1])
    if exit_day is not None and exit_day in px.index and day_done(exit_day):
        xc = float(px.at[exit_day, "Close"])
        dv = px["Dividends"] if "Dividends" in px else None
        dsum = float(dv[(dv.index > entry_day) & (dv.index <= exit_day)].sum()) if dv is not None else 0.0
        net = (xc * (1 - cost) + dsum - o * (1 + cost)) / (o * (1 + cost))
        rec.update({"exit_day": str(exit_day.date()), "exit_px": xc, "dividends": dsum, "net_return": net, "win": net > 0})
        return "CLOSED", f"Closed: net return {net * 100:+.2f}%"
    if exit_day is not None and str(exit_day.date()) == str(now.date()):
        rec.update({"exit_day": str(exit_day.date()), "mark": last, "unrealized": last * (1 - cost) / (o * (1 + cost)) - 1})
        return "EXIT_DUE", "Exit at today's close"
    rec.update({"exit_day": str(exit_day.date()) if exit_day is not None else None, "session": min(k, hold), "mark": last,
                "unrealized": last * (1 - cost) / (o * (1 + cost)) - 1})
    return "POSITION_OPEN", f"Paper position open (session {min(k, hold)} of {hold})"


# ------------------------------------------------------------------ GRC headline extractor (deterministic)
UP = r"(?:rais(?:es|ed|ing)|lift(?:s|ed)?|boost(?:s|ed)?|increas(?:es|ed)|hik(?:es|ed)|ups|upgrad(?:es|ed))"
DOWN = r"(?:cut(?:s)?|lower(?:s|ed)?|reduc(?:es|ed)|slash(?:es|ed)?|trim(?:s|med)?|withdraw(?:s|n)?|suspend(?:s|ed)?)"
KEEP = r"(?:reaffirm(?:s|ed)?|maintain(?:s|ed)?|reiterat(?:es|ed)|confirm(?:s|ed)|affirm(?:s|ed))"
GUIDE = r"(?:guidance|outlook|forecast|view|targets?|expectations|projections?)"
RX = {k: re.compile(rf"\b{v}\b[^.;:|]{{0,60}}?\b{GUIDE}\b|\b{GUIDE}\b[^.;:|]{{0,25}}?\b{v}\b", re.I) for k, v in (("RAISE", UP), ("LOWER", DOWN), ("REAFFIRM", KEEP))}
FULLYEAR = re.compile(r"\b(?:full[- ]year|annual|fiscal(?:\s+year)?|FY\s?'?\d{2,4}|20\d{2}|year[- ]end|whole[- ]year)\b", re.I)
QUARTER = re.compile(r"\b(?:quarter(?:ly)?|Q[1-4])\b", re.I)
METRICS = {"revenue": r"\b(?:revenue|sales|net sales)\b", "eps": r"\b(?:EPS|earnings per share|earnings|profit)\b", "ebitda": r"\bEBITDA\b",
           "margin": r"\bmargins?\b", "fcf": r"\b(?:free cash flow|FCF)\b"}
NOT_GUIDANCE = re.compile(r"\b(?:dividend|price target|rating|stake|capital|funding|prices for|price of|minimum wage|interest rate)\b", re.I)


def classify_headline(title: str) -> dict:
    t = unicodedata.normalize("NFKC", title or "")
    kinds = [k for k, rx in RX.items() if rx.search(t)]
    kind = "MIXED" if len(kinds) > 1 else (kinds[0] if kinds else None)
    analyst = bool(re.search(r"\b(?:analysts?|upgrade[sd]?|downgrade[sd]?|price targets?|price forecasts?|ratings?)\b", t, re.I))
    # forecasts about markets/commodities/economy (often issued by banks) are not the company's own guidance
    analyst = analyst or bool(re.search(r"\b(?:brent|wti|crude|oil price|gold price|copper|S&P 500 (?:target|forecast)|GDP|inflation|rate[- ]cut|Fed|"
                                        r"(?:forecast|target|outlook) (?:for|on) (?!(?:its|the company|full|fiscal|annual|20\d\d)\b))", t, re.I))
    if kind and NOT_GUIDANCE.search(t) and not re.search(GUIDE, t, re.I):
        kind = None
    scope = "full-year" if FULLYEAR.search(t) else ("quarter" if QUARTER.search(t) else "unspecified")
    basis = "adjusted (non-GAAP)" if re.search(r"\b(?:adjusted|non-GAAP|core)\b", t, re.I) else ("GAAP" if re.search(r"\bGAAP\b", t) else "unspecified")
    return {"kind": kind, "scope": scope, "basis": basis, "metrics": [m for m, rx in METRICS.items() if re.search(rx, t, re.I)],
            "third_party": analyst}


_SUFFIX = re.compile(r"\b(?:inc|incorporated|corp|corporation|co|company|plc|ltd|limited|holdings?|group|the|n\.?v|s\.?a|lp|llc|class [a-c])\b\.?", re.I)


def _name_keys(name: str) -> list[str]:
    n = unicodedata.normalize("NFKC", name or "").replace("&", " and ")
    n = re.sub(r"[^\w\s]", " ", _SUFFIX.sub(" ", n))
    n = re.sub(r"\s+", " ", n).strip().lower()
    return [n] if len(n) >= 4 else []


def match_company(title: str, index: list[tuple[str, str, re.Pattern]]):
    """Exact word-bounded match of a normalized S&P 500 company name at the start of the headline (or a ticker in
    '(NYSE: XYZ)' form anywhere). Returns (ticker, how) or (None, None). Ambiguous matches are rejected."""
    tick = re.search(r"\((?:NYSE|NASDAQ|Nasdaq|NYSE American|Cboe)\s*:\s*([A-Z.]{1,6})\)", title)
    if tick:
        return tick.group(1).replace(".", "-"), "ticker in headline"
    head = re.sub(r"[^\w\s]", " ", unicodedata.normalize("NFKC", title).replace("&", " and ").lower())
    head = re.sub(r"\s+", " ", head).strip()
    hits = [(s, k) for s, k, rx in index if rx.match(head)]
    if len(hits) == 1:
        return hits[0][0], f"name '{hits[0][1]}'"
    if len(hits) > 1:  # prefer the longest name if one dominates
        hits.sort(key=lambda x: -len(x[1]))
        if len(hits[0][1]) > len(hits[1][1]):
            return hits[0][0], f"name '{hits[0][1]}'"
    return None, None


def grc_scan(members: dict, google_news, log=print) -> list[dict]:
    cfg = json.loads(GRC_CFG.read_text())
    idx = []
    for s, m in members.items():
        if "SPX" in (m.get("idx") or []):
            for k in _name_keys(m.get("n") or ""):
                idx.append((s, k, re.compile(rf"(?:{re.escape(k)})\b")))
    found, seen = [], set()
    for q in cfg["queries"]:
        try:
            items = google_news(q + " when:2d", 100)
        except Exception as e:
            log(f"grc: query failed: {e}")
            continue
        for it in items:
            c = classify_headline(it["title"])
            if c["kind"] is None:
                continue
            s, how = match_company(it["title"], idx)
            if not s or s not in members:
                continue
            key = (s, (it.get("published") or "")[:10], c["kind"])
            if key in seen:
                continue
            seen.add(key)
            found.append({"ticker": s, "headline": it["title"], "link": it.get("link"), "outlet": it.get("source"),
                          "published": it.get("published"), "match": how, **c})
    log(f"grc: {len(found)} guidance headlines matched to S&P 500 companies")
    return found


# ------------------------------------------------------------------ main entry
def run_live(members: dict, bars: dict, data_dir: Path, ledger_dir: Path | None, log=print, google_news=None) -> dict:
    import yfinance as yf

    cfg = json.loads(CFG.read_text())
    hashes = {"EBSC": hashlib.sha256(CFG.read_bytes()).hexdigest()[:16],
              "GRC": hashlib.sha256(GRC_CFG.read_bytes()).hexdigest()[:16] if GRC_CFG.exists() else None}
    smap = cfg["confirmation"]["sector_benchmark"]
    hold = cfg["exit"]["hold_sessions"]
    cost = cfg["execution"]["costs_bps_per_side"]["base"] / 1e4
    if "SPY" not in bars:
        log("strat-live: no SPY bars; skipping")
        return {}
    now = _now_ny()
    cal = Calendar(list(pd.DatetimeIndex(bars["SPY"].index).tz_localize(None).normalize()))
    idx = json.loads((data_dir / "index.json").read_text()) if (data_dir / "index.json").exists() else {"cols": [], "rows": {}}
    ci_ = idx["cols"].index("earn") if "earn" in idx["cols"] else None
    state_path = data_dir / "strat_live_state.json"
    st = json.loads(state_path.read_text()) if state_path.exists() else {"events": {}}
    new_records = []

    def bench_for(s):
        etf = smap.get(members[s].get("sec"), "SPY")
        return etf if etf in bars else "SPY"

    def record(eid, rec, state, note):
        prev = st["events"].get(eid, {})
        rec["state"], rec["note"], rec["observed_at"] = state, note, _utc_now()
        changed = prev.get("state") != state or (state in ("POSITION_OPEN", "EXIT_DUE") and prev.get("session") != rec.get("session"))
        st["events"][eid] = rec
        if changed:
            new_records.append(rec)

    # ---------------- EBSC
    cands = {v["ticker"] for v in st["events"].values() if v.get("strategy", "EBSC") == "EBSC" and v["state"] not in FINAL}
    lo, hi = (now - timedelta(days=25)).strftime("%Y-%m-%d"), (now + timedelta(days=3)).strftime("%Y-%m-%d")
    for s, m in members.items():
        if "SPX" in (m.get("idx") or []):
            r = idx["rows"].get(s)
            e = r[ci_] if r and ci_ is not None else None
            if e and lo <= e <= hi:
                cands.add(s)
    log(f"strat-live: EBSC {len(cands)} candidates")
    for s in sorted(cands):
        if s not in bars or s not in members:
            continue
        try:
            ed = yf.Ticker(s).get_earnings_dates(limit=4)
        except Exception as ex:
            log(f"strat-live: {s} earnings fetch failed: {ex}")
            continue
        if ed is None or ed.empty:
            continue
        px, etf = _norm_px(bars[s]), bench_for(s)
        bpx = _norm_px(bars[etf])
        for ts, row in ed.iterrows():
            t = to_ny(ts)
            if t < now - pd.Timedelta(days=30) or t > now + pd.Timedelta(days=4):
                continue
            eid = f"{s}|{t.isoformat()}"
            prev = st["events"].get(eid, {})
            est = None if pd.isna(row.get("EPS Estimate")) else float(row["EPS Estimate"])
            rep = None if pd.isna(row.get("Reported EPS")) else float(row["Reported EPS"])
            rec = {"id": eid, "strategy": "EBSC", "ticker": s, "name": members[s].get("n"), "sector": members[s].get("sec"), "bench": etf,
                   "published": t.isoformat(), "source": "Yahoo Finance earnings calendar", "eps_est": est, "eps_rep": rep,
                   "first_seen": prev.get("first_seen") or _utc_now(), "config_version": cfg["version"], "config_sha256_16": hashes["EBSC"],
                   "probability": None, "probability_note": "Probability unavailable: model not promoted by the research test"}
            q = None if (est is None or rep is None) else rep > est
            stt, note = advance(rec, prev, t, q, "Missed or matched the estimate", px, bpx, cal, now, cost, hold, "Published; waiting for reported EPS")
            if rec.get("prev_close") and est is not None and rep is not None:
                rec["surprise_px"] = (rep - est) / rec["prev_close"] * 100
            record(eid, rec, stt, note)

    # ---------------- GRC (forward-only)
    if google_news is not None and GRC_CFG.exists():
        gcfg = json.loads(GRC_CFG.read_text())
        try:
            heads = grc_scan(members, google_news, log)
        except Exception as e:
            log(f"grc scan failed: {e}")
            heads = []
        for h in heads:
            if not h.get("published"):
                continue
            t = pd.Timestamp(h["published"]).tz_convert("America/New_York")
            eid = f"GRC|{h['ticker']}|{t.date()}|{h['kind']}"
            if eid in st["events"]:
                continue  # first observation wins; later sightings never rewrite it
            st["events"][eid] = {"id": eid, "strategy": "GRC", "ticker": h["ticker"], "published": t.isoformat(), "first_seen": _utc_now(),
                                 "state": "NEW", "headline": h}
        for eid, ev in list(st["events"].items()):
            if ev.get("strategy") != "GRC" or ev["state"] in FINAL:
                continue
            s = ev["ticker"]
            if s not in bars or s not in members:
                continue
            h = ev["headline"]
            c = classify_headline(h["headline"])
            changed = {k: [h.get(k), c[k]] for k in ("kind", "scope", "basis", "third_party") if h.get(k) != c[k]}
            if changed:  # extractor revised: keep the original classification on record, append a correction
                ev.setdefault("corrections", []).append({"at": _utc_now(), "extractor": gcfg["version"], "changed": changed})
                h = ev["headline"] = {**h, **c}
            t = pd.Timestamp(ev["published"]).tz_convert("America/New_York")
            px, etf = _norm_px(bars[s]), bench_for(s)
            rec = {**ev, "name": members[s].get("n"), "sector": members[s].get("sec"), "bench": etf, "source": f"{h.get('outlet') or 'press release'} via Google News",
                   "config_version": gcfg["version"], "config_sha256_16": hashes["GRC"], "probability": None,
                   "probability_note": "Unmeasured: forward-only ledger, no historical test is possible"}
            ok = h["kind"] == "RAISE" and h["scope"] == "full-year" and not h["third_party"]
            why = ("Third-party forecast or analyst item, not company guidance" if h["third_party"] else "Guidance lowered" if h["kind"] == "LOWER"
                   else "Guidance reaffirmed, not raised" if h["kind"] == "REAFFIRM" else "Mixed raise/cut headline" if h["kind"] == "MIXED"
                   else "Not a full-year guidance raise")
            stt, note = advance(rec, ev, t, ok, why, px, _norm_px(bars[etf]), cal, now, gcfg["hold_sessions_cost_bps"][1] / 1e4, gcfg["hold_sessions_cost_bps"][0])
            if changed:
                note = f"Reclassified by extractor v{gcfg['version']} ({', '.join(f'{k}: {a} -> {b}' for k, (a, b) in changed.items())}). " + note
            record(eid, rec, stt, note)

    cutoff = (now - timedelta(days=45)).isoformat()
    st["events"] = {k: v for k, v in st["events"].items() if v["published"] >= cutoff or v["state"] not in FINAL}
    state_path.write_text(json.dumps(st, default=str))
    current = sorted(st["events"].values(), key=lambda v: v["published"], reverse=True)
    out = {"generated": _utc_now(), "strategies": {"EBSC": {"config_version": cfg["version"], "config_sha256_16": hashes["EBSC"]},
                                                  "GRC": {"config_sha256_16": hashes["GRC"]}},
           "config_version": cfg["version"], "config_sha256_16": hashes["EBSC"], "events": [e for e in current if e["state"] != "NEW"]}
    (data_dir / "strat_live.json").write_text(json.dumps(out, default=str))
    if ledger_dir is not None and new_records:
        ld = ledger_dir / "alerts"
        ld.mkdir(parents=True, exist_ok=True)
        for strat in ("EBSC", "GRC"):
            recs = [r for r in new_records if r.get("strategy") == strat]
            if recs:
                with open(ld / f"{strat.lower()}_v1.jsonl", "a") as f:
                    for r in recs:
                        f.write(json.dumps(r, default=str) + "\n")
        (ld / "current.json").write_text(json.dumps(out, default=str))
    log(f"strat-live: {len(current)} tracked, {len(new_records)} new ledger records")
    return out
