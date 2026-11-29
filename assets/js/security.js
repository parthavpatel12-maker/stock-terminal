// Security-level functions (Bloomberg-style mnemonics).
import { recYield, $, $$, esc, f2, fInt, fPct, fBig, ratio, frac, fracS, divY, cls, pctC, fDate, ago, isNum, median, getJSON, loadIndex,
  finnhub, store, panel, tvPanel, kv, empty, seg, onSeg, sparkSVG, sortTable, chart, GRID, COLORS, SELF, REPO } from "./util.js";
import { tv, tvChart } from "./tv.js";
import { startLive, assetId } from "./quote.js";

export const SEC_FUNCS = [
  ["DES", "Overview"], ["GP", "Price · 5Y"], ["FA", "Financials"], ["ANR", "Analysts"], ["EE", "Estimates"],
  ["HDS", "Holders"], ["DVD", "Dividends"], ["RV", "Peers"], ["OMON", "Options"], ["CN", "News"],
];
const NON_EQ_FUNCS = ["DES", "GP", "CN"];
const BANKS = /goldman|morgan stanley|j\.?p\.? ?morgan|jpmorgan|bank of america|bofa|citi|wells fargo|ubs|barclays|deutsche|hsbc|jefferies|evercore|bernstein|wolfe|piper|raymond james|rbc|bmo|td cowen|cowen|mizuho|truist|keybanc|oppenheimer|baird|wedbush|needham|stifel|cantor|bernstein|bnp|macquarie|nomura|scotiabank|loop capital|guggenheim|redburn|melius/i;
const ACT = { up: ["Upgrade", "up"], down: ["Downgrade", "down"], init: ["Initiated", "neu"], main: ["Maintained", ""], reit: ["Reiterated", ""] };

// ======================================================= entry point
export async function renderSecurity(main, r, fn, go) {
  const rec = r.yahoo ? await getJSON(`t/${r.yahoo}.json`) : null;
  const eq = r.kind === "equity";
  const isFund = rec && ["ETF", "MUTUALFUND"].includes(rec.type);
  const funcs = SEC_FUNCS.filter(([f]) => (eq ? !(isFund && ["EE", "FA", "ANR"].includes(f)) : NON_EQ_FUNCS.includes(f)));
  if (!funcs.some(([f]) => f === fn)) fn = "DES";
  const starred = store.json("my", []).includes(r.key);
  const v = rec?.sig?.verdict;
  const vk = v ? (v.includes("BULL") ? "bull" : v.includes("BEAR") ? "bear" : "neutral") : "";
  main.innerHTML = `
    <div class="sec-head">
      <div id="w-syminfo" class="tvbox syminfo"></div>
      <div class="sec-meta">
        <div id="livePx" class="livepx"><div class="loading small">checking quote sources</div></div>
        <div class="sec-title"><b>${esc(r.label)}</b> <span class="dim">${eq ? "US Equity" : r.kind === "fx" ? "Curncy" : r.kind === "crypto" ? "Crypto" : r.kind === "metal" || r.kind === "commodity" ? "Comdty" : "Index"}</span>
          ${rec ? `<span class="dim">· ${esc(rec.name || "")}</span>` : ""}</div>
        <div class="sec-tags">
          ${rec?.sector ? `<span class="tag">${esc(rec.sector)}</span>` : ""}${rec?.industry ? `<span class="tag">${esc(rec.industry)}</span>` : ""}
          ${(rec?.idx || []).map((x) => `<span class="tag amber">${x === "SPX" ? "S&P 500" : x === "NDX" ? "Nasdaq-100" : x}</span>`).join("")}
          ${v ? `<span class="pill ${vk}" title="Signal verdict (net score)">${esc(v)} ${rec.sig.score > 0 ? "+" : ""}${rec.sig.score}</span>` : ""}
        </div>
        <div class="sec-actions">
          <button class="btn" id="starBtn" title="Add to My list">${starred ? "★ In My list" : "☆ Add to My list"}</button>
          <button class="btn" id="portBtn" title="Add to portfolio">＋ Portfolio</button>
          <button class="btn amber" id="askBtn" title="Copy a research brief and open Claude">✦ Ask Claude</button>
        </div>
        <div class="small dim" id="asofLine">${rec ? `prices as of ${fDate(rec.quote?.asof)} close/last · fundamentals ${ago(rec.gen_deep) || "pending"}` : eq ? "Live data · deep data not yet published for this ticker" : "Live data"}</div>
      </div>
    </div>
    <nav class="ftabs">${funcs.map(([f, l]) => `<a href="#/${encodeURIComponent(r.key)}/${f}" class="${f === fn ? "on" : ""}"><b>${f}</b><span>${l}</span></a>`).join("")}</nav>
    <div id="fnbody"></div>`;
  if (r.tv) tv("w-syminfo", "symbol-info", { symbol: r.tv, width: "100%" });
  else $("#w-syminfo").innerHTML = `<div class="empty pad">TradingView doesn't allow ${esc(r.label)} on embedded sites, so this page uses our backup data (Yahoo, hourly) and other free sources instead.</div>`;
  startLive($("#livePx"), r, rec);
  $("#starBtn").onclick = () => {
    const my = store.json("my", []);
    const i = my.indexOf(r.key);
    i >= 0 ? my.splice(i, 1) : my.unshift(r.key);
    store.setJSON("my", my);
    $("#starBtn").textContent = i >= 0 ? "☆ Add to My list" : "★ In My list";
  };
  $("#portBtn").onclick = () => go(`PORT?add=${r.key}`);
  $("#askBtn").onclick = () => askClaude(r, rec);
  const body = $("#fnbody");
  const F = { DES, GP, FA, ANR, EE, HDS, DVD, RV, OMON, CN }[fn];
  await F(body, r, rec, go);
}

// ======================================================= Ask Claude
function askClaude(r, rec) {
  const L = [];
  L.push(`Act as a buy-side equity analyst. Using the data snapshot below (from my free terminal; double-check anything important), give me a balanced investment brief on ${r.label}${rec?.name ? ` (${rec.name})` : ""}: business quality, valuation vs peers and history, growth and margins, balance-sheet risk, what Wall Street thinks, the bull and bear case, key risks, upcoming catalysts, and what I should research next. Be specific and say what would change your view. This is for education, not personal financial advice.`);
  if (rec) {
    const q = rec.quote || {}, v = rec.val || {}, t = rec.tech || {}, a = rec.anr || {}, p = rec.perf || {};
    L.push(`\nSNAPSHOT (as of ${q.asof})`);
    L.push(`Price ${f2(q.p)} (${fPct(q.chp)} day) · Market cap ${fBig(q.mc)} · Sector ${rec.sector || "—"} / ${rec.industry || "—"}`);
    L.push(`Valuation: P/E ${ratio(v.trailing_pe)}, forward P/E ${ratio(v.forward_pe)}, PEG ${ratio(v.peg)}, EV/EBITDA ${ratio(v.ev_ebitda)}, P/S ${ratio(v.price_to_sales)}, P/B ${ratio(v.price_to_book)}, FCF yield ${fPct(v.fcf_yield, 2, false)}`);
    L.push(`Profitability: gross margin ${frac(v.gross_margin)}, operating margin ${frac(v.operating_margin)}, net margin ${frac(v.profit_margin)}, ROE ${frac(v.roe)}; revenue growth ${frac(v.revenue_growth)}, earnings growth ${frac(v.earnings_growth)}; debt/equity ${f2(v.debt_to_equity)}`);
    L.push(`Performance: 1Y ${fPct(p.r1y ?? t.ret_1y, 1)}, 3Y ${fPct(p.r3y, 1)}, 5Y ${fPct(p.r5y, 1)}, YTD ${fPct(t.ytd, 1)}, max drawdown (5Y) ${fPct(p.mdd5y, 1)}, beta ${f2(q.beta ?? p.beta5y)}`);
    L.push(`Technicals: 50-day MA ${f2(t.sma50)}, 200-day MA ${f2(t.sma200)}, RSI ${f2(t.rsi14, 1)}; mechanical signal verdict ${rec.sig?.verdict} (score ${rec.sig?.score})`);
    if (a.mean) L.push(`Analysts: consensus ${a.key} (mean ${f2(a.mean)}/5, ${a.n} analysts), targets low ${f2(a.targets?.low)} / mean ${f2(a.targets?.mean)} / high ${f2(a.targets?.high)} → ${fPct(a.upside, 1)} upside`);
    const acts = (a.actions || []).slice(0, 6).map((x) => `${x.d} ${x.firm}: ${ACT[x.act]?.[0] || x.act} ${x.from ? x.from + "→" : ""}${x.to}${x.pt ? ` PT ${x.pt}` : ""}`);
    if (acts.length) L.push(`Recent rating actions: ${acts.join("; ")}`);
    const s = rec.sec;
    if (s?.rows?.revenue) L.push(`SEC 10-K revenue (FY end ${s.ends.join(", ")}): ${s.rows.revenue.map((x) => fBig(x)).join(", ")}; net income: ${(s.rows.net_income || []).map((x) => fBig(x)).join(", ")}`);
    const nx = rec.ee?.next;
    if (nx?.date) L.push(`Next earnings: ${nx.date}, EPS est ${f2(nx.eps_avg)}`);
    if (rec.news?.length) L.push(`Recent headlines: ${rec.news.slice(0, 8).map((n) => `"${n.title}" (${n.source})`).join("; ")}`);
  }
  const text = L.join("\n");
  const done = () => {
    $("#askBtn").textContent = "✓ Brief copied — paste into Claude";
    setTimeout(() => ($("#askBtn").textContent = "✦ Ask Claude"), 4000);
  };
  navigator.clipboard?.writeText(text).then(done, done);
  window.open("https://claude.ai/new?q=" + encodeURIComponent(text.slice(0, 6000)), "_blank", "noopener");
}

// ======================================================= shared renderers
function verdictHTML(rec, full = true) {
  const s = rec?.sig;
  if (!s?.items?.length) return empty("Not enough history to compute signals yet.");
  const kind = s.verdict.includes("BULL") ? "bull" : s.verdict.includes("BEAR") ? "bear" : "neutral";
  const neu = s.count - s.bulls - s.bears;
  const ic = { bull: '<span class="ic up">▲</span>', bear: '<span class="ic down">▼</span>', neutral: '<span class="ic neu">●</span>' };
  const groups = [...new Set(s.items.map((i) => i.group || ""))];
  return `<div class="verdict-top"><div class="verdict-word ${kind}">${esc(s.verdict)}</div><div class="score"><b>${s.score > 0 ? "+" : ""}${s.score}</b>net of ${s.count}</div></div>
    <div class="meter" title="${s.bulls} bullish · ${neu} neutral · ${s.bears} bearish"><span style="width:${(s.bulls / s.count) * 100}%;background:var(--up)"></span><span style="width:${(neu / s.count) * 100}%;background:var(--neutral);opacity:.6"></span><span style="width:${(s.bears / s.count) * 100}%;background:var(--down)"></span></div>
    <div class="small">${s.bulls} bullish · ${neu} neutral · ${s.bears} bearish</div>
    ${full ? groups.map((g) => `<div class="section-lbl">${esc(g.toUpperCase())}</div><ul class="sig-list">${s.items.filter((i) => (i.group || "") === g).map((i) => `<li>${ic[i.signal]}<span class="nm">${esc(i.name)}</span><span class="vl ${i.signal === "bull" ? "up" : i.signal === "bear" ? "down" : "neu"}">${esc(i.value)}</span><span class="dt">${esc(i.detail)}</span></li>`).join("")}</ul>`).join("") : ""}
    <div class="small" style="margin-top:8px">A mechanical count of rules, not advice. A net score of +2 or more reads bullish, −2 or less bearish, ±6 strong.</div>`;
}

