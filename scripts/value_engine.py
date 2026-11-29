"""
Value engine v1: business quality checks + bear/base/bull FCFF DCF, EV->equity bridge, reverse DCF and sensitivities.
Pure, deterministic functions over the per-ticker records the hourly job already stores (data/t/<T>.json).
Every input carries its source line item and period so the UI can show where each number came from.
"""
from __future__ import annotations

import json
import math
import statistics as st
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CFG_PATH = ROOT / "config" / "strategies" / "value_v1.json"
SPECIAL_WORDS = ("bank", "insurance", "reinsurance", "capital markets", "mortgage", "consumer finance", "thrift", "savings",
                 "asset management", "custody", "reit", "real estate investment", "diversified financial", "multi-sector holdings",
                 "financial conglomerates", "brokers")


# ------------------------------------------------------------------ core math (unit-tested by hand)
def revenue_path(r0: float, g0: float, gT: float, years: int = 10) -> list[float]:
    out, r = [], r0
    for t in range(1, years + 1):
        g = g0 if t <= 5 else g0 + (gT - g0) * (t - 5) / 5
        r *= 1 + g
        out.append(r)
    return out


def dcf(r0, g0, gT, margin, wacc, years=10) -> dict:
    if wacc - gT <= 0:
        raise ValueError("WACC must exceed terminal growth")
    rev = revenue_path(r0, g0, gT, years)
    fcff = [x * margin for x in rev]
    disc = [(1 + wacc) ** -t for t in range(1, years + 1)]
    pv = sum(f * d for f, d in zip(fcff, disc))
    tv = fcff[-1] * (1 + gT) / (wacc - gT)
    pv_tv = tv * disc[-1]
    return {"revenue": rev, "fcff": fcff, "discount": disc, "pv_explicit": pv, "terminal_value": tv, "pv_terminal": pv_tv,
            "ev": pv + pv_tv, "terminal_share": pv_tv / (pv + pv_tv) if pv + pv_tv else None}


def bridge(ev, cash, debt, minority=0.0, preferred=0.0, shares=None) -> dict:
    eq = ev + (cash or 0) - (debt or 0) - (minority or 0) - (preferred or 0)
    return {"ev": ev, "plus_cash": cash or 0, "less_debt": debt or 0, "less_minority": minority or 0, "less_preferred": preferred or 0,
            "equity": eq, "shares": shares, "per_share": eq / shares if shares else None}


def wacc_calc(rf, beta, erp, kd_pre, tax, mcap, debt) -> dict:
    ke = rf + beta * erp
    kd = kd_pre * (1 - tax)
    e, d = max(mcap or 0, 0), max(debt or 0, 0)
    we = e / (e + d) if e + d else 1.0
    return {"rf": rf, "beta": beta, "erp": erp, "cost_of_equity": ke, "cost_of_debt_pre": kd_pre, "cost_of_debt_after": kd,
            "weight_equity": we, "weight_debt": 1 - we, "wacc": we * ke + (1 - we) * kd}


def reverse_growth(price, r0, gT, margin, wacc, cash, debt, minority, preferred, shares, lo=-0.30, hi=0.60):
    """Constant years-1..5 growth (same fade) that makes the base per-share value equal the price."""
    f = lambda g: bridge(dcf(r0, g, gT, margin, wacc)["ev"], cash, debt, minority, preferred, shares)["per_share"] - price  # noqa: E731
    flo, fhi = f(lo), f(hi)
    if flo > 0:
        return {"g": lo, "bound": "below"}
    if fhi < 0:
        return {"g": hi, "bound": "above"}
    for _ in range(80):
        mid = (lo + hi) / 2
        if f(mid) > 0:
            hi = mid
        else:
            lo = mid
    return {"g": (lo + hi) / 2, "bound": None}


# ------------------------------------------------------------------ statement helpers
class Stmt:
    def __init__(self, d):
        self.cols = (d or {}).get("cols") or []
        self.rows = {r[1]: r[2] for r in ((d or {}).get("rows") or [])}

    def fy_cols(self):
        return [i for i, c in enumerate(self.cols) if c != "TTM"]

    def get(self, key, i):
        v = self.rows.get(key)
        return v[i] if v and i < len(v) and v[i] is not None and math.isfinite(v[i]) else None

    def series(self, key):  # {col_label: value} for fiscal-year columns
        return {self.cols[i]: self.get(key, i) for i in self.fy_cols() if self.get(key, i) is not None}

    def first(self, *keys):  # latest non-null (TTM or newest FY) and its column
        for k in keys:
            for i in range(len(self.cols)):
                v = self.get(k, i)
                if v is not None:
                    return v, self.cols[i], k
        return None, None, None


