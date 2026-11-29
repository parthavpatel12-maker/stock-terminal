// #/STRAT — Strategies: Swing Opportunities · Business Quality & Valuation · Evidence & Track Record
import { $, $$, esc, f2, fInt, fPct, fBig, cls, pctC, fDate, ago, isNum, getJSON, panel, kv, empty, seg, onSeg, sortTable, chart, GRID, COLORS, REPO } from "./util.js";

const SUM = "strat/ebsc_v1/latest/summary.json";
const REG = "strat/ebsc_v1/latest/registry.json";
const TRADES = "strat/ebsc_v1/latest/trades.json";
const CFG = "config/strategies/ebsc_v1.json";
const pp = (v, d = 1) => (isNum(v) ? fPct(v * 100, d) : "—");          // fraction -> signed %
const pu = (v, d = 1) => (isNum(v) ? fPct(v * 100, d, false) : "—");   // fraction -> unsigned %
const ci = (c, f = pp) => (c && isNum(c[0]) ? `${f(c[0])} to ${f(c[1])}` : "—");
const fmtVal = (v) => {
  const one = (x) => (isNum(x) ? (Math.abs(x) < 1 && x !== 0 ? f2(x, 4) : f2(x, Number.isInteger(x) ? 0 : 3)) : esc(String(x)));
  if (v && typeof v === "object") return Object.entries(v).map(([k, x]) => `${esc(k.replace(/_/g, " "))} ${one(x)}`).join("<br>");
  return one(v);
};
const STATE = {
  ENTRY_CANDIDATE: ["Entry candidate", "bull"], POSITION_OPEN: ["Paper position open", "bull"], EXIT_DUE: ["Exit due", "neutral"],
  WATCH: ["Watch", "neutral"], UPCOMING: ["Upcoming", "neutral"], CLOSED: ["Closed", ""], NO_SIGNAL: ["No signal", ""],
  UNFILLED: ["Unfilled", "bear"], EXPIRED: ["Expired (seen late)", "bear"],
};

export async function renderStrat(main, sub = "SWING") {
  sub = (sub || "SWING").toUpperCase();
  main.innerHTML = `
    <div class="strat-head">
      <div><b class="amber">STRATEGIES</b> <span class="dim">decision support · paper trading only · you make every decision</span></div>
      <nav class="ftabs">${[["SWING", "Swing opportunities"], ["VALUE", "Business quality & valuation"], ["EVIDENCE", "Evidence & track record"]]
        .map(([k, l]) => `<a href="#/STRAT/${k}" class="${k === sub ? "on" : ""}"><b>${k}</b><span>${l}</span></a>`).join("")}</nav>
    </div><div id="sbody"><div class="loading pad">loading</div></div>`;
  const body = $("#sbody");
  if (sub === "VALUE") return value(body);
  if (sub === "EVIDENCE") return evidence(body);
  return swing(body);
}

function verdictBadge(s) {
  if (!s || s.status !== "ok") return `<span class="pill neutral">${s?.status === "collecting_data" ? "COLLECTING DATA" : "NOT YET RUN"}</span>`;
  const v = s.promotion.verdict;
  return `<span class="pill ${v.startsWith("PROMOTED") ? "bull" : v.startsWith("INSUFFICIENT") ? "neutral" : "bear"}">${esc(v)}</span>`;
}

