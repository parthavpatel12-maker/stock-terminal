"""Hand-calculated checks for the value engine (every expected number below is worked out in the comments)."""
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import value_engine as V  # noqa: E402

CFG = json.loads(V.CFG_PATH.read_text())


def test_zero_growth_perpetuity_equals_fcff_over_wacc():
    # revenue 1000, margin 10% -> FCFF 100 every year, g = gT = 0, WACC 10%
    # 10-year annuity PV + TV/(1.1^10) = 100/0.10 = 1000 exactly
    d = V.dcf(1000, 0.0, 0.0, 0.10, 0.10)
    assert d["ev"] == pytest.approx(1000.0, rel=1e-12)
    # PV of explicit years = 100 * (1 - 1.1^-10) / 0.1 = 614.4567105704681
    assert d["pv_explicit"] == pytest.approx(614.4567105704681, rel=1e-12)
    assert d["terminal_value"] == pytest.approx(1000.0)


def test_growing_perpetuity_matches_gordon():
    # g0 = gT = 3%: constant growth from year 1. EV = FCFF_1 / (W - g) = (1000*1.03*0.1)/(0.09-0.03) = 103/0.06 = 1716.666...
    d = V.dcf(1000, 0.03, 0.03, 0.10, 0.09)
    assert d["ev"] == pytest.approx(103 / 0.06, rel=1e-12)


def test_fade_path():
    # g0 10%, gT 0%: years 1-5 at 10%, year 6 at 8%, 7 at 6%, 8 at 4%, 9 at 2%, 10 at 0%
    r = V.revenue_path(100, 0.10, 0.0)
    assert r[4] == pytest.approx(100 * 1.1 ** 5)
    assert r[5] == pytest.approx(100 * 1.1 ** 5 * 1.08)
    assert r[9] == pytest.approx(r[8])


def test_bridge_hand_calc():
    # EV 1000 + cash 200 - debt 300 - minority 50 - preferred 0 = 850 ; / 10 shares = 85.00
    b = V.bridge(1000, 200, 300, 50, 0, 10)
    assert b["equity"] == 850 and b["per_share"] == 85.0


def test_wacc_hand_calc():
    # ke = 4% + 1.2 x 5% = 10% ; kd after tax = 6% x (1 - 25%) = 4.5% ; weights 800/200 -> 0.8 x 10% + 0.2 x 4.5% = 8.9%
    w = V.wacc_calc(0.04, 1.2, 0.05, 0.06, 0.25, 800, 200)
    assert w["cost_of_equity"] == pytest.approx(0.10)
    assert w["wacc"] == pytest.approx(0.089)


def test_wacc_must_exceed_terminal_growth():
    with pytest.raises(ValueError):
        V.dcf(1000, 0.05, 0.05, 0.1, 0.05)


def test_reverse_dcf_recovers_growth():
    # build a price from g0 = 7%, then solve back for it
    price = V.bridge(V.dcf(500, 0.07, 0.025, 0.12, 0.085)["ev"], 50, 120, 0, 0, 20)["per_share"]
    r = V.reverse_growth(price, 500, 0.025, 0.12, 0.085, 50, 120, 0, 0, 20)
    assert r["bound"] is None and r["g"] == pytest.approx(0.07, abs=1e-8)


def test_reverse_dcf_reports_bounds():
    r = V.reverse_growth(1e9, 500, 0.025, 0.12, 0.085, 50, 120, 0, 0, 20)
    assert r["bound"] == "above"


@pytest.mark.parametrize("sector,industry,special", [
    ("Financials", "Diversified Banks", True), ("Financials", "Property & Casualty Insurance", True),
    ("Real Estate", "Data Center REITs", True), ("Real Estate", "Real Estate Services", False),
    ("Financials", "Transaction & Payment Processing Services", False), ("Financials", "Financial Exchanges & Data", False),
    ("Information Technology", "Semiconductors", False), ("Financial Services", "Banks - Regional", True),
])
def test_routing(sector, industry, special):
    assert V.is_specialized(sector, industry, CFG) is special