function statsHTML(rec) {
  const q = rec.quote || {}, v = rec.val || {}, t = rec.tech || {}, p = rec.perf || {};
  const fund = ["ETF", "MUTUALFUND"].includes(rec.type);
  const vsMA = (ma) => (isNum(q.p) && isNum(ma) ? ` <small class="${cls(q.p - ma)}">${fPct((q.p / ma - 1) * 100, 1)}</small>` : "");
  const rows = [
    ["Price", `${f2(q.p)} ${pctC(q.chp)}`], ["Open / prev close", `${f2(q.o)} / ${f2(q.pc)}`],
    ["Day range", isNum(q.l) ? `${f2(q.l)} – ${f2(q.h)}` : "—"], ["52-week range", isNum(t.low52) ? `${f2(t.low52)} – ${f2(t.high52)}` : "—"],
    ["Volume / 3M avg", `${fBig(q.v, "")} / ${fBig(q.av, "")}`], [fund ? "Fund assets" : "Market cap", fBig(fund ? v.aum ?? q.mc : q.mc)],
  ];
  if (fund) {
    rows.push("FUND", ["Expense ratio", isNum(v.expense_ratio) ? fPct(v.expense_ratio, 2, false) : "—"], ["Yield", isNum(v.fund_yield) ? divY(v.fund_yield) : recYield(rec)], ["NAV", f2(v.nav)], ["Beta (5Y)", f2(q.beta ?? p.beta5y)]);
  } else {
    rows.push("VALUATION", ["P/E (TTM)", ratio(v.trailing_pe)], ["Forward P/E", ratio(v.forward_pe)], ["PEG", ratio(v.peg)], ["EV/EBITDA", ratio(v.ev_ebitda)],
      ["EV/Sales", ratio(v.ev_revenue)], ["Price/Sales", ratio(v.price_to_sales)], ["Price/Book", ratio(v.price_to_book)], ["Price/FCF", ratio(v.p_fcf)],
      ["FCF yield", fPct(v.fcf_yield, 2, false)], ["Enterprise value", fBig(v.ev)], ["EPS TTM / fwd", `${f2(v.eps_ttm)} / ${f2(v.eps_forward)}`],
      "QUALITY", ["Gross margin", frac(v.gross_margin)], ["Operating margin", frac(v.operating_margin)], ["Net margin", frac(v.profit_margin)],
      ["ROE / ROA", `${frac(v.roe)} / ${frac(v.roa)}`], ["Revenue growth (YoY)", fracS(v.revenue_growth)], ["Earnings growth (YoY)", fracS(v.earnings_growth)],
      ["Debt / equity", isNum(v.debt_to_equity) ? f2(v.debt_to_equity / 100) + "×" : "—"], ["Current ratio", f2(v.current_ratio)],
      ["Cash / debt", `${fBig(v.cash)} / ${fBig(v.debt)}`], ["Dividend yield", recYield(rec)], ["Beta", f2(q.beta ?? p.beta5y)],
      ["Short % float", frac(q.short_pct)]);
  }
  rows.push("TREND", ["50-day MA", f2(t.sma50) + vsMA(t.sma50)], ["200-day MA", f2(t.sma200) + vsMA(t.sma200)], ["RSI (14)", f2(t.rsi14, 1)],
    ["YTD / 1Y", `${pctC(t.ytd, 1)} / ${pctC(p.r1y ?? t.ret_1y, 1)}`], ["5Y total return", pctC(p.r5y, 1)]);
  return kv(rows);
}

function targetRail(a, price) {
  const t = a?.targets || {};
  if (!(isNum(t.low) && isNum(t.high) && t.high > t.low)) return "";
  const cur = isNum(price) ? price : null;
  const lo = Math.min(t.low, cur ?? t.low), hi = Math.max(t.high, cur ?? t.high);
  const pos = (v) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  return `<div class="target"><div class="small">12-month price targets · upside to mean <b class="${cls(a.upside)}">${fPct(a.upside, 1)}</b></div>
    <div class="rail"><div class="rng" style="left:${pos(t.low)};width:calc(${pos(t.high)} - ${pos(t.low)})"></div>
    ${cur ? `<div class="mk cur" style="left:${pos(cur)}"><em>now ${f2(cur)}</em></div>` : ""}${isNum(t.mean) ? `<div class="mk mean" style="left:${pos(t.mean)}"><em>mean ${f2(t.mean)}</em></div>` : ""}</div>
    <div class="ends"><span>low ${f2(t.low)}</span><span>median ${f2(t.median)}</span><span>high ${f2(t.high)}</span></div></div>`;
}

const REC_C = { strongBuy: "#12a85d", buy: "#22d37a", hold: "#c9b458", sell: "#ff8a3d", strongSell: "#ff5454" };
const REC_L = { strongBuy: "Strong Buy", buy: "Buy", hold: "Hold", sell: "Sell", strongSell: "Strong Sell" };
function recMix(trend) {
  if (!trend?.length) return "";
  const cur = trend[0], keys = Object.keys(REC_L);
  const tot = keys.reduce((s, k) => s + (cur[k] || 0), 0) || 1;
  const hist = trend.slice(0, 4).reverse();
  const maxT = Math.max(...hist.map((t) => keys.reduce((s, k) => s + (t[k] || 0), 0))) || 1;
  const lbl = (p) => (/^-?\d+m$/.test(p || "") ? (p === "0m" ? "now" : p.replace("-", "−")) : String(p || "").slice(0, 7));
  return `<div class="recbars">${keys.map((k) => `<div class="recbar"><span>${REC_L[k]}</span><div class="bar"><span style="width:${((cur[k] || 0) / tot) * 100}%;background:${REC_C[k]}"></span></div><span class="n">${cur[k] || 0}</span></div>`).join("")}</div>
    <div class="small">Rating mix, last ${hist.length} months</div>
    <div class="trend">${hist.map((t) => `<div class="col" style="height:${(keys.reduce((s, k) => s + (t[k] || 0), 0) / maxT) * 100}%">${keys.map((k) => `<span style="flex:${t[k] || 0};background:${REC_C[k]}"></span>`).join("")}</div>`).join("")}</div>
    <div class="trend lbl" style="height:auto">${hist.map((t) => `<span>${lbl(t.period)}</span>`).join("")}</div>`;
}

function consensusHTML(a, price) {
  if (!a || (!a.mean && !a.trend?.length)) return empty("No analyst coverage.");
  const m = a.mean, kc = m ? (m <= 2 ? "up" : m >= 3 ? "down" : "neu") : "";
  return `<div class="rating"><span class="big ${kc}">${esc((a.key || "—").replace(/_/g, " "))}</span><span class="dim">${m ? `mean ${m.toFixed(2)} · ${a.n || "?"} analysts` : ""}</span></div>
    ${m ? `<div class="scale"><i style="left:${((m - 1) / 4) * 100}%"></i></div><div class="scale-lbl"><span>Strong Buy</span><span>Hold</span><span>Sell</span></div>` : ""}
    ${recMix(a.trend)}${targetRail(a, price)}`;
}

function newsList(items, n = 50) {
  if (!items?.length) return empty("No recent headlines.");
  return `<ol class="newslist">${items.slice(0, n).map((x) => `<li><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><span class="src">${esc(x.source || "")}${x.published ? " · " + ago(x.published) : ""}</span></li>`).join("")}</ol>`;
}

function notCovered(r, what) {
  return empty(`${what} for <b>${esc(r.label)}</b> aren't published yet. Full data covers the S&P 500, Nasdaq-100, major ETFs and anything in <a href="${REPO}/edit/main/watchlist.txt" target="_blank" rel="noopener">watchlist.txt</a>. Add the ticker there and it fills in on the next hourly run.`);
}

const fundRow = (x, w) => `<div class="recbar"><span title="${esc(x)}">${esc(x)}</span><div class="bar"><span style="width:${Math.min(100, w * 100 * 2.5)}%;background:var(--cyan)"></span></div><span class="n">${(w * 100).toFixed(1)}%</span></div>`;