def is_specialized(sector, industry, cfg):
    ind = (industry or "").lower()
    if any(x.lower() == ind for x in cfg["routing"]["fcff_ok_financials"]):
        return False
    if (sector or "").lower() in ("real estate",) and ("reit" in ind or ind == ""):
        return True
    if (sector or "").lower() in ("financials", "financial services"):
        return True
    return any(w in ind for w in SPECIAL_WORDS)


def _clamp(x, lo, hi):
    return max(lo, min(hi, x))


def _cagr(series: dict):
    ks = sorted(series)
    if len(ks) < 2 or series[ks[0]] <= 0 or series[ks[-1]] <= 0:
        return None
    years = (datetime.fromisoformat(ks[-1]) - datetime.fromisoformat(ks[0])).days / 365.25
    return (series[ks[-1]] / series[ks[0]]) ** (1 / years) - 1 if years > 0.5 else None


# ------------------------------------------------------------------ one company
def value_company(rec: dict, rf10: float | None, cfg: dict) -> dict:
    A = cfg["assumptions"]
    s = rec.get("s")
    prof = rec.get("profile") or {}
    sector = (rec.get("gics") or [None])[0] if rec.get("gics") else None
    sector = sector or rec.get("sector") or prof.get("sector")
    industry = (rec.get("gics") or [None, None])[1] if rec.get("gics") else None
    industry = industry or rec.get("industry") or prof.get("industry")
    q = rec.get("quote") or {}
    price, shares, mcap, beta = q.get("p"), q.get("sh"), q.get("mc"), q.get("beta")
    edgar = f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={s}&type=10-K&dateb=&owner=include&count=40"
    out = {"s": s, "name": rec.get("name") or prof.get("name"), "sector": sector, "industry": industry, "price": price,
           "price_asof": q.get("asof"), "edgar": edgar, "model_version": cfg["version"], "status": "OK", "notes": []}
    if rec.get("type", "EQUITY") != "EQUITY":
        out["status"] = "NOT_APPLICABLE"
        return out
    if is_specialized(sector, industry, cfg):
        out["status"] = "SPECIALIZED_VALUATION_REQUIRED"
        out["notes"].append(cfg["routing"]["specialized"])
        return out
    fin = (rec.get("fin") or {}).get("annual") or {}
    I, B, C = Stmt(fin.get("income")), Stmt(fin.get("balance")), Stmt(fin.get("cash"))
    rev = I.series("Total Revenue")
    cfo, capex = C.series("Operating Cash Flow"), C.series("Capital Expenditure")
    years = sorted(set(rev) & set(cfo) & set(capex))
    if len(years) < A["min_fiscal_years"] or not price or not shares or not rf10:
        out["status"] = "INSUFFICIENT_DATA"
        out["notes"].append(f"{len(years)} complete fiscal years (need {A['min_fiscal_years']}); price {'ok' if price else 'missing'}; shares {'ok' if shares else 'missing'}; 10y yield {'ok' if rf10 else 'missing'}")
        return out
    src = lambda item, col, stmt: {"item": item, "period": col, "statement": stmt, "source": "Yahoo Finance standardized statements (yfinance)", "verify": edgar}  # noqa: E731
    inputs = {}

    # tax rate
    tax_v = [I.series("Tax Provision").get(y) / I.series("Pretax Income").get(y) for y in years
             if I.series("Pretax Income").get(y) and I.series("Pretax Income").get(y) > 0 and I.series("Tax Provision").get(y) is not None]
    tax = _clamp(st.median(tax_v), *A["tax_rate_clamp"]) if tax_v else A["tax_rate_default"]
    inputs["tax_rate"] = {"value": tax, "how": f"median effective rate (tax provision / pretax income) over {len(tax_v)} years, clamped {A['tax_rate_clamp']}" if tax_v else "default 21% (no usable history)"}

    # historical FCFF margins
    intr = I.series("Interest Expense")
    hist = []
    for y in years:
        f = cfo[y] + abs(intr.get(y) or 0) * (1 - tax) - abs(capex[y])
        hist.append({"fy": y, "revenue": rev[y], "cfo": cfo[y], "interest": intr.get(y), "capex": capex[y], "fcff": f,
                     "margin": f / rev[y] if rev[y] else None})
    margins = [h["margin"] for h in hist if h["margin"] is not None]
    m_base = st.median(margins)
    inputs["fcff_margin"] = {"value": m_base, "how": f"median of {len(margins)} fiscal-year FCFF margins", **src("Operating Cash Flow, Capital Expenditure, Interest Expense, Total Revenue", f"{years[0]} to {years[-1]}", "cash flow / income")}
    stale_days = (datetime.now(timezone.utc) - datetime.fromisoformat(years[-1]).replace(tzinfo=timezone.utc)).days
    if stale_days > 456:
        out["status"] = "STALE"
        out["notes"].append(f"Latest fiscal year ends {years[-1]} ({stale_days} days ago)")
    out["history"] = hist
    if m_base <= 0:
        out["status"] = "NEGATIVE_FCFF"
        out["notes"].append("Median historical FCFF margin is not positive, so a cash-flow DCF would be meaningless")
        out["quality"] = quality(I, B, C, years, tax, cfg)
        return out

    g_hist = _cagr({y: rev[y] for y in years})
    g0 = _clamp(g_hist if g_hist is not None else 0.0, *A["growth_clamp"])
    inputs["revenue_growth"] = {"value": g0, "historical": g_hist, "how": f"revenue CAGR {years[0]} to {years[-1]}, clamped {A['growth_clamp']}", **src("Total Revenue", f"{years[0]} to {years[-1]}", "income")}
    r0, r0_col, _ = I.first("Total Revenue")
    inputs["revenue_start"] = {"value": r0, **src("Total Revenue", r0_col, "income")}

    # balance sheet bridge items (latest balance-sheet column)
    cash, cash_col, cash_key = B.first("Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents")
    debt, debt_col, _ = B.first("Total Debt")
    mino, mino_col, _ = B.first("Minority Interest")
    pref, pref_col, _ = B.first("Preferred Stock")
    inputs["cash"] = {"value": cash or 0, **src(cash_key or "Cash", cash_col, "balance")}
    inputs["debt"] = {"value": debt or 0, **src("Total Debt (includes lease liabilities when reported)", debt_col, "balance")}
    inputs["minority_interest"] = {"value": mino or 0, **src("Minority Interest", mino_col, "balance"), **({} if mino is not None else {"how": "not reported; assumed 0"})}
    inputs["preferred"] = {"value": pref or 0, **src("Preferred Stock", pref_col, "balance"), **({} if pref is not None else {"how": "not reported; assumed 0"})}
    inputs["shares"] = {"value": shares, "source": "Yahoo Finance quote (shares outstanding)", "period": q.get("asof")}
    inputs["price"] = {"value": price, "source": "Yahoo Finance quote", "period": q.get("asof")}

    # WACC
    b = _clamp(beta, *A["beta_clamp"]) if beta else A["beta_default"]
    i_now, _, _ = I.first("Interest Expense")
    kd = _clamp(abs(i_now) / debt, rf10, rf10 + 0.06) if i_now and debt else rf10 + 0.015
    W = wacc_calc(rf10, b, A["equity_risk_premium"], kd, tax, mcap or price * shares, debt or 0)
    inputs["wacc"] = {**W, "how": f"CAPM: {rf10 * 100:.2f}% + {b:.2f} x {A['equity_risk_premium'] * 100:.1f}% ERP; debt {kd * 100:.2f}% pre-tax; market-value weights"}

    scen = {}
    for name in ("bear", "base", "bull"):
        S = cfg["scenarios"][name]
        g = g0 + S["growth_delta"]
        g = max(g, S.get("growth_floor", -1)) if "growth_floor" in S else g
        g = min(g, S.get("growth_cap", 1)) if "growth_cap" in S else g
        gT = min(S["terminal_growth"], rf10)
        w = max(W["wacc"] + S["wacc_delta"], gT + A["min_wacc_minus_terminal"])
        m = m_base * S["margin_mult"]
        d = dcf(r0, g, gT, m, w)
        br = bridge(d["ev"], cash, debt, mino, pref, shares)
        scen[name] = {"g0": g, "gT": gT, "wacc": w, "margin": m, "ev": d["ev"], "pv_explicit": d["pv_explicit"], "pv_terminal": d["pv_terminal"],
                      "terminal_share": d["terminal_share"], "equity": br["equity"], "per_share": br["per_share"],
                      "upside": br["per_share"] / price - 1 if br["per_share"] is not None else None,
                      "years": [[t + 1, d["revenue"][t], d["fcff"][t], d["discount"][t]] for t in range(10)] if name == "base" else None}
    out["bridge"] = bridge(scen["base"]["ev"], cash, debt, mino, pref, shares)
    bs = scen["base"]
    rv = reverse_growth(price, r0, bs["gT"], bs["margin"], bs["wacc"], cash, debt, mino, pref, shares)
    out["reverse_dcf"] = {"implied_g0": rv["g"], "bound": rv["bound"], "historical_g": g_hist,
                          "reading": "the revenue growth for years 1-5 (fading to terminal) that today's price implies, holding the base margin and WACC"}
    grid_w = [bs["wacc"] + x for x in (-0.01, -0.005, 0, 0.005, 0.01)]
    grid_g = [0.015, 0.02, 0.025, 0.03]
    sens = []
    for w in grid_w:
        row = []
        for gT in grid_g:
            if w - gT < 0.02:
                row.append(None)
                continue
            row.append(bridge(dcf(r0, bs["g0"], gT, bs["margin"], w)["ev"], cash, debt, mino, pref, shares)["per_share"])
        sens.append(row)
    out["sensitivity"] = {"wacc": grid_w, "terminal_g": grid_g, "per_share": sens}
    msens = []
    for mm in (0.8, 0.9, 1.0, 1.1, 1.2):
        msens.append([bs["margin"] * mm, [bridge(dcf(r0, g, bs["gT"], bs["margin"] * mm, bs["wacc"])["ev"], cash, debt, mino, pref, shares)["per_share"]
                                         for g in (bs["g0"] - 0.04, bs["g0"] - 0.02, bs["g0"], bs["g0"] + 0.02, bs["g0"] + 0.04)]])
    out["sensitivity_margin_growth"] = {"growth": [bs["g0"] + x for x in (-0.04, -0.02, 0, 0.02, 0.04)], "rows": msens}
    out["scenarios"] = scen
    out["inputs"] = inputs
    out["quality"] = quality(I, B, C, years, tax, cfg)
    return out