def _company(sector="Information Technology", industry="Application Software", cfo=(150, 165, 180, 200), capex=(-30, -33, -36, -40)):
    cols = ["2025-12-31", "2024-12-31", "2023-12-31", "2022-12-31"]
    inc = {"cols": ["TTM"] + cols, "rows": [
        ["Revenue", "Total Revenue", [1100, 1000, 900, 820, 750]],
        ["Gross profit", "Gross Profit", [660, 600, 540, 492, 450]],
        ["Operating income", "Operating Income", [220, 200, 180, 164, 150]],
        ["EBITDA", "EBITDA", [260, 240, 215, 195, 180]],
        ["Interest expense", "Interest Expense", [10, 10, 10, 10, 10]],
        ["Pretax income", "Pretax Income", [210, 190, 170, 154, 140]],
        ["Income tax", "Tax Provision", [42, 38, 34, 30.8, 28]],
        ["Net income", "Net Income", [168, 152, 136, 123.2, 112]]]}
    cf = {"cols": ["TTM"] + cols, "rows": [
        ["Operating cash flow", "Operating Cash Flow", [210] + list(cfo)[::-1]],
        ["Capital expenditure", "Capital Expenditure", [-42] + list(capex)[::-1]],
        ["Free cash flow", "Free Cash Flow", [168] + [a + b for a, b in zip(list(cfo)[::-1], list(capex)[::-1])]],
        ["SBC", "Stock Based Compensation", [20, 18, 16, 15, 14]]]}
    bal = {"cols": cols, "rows": [
        ["Cash + ST", "Cash Cash Equivalents And Short Term Investments", [300, 250, 200, 180]],
        ["Total debt", "Total Debt", [200, 200, 200, 200]],
        ["Equity", "Stockholders Equity", [800, 700, 620, 560]],
        ["Shares", "Ordinary Shares Number", [100, 100.5, 101, 101.5]]]}
    return {"s": "TEST", "type": "EQUITY", "name": "Test Co", "gics": [sector, industry],
            "quote": {"p": 40.0, "sh": 100.0, "mc": 4000.0, "beta": 1.1, "asof": "2026-11-27"},
            "fin": {"annual": {"income": inc, "balance": bal, "cash": cf}}}


def test_full_company_consistent():
    v = V.value_company(_company(), 0.045, CFG)
    assert v["status"] == "OK"
    # tax = 38/190 = 0.20 (all years 0.20) ; FCFF FY2025 = 200 + 10*(1-0.2) - 40 = 168 ; margin 168/1000 = 16.8%
    h = {x["fy"]: x for x in v["history"]}
    assert v["inputs"]["tax_rate"]["value"] == pytest.approx(0.20)
    assert h["2025-12-31"]["fcff"] == pytest.approx(168.0)
    # median of 4 margins: (150+8-30)/750=.170667 (165+8-33)/820=.170732 (180+8-36)/900=.168889 (168)/1000=.168 -> median (.168889+.170667)/2
    assert v["inputs"]["fcff_margin"]["value"] == pytest.approx((152 / 900 + 128 / 750) / 2)
    b, base, bull = (v["scenarios"][k]["per_share"] for k in ("bear", "base", "bull"))
    assert b < base < bull
    # bridge: equity = EV + 300 - 200 ; per share / 100
    assert v["bridge"]["equity"] == pytest.approx(v["scenarios"]["base"]["ev"] + 100)
    # the reverse-DCF growth reproduces the price
    bs = v["scenarios"]["base"]
    g = v["reverse_dcf"]["implied_g0"]
    px = V.bridge(V.dcf(1100, g, bs["gT"], bs["margin"], bs["wacc"])["ev"], 300, 200, 0, 0, 100)["per_share"]
    assert px == pytest.approx(40.0, rel=1e-6)
    assert bs["gT"] <= 0.045
    q = {c["id"]: c for c in v["quality"]["checks"]}
    assert q["fcf_positive"]["pass"] and q["leverage"]["pass"] and q["dilution"]["pass"]  # net cash; shares shrinking
    # ROIC by year: 160/700=.2286, 144/650=.2215, 131.2/620=.2116, 120/580=.2069 -> median = (.2215+.2116)/2
    assert q["roic"]["value"] == pytest.approx((144 / 650 + 131.2 / 620) / 2)


def test_bank_is_routed_not_valued():
    v = V.value_company(_company("Financials", "Regional Banks"), 0.045, CFG)
    assert v["status"] == "SPECIALIZED_VALUATION_REQUIRED" and "scenarios" not in v


def test_negative_fcff_not_valued():
    v = V.value_company(_company(cfo=(10, 10, 10, 10), capex=(-60, -60, -60, -60)), 0.045, CFG)
    assert v["status"] == "NEGATIVE_FCFF" and "scenarios" not in v


def test_insufficient_history():
    c = _company()
    for st_ in c["fin"]["annual"].values():
        st_["cols"] = st_["cols"][:3]
        for r in st_["rows"]:
            r[2] = r[2][:3]
    assert V.value_company(c, 0.045, CFG)["status"] == "INSUFFICIENT_DATA"