// ======================================================= DES
async function DES(body, r, rec) {
  const eq = r.kind === "equity";
  if (!eq && !r.tv) {
    body.innerHTML = r.etf ? `<div class="asset-note">For options, fundamentals and signals on this market, open its ETF <a href="#/${r.etf}/DES">${r.etf}</a>.</div>` : "";
    await backupAsset(body, r);
    if (!body.querySelector("#bkChart")) body.insertAdjacentHTML("beforeend", empty("No backup data for this symbol yet."));
    return;
  }
  if (!eq) {
    body.innerHTML = `${r.etf ? `<div class="asset-note">${esc(r.label)}: live quote, chart and technical gauge. For options, fundamentals and signals on this asset, open its ETF <a href="#/${r.etf}/DES">${r.etf}</a>.</div>` : ""}
      <div class="grid">${tvPanel("CHART", "w-chart", 560, { cls: "span2" })}${tvPanel("LIVE TECHNICAL GAUGE", "w-tech", 560)}</div>
      <div class="grid">${tvPanel("NEWS", "w-news", 520, { cls: "span2" })}${tvPanel("PERFORMANCE", "w-ov", 520)}</div>`;
    tvChart("w-chart", r.tv);
    tv("w-tech", "technical-analysis", { interval: "1D", width: "100%", height: "100%", symbol: r.tv, showIntervalTabs: true, displayMode: "multiple" });
    tv("w-news", "timeline", { feedMode: "symbol", symbol: r.tv, displayMode: "regular", width: "100%", height: "100%" });
    tv("w-ov", "symbol-overview", { symbols: [[r.label, r.tv + "|12M"]], chartOnly: false, width: "100%", height: "100%", autosize: true, showVolume: false, chartType: "area", scalePosition: "right", dateRanges: ["1d|1", "1m|30", "3m|60", "12m|1D", "60m|1W", "all|1M"] });
    await backupAsset(body, r);
    return;
  }
  if (!rec) return fallbackDES(body, r);
  const fund = ["ETF", "MUTUALFUND"].includes(rec.type);
  const a = rec.anr || {}, nx = rec.ee?.next || {}, p = rec.perf || {}, t = rec.tech || {};
  const acts = (a.actions || []).slice(0, 6);
  const right = fund
    ? panel("FUND FACTS", kv([["Category", esc(rec.fund?.category || rec.fund?.overview?.categoryName || "—")], ["Family", esc(rec.fund?.family || "—")],
      ["Expense ratio", isNum(rec.val?.expense_ratio) ? fPct(rec.val.expense_ratio, 2, false) : "—"], ["Assets", fBig(rec.val?.aum)], ["Yield", isNum(rec.val?.fund_yield) ? divY(rec.val.fund_yield) : recYield(rec)],
      ["YTD (fund)", frac(rec.fund?.ytd)], ["3Y avg return", frac(rec.fund?.r3y)], ["5Y avg return", frac(rec.fund?.r5y)]]) +
      (rec.fund?.top?.length ? `<div class="section-lbl">TOP HOLDINGS</div><div class="recbars">${rec.fund.top.slice(0, 10).map((h) => fundRow(`${h[0]} ${h[1] || ""}`, h[2] || 0)).join("")}</div>` : ""))
    : panel("ANALYST SNAPSHOT", consensusHTML(a, rec.quote?.p) + (acts.length ? `<div class="section-lbl">LATEST RATING ACTIONS</div><table class="t compact">${acts.map((x) => `<tr><td>${fDate(x.d, { month: "short", day: "numeric" })}</td><td style="text-align:left">${BANKS.test(x.firm || "") ? "<b>" + esc(x.firm) + "</b>" : esc(x.firm)}</td><td class="${ACT[x.act]?.[1] || ""}">${esc(x.to || "")}</td><td>${x.pt ? f2(x.pt, 0) : ""}</td></tr>`).join("")}</table><a href="#/${r.key}/ANR" class="more">All firms →</a>` : ""), { meta: a.n ? `${a.n} analysts` : "" });
  const officers = (rec.officers || []).slice(0, 6);
  const sectors = fund && rec.fund?.sectors ? Object.entries(rec.fund.sectors).filter(([, w]) => w > 0).sort((x, y) => y[1] - x[1]) : [];
  body.innerHTML = `
    <div class="grid">${tvPanel("CHART", "w-chart", 520, { cls: "span2" })}
      ${panel("SIGNAL VERDICT", verdictHTML(rec), { meta: `as of ${fDate(rec.quote?.asof, { month: "short", day: "numeric" })}` })}</div>
    <div class="grid">
      ${panel("KEY STATS &amp; VALUATION", statsHTML(rec), { meta: esc(rec.exch || "") })}
      ${right}
      ${panel("EVENTS &amp; PERFORMANCE", kv([
        ...(fund ? [] : [["Next earnings", nx.date ? `<b>${fDate(nx.date)}</b>` : "—"], ["EPS estimate", f2(nx.eps_avg)], ["Revenue estimate", fBig(nx.rev_avg)]]),
        ["Ex-dividend", fDate(rec.div?.ex || nx.ex_div)], ["Dividend / yr", f2(rec.div?.rate)],
        "RETURNS", ["1 week", pctC(t.ret_1w, 1)], ["1 month", pctC(t.ret_1m, 1)], ["3 months", pctC(t.ret_3m, 1)], ["YTD", pctC(t.ytd, 1)],
        ["1 year", pctC(p.r1y ?? t.ret_1y, 1)], ["3 years (CAGR)", `${pctC(p.r3y, 1)} <small>(${fPct(p.cagr3, 1)}/yr)</small>`],
        ["5 years (CAGR)", `${pctC(p.r5y, 1)} <small>(${fPct(p.cagr5, 1)}/yr)</small>`], ["Max drawdown (5Y)", pctC(p.mdd5y, 1)], ["Volatility (1Y)", fPct(p.vol1y, 1, false)],
      ]) + `<a href="#/${r.key}/GP" class="more">5-year chart →</a>`)}
    </div>
    <div class="grid">
      ${panel(fund ? "ABOUT THE FUND" : "BUSINESS DESCRIPTION", `<p class="desc">${esc(rec.summary || "No description.")}</p>
        ${fund ? (sectors.length ? `<div class="section-lbl">SECTOR WEIGHTS</div><div class="recbars">${sectors.map(([k, w]) => fundRow(k.replace(/_/g, " "), w)).join("")}</div>` : "")
          : kv([["Headquarters", esc(rec.hq || "—")], ["Employees", fInt(rec.employees)], ["Website", rec.website ? `<a href="${esc(rec.website)}" target="_blank" rel="noopener">${esc(rec.website.replace(/^https?:\/\/(www\.)?/, ""))}</a>` : "—"], ["Exchange", esc(rec.exch || "—")]])
            + (officers.length ? `<div class="section-lbl">KEY EXECUTIVES</div><table class="t compact">${officers.map((o) => `<tr><td>${esc(o.name)}</td><td style="text-align:left" class="dim">${esc(o.title || "")}</td><td>${o.pay ? fBig(o.pay) : ""}</td></tr>`).join("")}</table>` : "")}`, { cls: "span2" })}
      ${tvPanel("LIVE TECHNICAL GAUGE", "w-tech", 470, { meta: "MAs + oscillators, real time" })}
    </div>
    <div class="grid">${panel("LATEST NEWS", newsList(rec.news, 12) + `<a href="#/${r.key}/CN" class="more">All ${rec.news?.length || 0} headlines →</a>`, { cls: "span2", meta: "Google News · Yahoo" })}
      ${tvPanel("PROFILE", "w-profile", 470, { meta: "TradingView" })}</div>`;
  tvChart("w-chart", r.tv);
  tv("w-tech", "technical-analysis", { interval: "1D", width: "100%", height: "100%", symbol: r.tv, showIntervalTabs: true, displayMode: "multiple" });
  tv("w-profile", "symbol-profile", { width: "100%", height: "100%", symbol: r.tv });
}

// Our own chart + stats (Yahoo, hourly) for indices, metals, energy, FX, crypto and rates.
// Shown on every asset page, so the page still works if a TradingView widget refuses the symbol.
async function backupAsset(body, r) {
  const id = assetId(r);
  const a = id ? await getJSON(`a/${id}.json`) : null;
  if (!a?.d1y?.length) return;
  const wrap = document.createElement("div");
  wrap.className = "grid";
  wrap.innerHTML = `<div class="panel span2"><div class="ph"><span>BACKUP CHART · 1 YEAR</span><span class="meta">${esc(a.label)} · ${esc(a.src)} · updated ${ago(a.generated)}</span></div><div class="pbody"><div class="chartwrap" style="height:300px"><canvas id="bkChart"></canvas></div></div></div>
    ${panel("STATS (BACKUP SOURCE)", kv([["Last", f2(a.p, a.p < 10 ? 4 : 2)], ["Day change", pctC(a.chp)], ["1 week", pctC(a.r1w, 1)], ["1 month", pctC(a.r1m, 1)], ["YTD", pctC(a.ytd, 1)], ["1 year", pctC(a.r1y, 1)],
      ["52-week range", `${f2(a.lo52)} – ${f2(a.hi52)}`], ["50-day MA", f2(a.sma50)], ["200-day MA", f2(a.sma200)], ["RSI (14)", f2(a.rsi, 1)], ["As of", fDate(a.asof)]]) + `<div class="small">Instrument: ${esc(a.label)} (Yahoo symbol ${esc(a.y)}). Futures and spot prices can differ slightly.</div>`)}`;
  body.appendChild(wrap);
  chart("bkChart", { type: "line", data: { labels: a.d1y.map((x) => x[0]), datasets: [{ data: a.d1y.map((x) => x[1]), borderColor: COLORS.amber, backgroundColor: "rgba(255,159,26,.08)", fill: true, borderWidth: 1.6, pointRadius: 0, tension: 0.1 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, interaction: { mode: "index", intersect: false }, scales: { x: { grid: GRID, ticks: { maxTicksLimit: 8 } }, y: { grid: GRID } } } });
}

async function fallbackDES(body, r) {
  body.innerHTML = `<div class="asset-note">Showing live TradingView data for <b>${esc(r.label)}</b>. Deep data (signals, bank-by-bank ratings, SEC financials, options) is published for about 600 large U.S. stocks and ETFs. Add this ticker to <a href="${REPO}/edit/main/watchlist.txt" target="_blank" rel="noopener">watchlist.txt</a> to include it.</div>
    <div class="grid">${tvPanel("CHART", "w-chart", 520, { cls: "span2" })}${tvPanel("LIVE TECHNICAL GAUGE", "w-tech", 520)}</div>
    <div class="grid">${tvPanel("FUNDAMENTALS", "w-fund", 520)}<div class="panel" id="fhAnr"><div class="ph"><span>ANALYSTS</span><span class="meta"></span></div><div class="pbody" id="fhAnrBody">${empty(store.get("finnhub") ? "Loading Finnhub…" : "Add a free Finnhub key in ⚙ Settings to see analyst ratings for any ticker.")}</div></div>${tvPanel("PROFILE", "w-profile", 520)}</div>
    <div class="grid">${tvPanel("NEWS", "w-news", 520, { cls: "span3" })}</div>`;
  tvChart("w-chart", r.tv);
  tv("w-tech", "technical-analysis", { interval: "1D", width: "100%", height: "100%", symbol: r.tv, showIntervalTabs: true, displayMode: "multiple" });
  tv("w-fund", "financials", { displayMode: "regular", width: "100%", height: "100%", symbol: r.tv, largeChartUrl: SELF });
  tv("w-profile", "symbol-profile", { width: "100%", height: "100%", symbol: r.tv });
  tv("w-news", "timeline", { feedMode: "symbol", symbol: r.tv, displayMode: "regular", width: "100%", height: "100%" });
  const rec = await finnhub("stock/recommendation", { symbol: r.yahoo });
  if (Array.isArray(rec) && rec.length && $("#fhAnrBody")) $("#fhAnrBody").innerHTML = `<div class="small">Recommendation trend (Finnhub)</div>${recMix(rec)}`;
}

// ======================================================= GP (price, 5 years)
async function GP(body, r, rec) {
  body.innerHTML = `<div class="grid">${tvPanel("LIVE CHART · DRAW, ADD INDICATORS, CHANGE RANGE", "w-gp", 600, { cls: "span3" })}</div>` +
    (rec?.px?.w5y?.length ? `<div class="grid">
      <div class="panel span2"><div class="ph"><span>PRICE HISTORY</span><span class="meta">${seg("gpR", [["1Y", "1Y"], ["3Y", "3Y"], ["5Y", "5Y"]], "5Y")} ${seg("gpM", [["px", "Price"], ["rel", "% vs S&P 500"]], "px")}</span></div><div class="pbody"><div class="chartwrap" style="height:360px"><canvas id="gpChart"></canvas></div></div></div>
      ${panel("RISK &amp; RETURN", perfKV(rec), { meta: "dividend-adjusted" })}</div>
      <div class="grid"><div class="panel"><div class="ph"><span>CALENDAR-YEAR RETURNS</span><span class="meta">total return</span></div><div class="pbody"><div class="chartwrap" style="height:260px"><canvas id="yrChart"></canvas></div></div></div>
      ${panel("MONTHLY PRICES (HP)", `<div class="scroll-y" style="max-height:300px">${hpTable(rec)}</div>`, { cls: "span2", meta: "open · high · low · close · volume" })}</div>` : (r.kind === "equity" ? notCovered(r, "5-year statistics") : ""));
  if (r.tv) tvChart("w-gp", r.tv, { interval: "W", range: "60M", studies: ["STD;SMA", "STD;Volume"] });
  else { $("#w-gp").closest(".grid").remove(); await backupAsset(body, r); }
  if (!rec?.px?.w5y?.length) return;
  const spy = r.yahoo === "SPY" ? null : await getJSON("t/SPY.json");
  let range = "5Y", mode = "px";
  const draw = () => {
    const series = range === "1Y" ? rec.px.d1y : rec.px.w5y.slice(range === "3Y" ? -157 : 0);
    if (!series?.length) return;
    const start = series[0][0];
    const ds = [];
    if (mode === "px") {
      ds.push({ label: r.label, data: series.map((x) => x[1]), borderColor: COLORS.amber, backgroundColor: "rgba(255,159,26,.08)", fill: true, borderWidth: 1.6, pointRadius: 0, tension: 0.1 });
    } else {
      const base = series[0][1];
      ds.push({ label: r.label, data: series.map((x) => (x[1] / base - 1) * 100), borderColor: COLORS.amber, borderWidth: 1.8, pointRadius: 0, tension: 0.1 });
      const sp = spy ? (range === "1Y" ? spy.px?.d1y : spy.px?.w5y) : null;
      if (sp?.length) {
        const m = new Map(sp.map((x) => [x[0], x[1]]));
        const sb = sp.find((x) => x[0] >= start)?.[1];
        if (sb) ds.push({ label: "S&P 500 (SPY)", data: series.map((x) => (m.has(x[0]) ? (m.get(x[0]) / sb - 1) * 100 : null)), borderColor: COLORS.cyan, borderWidth: 1.4, pointRadius: 0, tension: 0.1, spanGaps: true });
      }
    }
    chart("gpChart", { type: "line", data: { labels: series.map((x) => x[0]), datasets: ds },
      options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { display: mode === "rel", labels: { boxWidth: 12, boxHeight: 2 } },
        tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${mode === "px" ? f2(c.parsed.y) : fPct(c.parsed.y, 1)}` } } },
        scales: { x: { grid: GRID, ticks: { maxTicksLimit: 8 } }, y: { grid: GRID, ticks: { callback: (v) => (mode === "px" ? v : v + "%") } } } } });
  };
  onSeg(body, "gpR", (v) => { range = v; draw(); });
  onSeg(body, "gpM", (v) => { mode = v; draw(); });
  draw();
  const yrs = rec.perf?.years || [];
  chart("yrChart", { type: "bar", data: { labels: yrs.map((y) => y[0] + (y[2] ? " YTD" : "")), datasets: [{ data: yrs.map((y) => y[1]), backgroundColor: yrs.map((y) => (y[1] >= 0 ? "rgba(34,211,122,.7)" : "rgba(255,84,84,.7)")) }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${fPct(c.parsed.y, 1)}` } } }, scales: { x: { grid: GRID }, y: { grid: GRID, ticks: { callback: (v) => v + "%" } } } } });
}

