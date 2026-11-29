// Business quality & valuation (value engine v1) — screen + per-company detail with source-linked inputs
import { $, esc, f2, fInt, fPct, fBig, cls, isNum, getJSON, panel, kv, empty, seg, onSeg, sortTable, chart, GRID, COLORS } from "./util.js";

const pp = (v, d = 1) => (isNum(v) ? fPct(v * 100, d) : "—");
const pu = (v, d = 1) => (isNum(v) ? fPct(v * 100, d, false) : "—");
const STATUS = {
  OK: ["Valued", "bull"], STALE: ["Valued · stale statements", "neutral"], SPECIALIZED_VALUATION_REQUIRED: ["Specialized valuation required", "neutral"],
  NEGATIVE_FCFF: ["Negative cash flow · not valued", "bear"], INSUFFICIENT_DATA: ["Insufficient data", ""],
};
const pill = (st) => `<span class="pill ${(STATUS[st] || ["", ""])[1]}">${esc((STATUS[st] || [st])[0])}</span>`;

export async function renderValue(el, v) {
  const sel = (location.hash.split("/")[3] || "").toUpperCase();
  if (sel) return detail(el, sel, v);
  const rows = v.rows.map((r) => Object.fromEntries(v.cols.map((c, i) => [c, r[i]])));
  let filt = "OK";
  const draw = () => {
    const rs = rows.filter((r) => (filt === "ALL" ? true : filt === "OK" ? ["OK", "STALE"].includes(r.status) : r.status === filt));
    sortTable($("#vTbl"), [
      ["s", "Ticker", (x) => `<a href="#/STRAT/VALUE/${esc(x)}">${esc(x)}</a>`], ["name", "Name", (x) => `<span class="dim">${esc((x || "").slice(0, 24))}</span>`],
      ["sector", "Sector", (x) => `<span class="dim">${esc((x || "").slice(0, 18))}</span>`], ["price", "Price", (x) => f2(x)],
      ["bear", "Bear", (x) => f2(x)], ["base", "Base", (x) => `<b>${f2(x)}</b>`], ["bull", "Bull", (x) => f2(x)],
      ["upside", "Base vs price", (x) => `<span class="${cls(x)}">${pp(x)}</span>`], ["implied_g", "Price implies g", (x) => pp(x)], ["hist_g", "Hist. revenue g", (x) => pp(x)],
      ["q_pass", "Quality", (x, r) => (isNum(x) ? `${x}/${r.q_eval}` : "—")], ["tv_share", "TV share", (x) => pu(x, 0)], ["status", "Status", (x) => pill(x)],
    ], rs, { key: "upside", onRow: (s) => (location.hash = `#/STRAT/VALUE/${s}`) });
    $("#vCount").textContent = `${rs.length} companies`;
  };
  const c = v.counts || {};
  el.innerHTML = `
    <div class="panel attn"><div class="pbody">
      <div class="attn-q">Which businesses look durable, and what is already priced in?</div>
      <div class="attn-a">For ${fInt((c.OK || 0) + (c.STALE || 0))} companies: a bear/base/bull discounted-cash-flow range, the revenue growth today's price implies (reverse DCF), and nine Buffett–Munger style quality checks. ${fInt(c.SPECIALIZED_VALUATION_REQUIRED)} banks, insurers and REITs are flagged <i>Specialized valuation required</i> rather than forced into a cash-flow model.</div>
      <div class="small">This is a long-term research tool. It does not forecast short-term price moves and makes no win-rate claim. "Base vs price" is a model output that depends on assumptions (open any company to see every input and its source), not a recommendation. 10-year Treasury ${pu(v.rf10, 2)} · model v${esc(v.model_version)} · <a href="config/strategies/value_v1.json" target="_blank">frozen assumptions</a></div>
    </div></div>
    <div class="panel"><div class="ph"><span>VALUATION SCREEN <span class="dim" id="vCount"></span></span>${seg("vf", [["OK", "Valued"], ["SPECIALIZED_VALUATION_REQUIRED", "Specialized"], ["NEGATIVE_FCFF", "Negative FCF"], ["INSUFFICIENT_DATA", "Insufficient"], ["ALL", "All"]], filt)}</div>
      <div class="pbody"><div class="scroll-x" id="vTbl"></div><div class="small">Click a column to sort and a row to see the full model. TV share = share of value that comes from the terminal value; above about 75% means the value rests mostly on the distant future.</div></div></div>`;
  onSeg(el, "vf", (x) => { filt = x; draw(); });
  draw();
}