// ============================================================ SWING
async function swing(el) {
  const [s, live] = await Promise.all([getJSON(SUM), getJSON("strat_live.json")]);
  const T = s?.groups?.test?.EBSC, Dv = s?.groups?.dev?.EBSC;
  const promoted = s?.promotion?.verdict?.startsWith("PROMOTED");
  const evs = live?.events || [];
  const order = ["ENTRY_CANDIDATE", "EXIT_DUE", "POSITION_OPEN", "WATCH", "UPCOMING", "CLOSED", "EXPIRED", "UNFILLED", "NO_SIGNAL"];
  const active = evs.filter((e) => ["ENTRY_CANDIDATE", "EXIT_DUE", "POSITION_OPEN", "WATCH"].includes(e.state));
  const hist = T?.n ? `<div class="hist-est"><div class="small"><b>Historical estimate</b> (every EBSC signal in the untouched test, ${esc(s.periods.untouched_test[0])} to ${esc(s.periods.untouched_test[1])}). This is not a probability for this trade.</div>
      ${kv([["Closed trades", `${fInt(T.n)} <small class="dim">(${f2(T.per_year, 0)}/yr)</small>`], ["Won (net > 0)", `${fInt(T.wins)} = ${pu(T.win_rate)} <small class="dim">95% CI ${ci(T.win_ci_block4, pu)}</small>`],
        ["Mean net return", `${pp(T.mean, 2)} <small class="dim">CI ${ci(T.mean_ci_block4, (x) => pp(x, 2))}</small>`], ["Mean excess vs sector", pp(T.excess_mean, 2)],
        ["Average win / loss", `${pp(T.avg_win, 2)} / −${pu(T.avg_loss, 2)}`], ["Worst 5% (avg)", pp(T.cvar5, 2)]])}</div>` : "";
  const card = (e) => {
    const [lbl, k] = STATE[e.state] || [e.state, ""];
    const sur = isNum(e.eps_rep) && isNum(e.eps_est) ? `EPS ${f2(e.eps_rep)} vs est. ${f2(e.eps_est)} (${e.eps_rep > e.eps_est ? "beat" : "miss"}${isNum(e.surprise_px) ? `, ${fPct(e.surprise_px, 2)} of price` : ""})` : "EPS not yet reported";
    const h = e.headline || {};
    const evtxt = e.strategy === "GRC" ? `Guidance ${esc((h.kind || "").toLowerCase())} · ${esc(h.scope || "")}${h.metrics?.length ? ` · ${esc(h.metrics.join(", "))}` : ""} · basis ${esc(h.basis || "unspecified")}<br><a href="${esc(h.link || "#")}" target="_blank" rel="noopener nofollow">“${esc((h.headline || "").slice(0, 120))}”</a> <small class="dim">${esc(h.outlet || "")} · matched by ${esc(h.match || "")}</small>` : `Earnings · ${sur}`;
    return `<div class="panel scard"><div class="ph"><span><a href="#/${esc(e.ticker)}" class="tk">${esc(e.ticker)}</a> <span class="dim">${esc((e.name || "").slice(0, 28))}</span></span><span><span class="pill">${esc(e.strategy || "EBSC")}</span> <span class="pill ${k}">${esc(lbl)}</span></span></div><div class="pbody">
      <div class="scard-note">${esc(e.note || "")}</div>
      ${kv([["Event", evtxt], ["Published", `${fDate(e.published, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET`],
        ["First observed by us", fDate(e.first_seen, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })],
        ["Confirmation session", e.confirmation_day ? `${fDate(e.confirmation_day)}${isNum(e.rel_react) ? ` · vs ${esc(e.bench)}: <b class="${cls(e.rel_react)}">${pp(e.rel_react, 2)}</b>` : ""}` : "—"],
        ["Entry rule", e.entry_day ? `Bought at the open ${fDate(e.entry_day)} @ ${f2(e.entry_px)} (entry passed)` : "Next regular-session open after confirmation, +10 bps"],
        ["Exit rule", e.exit_day ? `Close of ${fDate(e.exit_day)} (10th session), −10 bps` : "Close of the 10th session, −10 bps"],
        ...(isNum(e.unrealized) ? [["Paper P/L (marked)", `<b class="${cls(e.unrealized)}">${pp(e.unrealized, 2)}</b>`]] : []),
        ...(isNum(e.net_return) ? [["Outcome", `<b class="${cls(e.net_return)}">${pp(e.net_return, 2)} net</b>`]] : []),
        ["Probability", e.strategy === "GRC" ? `<span class="dim">Unmeasured: forward-only ledger with no historical test</span>` : promoted && isNum(e.probability) ? `<b>${pu(e.probability)}</b> (calibrated)` : `<span class="dim">Probability unavailable: the model has not passed the predeclared research test</span>`],
        ["Model", `${esc(e.strategy || "EBSC")} v${esc(e.config_version)} · config ${esc(e.config_sha256_16)} · data ${ago(live.generated)}`]])}
      <a class="more" href="#/STRAT/EVIDENCE">Complete track record →</a></div></div>`;
  };
  el.innerHTML = `
    <div class="panel attn"><div class="pbody">
      <div class="attn-q">What deserves attention today?</div>
      <div class="attn-a">${active.length ? `<b>${active.length}</b> event${active.length > 1 ? "s" : ""} in play (${active.filter((e) => e.strategy !== "GRC").length} earnings beats under EBSC, ${active.filter((e) => e.strategy === "GRC").length} guidance raises under GRC). Price data refreshes about every 10 minutes during market hours. Probabilities stay hidden until a model passes the predeclared test.`
        : `<b>No qualifying opportunities today.</b> EBSC only fires after an S&P 500 earnings beat is confirmed by a sector-relative gain in the first full session. Outside earnings season, expect long quiet stretches.`}</div>
      <div class="small">Strategy status: <b>EBSC v1</b> ${verdictBadge(s)} · Guidance-raise ledger (GRC): <span class="pill neutral">FORWARD LEDGER · UNMEASURED</span> ${evs.filter((e) => e.strategy === "GRC" && e.state === "CLOSED").length} closed so far · <a href="#/STRAT/EVIDENCE">why?</a></div>
      <div class="small">What would change the conclusion: the frozen promotion test passing on new, untouched data. That needs at least 100 test trades, a positive excess return whose block-bootstrap interval excludes zero, survival under stressed costs, honest calibration, and a portfolio that beats SPY without a drawdown over 25%.</div>
    </div></div>
    <div class="grid">${order.flatMap((st) => evs.filter((e) => e.state === st && !["NO_SIGNAL"].includes(st)).map(card)).join("") || panel("LIVE EVENTS", empty("No S&P 500 earnings events are being tracked right now. The live ledger fills during earnings season."), { cls: "span3" })}</div>
    <div class="grid">${panel("HOW THIS STRATEGY HAS DONE", hist || empty("Research results appear after the first complete research run."), { meta: "untouched test" })}
      ${panel("THE RULES (FROZEN, v1.0.0)", `<ol class="rules"><li>S&P 500 member on the event date, price ≥ $5, 20-day average dollar volume ≥ $20M.</li><li>Earnings release with reported EPS above the consensus estimate.</li><li>First full session after publication (releases before 9:30 ET count that day; at or after 9:30, the next session): the stock must beat its sector ETF, close to close.</li><li>Paper entry at the next session's open (+10 bps); exit at the close of the 10th session (−10 bps); dividends counted once.</li><li>Every signal is kept, including unfilled ones, losers and late detections.</li></ol><a class="more" href="${CFG}" target="_blank">Full versioned config (JSON) →</a>`)}
      ${panel("RECENTLY RESOLVED", `<table class="t compact"><tbody>${evs.filter((e) => ["CLOSED", "NO_SIGNAL", "EXPIRED", "UNFILLED"].includes(e.state)).slice(0, 14).map((e) => `<tr><td><a href="#/${esc(e.ticker)}">${esc(e.ticker)}</a></td><td class="dim">${esc(e.strategy || "EBSC")}</td><td style="text-align:left" class="dim">${esc((STATE[e.state] || [e.state])[0])}</td><td style="text-align:left" class="dim">${esc((e.note || "").slice(0, 46))}</td></tr>`).join("") || `<tr><td>${empty("None yet.")}</td></tr>`}</tbody></table>`)}</div>`;
}

// ============================================================ EVIDENCE
function cyclesPanel(cy) {
  if (!cy?.experiments) return panel("CALENDAR & CYCLE EXPERIMENTS", empty("The predeclared calendar and cycle tests run with the weekly research job; results appear after its first run."));
  const V = { PERSISTED: "bull", FADED: "neutral", "NO EVIDENCE": "bear", "NOT TESTABLE": "" };
  const eff = (k, x) => {
    if (!x || x.insufficient) return "—";
    if (k === "HALLOWEEN") return `${pp(x.effect_6m, 2)} per 6 months <small class="dim">CI ${ci(x.ci, (v) => pp(v, 2))} · ${x.winter_beat_summer_years}/${x.n_years} yrs</small>`;
    return `${isNum(x.effect_bp) ? (x.effect_bp > 0 ? "+" : "") + f2(x.effect_bp, 1) : "—"} bp/day <small class="dim">CI ${x.ci?.[0] != null ? `${f2(x.ci[0] * 1e4, 1)} to ${f2(x.ci[1] * 1e4, 1)}` : "—"} · n=${fInt(x.n_in)}</small>`;
  };
  const rows = Object.values(cy.experiments).map((e) => {
    let dev, test;
    if (e.id === "SPECTRAL") {
      dev = `strongest cycle ${f2(e.dev_peak_period_days, 0)} days · null p ${f2(e.null_p, 3)}`;
      const t = e.test_forecast;
      test = `sign hit ${pu(t.sign_hit_rate)} vs ${pu(t.always_up_hit_rate)} always-up · corr ${f2(t.corr, 3)}<br><small class="dim">test's own top cycles: ${e.test_top_peaks.slice(0, 3).map((p) => `${f2(p[0], 0)}d`).join(", ")}</small>`;
    } else if (e.id === "VR") {
      const f = (a) => a.map((x) => `VR(${x.q}) ${f2(x.vr, 3)} <small class="dim">p ${f2(x.p_two_sided, 3)}</small>`).join(" · ");
      dev = f(e.dev); test = f(e.test);
    } else { dev = eff(e.id, e.dev); test = eff(e.id, e.test); }
    return `<tr><td>${esc(e.name)}<br><small class="dim">${esc(e.literature || "")}</small></td><td style="text-align:left">${dev}</td><td>${f2(e.p_dev_holm, 3)}</td><td style="text-align:left">${test}</td><td><span class="pill ${V[e.verdict] || ""}">${esc(e.verdict)}</span></td></tr>`;
  }).join("");
  const tr = (k) => { const x = cy.experiments[k]?.test_rule; return x ? `${esc(cy.experiments[k].name)}: rule CAGR ${pp(x.rule.cagr)} (max DD ${pp(x.rule.max_dd)}, invested ${pu(x.time_invested, 0)} of days) vs buy-and-hold ${pp(x.buy_hold.cagr)} (max DD ${pp(x.buy_hold.max_dd)})` : ""; };
  return panel("CALENDAR & CYCLE EXPERIMENTS (PREDECLARED)", `<div class="small">${esc(cy.data.series)} daily, development ${esc(cy.data.first)} to 1999, untouched test 2000 to ${esc(cy.data.last)}. Holm-adjusted across all experiments; block-bootstrap inference. Failures are published too.</div>
    <div class="scroll-x"><table class="t compact"><thead><tr><th>Experiment</th><th>Development effect</th><th>Holm p</th><th>Test effect</th><th>Verdict</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="section-lbl">TRADING-RULE CHECK, TEST PERIOD (5 BPS PER SWITCH, CASH EARNS 0%)</div><div class="small">${tr("TOM")}<br>${tr("HALLOWEEN")}</div>
    <div class="section-lbl">NOT TESTED, AND WHY</div><ul class="plain small">${cy.not_tested.map((x) => `<li><b>${esc(x.name)}</b>: ${esc(x.why)}</li>`).join("")}</ul>
    <div class="small dim">Config v${esc(cy.config_version)} · sha ${esc(cy.config_sha256_16)} · code ${esc(cy.code_commit)} · <a href="config/strategies/cycles_v1.json" target="_blank">rules</a> · <a href="${REPO}/tree/ledger/strat/cycles_v1/history" target="_blank" rel="noopener">every run</a></div>`, { cls: "span3" });
}