function perfKV(rec) {
  const p = rec.perf || {}, t = rec.tech || {};
  return kv([["1-year return", pctC(p.r1y ?? t.ret_1y, 1)], ["3-year return", pctC(p.r3y, 1)], ["3-year CAGR", fPct(p.cagr3, 1)], ["5-year return", pctC(p.r5y, 1)],
    ["5-year CAGR", fPct(p.cagr5, 1)], ["Volatility (1Y, ann.)", fPct(p.vol1y, 1, false)], ["Sharpe ratio (1Y)", f2(p.sharpe1y)],
    ["Max drawdown (5Y)", `${pctC(p.mdd5y, 1)} <small>${p.mdd_date ? fDate(p.mdd_date, { month: "short", year: "numeric" }) : ""}</small>`],
    ["Beta vs S&P (5Y weekly)", f2(p.beta5y)], ["Correlation vs S&P", f2(p.corr5y)], ["52-week high", f2(t.high52)], ["52-week low", f2(t.low52)],
    ["From 52-week high", isNum(t.high52) && isNum(t.price) ? pctC((t.price / t.high52 - 1) * 100, 1) : "—"]]);
}

function hpTable(rec) {
  const m = [...(rec.px?.m5y || [])].reverse();
  return `<table class="t"><thead><tr><th>Month</th><th>Open</th><th>High</th><th>Low</th><th>Close</th><th>Change</th><th>Volume</th></tr></thead><tbody>${m.map((x, i) => {
    const prev = m[i + 1]?.[4];
    return `<tr><td>${fDate(x[0] + "-15", { month: "short", year: "numeric" })}</td><td>${f2(x[1])}</td><td>${f2(x[2])}</td><td>${f2(x[3])}</td><td><b>${f2(x[4])}</b></td><td>${prev ? pctC((x[4] / prev - 1) * 100, 1) : ""}</td><td>${fBig(x[5], "")}</td></tr>`;
  }).join("")}</tbody></table>`;
}

// ======================================================= FA
const SEC_ROWS = [
  "INCOME STATEMENT", ["revenue", "Revenue"], ["cost_of_revenue", "Cost of revenue"], ["gross_profit", "Gross profit"], ["rnd", "R&D"], ["sga", "SG&A"],
  ["operating_income", "Operating income"], ["pretax_income", "Pretax income"], ["income_tax", "Income tax"], ["net_income", "Net income"],
  ["eps_basic", "EPS (basic)"], ["eps_diluted", "EPS (diluted)"], ["shares_diluted", "Diluted shares"],
  "CASH FLOW", ["cfo", "Operating cash flow"], ["capex", "Capital expenditure"], ["fcf", "Free cash flow"], ["dna", "Depreciation & amortization"],
  ["sbc", "Stock-based compensation"], ["dividends_paid", "Dividends paid"], ["buybacks", "Share buybacks"],
  "BALANCE SHEET", ["total_assets", "Total assets"], ["current_assets", "Current assets"], ["cash", "Cash & equivalents"], ["total_liabilities", "Total liabilities"],
  ["current_liabilities", "Current liabilities"], ["long_term_debt", "Long-term debt"], ["equity", "Shareholders' equity"],
];
const fmtLine = (k, v) => (/eps/i.test(k) ? f2(v) : /share/i.test(k) && !/repurchase|buyback/i.test(k) ? fBig(v, "") : fBig(v));

function secTable(s) {
  const n = s.ends.length, idx = [...Array(n).keys()].reverse(); // oldest → newest
  const R = s.rows;
  const g = (k) => R[k] || [];
  const yoy = (k) => idx.map((i) => (isNum(g(k)[i]) && isNum(g(k)[i + 1]) && g(k)[i + 1] ? (g(k)[i] / Math.abs(g(k)[i + 1]) - (g(k)[i + 1] < 0 ? -1 : 1)) * 100 : null));
  const marg = (k) => idx.map((i) => (isNum(g(k)[i]) && isNum(g("revenue")[i]) && g("revenue")[i] ? (g(k)[i] / g("revenue")[i]) * 100 : null));
  const div2 = (a, b) => idx.map((i) => (isNum(g(a)[i]) && isNum(g(b)[i]) && g(b)[i] ? g(a)[i] / g(b)[i] : null));
  let html = `<table class="t fa"><thead><tr><th>USD · fiscal year ending</th>${idx.map((i) => `<th title="${s.ends[i]}">FY${s.ends[i].slice(0, 4)}<br><small>${fDate(s.ends[i], { month: "short", day: "numeric" })}</small></th>`).join("")}<th>CAGR</th></tr></thead><tbody>`;
  const cagr = (k) => {
    const v = g(k), a = v[n - 1], b = v[0];
    return isNum(a) && isNum(b) && a > 0 && b > 0 && n > 1 ? fPct((Math.pow(b / a, 1 / (n - 1)) - 1) * 100, 1) : "";
  };
  for (const row of SEC_ROWS) {
    if (typeof row === "string") { html += `<tr class="grp"><td colspan="${n + 2}">${row}</td></tr>`; continue; }
    const [k, l] = row;
    if (!R[k]) continue;
    const hl = ["revenue", "gross_profit", "operating_income", "net_income", "eps_diluted", "fcf"].includes(k);
    html += `<tr class="${hl ? "hl" : ""}"><td>${l}</td>${idx.map((i) => `<td class="${isNum(g(k)[i]) && g(k)[i] < 0 ? "down" : ""}">${fmtLine(k, g(k)[i])}</td>`).join("")}<td class="dim">${["revenue", "net_income", "eps_diluted", "fcf", "operating_income"].includes(k) ? cagr(k) : ""}</td></tr>`;
    const sub = (lbl, vals, f = (x) => fPct(x, 1, false)) => `<tr class="sub"><td>&nbsp;&nbsp;${lbl}</td>${vals.map((x) => `<td class="${lbl.includes("growth") ? cls(x) : ""}">${isNum(x) ? f(x) : ""}</td>`).join("")}<td></td></tr>`;
    if (k === "revenue") html += sub("YoY growth", yoy("revenue"), (x) => fPct(x, 1));
    if (k === "gross_profit") html += sub("Gross margin", marg("gross_profit"));
    if (k === "operating_income") html += sub("Operating margin", marg("operating_income"));
    if (k === "net_income") html += sub("Net margin", marg("net_income")) + sub("YoY growth", yoy("net_income"), (x) => fPct(x, 1));
    if (k === "eps_diluted") html += sub("YoY growth", yoy("eps_diluted"), (x) => fPct(x, 1));
    if (k === "fcf") html += sub("FCF margin", marg("fcf"));
    if (k === "equity" && R.net_income) html += sub("Return on equity", div2("net_income", "equity").map((x) => (isNum(x) ? x * 100 : null)));
    if (k === "current_liabilities" && R.current_assets) html += sub("Current ratio", div2("current_assets", "current_liabilities"), (x) => x.toFixed(2) + "×");
  }
  return html + "</tbody></table>";
}