async function detail(el, s, all) {
  const v = await getJSON(`value/${s}.json`);
  if (!v) { el.innerHTML = panel(`${esc(s)} · VALUATION`, empty("No valuation for this ticker yet. Statements refresh on a rolling schedule, about 150 companies an hour.")); return; }
  const sc = v.scenarios, I = v.inputs, Q = v.quality, B = v.bridge;
  const back = `<a class="more" href="#/STRAT/VALUE">← All companies</a> · <a class="more" href="#/${esc(s)}/FA">Financial statements (FA) →</a> · <a class="more" href="${esc(v.edgar)}" target="_blank" rel="noopener">SEC filings (verify inputs) →</a>`;
  const qtable = Q ? `<div class="scroll-x"><table class="t compact"><thead><tr><th>Check</th><th>Result</th><th>Rule</th><th>Detail</th></tr></thead><tbody>${Q.checks.map((c) => `<tr><td>${esc(c.id.replace(/_/g, " "))}</td><td class="${c.pass ? "up" : c.pass === false ? "down" : "neu"}">${c.pass ? "PASS" : c.pass === false ? "FAIL" : "N/A"}</td><td style="text-align:left">${esc(c.rule)}</td><td style="text-align:left" class="dim">${esc(c.detail || "")}${c.id === "roic" && isNum(c.value) ? ` · ${pu(c.value)}` : ""}${c.id === "fcf_conversion" && isNum(c.value) ? ` · ${pu(c.value, 0)}` : ""}</td></tr>`).join("")}</tbody></table></div><div class="small">${Q.passed} of ${Q.evaluated} evaluable checks passed. This is a count of rules, not a score or a probability.</div>` : "";
  const hist = (v.history || []).slice().reverse();
  const htable = hist.length ? `<div class="scroll-x"><table class="t compact"><thead><tr><th>Fiscal year</th><th>Revenue</th><th>Op. cash flow</th><th>+ interest × (1−t)</th><th>− capex</th><th>= FCFF</th><th>Margin</th></tr></thead><tbody>${hist.map((h) => `<tr><td>${esc(h.fy)}</td><td>${fBig(h.revenue)}</td><td>${fBig(h.cfo)}</td><td>${fBig(Math.abs(h.interest || 0) * (1 - I?.tax_rate?.value || 0))}</td><td>${fBig(Math.abs(h.capex))}</td><td><b>${fBig(h.fcff)}</b></td><td>${pu(h.margin)}</td></tr>`).join("")}</tbody></table></div>` : "";
  if (!sc) {
    el.innerHTML = `<div class="panel attn"><div class="pbody"><div class="attn-q">${esc(s)} · ${esc(v.name || "")} ${pill(v.status)}</div><div class="attn-a">${esc((v.notes || []).join(" "))}</div><div class="small">${back}</div></div></div>
      <div class="grid">${Q ? panel("BUSINESS QUALITY", qtable, { cls: "span2" }) : ""}${htable ? panel("CASH-FLOW HISTORY", htable) : ""}</div>`;
    return;
  }
  const rv = v.reverse_dcf;
  const srcRow = (label, x, fmt) => [label, `${fmt(x.value)}${x.period ? ` <small class="dim">${esc(x.item || "")} · ${esc(x.period)}</small>` : ""}${x.how ? `<br><small class="dim">${esc(x.how)}</small>` : ""}`];
  const W = I.wacc;
  el.innerHTML = `
    <div class="panel attn"><div class="pbody">
      <div class="attn-q">${esc(s)} · ${esc(v.name || "")} ${pill(v.status)}</div>
      <div class="vrange">${["bear", "base", "bull"].map((k) => `<div class="${k}"><small>${k.toUpperCase()}</small><b>${f2(sc[k].per_share)}</b><span class="${cls(sc[k].upside)}">${pp(sc[k].upside)} vs ${f2(v.price)}</span></div>`).join("")}</div>
      <div class="attn-a">Today's price implies revenue growth of <b>${pp(rv.implied_g0)}</b> a year for five years${rv.bound ? ` (${rv.bound} the search range)` : ""}, fading to ${pp(sc.base.gT)}, against <b>${pp(rv.historical_g)}</b> a year historically, holding the base margin (${pu(sc.base.margin)}) and WACC (${pu(sc.base.wacc, 2)}).</div>
      <div class="small">${esc((v.notes || []).join(" "))} ${back}</div></div></div>
    <div class="grid">
      ${panel("SCENARIOS", `<table class="t compact"><thead><tr><th></th><th>Bear</th><th>Base</th><th>Bull</th></tr></thead><tbody>
        ${[["Revenue growth, yrs 1–5", "g0", pp], ["Terminal growth", "gT", pp], ["FCFF margin", "margin", pu], ["WACC", "wacc", (x) => pu(x, 2)], ["PV of years 1–10", "pv_explicit", fBig], ["PV of terminal value", "pv_terminal", fBig], ["Terminal share of EV", "terminal_share", (x) => pu(x, 0)], ["Enterprise value", "ev", fBig], ["Equity value", "equity", fBig], ["Per share", "per_share", (x) => `<b>${f2(x)}</b>`]]
          .map(([l, k, f]) => `<tr><td>${l}</td>${["bear", "base", "bull"].map((n) => `<td>${f(sc[n][k])}</td>`).join("")}</tr>`).join("")}</tbody></table>`)}
      ${panel("ENTERPRISE → EQUITY BRIDGE (BASE)", kv([["Enterprise value", fBig(B.ev)], ["+ Cash & short-term investments", fBig(B.plus_cash)], ["− Total debt (incl. leases if reported)", fBig(B.less_debt)], ["− Minority interest", fBig(B.less_minority)], ["− Preferred stock", fBig(B.less_preferred)], ["= Equity value", `<b>${fBig(B.equity)}</b>`], ["÷ Shares outstanding", fBig(B.shares, "")], ["= Value per share", `<b>${f2(B.per_share)}</b>`]]))}
      ${panel("INPUTS & SOURCES", kv([srcRow("Starting revenue", I.revenue_start, fBig), srcRow("Revenue growth (base g0)", I.revenue_growth, pp), srcRow("FCFF margin (base)", I.fcff_margin, pu), srcRow("Tax rate", I.tax_rate, pu),
        ["WACC", `${pu(W.wacc, 2)}<br><small class="dim">${esc(W.how)} · equity ${pu(W.weight_equity, 0)} / debt ${pu(W.weight_debt, 0)}</small>`],
        srcRow("Cash", I.cash, fBig), srcRow("Debt", I.debt, fBig), srcRow("Minority interest", I.minority_interest, fBig), srcRow("Preferred", I.preferred, fBig), ["Price · shares", `${f2(I.price.value)} · ${fBig(I.shares.value, "")} <small class="dim">quote ${esc(I.price.period || "")}</small>`]])
        + `<div class="small">Every statement input is Yahoo Finance's standardized line item for the period shown. <a href="${esc(v.edgar)}" target="_blank" rel="noopener">Check it against the 10-K on SEC EDGAR</a>.</div>`)}</div>
    <div class="grid">
      ${panel("SENSITIVITY: WACC × TERMINAL GROWTH (PER SHARE)", `<table class="t compact sens"><thead><tr><th>WACC \\ gT</th>${v.sensitivity.terminal_g.map((g) => `<th>${pu(g)}</th>`).join("")}</tr></thead><tbody>${v.sensitivity.wacc.map((w, i) => `<tr><td>${pu(w, 2)}</td>${v.sensitivity.per_share[i].map((x) => `<td class="${isNum(x) ? (x >= v.price ? "up" : "down") : ""}">${f2(x)}</td>`).join("")}</tr>`).join("")}</tbody></table><div class="small">Green: at or above today's price (${f2(v.price)}).</div>`)}
      ${panel("SENSITIVITY: MARGIN × GROWTH (PER SHARE)", `<table class="t compact sens"><thead><tr><th>Margin \\ g0</th>${v.sensitivity_margin_growth.growth.map((g) => `<th>${pp(g)}</th>`).join("")}</tr></thead><tbody>${v.sensitivity_margin_growth.rows.map(([m, r]) => `<tr><td>${pu(m)}</td>${r.map((x) => `<td class="${isNum(x) ? (x >= v.price ? "up" : "down") : ""}">${f2(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>`)}
      ${panel("BASE CASE PROJECTION", `<div class="chartwrap" style="height:220px"><canvas id="vProj"></canvas></div>`)}</div>
    <div class="grid">${panel("BUSINESS QUALITY (BUFFETT–MUNGER STYLE CHECKS)", qtable, { cls: "span2" })}${panel("CASH-FLOW HISTORY", htable)}</div>`;
  const y = sc.base.years || [];
  if (y.length) chart("vProj", { type: "bar", data: { labels: y.map((r) => `Y${r[0]}`), datasets: [
    { label: "FCFF", data: y.map((r) => r[2]), backgroundColor: COLORS.amber },
    { label: "Present value", data: y.map((r) => r[2] * r[3]), backgroundColor: COLORS.cyan }] },
    options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: GRID }, y: { grid: GRID, ticks: { callback: (x) => fBig(x) } } } } });
}