async function evidence(el) {
  const [s, reg, cfg, live, cy] = await Promise.all([getJSON(SUM), getJSON(REG), getJSON("../" + CFG), getJSON("strat_live.json"), getJSON("strat/cycles_v1/latest/summary.json")]);
  if (!s || s.status !== "ok") {
    el.innerHTML = cyclesPanel(cy) + panel("EVIDENCE", empty(s?.status === "collecting_data" ? `Historical data is still being collected (${fInt(s.coverage?.current_with_earnings)} of ${fInt(s.coverage?.current_members)} current members have earnings history). The research job keeps re-running until coverage reaches 90%.` : "The research job has not published results yet."));
    return;
  }
  const G = s.groups, M = s.models, P = s.portfolio, fwd = (live?.events || []).filter((e) => e.state === "CLOSED");
  const fwdW = fwd.filter((e) => e.net_return > 0).length;
  const row = (g, per) => {
    const x = G[per][g];
    if (!x?.n) return `<tr><td>${g}</td><td colspan="8" class="dim">no data</td></tr>`;
    return `<tr class="${g === "EBSC" ? "hl" : ""}"><td>${g}</td><td>${fInt(x.n)}</td><td>${f2(x.per_year, 0)}</td><td>${pu(x.win_rate)} <small class="dim">${ci(x.win_ci_block4, pu)}</small></td><td>${pp(x.mean, 2)} <small class="dim">${ci(x.mean_ci_block4, (v) => pp(v, 2))}</small></td>
      <td>${g === "SECTOR" ? "—" : `${pp(x.excess_mean, 2)} <small class="dim">${ci(x.excess_ci_block4, (v) => pp(v, 2))}</small>`}</td><td>${pp(x.avg_win, 2)} / −${pu(x.avg_loss, 2)}</td><td>${pp(x.cvar5, 2)}</td><td>${pp(x.mean_net_stressed, 2)}</td></tr>`;
  };
  const thead = `<thead><tr><th>Group</th><th>Trades</th><th>Per yr</th><th>Win rate (95% CI)</th><th>Mean net (CI)</th><th>Excess vs sector (CI)</th><th>Avg win / loss</th><th>Worst 5%</th><th>Mean, stressed costs</th></tr></thead>`;
  const crit = s.promotion.criteria.map((c) => {
    const why = (cfg?.promotion_criteria || []).find((x) => x.id === c.id);
    return `<tr><td>${esc(c.id)}</td><td class="${c.pass ? "up" : c.pass === false ? "down" : "neu"}">${c.pass ? "PASS" : c.pass === false ? "FAIL" : "N/A"}</td><td style="text-align:left">${esc(why?.rule || "")}</td><td style="text-align:left" class="dim">${fmtVal(c.value)}</td></tr>`;
  }).join("");
  const band = s.target_90_95;
  const fin = M.final_logit_on_test || {};
  const oos = M.logit.oos || {};
  el.innerHTML = `
    <div class="panel attn"><div class="pbody">
      <div class="attn-q">EBSC v1: ${verdictBadge(s)}</div>
      <div class="attn-a">${esc(s.hypothesis)}</div>
      <div class="small">Development backtest ${esc(s.periods.development.join(" to "))} (walk-forward) · <b>untouched test</b> ${esc(s.periods.untouched_test.join(" to "))} (never used for fitting or selection) · forward live alerts: <b>${fwd.length}</b> closed${fwd.length ? `, ${fwdW} won` : ""}. These three are kept separate everywhere below.</div>
    </div></div>

    <div class="grid">${panel("SIX ANSWERS", `<ol class="answers">
      <li><b>What works today?</b> As software: the live EBSC and GRC ledgers, the value engine and the full evaluation stack below. As a strategy: ${s.promotion.verdict.startsWith("PROMOTED") ? "EBSC passed every predeclared test and may be paper-traded." : `nothing yet. EBSC ${esc(s.promotion.verdict.toLowerCase())}; it failed ${s.promotion.criteria.filter((c) => c.pass === false).map((c) => esc(c.id)).join(", ")}.`}</li>
      <li><b>Simplest benchmark vs model:</b> base-rate Brier ${f2(oos.brier_base, 4)} vs logistic ${f2(oos.brier, 4)} out of sample (lower is better): <b>${isNum(oos.brier) ? (oos.brier < oos.brier_base ? "the model is better" : "the model did NOT beat the base rate") : "unmeasured"}</b>. On the untouched test: ${isNum(fin.metrics?.brier) ? `${f2(fin.metrics.brier, 4)} vs ${f2(fin.metrics.brier_base, 4)}` : "unmeasured"}.</li>
      <li><b>Genuine out-of-sample observations:</b> ${fInt(G.test.EBSC?.n)} untouched-test trades and ${fwd.length} forward live alerts.</li>
      <li><b>Untouched test:</b> win rate ${pu(G.test.EBSC?.win_rate)}, mean net ${pp(G.test.EBSC?.mean, 2)}, paper-portfolio max drawdown ${pp(P.test?.max_drawdown)}, ${f2(G.test.EBSC?.per_year, 0)} alerts a year.</li>
      <li><b>Did the LLM help?</b> Not measured. EBSC uses no language-model features; every number is deterministic code. The LLM is used for explanations only (Ask Claude).</li>
      <li><b>90–95% target:</b> <b class="${band.answer === "SUPPORTED" ? "up" : "down"}">${esc(band.answer)}</b>. ${band.test_band?.n ? `${band.test_band.n} test forecasts fell in the band; ${band.test_band.wins} won.` : "No calibrated forecast reached 90%; the band stays empty rather than relabelling the top-ranked signals."}</li></ol>`, { cls: "span3" })}</div>
    <div class="grid">${panel("PROMOTION TEST (PREDECLARED)", `<div class="scroll-x"><table class="t compact"><thead><tr><th>Criterion</th><th>Result</th><th>Rule</th><th>Value</th></tr></thead><tbody>${crit}</tbody></table></div>`, { cls: "span3" })}</div>

    ${panel("WHAT THE CONFIRMATION RULE ADDED · SAME TIMING AND COSTS", `<div class="section-lbl">UNTOUCHED TEST</div><div class="scroll-x"><table class="t">${thead}<tbody>${["ALL", "BEAT", "EBSC", "SECTOR"].map((g) => row(g, "test")).join("")}</tbody></table></div>
      <div class="section-lbl">DEVELOPMENT (2016–2024)</div><div class="scroll-x"><table class="t">${thead}<tbody>${["ALL", "BEAT", "EBSC", "SECTOR"].map((g) => row(g, "dev")).join("")}</tbody></table></div>
      <div class="small">ALL = every earnings release · BEAT = positive surprise · EBSC = beat + sector confirmation · SECTOR = the sector ETF over the same windows and costs. Intervals are 4-week moving-block bootstrap 95% intervals: signals in the same weeks are resampled together because they share market moves.</div>`)}

    <div class="grid" style="margin-top:8px">
      <div class="panel"><div class="ph"><span>RELIABILITY (WALK-FORWARD, OUT OF SAMPLE)</span><span class="meta">forecast vs realized</span></div><div class="pbody"><div class="chartwrap" style="height:260px"><canvas id="relChart"></canvas></div>
        <div class="small">Brier ${f2(oos.brier, 4)} vs base rate ${f2(oos.brier_base, 4)} · log loss ${f2(oos.logloss, 4)} vs ${f2(oos.logloss_base, 4)} · n = ${fInt(oos.n)}</div></div></div>
      <div class="panel"><div class="ph"><span>SELECTIVITY (DEVELOPMENT OOS)</span><span class="meta">cutoff vs win rate, return, alerts</span></div><div class="pbody"><div class="chartwrap" style="height:260px"><canvas id="selChart"></canvas></div>
        <div class="small">The cutoff is chosen on validation data by a predeclared rule and frozen before testing. Test result at the frozen cutoff ${isNum(fin.cutoff) ? f2(fin.cutoff, 2) : "(take all)"}: ${fin.selected ? `${fInt(fin.selected.n)} trades, win ${pu(fin.selected.win_rate)}, mean ${pp(fin.selected.mean, 2)}, "Wait" ${pu(1 - (fin.selected_share || 0))} of the time` : "—"}.</div></div></div>
      <div class="panel"><div class="ph"><span>PAPER PORTFOLIO</span><span class="meta">equal weight · max 10 · 3 per sector · long only</span></div><div class="pbody"><div class="chartwrap" style="height:200px"><canvas id="portChart"></canvas></div>
        ${kv([["Test: return vs SPY", `${pp(P.test?.total_return)} vs ${pp(P.test?.spy_total_return)}`], ["Test: max drawdown (SPY)", `${pp(P.test?.max_drawdown)} (${pp(P.test?.spy_max_drawdown)})`],
          ["Dev: return vs SPY", `${pp(P.dev?.total_return)} vs ${pp(P.dev?.spy_total_return)}`], ["Avg exposure · turnover", `${pu(P.test?.avg_exposure, 0)} · ${f2(P.test?.turnover_x, 1)}×`],
          ["Signals skipped (test)", fmtVal(P.test?.skipped || {})]])}</div></div></div>

    <div class="grid">
      ${panel("MODELS · ABLATION · FOLDS", `<table class="t compact"><thead><tr><th>Year</th><th>Train</th><th>Valid</th><th>Test</th><th>Cutoff</th><th>Base rate</th></tr></thead><tbody>${(M.logit.folds || []).map((f) => `<tr><td>${f.year}</td><td>${fInt(f.n_train)}</td><td>${fInt(f.n_valid)}</td><td>${fInt(f.n_test)}</td><td>${f.skipped ? "skipped" : isNum(f.cutoff) ? f2(f.cutoff) : "all"}</td><td>${pu(f.base_rate)}</td></tr>`).join("")}</tbody></table>
        <div class="section-lbl">ABLATION (BRIER CHANGE WHEN A FEATURE IS REMOVED; NEGATIVE = BETTER WITHOUT IT)</div><table class="t compact"><tbody>${Object.entries(M.ablation_logit || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="${v.delta_brier < 0 ? "down" : "up"}">${v.delta_brier > 0 ? "+" : ""}${f2(v.delta_brier, 5)}</td></tr>`).join("")}</tbody></table>
        <div class="small">Challenger (gradient-boosted trees): ${M.gbm?.oos?.n ? `Brier ${f2(M.gbm.oos.brier, 4)} vs base ${f2(M.gbm.oos.brier_base, 4)}` : "not run (needs ≥ 2000 training signals per fold)"}.</div>`)}
      ${panel("UNCERTAINTY · REGIMES · TAILS", kv([
        ...Object.entries(s.block_sensitivity?.test || {}).map(([k, v]) => [`Test excess CI, ${k} blocks`, ci(v, (x) => pp(x, 2))]),
        ...Object.entries(s.regimes?.test?.by_trend || {}).map(([k, v]) => [`Test · ${k}`, `${fInt(v.n)} trades · win ${pu(v.win_rate)} · mean ${pp(v.mean, 2)}`]),
        ...Object.entries(s.regimes?.test?.by_year || {}).map(([k, v]) => [`Test · ${k}`, `${fInt(v.n)} · win ${pu(v.win_rate)} · excess ${pp(v.excess_mean, 2)}`]),
        ["Test mean without top 1% of winners", pp(s.tails?.test?.mean_without_top1pct, 2)], ["Test mean without the 5 best trades", pp(s.tails?.test?.mean_without_top5_trades, 2)],
        ["Most signals on one day (test)", fInt(s.concentration?.test?.max_signals_one_day)], ["Largest issuer share (test)", s.concentration?.test?.top_issuers?.[0] ? `${esc(s.concentration.test.top_issuers[0][0])} ${pu(s.concentration.test.top_issuers[0][2])}` : "—"]]))}
      ${panel("SHRINKAGE BY SECTOR (TEST)", `<div class="scroll-x"><table class="t compact"><thead><tr><th>Sector</th><th>Wins/n</th><th>Raw</th><th>Shrunk</th><th>½ prior</th><th>2× prior</th></tr></thead><tbody>${Object.entries(s.shrinkage?.test_by_sector || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.wins}/${v.n}</td><td>${pu(v.raw)}</td><td><b>${pu(v.shrunk)}</b></td><td>${pu(v.shrunk_half_prior)}</td><td>${pu(v.shrunk_double_prior)}</td></tr>`).join("")}</tbody></table></div>
        <div class="small">Beta-binomial prior fit on development data (mean ${pu(s.shrinkage?.prior?.mean)}, strength ${f2(s.shrinkage?.prior?.strength, 0)}). ${esc(s.shrinkage?.note || "")}</div>`)}</div>

    ${panel(`EXPERIMENT REGISTRY · ${reg?.n_variants || 0} VARIANTS (DEVELOPMENT ONLY)`, reg ? `<div class="scroll-x"><table class="t"><thead><tr><th>ID</th><th>Description</th><th>n</th><th>Mean excess</th><th>95% CI (4w blocks)</th><th>Win rate</th><th>p (one-sided)</th><th>p (Holm)</th></tr></thead><tbody>${reg.variants.map((v) => `<tr class="${v.id === "EBSC-v1" ? "hl" : ""}"><td>${esc(v.id)}</td><td style="text-align:left">${esc(v.desc)}</td><td>${fInt(v.n)}</td><td>${pp(v.mean_excess, 2)}</td><td>${ci(v.ci, (x) => pp(x, 2))}</td><td>${pu(v.win_rate)}</td><td>${f2(v.p_one_sided, 3)}</td><td>${f2(v.p_holm, 3)}</td></tr>`).join("")}</tbody></table></div><div class="small">${esc(reg.method)}. Every variant tried is listed, including ones that look bad.</div>` : empty("—"))}

    <div class="grid" style="margin-top:8px">${panel("DATA LINEAGE & COVERAGE", kv([["Config", `${esc(s.lineage.config)} · sha ${esc(s.lineage.config_sha256_16)}`], ["Code commit", `<a href="${REPO}/commit/${esc(s.lineage.code_commit)}" target="_blank" rel="noopener">${esc(s.lineage.code_commit)}</a>`],
        ["Generated", fDate(s.lineage.generated, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })], ["Universe since 2015", `${fInt(s.lineage.coverage.universe_tickers_since_2015)} tickers · ${fInt(s.lineage.coverage.with_prices)} with prices · ${fInt(s.lineage.coverage.with_earnings_history)} with earnings`],
        ["Excluded events", esc(Object.entries(s.lineage.exclusions || {}).map(([k, v]) => `${k}: ${v}`).join(" · "))]])
        + `<div class="section-lbl">KNOWN BIASES</div><ul class="plain small">${s.lineage.known_biases.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>
        <a class="more" href="${REPO}/tree/ledger/strat/ebsc_v1/history" target="_blank" rel="noopener">Every past research run (append-only ledger) →</a> · <a class="more" href="data/${TRADES}" target="_blank">All trades (JSON) →</a> · <a class="more" href="${REPO}/blob/ledger/alerts/ebsc_v1.jsonl" target="_blank" rel="noopener">EBSC live ledger →</a> · <a class="more" href="${REPO}/blob/ledger/alerts/grc_v1.jsonl" target="_blank" rel="noopener">GRC live ledger →</a>`, { cls: "span2" })}
      ${panel("STRATEGY 2: GUIDANCE RAISES (GRC)", `<p class="small">Your original hypothesis was that a raised full-year guidance, confirmed by a sector-relative gain, predicts 10-session returns. It needs timestamped old and new guidance from company releases. The free source (SEC EDGAR 8-K filings) blocks our GitHub servers, and no free dataset with that history is reachable, so it can't be backtested honestly.</p><p class="small">Detection: fixed regular expressions over headlines (raise / lower / reaffirm, full-year vs quarter, GAAP vs adjusted), matched to S&P 500 company names. Headlines are treated as data only. <a href="config/strategies/grc_v1.json" target="_blank">Rules →</a></p><p class="small">It runs as a <b>forward-only ledger</b>: raises are captured as they're published, and results stay <b>Unmeasured</b> until enough closed alerts accumulate. Reconstructed history will never be shown as live history.</p>`)}</div>
    <div style="margin-top:8px">${cyclesPanel(cy)}</div>`;

  const rel = (oos.reliability || []).filter((r) => r.n > 0);
  if (rel.length) chart("relChart", { type: "scatter", data: { datasets: [
    { label: "Perfect calibration", data: [{ x: 0, y: 0 }, { x: 1, y: 1 }], showLine: true, borderColor: COLORS.grey, borderDash: [4, 3], pointRadius: 0 },
    { label: "Model (bubble = n)", data: rel.map((r) => ({ x: r.forecast, y: r.realized, n: r.n })), backgroundColor: COLORS.amber, pointRadius: rel.map((r) => Math.max(3, Math.min(14, Math.sqrt(r.n)))) }] },
    options: { maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: (c) => ` forecast ${pu(c.raw.x)} → realized ${pu(c.raw.y)} (n=${c.raw.n ?? ""})` } } }, scales: { x: { min: 0, max: 1, grid: GRID, title: { display: true, text: "Forecast P(win)" } }, y: { min: 0, max: 1, grid: GRID, title: { display: true, text: "Realized win rate" } } } } });
  const sel = (M.logit.selectivity || []).filter((r) => r.n > 0);
  if (sel.length) chart("selChart", { type: "line", data: { labels: sel.map((r) => r.cut.toFixed(2)), datasets: [
    { label: "Win rate", data: sel.map((r) => r.win_rate * 100), borderColor: COLORS.up, yAxisID: "y", pointRadius: 0 },
    { label: "Mean net ×10 (%)", data: sel.map((r) => r.mean_net * 1000), borderColor: COLORS.amber, yAxisID: "y", pointRadius: 0 },
    { label: "Alerts / year", data: sel.map((r) => r.per_year), borderColor: COLORS.cyan, yAxisID: "y2", pointRadius: 0, borderDash: [4, 3] }] },
    options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: GRID, title: { display: true, text: "Probability cutoff" } }, y: { grid: GRID }, y2: { position: "right", grid: { display: false } } } } });
  const cv = P.test?.curve || [];
  if (cv.length) chart("portChart", { type: "line", data: { labels: cv.map((x) => x[0]), datasets: [
    { label: "EBSC paper portfolio", data: cv.map((x) => x[1]), borderColor: COLORS.amber, pointRadius: 0, borderWidth: 1.6 },
    { label: "SPY (total return)", data: cv.map((x) => x[3]), borderColor: COLORS.cyan, pointRadius: 0, borderWidth: 1.2 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: GRID, ticks: { maxTicksLimit: 6 } }, y: { grid: GRID } } } });
}

// ============================================================ VALUE
async function value(el) {
  const v = await getJSON("value.json");
  if (!v?.rows) { el.innerHTML = panel("BUSINESS QUALITY & VALUATION", empty("The value engine runs at the end of each hourly data job. The first results appear after the next run.")); return; }
  const { renderValue } = await import("./value.js");
  renderValue(el, v);
}