function yahooTable(st) {
  if (!st?.cols?.length) return empty("Not available.");
  const idx = [...st.cols.keys()].reverse().filter((i) => st.cols[i] === "TTM" || st.rows.filter((r) => isNum(r[2][i])).length >= Math.max(2, st.rows.length * 0.4));
  const lbl = (c) => (c === "TTM" ? "TTM<br><small>last 12 mo</small>" : c.length === 10 ? `FY ${c.slice(0, 4)}<br><small>${fDate(c, { month: "short", day: "numeric" })}</small>` : esc(c));
  return `<table class="t fa"><thead><tr><th>USD</th>${idx.map((i) => `<th>${lbl(st.cols[i])}</th>`).join("")}</tr></thead><tbody>
    ${st.rows.map(([label, key, vals]) => `<tr class="${/Revenue|Net Income|Free Cash Flow|Total Assets|Operating Income|Diluted EPS/.test(key) ? "hl" : ""}"><td>${esc(label)}</td>${idx.map((i) => `<td class="${isNum(vals[i]) && vals[i] < 0 ? "down" : ""}">${fmtLine(key, vals[i])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

async function FA(body, r, rec) {
  if (!rec) {
    body.innerHTML = `<div class="grid">${tvPanel("FINANCIALS", "w-fa", 640, { cls: "span3" })}</div>`;
    tv("w-fa", "financials", { displayMode: "regular", width: "100%", height: "100%", symbol: r.tv, largeChartUrl: SELF });
    return;
  }
  const hasSec = !!rec.sec?.rows;
  let src = hasSec ? "sec" : "annual", st = "income";
  body.innerHTML = `<div class="panel"><div class="ph"><span>FINANCIAL ANALYSIS</span><span class="meta">${seg("faSrc", [...(hasSec ? [["sec", "SEC 10-K (official)"]] : []), ["annual", "Annual + TTM"], ["quarterly", "Quarterly"]], src)} <span id="faStW">${seg("faSt", [["income", "Income"], ["balance", "Balance sheet"], ["cash", "Cash flow"]], st)}</span></span></div>
      <div class="pbody scroll-x" id="faTbl"></div><div class="small pad" id="faSrcNote"></div></div>
    <div class="grid" style="margin-top:8px"><div class="panel span2"><div class="ph"><span>REVENUE · NET INCOME · FREE CASH FLOW</span><span class="meta" id="faChartMeta"></span></div><div class="pbody"><div class="chartwrap" style="height:300px"><canvas id="faChart"></canvas></div></div></div>
      ${panel("TTM SNAPSHOT", kv([["Revenue (TTM)", fBig(rec.val?.revenue_ttm)], ["EBITDA (TTM)", fBig(rec.val?.ebitda)], ["Net income (TTM)", fBig(rec.val?.net_income)], ["Free cash flow (TTM)", fBig(rec.val?.fcf)], ["Cash", fBig(rec.val?.cash)], ["Total debt", fBig(rec.val?.debt)], ["Net cash", isNum(rec.val?.cash) && isNum(rec.val?.debt) ? fBig(rec.val.cash - rec.val.debt) : "—"], ["Gross / op / net margin", `${frac(rec.val?.gross_margin, 1)} / ${frac(rec.val?.operating_margin, 1)} / ${frac(rec.val?.profit_margin, 1)}`]]), { meta: "Yahoo Finance" })}</div>
    <div class="panel" style="margin-top:8px"><div class="ph"><span>DCF CALCULATOR</span><span class="meta">a rough intrinsic-value model · edit any input</span></div><div class="pbody" id="dcf"></div></div>`;
  const draw = () => {
    $("#faStW").style.display = src === "sec" ? "none" : "";
    if (src === "sec") {
      $("#faTbl").innerHTML = secTable(rec.sec);
      $("#faSrcNote").innerHTML = `Source: <a href="${esc(rec.sec.url)}" target="_blank" rel="noopener">${esc(rec.sec.src)}</a> for ${esc(rec.sec.entity || "")} (CIK ${rec.sec.cik}). These are the figures the company filed, including later restatements. Labels follow U.S. GAAP XBRL tags, so a few line items may be blank where the company uses a custom tag.`;
    } else {
      $("#faTbl").innerHTML = src === "quarterly" ? yahooTable(rec.fin?.[src]?.[st]).replace(/FY (\d{4})<br><small>([^<]+)<\/small>/g, "$2 $1") : yahooTable(rec.fin?.[src]?.[st]);
      $("#faSrcNote").innerHTML = `Source: Yahoo Finance standardized statements${src === "annual" ? " (trailing twelve months plus the last four fiscal years)" : " (last six quarters)"}. Official filings: <a href="https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(r.yahoo)}&type=10-K&dateb=&owner=include&count=40" target="_blank" rel="noopener">${esc(r.label)} 10-K and 10-Q filings on SEC EDGAR →</a>`;
    }
  };
  onSeg(body, "faSrc", (v) => { src = v; draw(); });
  onSeg(body, "faSt", (v) => { st = v; draw(); });
  draw();
  // chart
  let labels = [], rev = [], ni = [], fcf = [];
  if (hasSec) {
    const s = rec.sec, idx = [...s.ends.keys()].reverse();
    labels = idx.map((i) => "FY" + s.ends[i].slice(0, 4));
    rev = idx.map((i) => s.rows.revenue?.[i] ?? null); ni = idx.map((i) => s.rows.net_income?.[i] ?? null); fcf = idx.map((i) => s.rows.fcf?.[i] ?? null);
    $("#faChartMeta").textContent = "SEC 10-K";
  } else if (rec.fin?.annual?.income) {
    const inc = rec.fin.annual.income, cf = rec.fin.annual.cash, idx = [...inc.cols.keys()].reverse().filter((i) => inc.cols[i] !== "TTM");
    const row = (st_, k) => st_?.rows.find((x) => x[1] === k)?.[2] || [];
    const cfi = (i) => cf?.cols.indexOf(inc.cols[i]);
    labels = idx.map((i) => "FY" + inc.cols[i].slice(0, 4)); rev = idx.map((i) => row(inc, "Total Revenue")[i]); ni = idx.map((i) => row(inc, "Net Income")[i]); fcf = idx.map((i) => row(cf, "Free Cash Flow")[cfi(i)]);
    $("#faChartMeta").textContent = "Yahoo annual";
  }
  if (labels.length) chart("faChart", { type: "bar", data: { labels, datasets: [
    { label: "Revenue", data: rev, backgroundColor: "rgba(255,159,26,.75)" }, { label: "Net income", data: ni, backgroundColor: "rgba(76,201,240,.75)" }, { label: "Free cash flow", data: fcf, backgroundColor: "rgba(34,211,122,.7)" }] },
    options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${fBig(c.parsed.y)}` } } }, scales: { x: { grid: GRID }, y: { grid: GRID, ticks: { callback: (v) => fBig(v) } } } } });
  dcf($("#dcf"), rec);
}

function dcf(el, rec) {
  const v = rec.val || {}, q = rec.quote || {};
  const secF = rec.sec?.rows?.fcf?.[0];
  const g0 = (() => {
    const row = rec.ee?.eps?.rows?.find((x) => x[0] === "+1y");
    const gi = rec.ee?.eps?.cols?.indexOf("growth");
    const g = row && gi >= 0 ? row[gi + 1] : v.revenue_growth;
    return isNum(g) ? Math.max(0, Math.min(0.25, g)) * 100 : 8;
  })();
  const inp = { fcf: (v.fcf ?? secF ?? 0) / 1e9, g1: +g0.toFixed(1), g2: +(g0 / 2).toFixed(1), tg: 2.5, dr: 9, net: ((v.cash ?? 0) - (v.debt ?? 0)) / 1e9, sh: (q.sh ?? 0) / 1e9 };
  const field = (k, l, step = 0.1, suf = "") => `<label class="dcf-in">${l}<input type="number" step="${step}" data-k="${k}" value="${(+inp[k]).toFixed(2)}">${suf}</label>`;
  el.innerHTML = `<div class="dcf-grid"><div>${field("fcf", "Starting free cash flow", 0.1, "$B")}${field("g1", "Growth, years 1–5", 0.5, "%")}${field("g2", "Growth, years 6–10", 0.5, "%")}${field("tg", "Terminal growth", 0.1, "%")}${field("dr", "Discount rate (WACC)", 0.25, "%")}${field("net", "Net cash (cash − debt)", 0.1, "$B")}${field("sh", "Shares outstanding", 0.01, "B")}</div><div id="dcfOut"></div></div>
    <div class="small">Pre-filled from TTM free cash flow, the analysts' next-year growth estimate (capped at 25%), and the latest cash, debt and share count. A DCF is very sensitive to the discount rate and terminal growth, so treat it as a sanity check, not a target.</div>`;
  const calc = (o) => {
    let f = o.fcf, pv = 0;
    for (let y = 1; y <= 10; y++) { f *= 1 + (y <= 5 ? o.g1 : o.g2) / 100; pv += f / Math.pow(1 + o.dr / 100, y); }
    const tv_ = o.dr > o.tg ? (f * (1 + o.tg / 100)) / ((o.dr - o.tg) / 100) / Math.pow(1 + o.dr / 100, 10) : NaN;
    return o.sh > 0 ? (pv + tv_ + o.net) / o.sh : NaN;
  };
  const render = () => {
    const val = calc(inp), up = isNum(val) && q.p ? (val / q.p - 1) * 100 : null;
    const drs = [inp.dr - 1, inp.dr, inp.dr + 1], tgs = [inp.tg - 0.5, inp.tg, inp.tg + 0.5];
    $("#dcfOut").innerHTML = `<div class="dcf-res"><div class="small">Intrinsic value per share</div><div class="big">${isNum(val) ? f2(val) : "—"}</div><div>vs price ${f2(q.p)} → <b class="${cls(up)}">${fPct(up, 1)}</b> ${isNum(up) ? (up > 0 ? "undervalued" : "overvalued") : ""} on these inputs</div></div>
      <div class="small" style="margin:8px 0 4px">Sensitivity: rows are the discount rate, columns are terminal growth</div>
      <table class="t compact"><tr><th></th>${tgs.map((t) => `<th>${t.toFixed(1)}%</th>`).join("")}</tr>${drs.map((d) => `<tr><th>${d.toFixed(2)}%</th>${tgs.map((t) => { const x = calc({ ...inp, dr: d, tg: t }); return `<td class="${q.p && isNum(x) ? cls(x - q.p) : ""}">${isNum(x) ? f2(x) : "—"}</td>`; }).join("")}</tr>`).join("")}</table>`;
  };
  el.querySelectorAll("input").forEach((i) => i.addEventListener("input", () => { inp[i.dataset.k] = parseFloat(i.value) || 0; render(); }));
  render();
}