def quality(I, B, C, years, tax, cfg) -> dict:
    rev, oi, ni = I.series("Total Revenue"), I.series("Operating Income"), I.series("Net Income")
    gp, ebitda, intr = I.series("Gross Profit"), I.series("EBITDA"), I.series("Interest Expense")
    fcf, sbc = C.series("Free Cash Flow"), C.series("Stock Based Compensation")
    eq, debt = B.series("Stockholders Equity"), B.series("Total Debt")
    cash = B.series("Cash Cash Equivalents And Short Term Investments") or B.series("Cash And Cash Equivalents")
    shares = B.series("Ordinary Shares Number")
    res = []

    def add(i, value, ok, detail):
        res.append({"id": i, "rule": next(x["rule"] for x in cfg["quality_checks"] if x["id"] == i), "value": value, "pass": ok, "detail": detail})
    roic = [oi[y] * (1 - tax) / (eq[y] + debt.get(y, 0) - cash.get(y, 0)) for y in years if y in oi and y in eq and (eq[y] + debt.get(y, 0) - cash.get(y, 0)) > 0]
    add("roic", st.median(roic) if roic else None, (st.median(roic) >= 0.12) if roic else None, f"{len(roic)} years")
    fy = [fcf[y] for y in sorted(fcf)]
    add("fcf_positive", sum(v > 0 for v in fy), (all(v > 0 for v in fy) if len(fy) >= 3 else None), f"{sum(v > 0 for v in fy)} of {len(fy)} years positive")
    conv = [fcf[y] / ni[y] for y in fcf if y in ni and ni[y] > 0]
    add("fcf_conversion", st.median(conv) if conv else None, (st.median(conv) >= 0.8) if conv else None, f"{len(conv)} years")
    gm = [gp[y] / rev[y] for y in gp if y in rev and rev[y]]
    add("margin_stability", st.pstdev(gm) if len(gm) >= 3 else None, (st.pstdev(gm) <= 0.05) if len(gm) >= 3 else None, f"gross margin {min(gm) * 100:.1f}% to {max(gm) * 100:.1f}%" if gm else "no gross profit line")
    ly = max(ebitda) if ebitda else None
    nd = (debt.get(max(debt), 0) if debt else 0) - (cash.get(max(cash), 0) if cash else 0)
    lev = nd / ebitda[ly] if ly and ebitda[ly] > 0 else None
    add("leverage", lev, (True if nd <= 0 else (lev is not None and lev <= 2.0)) if (ly or nd <= 0) else None, "net cash" if nd <= 0 else f"net debt / EBITDA {lev:.2f}x" if lev is not None else "EBITDA not positive")
    ly2 = max(oi) if oi else None
    cov = oi[ly2] / abs(intr[ly2]) if ly2 and intr.get(ly2) else None
    add("interest_cover", cov, (True if ly2 and not intr.get(ly2) else (cov >= 8 if cov is not None else None)), "no interest expense" if ly2 and not intr.get(ly2) else (f"{cov:.1f}x" if cov is not None else "n/a"))
    dil = _cagr(shares) if len(shares) >= 2 else None
    add("dilution", dil, (dil <= 0.01) if dil is not None else None, f"{dil * 100:+.2f}%/yr" if dil is not None else "n/a")
    gr = _cagr({y: rev[y] for y in years})
    add("growth", gr, (gr > 0) if gr is not None else None, f"{gr * 100:+.1f}%/yr" if gr is not None else "n/a")
    sb = [sbc[y] / rev[y] for y in sbc if y in rev and rev[y]]
    add("sbc", st.median(sb) if sb else None, (st.median(sb) <= 0.05) if sb else None, f"{st.median(sb) * 100:.1f}% of revenue" if sb else "not reported")
    known = [r for r in res if r["pass"] is not None]
    return {"checks": res, "passed": sum(r["pass"] for r in known), "evaluated": len(known), "total": len(res)}


