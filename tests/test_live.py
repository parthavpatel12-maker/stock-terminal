"""Live ledger: headline extractor, company matcher and the EBSC/GRC state machines on simulated prices."""
import json
import re
import sys
import types
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
fake_yf = types.ModuleType("yfinance")
EVENTS = {}
fake_yf.Ticker = lambda s: types.SimpleNamespace(get_earnings_dates=lambda limit=4: EVENTS.get(s, pd.DataFrame()))
sys.modules["yfinance"] = fake_yf
import strat_live as L  # noqa: E402


@pytest.mark.parametrize("title,kind,scope", [
    ("Acme Corp raises full-year 2026 revenue guidance after strong quarter", "RAISE", "full-year"),
    ("Acme lifts annual profit forecast as demand surges", "RAISE", "full-year"),
    ("Acme Reports Third Quarter Results; Raises Fiscal 2026 Outlook", "RAISE", "full-year"),
    ("Acme cuts full-year outlook on weak demand", "LOWER", "full-year"),
    ("Acme reaffirms 2026 guidance", "REAFFIRM", "full-year"),
    ("Acme raises quarterly dividend by 5%", None, "quarter"),
    ("Acme raises $500 million in debt offering", None, "unspecified"),
    ("Acme raises Q4 revenue guidance", "RAISE", "quarter"),
    ("Acme raises full-year sales outlook but cuts margin forecast", "MIXED", "full-year"),
    ("Textron raises full-year profit forecast as aircraft deliveries climb", "RAISE", "full-year"),
    ("Cintas stock: Company raises fiscal 2027 revenue guidance", "RAISE", "full-year"),
])
def test_classify(title, kind, scope):
    c = L.classify_headline(title)
    assert c["kind"] == kind and c["scope"] == scope


@pytest.mark.parametrize("title", [
    "Goldman Sachs Lifts December 2026 Brent Price Forecast to $90/bbl",   # real false positive from the first live run
    "Morgan Stanley raises FrontView REIT price target to $21",
    "JPMorgan raises S&P 500 target for 2027",
    "Citi lifts gold price forecast for 2026",
])
def test_third_party_forecasts_flagged(title):
    assert L.classify_headline(title)["third_party"]


def test_own_guidance_not_flagged_third_party():
    for t in ("Constellation Energy Raises Full-Year Earnings Guidance", "Acme raises outlook for fiscal 2026",
              "Acme raises forecast for full-year sales"):
        assert not L.classify_headline(t)["third_party"], t


def test_classify_flags_analyst_items_and_basis():
    assert L.classify_headline("Analyst raises Acme price target, sees upside to 2026 outlook")["third_party"]
    assert L.classify_headline("Acme raises 2026 adjusted EPS guidance")["basis"] == "adjusted (non-GAAP)"


def _index(names):
    out = []
    for s, n in names.items():
        for k in L._name_keys(n):
            out.append((s, k, re.compile(rf"(?:{re.escape(k)})\b")))
    return out


def test_match_company():
    idx = _index({"META": "Meta Platforms", "GE": "GE Aerospace", "GEV": "GE Vernova", "AA": "Apple Inc.", "AMT": "American Tower"})
    assert L.match_company("Meta Platforms raises full-year capex outlook", idx)[0] == "META"
    assert L.match_company("GE Vernova raises 2026 outlook", idx)[0] == "GEV"
    assert L.match_company("Applebee's raises guidance", idx)[0] is None        # word boundary: 'apple' != 'applebee'
    assert L.match_company("Shares rise as Apple Inc. raises outlook", idx)[0] is None  # must lead the headline
    assert L.match_company("Foo Co (NYSE: XYZ) raises 2026 guidance", idx)[0] == "XYZ"


def _setup(tmp_path, stock, pub, first_seen_offset_days=1):
    now = pd.Timestamp.now(tz="America/New_York")
    days = pd.bdate_range(end=now.normalize() - pd.Timedelta(days=1), periods=40)
    bars = lambda v: pd.DataFrame({"Open": v, "Close": v, "Volume": 1e7}, index=days)  # noqa: E731
    B = {"SPY": bars(np.linspace(400, 410, 40)), "XLK": bars(np.full(40, 200.0)), "AAA": bars(stock(days)), "BBB": bars(np.full(40, 50.0))}
    members = {"AAA": {"n": "Alpha Widgets Inc.", "sec": "Information Technology", "idx": ["SPX"]},
               "BBB": {"n": "Beta Corp", "sec": "Information Technology", "idx": ["SPX"]}}
    (tmp_path / "index.json").write_text(json.dumps({"cols": ["earn"], "rows": {}}))
    return days, B, members