// ======================================================= ANR
async function ANR(body, r, rec) {
  if (!rec) {
    body.innerHTML = notCovered(r, "Analyst ratings");
    const fh = await finnhub("stock/recommendation", { symbol: r.yahoo });
    if (Array.isArray(fh) && fh.length) body.innerHTML = panel("ANALYST RECOMMENDATION TREND", recMix(fh), { meta: "Finnhub" });
    return;
  }
  const a = rec.anr || {}, p = rec.quote?.p;
  const acts = a.actions || [];
  const latest = [], seen = new Set();
  for (const x of acts) { const k = (x.firm || "").toLowerCase(); if (k && !seen.has(k)) { seen.add(k); latest.push(x); } }
  const recent = acts.filter((x) => (Date.now() - new Date(x.d)) / 864e5 <= 90);
  const ptChanges = recent.filter((x) => isNum(x.pt) && isNum(x.ppt) && x.ppt > 0).map((x) => (x.pt / x.ppt - 1) * 100);
  const bankLatest = latest.filter((x) => BANKS.test(x.firm || ""));
  const ptsNow = latest.filter((x) => isNum(x.pt) && x.pt > 0 && (Date.now() - new Date(x.d)) / 864e5 <= 365);
  body.innerHTML = `<div class="grid">
      ${panel("CONSENSUS", consensusHTML(a, p), { meta: a.n ? `${a.n} analysts` : "" })}
      ${panel("PRICE TARGETS", kv([["Mean target", `<b>${f2(a.targets?.mean)}</b>`], ["Median", f2(a.targets?.median)], ["High", f2(a.targets?.high)], ["Low", f2(a.targets?.low)], ["Current price", f2(p)], ["Upside to mean", pctC(a.upside, 1)],
        ["Firm targets (last 12 months)", fInt(ptsNow.length)], ["Median of firm targets", f2(median(ptsNow.map((x) => x.pt)))]]) + `<div class="chartwrap" style="height:150px;margin-top:8px"><canvas id="ptChart"></canvas></div>`)}
      ${panel("STREET MOMENTUM · 90 DAYS", kv([["Upgrades", `<span class="up">${a.up90 ?? recent.filter((x) => x.act === "up").length}</span>`], ["Downgrades", `<span class="down">${a.down90 ?? recent.filter((x) => x.act === "down").length}</span>`],
        ["Initiations", recent.filter((x) => x.act === "init").length], ["Rating actions", recent.length], ["Target raises", recent.filter((x) => /raise/i.test(x.pta || "")).length], ["Target cuts", recent.filter((x) => /lower/i.test(x.pta || "")).length],
        ["Avg target change", ptChanges.length ? pctC(ptChanges.reduce((s, x) => s + x, 0) / ptChanges.length, 1) : "—"], ["Major banks covering", bankLatest.length]]))}
    </div>
    <div class="panel"><div class="ph"><span>WALL STREET FIRMS · LATEST VIEW</span><span class="meta">${seg("anrF", [["banks", "Major banks"], ["all", "All firms"]], bankLatest.length >= 3 ? "banks" : "all")}</span></div><div class="pbody scroll-x" id="anrFirms"></div></div>
    <div class="panel" style="margin-top:8px"><div class="ph"><span>RATING &amp; TARGET HISTORY</span><span class="meta"><input class="mini-input" id="anrQ" placeholder="filter firm…"></span></div><div class="pbody scroll-x scroll-y" style="max-height:520px" id="anrHist"></div></div>`;
  const row = (x) => {
    const [al, ac] = ACT[x.act] || [x.act || "", ""];
    const up = isNum(x.pt) && x.pt > 0 && p ? (x.pt / p - 1) * 100 : null;
    const ch = isNum(x.pt) && isNum(x.ppt) && x.ppt > 0 ? (x.pt / x.ppt - 1) * 100 : null;
    return `<tr><td>${fDate(x.d)}</td><td style="text-align:left">${BANKS.test(x.firm || "") ? `<b>${esc(x.firm)}</b>` : esc(x.firm)}</td><td class="${ac}">${al}</td>
      <td style="text-align:left">${x.from && x.from !== x.to ? `<span class="dim">${esc(x.from)} →</span> ` : ""}<b>${esc(x.to || "")}</b></td>
      <td>${isNum(x.ppt) && x.ppt > 0 ? `<span class="dim">${f2(x.ppt, 0)} →</span> ` : ""}${isNum(x.pt) && x.pt > 0 ? `<b>${f2(x.pt, 0)}</b>` : "—"}</td><td>${ch !== null ? pctC(ch, 1) : ""}</td><td>${up !== null ? pctC(up, 1) : ""}</td></tr>`;
  };
  const head = `<thead><tr><th>Date</th><th>Firm</th><th>Action</th><th>Rating</th><th>Price target</th><th>Target Δ</th><th>Implied upside</th></tr></thead>`;
  const drawFirms = (m) => {
    const L = m === "banks" ? bankLatest : latest;
    $("#anrFirms").innerHTML = L.length ? `<table class="t">${head}<tbody>${L.map(row).join("")}</tbody></table>` : empty("No rating actions on record.");
  };
  onSeg(body, "anrF", drawFirms);
  drawFirms(bankLatest.length >= 3 ? "banks" : "all");
  const drawHist = () => {
    const q_ = ($("#anrQ").value || "").toLowerCase();
    const L = acts.filter((x) => !q_ || (x.firm || "").toLowerCase().includes(q_));
    $("#anrHist").innerHTML = L.length ? `<table class="t">${head}<tbody>${L.map(row).join("")}</tbody></table>` : empty("No matching actions.");
  };
  $("#anrQ").addEventListener("input", drawHist);
  drawHist();
  if (ptsNow.length) {
    const pts = ptsNow.map((x) => x.pt).sort((x, y) => x - y);
    chart("ptChart", { type: "bar", data: { labels: ptsNow.sort((x, y) => x.pt - y.pt).map((x) => x.firm), datasets: [{ data: pts, backgroundColor: pts.map((x) => (p && x >= p ? "rgba(34,211,122,.7)" : "rgba(255,84,84,.7)")) }] },
      options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` target ${f2(c.parsed.y)}` } } }, scales: { x: { display: false }, y: { grid: GRID } } } });
  }
}

// ======================================================= EE
const PER = { "0q": "Current quarter", "+1q": "Next quarter", "0y": "Current fiscal year", "+1y": "Next fiscal year", "-5y": "Past 5 years (per year)", "+5y": "Next 5 years (per year)" };
const COLL = { avg: "Average", low: "Low", high: "High", yearAgoEps: "Year-ago EPS", yearAgoRevenue: "Year-ago revenue", numberOfAnalysts: "# Analysts", growth: "Growth",
  current: "Current", "7daysAgo": "7 days ago", "30daysAgo": "30 days ago", "60daysAgo": "60 days ago", "90daysAgo": "90 days ago",
  upLast7days: "Up (7d)", upLast30days: "Up (30d)", downLast30days: "Down (30d)", downLast7Days: "Down (7d)", downLast7days: "Down (7d)",
  stockTrend: "This stock", indexTrend: "S&P 500", epsActual: "Actual", epsEstimate: "Estimate", epsDifference: "Difference", surprisePercent: "Surprise" };