# ------------------------------------------------------------------ batch
def run_value(data_dir: Path, rf10: float | None, log=print) -> dict:
    cfg = json.loads(CFG_PATH.read_text())
    vdir = data_dir / "value"
    vdir.mkdir(parents=True, exist_ok=True)
    rows, counts = [], {}
    for p in sorted((data_dir / "t").glob("*.json")):
        try:
            rec = json.loads(p.read_text())
            if not rec.get("fin"):
                continue
            v = value_company(rec, rf10, cfg)
        except Exception as e:
            log(f"value: {p.stem} failed: {e}")
            continue
        counts[v["status"]] = counts.get(v["status"], 0) + 1
        if v["status"] == "NOT_APPLICABLE":
            continue
        (vdir / f"{v['s']}.json").write_text(json.dumps(v, default=float, separators=(",", ":")))
        sc = v.get("scenarios") or {}
        ql = v.get("quality") or {}
        rows.append([v["s"], v.get("name"), v.get("sector"), v["status"], v.get("price"),
                     *(round(sc[k]["per_share"], 2) if sc.get(k) and sc[k]["per_share"] is not None else None for k in ("bear", "base", "bull")),
                     round(sc["base"]["upside"], 4) if sc.get("base") and sc["base"]["upside"] is not None else None,
                     round(v["reverse_dcf"]["implied_g0"], 4) if v.get("reverse_dcf") else None,
                     round(v["inputs"]["revenue_growth"]["historical"], 4) if v.get("inputs") and v["inputs"]["revenue_growth"]["historical"] is not None else None,
                     ql.get("passed"), ql.get("evaluated"), round(sc["base"]["wacc"], 4) if sc.get("base") else None,
                     round(sc["base"]["terminal_share"], 3) if sc.get("base") else None])
    out = {"generated": datetime.now(timezone.utc).replace(microsecond=0).isoformat(), "model_version": cfg["version"], "rf10": rf10,
           "cols": ["s", "name", "sector", "status", "price", "bear", "base", "bull", "upside", "implied_g", "hist_g", "q_pass", "q_eval", "wacc", "tv_share"],
           "rows": rows, "counts": counts}
    (data_dir / "value.json").write_text(json.dumps(out, default=float, separators=(",", ":")))
    log(f"value: {len(rows)} companies {counts}")
    return out