def test_grc_raise_confirmed_opens_position_and_appends_once(tmp_path):
    def stock(days):
        v = np.full(len(days), 100.0); v[len(days) - 6:] = 103.0; return v
    days, B, members = _setup(tmp_path, stock, None)
    k = len(days) - 6
    pub = pd.Timestamp(f"{days[k].date()} 07:05", tz="America/New_York").tz_convert("UTC").isoformat()
    heads = [{"title": "Alpha Widgets raises full-year 2026 revenue guidance", "link": "x", "source": "PR Newswire", "published": pub},
             {"title": "Beta Corp cuts full-year outlook", "link": "y", "source": "Business Wire", "published": pub}]
    gn = lambda q, n: heads  # noqa: E731
    # pre-seed: our system saw the AAA item the day before entry (so it is a valid live alert)
    st = {"events": {f"GRC|AAA|{days[k].date()}|RAISE": {"id": f"GRC|AAA|{days[k].date()}|RAISE", "strategy": "GRC", "ticker": "AAA",
          "published": pd.Timestamp(pub).tz_convert("America/New_York").isoformat(), "first_seen": pd.Timestamp(pub).isoformat(), "state": "NEW",
          "headline": {**L.classify_headline(heads[0]["title"]), "ticker": "AAA", "headline": heads[0]["title"], "outlet": "PR Newswire", "published": pub}}}}
    (tmp_path / "strat_live_state.json").write_text(json.dumps(st))
    led = tmp_path / "ledger"
    out = L.run_live(members, B, tmp_path, led, lambda *a: None, google_news=gn)
    ev = {e["ticker"]: e for e in out["events"] if e["strategy"] == "GRC"}
    assert ev["AAA"]["state"] == "POSITION_OPEN" and ev["AAA"]["entry_px"] == 103.0
    assert ev["AAA"]["rel_react"] == pytest.approx(0.03)
    assert ev["BBB"]["state"] == "NO_SIGNAL" and "lowered" in ev["BBB"]["note"]
    n1 = (led / "alerts" / "grc_v1.jsonl").read_text().count("\n")
    L.run_live(members, B, tmp_path, led, lambda *a: None, google_news=gn)
    assert (led / "alerts" / "grc_v1.jsonl").read_text().count("\n") == n1   # no state change -> nothing appended


def test_grc_seen_after_entry_open_is_expired(tmp_path):
    def stock(days):
        v = np.full(len(days), 100.0); v[len(days) - 6:] = 103.0; return v
    days, B, members = _setup(tmp_path, stock, None)
    k = len(days) - 6
    pub = pd.Timestamp(f"{days[k].date()} 07:05", tz="America/New_York").tz_convert("UTC").isoformat()
    gn = lambda q, n: [{"title": "Alpha Widgets raises full-year 2026 outlook", "link": "x", "source": "GlobeNewswire", "published": pub}]  # noqa: E731
    out = L.run_live(members, B, tmp_path, None, lambda *a: None, google_news=gn)   # first seen = now, long after entry
    e = [e for e in out["events"] if e["strategy"] == "GRC"][0]
    assert e["state"] == "EXPIRED"


def test_ebsc_beat_and_miss(tmp_path):
    def stock(days):
        v = np.full(len(days), 100.0); v[len(days) - 6:] = 103.0; v[len(days) - 3:] = 106.0; return v
    days, B, members = _setup(tmp_path, stock, None)
    k = len(days) - 6
    pub = pd.Timestamp(f"{days[k].date()} 07:00", tz="America/New_York")
    pub2 = pd.Timestamp(f"{days[k].date()} 16:05", tz="America/New_York")
    EVENTS["AAA"] = pd.DataFrame({"EPS Estimate": [1.0], "Reported EPS": [1.2]}, index=pd.DatetimeIndex([pub]))
    EVENTS["BBB"] = pd.DataFrame({"EPS Estimate": [1.0], "Reported EPS": [0.9]}, index=pd.DatetimeIndex([pub2]))
    (tmp_path / "index.json").write_text(json.dumps({"cols": ["earn"], "rows": {"AAA": [str(days[k].date())], "BBB": [str(days[k].date())]}}))
    st = {"events": {f"AAA|{pub.isoformat()}": {"first_seen": (pub - pd.Timedelta(days=1)).isoformat(), "state": "UPCOMING", "published": pub.isoformat(), "ticker": "AAA"}}}
    (tmp_path / "strat_live_state.json").write_text(json.dumps(st))
    out = L.run_live(members, B, tmp_path, None, lambda *a: None)
    ev = {e["ticker"]: e for e in out["events"]}
    assert ev["AAA"]["state"] == "POSITION_OPEN" and ev["AAA"]["session"] == 5
    assert ev["AAA"]["unrealized"] == pytest.approx(106 * 0.999 / (103 * 1.001) - 1)
    assert ev["AAA"]["surprise_px"] == pytest.approx(0.2)
    assert ev["BBB"]["state"] == "NO_SIGNAL"


def test_extractor_revision_appends_correction_not_rewrite(tmp_path):
    def stock(days):
        return np.full(len(days), 100.0)
    days, B, members = _setup(tmp_path, stock, None)
    members["GS"] = {"n": "Goldman Sachs", "sec": "Financials", "idx": ["SPX"]}
    B["GS"] = B["BBB"]; B["XLF"] = B["XLK"]
    title = "Goldman Sachs Lifts December 2026 Brent Price Forecast to $90/bbl"
    pub = pd.Timestamp(f"{days[-1].date()} 20:00", tz="America/New_York")
    old_cls = {"kind": "RAISE", "scope": "full-year", "basis": "unspecified", "metrics": [], "third_party": False}  # v1.0.0 output
    eid = f"GRC|GS|{pub.date()}|RAISE"
    st = {"events": {eid: {"id": eid, "strategy": "GRC", "ticker": "GS", "published": pub.isoformat(), "first_seen": pub.isoformat(),
                           "state": "WATCH", "headline": {**old_cls, "headline": title, "ticker": "GS"}}}}
    (tmp_path / "strat_live_state.json").write_text(json.dumps(st))
    led = tmp_path / "ledger"
    out = L.run_live(members, B, tmp_path, led, lambda *a: None, google_news=lambda q, n: [])
    e = [x for x in out["events"] if x["id"] == eid][0]
    assert e["state"] == "NO_SIGNAL" and e["note"].startswith("Reclassified by extractor")
    assert e["corrections"][0]["changed"]["third_party"] == [False, True]
    assert (led / "alerts" / "grc_v1.jsonl").read_text().count("\n") == 1   # appended, nothing rewritten