const HIDE_COLS = new Set(["currency", "methodology"]);
function genTable(t0, { money = false, pctCols = ["growth", "surprisePercent", "stockTrend", "indexTrend"], idxFmt } = {}) {
  if (!t0?.rows?.length) return empty("Not available.");
  const keep = t0.cols.map((c, i) => [c, i]).filter(([c]) => !HIDE_COLS.has(c));
  const t = { ...t0, cols: keep.map(([c]) => c), rows: t0.rows.map((r) => [r[0], ...keep.map(([, i]) => r[i + 1])]) };
  const fmt = (c, v) => (v === null || v === undefined ? "—" : pctCols.includes(c) ? (isNum(v) ? pctC(v * 100, 1) : esc(v)) : c === "numberOfAnalysts" || /^(up|down)/.test(c) ? fInt(v) : money && isNum(v) ? fBig(v) : isNum(v) ? f2(v) : esc(v));
  return `<table class="t"><thead><tr><th>${esc(t.index ? (t.index === "period" ? "Period" : t.index === "quarter" ? "Quarter" : t.index) : "")}</th>${t.cols.map((c) => `<th>${esc(COLL[c] || c)}</th>`).join("")}</tr></thead><tbody>
    ${t.rows.map((r) => `<tr><td>${idxFmt ? idxFmt(r[0]) : esc(PER[r[0]] || r[0])}</td>${t.cols.map((c, i) => `<td>${fmt(c, r[i + 1])}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

async function EE(body, r, rec) {
  if (!rec) { body.innerHTML = notCovered(r, "Earnings estimates"); return; }
  const ee = rec.ee || {}, nx = ee.next || {};
  const days = nx.date ? Math.round((new Date(nx.date + "T12:00:00") - Date.now()) / 864e5) : null;
  body.innerHTML = `<div class="grid">
      ${panel("NEXT EARNINGS", `<div class="bigdate">${nx.date ? fDate(nx.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "—"}</div><div class="small">${days !== null ? (days >= 0 ? `in ${days} days` : `${-days} days ago`) : ""} · dates can shift until the company confirms them</div>` +
        kv([["EPS estimate (avg)", f2(nx.eps_avg)], ["EPS range", isNum(nx.eps_low) ? `${f2(nx.eps_low)} – ${f2(nx.eps_high)}` : "—"], ["Revenue estimate", fBig(nx.rev_avg)], ["Beat record (last 4)", ee.sig?.beats ? `${ee.sig.beats.b} of ${ee.sig.beats.n}` : "—"],
          ["EPS revisions, 30 days", ee.sig?.revisions ? `<span class="up">${ee.sig.revisions.up}↑</span> <span class="down">${ee.sig.revisions.down}↓</span>` : "—"]]))}
      ${panel("EPS ESTIMATES", genTable(ee.eps), { cls: "span2" })}</div>
    <div class="grid">${panel("REVENUE ESTIMATES", genTable(ee.rev, { money: true }), { cls: "span2" })}${panel("GROWTH ESTIMATES", genTable(ee.growth))}</div>
    <div class="grid"><div class="panel span2"><div class="ph"><span>EARNINGS SURPRISE HISTORY</span><span class="meta">reported EPS vs consensus</span></div><div class="pbody"><div class="chartwrap" style="height:240px"><canvas id="eeChart"></canvas></div>${genTable(ee.hist, { idxFmt: (d) => fDate(d, { month: "short", year: "numeric" }) })}</div></div>
      ${panel("EPS TREND &amp; REVISIONS", genTable(ee.trend) + '<div style="height:8px"></div>' + genTable(ee.revisions))}</div>`;
  const h = ee.hist;
  if (h?.rows?.length) {
    const ai = h.cols.indexOf("epsActual") + 1, ei = h.cols.indexOf("epsEstimate") + 1;
    chart("eeChart", { type: "bar", data: { labels: h.rows.map((x) => fDate(x[0], { month: "short", year: "2-digit" })), datasets: [
      { label: "Estimate", data: h.rows.map((x) => x[ei]), backgroundColor: "rgba(107,107,117,.7)" },
      { label: "Actual", data: h.rows.map((x) => x[ai]), backgroundColor: h.rows.map((x) => (x[ai] >= x[ei] ? "rgba(34,211,122,.8)" : "rgba(255,84,84,.8)")) }] },
      options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: GRID }, y: { grid: GRID } } } });
  }
}

// ======================================================= HDS
async function HDS(body, r, rec) {
  if (!rec) { body.innerHTML = notCovered(r, "Holder data"); return; }
  const h = rec.hold || {}, m = h.major || {};
  const holderTbl = (t) => {
    if (!t?.rows?.length) return empty("Not available.");
    const c = t.cols, gi = (k) => c.indexOf(k) + 1;
    return `<table class="t"><thead><tr><th>Holder</th><th>% held</th><th>Shares</th><th>Value</th><th>Change</th><th>Reported</th></tr></thead><tbody>${t.rows.map((x) => `<tr><td>${esc(x[gi("Holder")])}</td><td>${frac(x[gi("pctHeld")])}</td><td>${fBig(x[gi("Shares")], "")}</td><td>${fBig(x[gi("Value")])}</td><td>${isNum(x[gi("pctChange")]) ? pctC(x[gi("pctChange")] * 100, 1) : "—"}</td><td>${fDate(x[gi("Date Reported")])}</td></tr>`).join("")}</tbody></table>`;
  };
  const ins = h.insider;
  let insHTML = empty("No insider transactions reported.");
  if (ins?.rows?.length) {
    const c = ins.cols, gi = (k) => c.indexOf(k) + 1;
    insHTML = `<table class="t"><thead><tr><th>Date</th><th>Insider</th><th>Position</th><th>Transaction</th><th>Shares</th><th>Value</th></tr></thead><tbody>${ins.rows.map((x) => {
      const txt = String(x[gi("Text")] || ""), k = /purchase|buy/i.test(txt) ? "up" : /sale|sell/i.test(txt) ? "down" : "dim";
      return `<tr><td>${fDate(x[gi("Start Date")])}</td><td style="text-align:left">${esc(x[gi("Insider")])}</td><td style="text-align:left" class="dim">${esc(x[gi("Position")] || "")}</td><td style="text-align:left" class="${k}">${esc(txt || "—")}</td><td>${fInt(x[gi("Shares")])}</td><td>${x[gi("Value")] ? fBig(x[gi("Value")]) : "—"}</td></tr>`;
    }).join("")}</tbody></table>`;
  }
  const bar = (l, v) => `<div class="recbar"><span>${l}</span><div class="bar"><span style="width:${Math.min(100, (v || 0) * 100)}%;background:var(--cyan)"></span></div><span class="n">${frac(v, 1)}</span></div>`;
  body.innerHTML = `<div class="grid">
      ${panel("OWNERSHIP", `<div class="recbars">${bar("Institutions", m.institutionsPercentHeld)}${bar("Insiders", m.insidersPercentHeld)}${bar("Inst. of float", m.institutionsFloatPercentHeld)}</div>` + kv([["Institutions holding", fInt(m.institutionsCount)], ["Shares outstanding", fBig(rec.quote?.sh, "")], ["Float", fBig(rec.quote?.float, "")], ["Short % of float", frac(rec.quote?.short_pct)], ["Days to cover", f2(rec.quote?.short_ratio)]]))}
      ${panel("INSIDER ACTIVITY · 6 MONTHS", insiderSummary(h.insider_summary), { cls: "span2" })}</div>
    <div class="grid">${panel("TOP INSTITUTIONAL HOLDERS", `<div class="scroll-x">${holderTbl(h.inst)}</div>`, { cls: "span2" })}${panel("TOP FUND HOLDERS", `<div class="scroll-x">${holderTbl(h.funds)}</div>`)}</div>
    ${panel("INSIDER TRANSACTIONS", `<div class="scroll-x">${insHTML}</div>`, { meta: "Form 4 filings, via Yahoo Finance" })}`;
}

function insiderSummary(t) {
  if (!t?.rows?.length) return empty("Not available.");
  const c = t.cols, li = 1, si = c.indexOf("Shares") + 1, ti = c.indexOf("Trans") + 1;
  return `<table class="t"><thead><tr><th>Last 6 months</th><th>Shares</th><th>Transactions</th></tr></thead><tbody>${t.rows.map((r) => {
    const lbl = String(r[li] || ""), pctRow = lbl.startsWith("%");
    const k = /sale/i.test(lbl) ? "down" : /purchase/i.test(lbl) && !/net/i.test(lbl) ? "up" : "";
    return `<tr><td class="${k}">${esc(lbl)}</td><td>${pctRow ? (isNum(r[si]) ? fPct(r[si] * 100, 2, false) : "—") : fInt(r[si])}</td><td>${isNum(r[ti]) ? fInt(r[ti]) : ""}</td></tr>`;
  }).join("")}</tbody></table>`;
}

// ======================================================= DVD
async function DVD(body, r, rec) {
  if (!rec) { body.innerHTML = notCovered(r, "Dividend history"); return; }
  const d = rec.div || {};
  if (!d.hist?.length) { body.innerHTML = panel("DIVIDENDS", empty(`${esc(r.label)} has paid no cash dividends in the last 5 years.`) + (rec.splits?.length ? `<div class="section-lbl">SPLITS</div>${rec.splits.map((s) => `<div>${fDate(s[0])}: ${s[1]}-for-1</div>`).join("")}` : "")); return; }
  const ann = d.annual || [];
  const cnt = {};
  d.hist.forEach((x) => (cnt[x[0].slice(0, 4)] = (cnt[x[0].slice(0, 4)] || 0) + 1));
  const typical = Math.max(...Object.values(cnt));
  // only complete calendar years (drop the partial first year of the window and the current year)
  const full = ann.filter((x) => x[0] < new Date().getFullYear() && (cnt[x[0]] || 0) >= typical);
  const g = full.length >= 2 && full[0][1] > 0 ? (Math.pow(full[full.length - 1][1] / full[0][1], 1 / (full.length - 1)) - 1) * 100 : null;
  body.innerHTML = `<div class="grid">
      ${panel("DIVIDEND SUMMARY", kv([["Annual rate", f2(d.rate)], ["Trailing 12-month paid", f2(d.trailing)], ["Yield", recYield(rec)], ["5-year average yield", isNum(d.avg5y) ? fPct(d.avg5y, 2, false) : "—"],
        ["Payout ratio", frac(d.payout)], ["Ex-dividend date", fDate(d.ex || rec.ee?.next?.ex_div)], ["Payment date", fDate(rec.ee?.next?.div_pay)], [`Dividend growth (CAGR${full.length >= 2 ? `, ${full[0][0]}–${full[full.length - 1][0]}` : ""})`, g !== null ? fPct(g, 1) : "—"], ["Payments in 5 years", d.hist.length]]))}
      <div class="panel span2"><div class="ph"><span>DIVIDENDS PER SHARE BY YEAR</span><span class="meta">faded bars = partial years</span></div><div class="pbody"><div class="chartwrap" style="height:280px"><canvas id="dvdChart"></canvas></div></div></div></div>
    ${panel("PAYMENT HISTORY", `<div class="scroll-y" style="max-height:360px"><table class="t"><thead><tr><th>Ex-date</th><th>Amount</th><th>Change</th></tr></thead><tbody>${[...d.hist].reverse().map((x, i, arr) => `<tr><td>${fDate(x[0])}</td><td>${x[1].toFixed(4)}</td><td>${arr[i + 1] ? pctC((x[1] / arr[i + 1][1] - 1) * 100, 1) : ""}</td></tr>`).join("")}</tbody></table></div>` +
      (rec.splits?.length ? `<div class="section-lbl">STOCK SPLITS</div>${rec.splits.map((s) => `<div>${fDate(s[0])}: ${s[1]}-for-1</div>`).join("")}` : ""))}`;
  chart("dvdChart", { type: "bar", data: { labels: ann.map((x) => x[0]), datasets: [{ data: ann.map((x) => x[1]), backgroundColor: ann.map((x) => ((cnt[x[0]] || 0) < typical ? "rgba(255,159,26,.35)" : "rgba(255,159,26,.85)")) }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` $${c.parsed.y.toFixed(4)} per share` } } }, scales: { x: { grid: GRID }, y: { grid: GRID } } } });
}

// ======================================================= RV
async function RV(body, r, rec) {
  const idx = await loadIndex();
  if (!rec || !idx) { body.innerHTML = notCovered(r, "Peer comparisons"); return; }
  const all = Object.values(idx.rows).filter((x) => x.type !== "ETF");
  const self = idx.rows[r.yahoo] || {};
  const ind = self.industry || rec.industry, sec = self.sector || rec.sector;
  let peers = all.filter((x) => x.industry && x.industry === ind);
  let basis = `industry: ${ind}`;
  if (peers.length < 6) { peers = all.filter((x) => x.sector && x.sector === sec); basis = `sector: ${sec}`; }
  peers = peers.sort((a, b) => (b.mc || 0) - (a.mc || 0)).slice(0, 18);
  if (!peers.find((x) => x.s === r.yahoo) && idx.rows[r.yahoo]) peers.push(idx.rows[r.yahoo]);
  const cols = [["s", "Ticker", (v) => `<a href="#/${v}/RV">${v}</a>`], ["name", "Name", (v) => `<span class="dim">${esc((v || "").slice(0, 26))}</span>`], ["mc", "Mkt cap", (v) => fBig(v)],
    ["pe", "P/E", ratio], ["fpe", "Fwd P/E", ratio], ["eveb", "EV/EBITDA", ratio], ["ps", "P/S", ratio], ["pm", "Net margin", (v) => frac(v, 1)], ["rg", "Rev growth", (v) => fracS(v, 1)],
    ["r1y", "1Y return", (v) => pctC(v, 1)], ["rmean", "Rating (1–5)", (v) => f2(v)], ["upside", "Upside", (v) => pctC(v, 1)], ["score", "Signal", (v, x) => (x.verdict ? `<span class="pill ${x.verdict.includes("BULL") ? "bull" : x.verdict.includes("BEAR") ? "bear" : "neutral"}">${v > 0 ? "+" : ""}${v}</span>` : "—")]];
  const me = idx.rows[r.yahoo] || {};
  const pct = (k, lowBetter) => {
    const vals = peers.map((x) => x[k]).filter(isNum);
    if (!isNum(me[k]) || vals.length < 3) return "—";
    const rank = vals.filter((v) => (lowBetter ? v > me[k] : v < me[k])).length / (vals.length - 1);
    return `${Math.round(rank * 100)}th <small class="dim">percentile</small>`;
  };
  body.innerHTML = `<div class="grid"><div class="panel span2"><div class="ph"><span>RELATIVE VALUATION · PEERS</span><span class="meta">${esc(basis)} · ${peers.length} companies</span></div><div class="pbody scroll-x" id="rvTbl"></div></div>
    ${panel(`HOW ${esc(r.label)} RANKS`, kv([["Cheapness (P/E)", pct("pe", true)], ["Cheapness (fwd P/E)", pct("fpe", true)], ["Cheapness (EV/EBITDA)", pct("eveb", true)], ["Profitability (net margin)", pct("pm")], ["Growth (revenue)", pct("rg")], ["Momentum (1Y return)", pct("r1y")], ["Street upside", pct("upside")]])
      + `<div class="section-lbl">PEER MEDIANS</div>` + kv([["P/E", ratio(median(peers.map((x) => x.pe)))], ["Fwd P/E", ratio(median(peers.map((x) => x.fpe)))], ["EV/EBITDA", ratio(median(peers.map((x) => x.eveb)))], ["Net margin", frac(median(peers.map((x) => x.pm)), 1)], ["Revenue growth", fracS(median(peers.map((x) => x.rg)), 1)], ["1Y return", pctC(median(peers.map((x) => x.r1y)), 1)]])
      + `<div class="small">100th percentile = best in the group (cheapest, most profitable, fastest-growing).</div>`)}</div>`;
  sortTable($("#rvTbl"), cols, peers, { key: "mc", rowCls: (x) => (x.s === r.yahoo ? "self" : ""), onRow: (s) => (location.hash = `#/${s}/RV`) });
}

// ======================================================= OMON
async function OMON(body, r) {
  const o = r.yahoo ? await getJSON(`o/${r.yahoo}.json`) : null;
  if (!o) { body.innerHTML = notCovered(r, "Options chains"); return; }
  const exps = Object.keys(o.chains || {});
  if (!exps.length) { body.innerHTML = empty("No listed options."); return; }
  const S = o.underlying;
  const atmOf = (ch) => {
    const ks = ch.calls.map((x) => x[0]);
    return ks.reduce((b, k) => (Math.abs(k - S) < Math.abs(b - S) ? k : b), ks[0]);
  };
  const mid = (x) => (x && isNum(x[2]) && isNum(x[3]) && x[3] > 0 ? (x[2] + x[3]) / 2 : x?.[1]);
  const em = exps.map((e) => {
    const ch = o.chains[e], k = atmOf(ch);
    const c = ch.calls.find((x) => x[0] === k), p = ch.puts.find((x) => x[0] === k);
    const st = (mid(c) || 0) + (mid(p) || 0);
    const iv = [c?.[7], p?.[7]].filter(isNum);
    return { e, k, st, pct: S ? (st / S) * 100 : null, iv: iv.length ? (iv.reduce((s, x) => s + x, 0) / iv.length) * 100 : null };
  });
  body.innerHTML = `<div class="grid">
      ${panel("EXPECTED MOVE BY EXPIRY", `<table class="t"><thead><tr><th>Expiry</th><th>Days</th><th>ATM strike</th><th>ATM straddle</th><th>Expected move</th><th>ATM IV</th></tr></thead><tbody>${em.map((x) => `<tr><td>${fDate(x.e)}</td><td>${Math.max(0, Math.round((new Date(x.e + "T16:00:00") - Date.now()) / 864e5))}</td><td>${f2(x.k)}</td><td>${f2(x.st)}</td><td>±${f2(x.st)} <small class="dim">(±${f2(x.pct, 1)}%)</small></td><td>${fPct(x.iv, 1, false)}</td></tr>`).join("")}</tbody></table><div class="small">The options market's priced-in move by each expiry (at-the-money straddle). It is roughly a one-standard-deviation range.</div>`, { cls: "span2", meta: `spot ${f2(S)} · ${o.expirations.length} expirations listed` })}
      <div class="panel"><div class="ph"><span>VOLATILITY SMILE</span><span class="meta">IV by strike · nearest expiry</span></div><div class="pbody"><div class="chartwrap" style="height:250px"><canvas id="smile"></canvas></div></div></div></div>
    <div class="panel"><div class="ph"><span>OPTION CHAIN · OMON</span><span class="meta">${o.stale ? "⚠ stale · " : ""}updated ${ago(o.generated)}</span></div><div class="pbody">
      <div class="opt-bar"><label>Expiry <select id="optExp">${exps.map((e) => `<option value="${e}">${fDate(e)} (${Math.max(0, Math.round((new Date(e + "T16:00:00") - Date.now()) / 864e5))}d)</option>`).join("")}</select></label>
        <label>Strikes <select id="optRange"><option value="all">All</option><option value="10">±10 near money</option><option value="20" selected>±20 near money</option></select></label>
        <label>Show <select id="optSide"><option value="both">Calls &amp; Puts</option><option value="c">Calls</option><option value="p">Puts</option></select></label>
        <div class="opt-stats" id="optStats"></div></div>
      <div class="opt-wrap" id="optTable"></div></div></div>`;
  const draw = () => drawChain(o, $("#optExp").value, $("#optRange").value, $("#optSide").value);
  ["optExp", "optRange", "optSide"].forEach((id) => $("#" + id).addEventListener("change", () => { draw(); smile(); }));
  draw();
  const smile = () => {
    const ch = o.chains[$("#optExp").value];
    const f = (arr) => arr.filter((x) => isNum(x[7]) && x[7] > 0.01 && (!S || Math.abs(x[0] / S - 1) < 0.3) && (x[5] || x[6]));
    const c = f(ch.calls), p = f(ch.puts);
    chart("smile", { type: "scatter", data: { datasets: [
      { label: "Calls", data: c.map((x) => ({ x: x[0], y: x[7] * 100 })), borderColor: COLORS.up, backgroundColor: COLORS.up, showLine: true, pointRadius: 1.5, borderWidth: 1.2 },
      { label: "Puts", data: p.map((x) => ({ x: x[0], y: x[7] * 100 })), borderColor: COLORS.down, backgroundColor: COLORS.down, showLine: true, pointRadius: 1.5, borderWidth: 1.2 }] },
      options: { maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: GRID, title: { display: true, text: "Strike" } }, y: { grid: GRID, ticks: { callback: (v) => v + "%" } } } } });
  };
  smile();
}

function drawChain(o, exp, range, side) {
  const ch = o.chains[exp], S = o.underlying;
  const map = new Map();
  for (const c of ch.calls) map.set(c[0], { k: c[0], c });
  for (const p of ch.puts) (map.get(p[0]) || map.set(p[0], { k: p[0] }).get(p[0])).p = p;
  let rows = [...map.values()].sort((a, b) => a.k - b.k);
  let ai = 0;
  if (isNum(S)) rows.forEach((x, i) => { if (Math.abs(x.k - S) < Math.abs(rows[ai].k - S)) ai = i; });
  const atmK = isNum(S) ? rows[ai]?.k : null;
  if (range !== "all") rows = rows.slice(Math.max(0, ai - +range), ai + +range + 1);
  const sum = (arr, i) => arr.reduce((a, x) => a + (isNum(x[i]) ? x[i] : 0), 0);
  const cv = sum(ch.calls, 5), pv = sum(ch.puts, 5), coi = sum(ch.calls, 6), poi = sum(ch.puts, 6);
  let maxPain = null, best = Infinity;
  for (const K of new Set([...ch.calls, ...ch.puts].map((x) => x[0]))) {
    const pay = ch.calls.reduce((a, x) => a + (x[6] || 0) * Math.max(0, K - x[0]), 0) + ch.puts.reduce((a, x) => a + (x[6] || 0) * Math.max(0, x[0] - K), 0);
    if (pay < best) { best = pay; maxPain = K; }
  }
  $("#optStats").innerHTML = `<span>Spot <b>${f2(S)}</b></span><span>Call vol <b>${fInt(cv)}</b></span><span>Put vol <b>${fInt(pv)}</b></span><span>P/C vol <b>${cv ? (pv / cv).toFixed(2) : "—"}</b></span><span>P/C OI <b>${coi ? (poi / coi).toFixed(2) : "—"}</b></span><span>Max pain <b>${f2(maxPain)}</b></span>`;
  const cells = (x, itm) => {
    if (!x) return "<td></td>".repeat(7);
    const c = itm ? "itm" : "";
    return `<td class="${c}">${f2(x[1])}</td><td class="${c} ${cls(x[4])}">${isNum(x[4]) && x[4] !== 0 ? (x[4] > 0 ? "+" : "") + x[4].toFixed(2) : "—"}</td><td class="${c}">${f2(x[2])}</td><td class="${c}">${f2(x[3])}</td><td class="${c}">${fInt(x[5])}</td><td class="${c}">${fInt(x[6])}</td><td class="${c}">${isNum(x[7]) ? (x[7] * 100).toFixed(1) + "%" : "—"}</td>`;
  };
  const hdr = "<th>Last</th><th>Chg</th><th>Bid</th><th>Ask</th><th>Vol</th><th>OI</th><th>IV</th>";
  const sC = side !== "p", sP = side !== "c";
  const wrap = $("#optTable");
  wrap.innerHTML = `<table class="t opt"><thead><tr>${sC ? '<th class="side c" colspan="7">CALLS</th>' : ""}<th class="k"></th>${sP ? '<th class="side p" colspan="7">PUTS</th>' : ""}</tr><tr>${sC ? hdr : ""}<th class="k">STRIKE</th>${sP ? hdr : ""}</tr></thead>
    <tbody>${rows.map((x) => `<tr class="${x.k === atmK ? "atm" : ""}">${sC ? cells(x.c, x.c ? x.c[8] : isNum(S) && x.k < S) : ""}<td class="k">${f2(x.k)}</td>${sP ? cells(x.p, x.p ? x.p[8] : isNum(S) && x.k > S) : ""}</tr>`).join("")}</tbody></table>`;
  const atmEl = wrap.querySelector("tr.atm");
  if (atmEl) wrap.scrollTop = Math.max(0, atmEl.offsetTop - wrap.clientHeight / 2);
}

// ======================================================= CN
async function CN(body, r, rec) {
  let items = rec?.news;
  let src = "Google News · Yahoo Finance";
  if (!items?.length && r.yahoo && store.get("finnhub")) {
    const to = new Date(), from = new Date(to - 30 * 864e5), ymd = (d) => d.toISOString().slice(0, 10);
    const fh = await finnhub("company-news", { symbol: r.yahoo, from: ymd(from), to: ymd(to) });
    if (Array.isArray(fh)) { items = fh.slice(0, 50).map((n) => ({ title: n.headline, link: n.url, source: n.source, published: new Date(n.datetime * 1000).toISOString() })); src = "Finnhub"; }
  }
  body.innerHTML = `<div class="grid">${items?.length ? panel(`HEADLINES · ${items.length}`, `<div class="scroll-y" style="max-height:760px">${newsList(items)}</div>`, { cls: "span2", meta: src }) : ""}${tvPanel("LIVE NEWS FEED", "w-cn", 800, { cls: items?.length ? "" : "span3" })}</div>`;
  if (r.tv) tv("w-cn", "timeline", { feedMode: "symbol", symbol: r.tv, displayMode: "regular", width: "100%", height: "100%" });
  else tv("w-cn", "timeline", { feedMode: "market", market: "index", displayMode: "regular", width: "100%", height: "100%" });
}
