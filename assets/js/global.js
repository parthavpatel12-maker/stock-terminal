// Market-wide functions.
import { pctY, $, $$, esc, f2, fInt, fPct, fBig, ratio, frac, fracS, divY, cls, pctC, fDate, ago, isNum, median, getJSON, loadIndex,
  store, panel, tvPanel, kv, empty, seg, onSeg, sparkSVG, sortTable, chart, GRID, COLORS, SELF, REPO } from "./util.js";
import { tv, tvMini } from "./tv.js";
import { liveQuotes, ecbTable, cryptoMarkets } from "./quote.js";

export const GLOBAL_FUNCS = [
  ["WEI", "World markets"], ["TOP", "Top news"], ["MOST", "Movers"], ["ECO", "Economy"], ["EARN", "Earnings"], ["GC", "Yield curve"],
  ["FX", "FX & metals"], ["IMAP", "Heatmap"], ["EQS", "Screener"], ["STRAT", "Strategies"], ["PORT", "Portfolio"], ["MY", "My list"], ["HELP", "Help"],
];

const verdictPill = (v, s) => (v ? `<span class="pill ${v.includes("BULL") ? "bull" : v.includes("BEAR") ? "bear" : "neutral"}">${esc(v)}${isNum(s) ? ` ${s > 0 ? "+" : ""}${s}` : ""}</span>` : "—");
const tick = (s) => `<a href="#/${s}">${esc(s)}</a>`;

export async function renderGlobal(main, fn, arg, go) {
  if (fn === "STRAT") { const { renderStrat } = await import("./strat.js"); return renderStrat(main, arg || location.hash.split("/")[2]); }
  const F = { WEI, TOP, MOST, ECO, EARN, GC, FX, IMAP, EQS, PORT, MY, HELP }[fn] || WEI;
  main.innerHTML = `<div id="gbody"></div>`;
  await F($("#gbody"), arg, go);
}

// ======================================================= WEI
async function WEI(el) {
  const m = await getJSON("market.json");
  const b = m?.breadth;
  el.innerHTML = `<div class="grid">${tvPanel("WORLD MARKETS", "w-overview", 620, { cls: "span2", meta: "indices · futures · bonds · forex · crypto" })}
      <div class="panel"><div class="ph"><span>S&amp;P 500 INTERNALS</span><span class="meta">${m ? `as of ${ago(m.generated)}` : ""}</span></div><div class="pbody">${b?.n ? `
        <div class="breadth"><div class="up">${b.adv}<small>advancing</small></div><div class="down">${b.dec}<small>declining</small></div></div>
        <div class="meter"><span style="width:${(b.adv / b.n) * 100}%;background:var(--up)"></span><span style="width:${(b.unch / b.n) * 100}%;background:var(--neutral)"></span><span style="width:${(b.dec / b.n) * 100}%;background:var(--down)"></span></div>
        ${kv([["Above 50-day MA", `${fPct((b.a50 / (b.n50 || 1)) * 100, 0, false)}`], ["Above 200-day MA", `${fPct((b.a200 / (b.n200 || 1)) * 100, 0, false)}`], ["At 52-week highs", b.hi], ["At 52-week lows", b.lo]])}
        <div class="section-lbl">SECTORS · CAP-WEIGHTED</div>
        <table class="t compact"><thead><tr><th>Sector</th><th>Day</th><th>1M</th><th>1Y</th></tr></thead><tbody>${m.sectors.map((s) => `<tr><td>${esc(s.sector)}</td><td>${pctC(s.chp)}</td><td>${pctC(s.r1m, 1)}</td><td>${pctC(s.r1y, 1)}</td></tr>`).join("")}</tbody></table>`
        : empty("Market internals appear after the first data run.")}</div></div></div>
    <div class="panel" style="margin-bottom:8px"><div class="ph"><span>MARKET SNAPSHOT</span><span class="meta" id="snapMeta">backup source · Yahoo hourly</span></div><div class="pbody" id="snap"></div></div>
    <div class="grid g4" id="weiCards"></div>
    <div class="grid">${tvPanel("ECONOMIC CALENDAR · THIS WEEK", "w-ecal", 480, { cls: "span2" })}${tvPanel("MARKET NEWS", "w-mnews", 480)}</div>`;
  tv("w-overview", "market-overview", {
    dateRange: "12M", showChart: true, width: "100%", height: "100%", largeChartUrl: SELF, showSymbolLogo: true, showFloatingTooltip: true,
    plotLineColorGrowing: "rgba(34,211,122,1)", plotLineColorFalling: "rgba(255,84,84,1)", gridLineColor: "rgba(255,255,255,0.04)", scaleFontColor: "rgba(139,139,148,1)",
    belowLineFillColorGrowing: "rgba(34,211,122,0.12)", belowLineFillColorFalling: "rgba(255,84,84,0.12)", belowLineFillColorGrowingBottom: "rgba(34,211,122,0)", belowLineFillColorFallingBottom: "rgba(255,84,84,0)", symbolActiveColor: "rgba(255,159,26,0.12)",
    tabs: [
      { title: "Americas", symbols: [["FOREXCOM:SPXUSD", "S&P 500"], ["FOREXCOM:NSXUSD", "Nasdaq 100"], ["FOREXCOM:DJI", "Dow 30"], ["OANDA:US2000USD", "Russell 2000"], ["TSX:TSX", "S&P/TSX"], ["BMFBOVESPA:IBOV", "Bovespa"]] },
      { title: "Europe", symbols: [["XETR:DAX", "DAX"], ["FOREXCOM:UKXGBP", "FTSE 100"], ["EURONEXT:PX1", "CAC 40"], ["OANDA:EU50EUR", "Euro Stoxx 50"], ["SIX:SMI", "SMI"]] },
      { title: "Asia", symbols: [["OANDA:JP225USD", "Nikkei 225"], ["OANDA:HK33HKD", "Hang Seng"], ["SSE:000001", "Shanghai"], ["BSE:SENSEX", "Sensex"], ["OANDA:AU200AUD", "ASX 200"]] },
      { title: "Commodities", symbols: [["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:XPTUSD", "Platinum"], ["OANDA:XCUUSD", "Copper"], ["OANDA:WTICOUSD", "WTI crude"], ["OANDA:BCOUSD", "Brent"], ["OANDA:NATGASUSD", "Nat gas"]] },
      { title: "Rates", symbols: [["FRED:DGS3MO", "US 3M yield (daily)"], ["FRED:DGS2", "US 2Y yield (daily)"], ["FRED:DGS10", "US 10Y yield (daily)"], ["FRED:DGS30", "US 30Y yield (daily)"], ["FRED:T10Y2Y", "10Y−2Y spread (daily)"], ["OANDA:DE10YBEUR", "German Bund (price)"], ["OANDA:UK10YBGBP", "UK Gilt (price)"]] },
      { title: "FX", symbols: [["FX:EURUSD", "EUR/USD"], ["FX:GBPUSD", "GBP/USD"], ["FX:USDJPY", "USD/JPY"], ["FX:USDCHF", "USD/CHF"], ["FX:AUDUSD", "AUD/USD"], ["FX:USDCAD", "USD/CAD"], ["FX_IDC:USDINR", "USD/INR"]] },
      { title: "Crypto", symbols: [["BITSTAMP:BTCUSD", "Bitcoin"], ["BITSTAMP:ETHUSD", "Ethereum"], ["COINBASE:SOLUSD", "Solana"], ["BITSTAMP:XRPUSD", "XRP"]] },
    ].map((t) => ({ title: t.title, symbols: t.symbols.map(([s, d]) => ({ s, d })) })),
  });
  snapshot($("#snap"), $("#snapMeta"));
  const cards = [["FOREXCOM:SPXUSD"], ["FOREXCOM:NSXUSD"], ["OANDA:XAUUSD"], ["FRED:DGS10"], ["CAPITALCOM:VIX"], ["CAPITALCOM:DXY"], ["OANDA:WTICOUSD"], ["BITSTAMP:BTCUSD"]];
  $("#weiCards").innerHTML = cards.map((_, i) => `<div class="panel"><div class="tvbox mini-card" id="wc${i}"></div></div>`).join("");
  cards.forEach(([s], i) => tvMini(`wc${i}`, s));
  tv("w-ecal", "events", { width: "100%", height: "100%", importanceFilter: "0,1", countryFilter: "us,eu,gb,jp,cn,in" });
  tv("w-mnews", "timeline", { feedMode: "all_symbols", displayMode: "compact", width: "100%", height: "100%" });
}

async function snapshot(el, meta, groups) {
  const a = await getJSON("assets.json");
  if (!a?.items?.length) { el.innerHTML = empty("The snapshot appears after the next data run."); return; }
  meta.textContent = `${a.src} · updated ${ago(a.generated)} · click a row for its page`;
  const gs = groups || ["Indices", "Rates", "Metals", "Energy", "FX", "Crypto"];
  const fmt = (x) => (x.group === "Rates" ? f2(x.p, 3) + "%" : x.p < 10 ? f2(x.p, 4) : f2(x.p));
  el.innerHTML = `<div class="snap-grid">${gs.map((g) => `<div><div class="section-lbl">${g.toUpperCase()}</div><table class="t compact">
    <thead><tr><th>Name</th><th>Last</th><th>Day</th><th>1M</th><th>YTD</th><th></th></tr></thead><tbody>${a.items.filter((x) => x.group === g).map((x) => {
      // yields: changes in basis points (1 bp = 0.01 percentage point), the market convention
      const bp = (v) => (isNum(v) ? `<span class="${cls(v)}">${v > 0 ? "+" : ""}${Math.round(v)} bp</span>` : "—");
      const m1 = x.spark?.length > 22 ? (x.p - x.spark[x.spark.length - 22]) * 100 : null;
      const cells = g === "Rates" ? `<td>${bp(isNum(x.ch) ? x.ch * 100 : null)}</td><td>${bp(m1)}</td><td>—</td>` : `<td>${pctC(x.chp)}</td><td>${pctC(x.r1m, 1)}</td><td>${pctC(x.ytd, 1)}</td>`;
      return `<tr data-k="${x.id}" class="clickrow"><td>${esc(x.label.replace(/ \(.*\)$/, ""))}</td><td>${fmt(x)}</td>${cells}<td style="width:70px">${sparkSVG(x.spark || [], { w: 70, h: 18 })}</td></tr>`;
    }).join("")}</tbody></table></div>`).join("")}</div>`;
  el.querySelectorAll("tr[data-k]").forEach((tr) => tr.addEventListener("click", () => (location.hash = "#/" + tr.dataset.k)));
}

// ======================================================= TOP
async function TOP(el) {
  const n = await getJSON("news.json");
  const topics = n?.topics || [];
  let cur = topics[0]?.key;
  el.innerHTML = `<div class="grid"><div class="panel span2"><div class="ph"><span>TOP NEWS</span><span class="meta">${topics.length ? seg("topT", topics.map((t) => [t.key, t.label]), cur) : ""}</span></div><div class="pbody scroll-y" style="max-height:780px" id="topList"></div></div>
    ${tvPanel("LIVE WIRE", "w-wire", 820, { meta: "TradingView news" })}</div>`;
  const draw = () => {
    const t = topics.find((x) => x.key === cur);
    $("#topList").innerHTML = t ? `<ol class="newslist">${t.items.map((x) => `<li><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a><span class="src">${esc(x.source)} · ${ago(x.published)}</span></li>`).join("")}</ol>` : empty("Headlines appear after the first data run.");
  };
  onSeg(el, "topT", (v) => { cur = v; draw(); });
  draw();
  tv("w-wire", "timeline", { feedMode: "all_symbols", displayMode: "regular", width: "100%", height: "100%" });
}

// ======================================================= MOST
async function MOST(el) {
  const m = await getJSON("market.json");
  const t = (title, arr) => panel(title, arr?.length ? `<table class="t"><thead><tr><th>Ticker</th><th>Name</th><th>Price</th><th>Chg</th><th>Mkt cap</th></tr></thead><tbody>${arr.map((x) => `<tr><td>${tick(x.s)}</td><td style="text-align:left" class="dim">${esc((x.n || "").slice(0, 24))}</td><td>${f2(x.p)}</td><td>${pctC(x.chp)}</td><td>${fBig(x.mc)}</td></tr>`).join("")}</tbody></table>` : empty("Data appears after the first run."), { meta: "S&P 500" });
  el.innerHTML = `<div class="small dim pad">S&amp;P 500 members as of ${m ? ago(m.generated) : "—"} (hourly). The live list from TradingView is on the right.</div>
    <div class="grid">${t("TOP GAINERS", m?.gainers)}${t("TOP LOSERS", m?.losers)}${t("MOST ACTIVE · $ VOLUME", m?.active)}</div>
    <div class="grid">${tvPanel("LIVE US MOVERS", "w-hot", 560, { cls: "span3" })}</div>`;
  tv("w-hot", "hotlists", { dateRange: "12M", exchange: "US", showChart: true, largeChartUrl: SELF, showSymbolLogo: true, width: "100%", height: "100%",
    plotLineColorGrowing: "rgba(34,211,122,1)", plotLineColorFalling: "rgba(255,84,84,1)", gridLineColor: "rgba(255,255,255,0.04)", scaleFontColor: "rgba(139,139,148,1)", symbolActiveColor: "rgba(255,159,26,0.12)" });
}

// ======================================================= ECO
async function ECO(el) {
  const m = await getJSON("macro.json");
  const groups = m ? [...new Set(m.series.map((s) => s.group))] : [];
  const fmt = (s, v) => (!isNum(v) ? "—" : s.unit === "%" || s.unit === "pp" ? `${v.toFixed(2)}${s.unit === "%" ? "%" : " pp"}` : s.unit === "K" ? `${fInt(v)}K` : s.unit === "$B" ? `$${fInt(v)}B` : s.unit === "$" ? `$${v.toFixed(2)}` : v >= 1000 ? fInt(v) : v.toFixed(2));
  el.innerHTML = (m ? groups.map((g) => `<div class="section-lbl big">${esc(g.toUpperCase())}</div><div class="grid g4">${m.series.filter((s) => s.group === g).map((s) => {
    const d = isNum(s.value) && isNum(s.prev) ? s.value - s.prev : null;
    return `<div class="panel eco"><div class="ph"><span>${esc(s.label)}</span><span class="meta">${s.src && s.src !== "FRED" ? esc(s.src) : `<a href="https://fred.stlouisfed.org/series/${s.id}" target="_blank" rel="noopener">FRED ${s.id}</a>`}</span></div><div class="pbody">
      <div class="eco-v">${fmt(s, s.value)}</div><div class="small">${/-01$/.test(s.date) && s.id !== "A191RL1Q225SBEA" ? fDate(s.date, { month: "short", year: "numeric" }) : fDate(s.date)} · prior ${fmt(s, s.prev)} <span class="${cls(d)}">${isNum(d) ? (d > 0 ? "▲" : d < 0 ? "▼" : "") : ""}</span> · a year ago ${fmt(s, s.year_ago)}</div>
      ${sparkSVG(s.series.map((x) => x[1]), { w: 300, h: 44, color: "#ff9f1a", fill: true })}</div></div>`;
  }).join("")}</div>`).join("") : empty("Macro data appears after the first data run.")) +
    `<div class="small pad">Source: ${esc(m?.source || "FRED")}. Each series shows its latest official release, ${m ? `updated ${ago(m.generated)}` : ""}.</div>
    <div class="grid">${tvPanel("ECONOMIC CALENDAR", "w-events", 700, { cls: "span3", meta: "CPI · jobs · Fed · GDP · global" })}</div>`;
  tv("w-events", "events", { width: "100%", height: "100%", importanceFilter: "-1,0,1", countryFilter: "us,eu,gb,jp,cn,in,ca,au,de" });
}

// ======================================================= EARN
async function EARN(el) {
  const e = await getJSON("earnings.json");
  if (!e) { el.innerHTML = empty("The earnings calendar appears after the first data run."); return; }
  const byDay = {};
  for (const x of e.upcoming) (byDay[x.d] ||= []).push(x);
  const days = Object.keys(byDay).sort().slice(0, 20);
  el.innerHTML = `<div class="grid"><div class="panel span2"><div class="ph"><span>UPCOMING EARNINGS · S&amp;P 500, NASDAQ-100 &amp; WATCHLIST</span><span class="meta">${e.upcoming.length} scheduled</span></div><div class="pbody scroll-y" style="max-height:820px">
      ${days.map((d) => `<div class="section-lbl">${fDate(d, { weekday: "long", month: "short", day: "numeric" })}</div><table class="t"><tbody>${byDay[d].sort((a, b) => (b.mc || 0) - (a.mc || 0)).map((x) => `<tr><td style="width:80px">${tick(x.s)}</td><td style="text-align:left" class="dim">${esc((x.n || "").slice(0, 34))}</td><td>${fBig(x.mc)}</td><td>EPS est <b>${f2(x.eps)}</b></td><td>Rev est ${fBig(x.rev)}</td><td>${x.beats ? `beat ${x.beats.b}/${x.beats.n}` : ""}</td></tr>`).join("")}</tbody></table>`).join("") || empty("No upcoming dates.")}
    </div></div>${panel("RECENTLY REPORTED", `<table class="t"><tbody>${[...e.recent].reverse().slice(0, 40).map((x) => `<tr><td>${tick(x.s)}</td><td>${fDate(x.d, { month: "short", day: "numeric" })}</td><td>${x.beats ? `beat ${x.beats.b}/${x.beats.n}` : ""}</td></tr>`).join("")}</tbody></table>`, { meta: "click for EE" })}</div>`;
}

// ======================================================= GC
async function GC(el) {
  const y = await getJSON("yields.json");
  el.innerHTML = `<div class="grid"><div class="panel span2"><div class="ph"><span>U.S. TREASURY YIELD CURVE</span><span class="meta" id="ycMeta"></span></div><div class="pbody"><div class="chartwrap" style="height:380px"><canvas id="ycChart"></canvas></div></div></div>
      <div class="panel"><div class="ph"><span>CURVE TABLE</span><span class="meta">change in basis points</span></div><div class="pbody" id="ycTable"></div></div>
      <div class="panel span2"><div class="ph"><span>CURVE SPREADS · 1 YEAR</span><span class="meta">below 0 = inverted</span></div><div class="pbody"><div class="chartwrap" style="height:280px"><canvas id="spreadChart"></canvas></div></div></div>
      <div class="panel"><div class="ph"><span>READING THE CURVE</span></div><div class="pbody small" id="ycRead"></div></div></div>
    <div class="grid g4" id="rateCards"></div>`;
  const rc = ["FRED:DGS2", "FRED:DGS10", "FRED:DGS30", "CAPITALCOM:DXY"];
  $("#rateCards").innerHTML = rc.map((_, i) => `<div class="panel"><div class="tvbox mini-card" id="rc${i}"></div></div>`).join("");
  rc.forEach((s, i) => tvMini(`rc${i}`, s));
  if (!y) { $("#ycTable").innerHTML = empty("Yield data appears after the first data run."); return; }
  $("#ycMeta").textContent = `${y.stale ? "⚠ stale · " : ""}as of ${y.latest.date} · ${y.source.split(":")[0]}`;
  const labels = y.latest.points.map((p) => p.label.replace(" Month", " Mo").replace(" Mo", "M").replace(" Yr", "Y"));
  const align = (row) => (row ? y.latest.points.map((p) => row.points.find((q) => Math.abs(q.years - p.years) < 1e-3)?.yield ?? null) : []);
  const now = y.latest.points.map((p) => p.yield), w1 = align(y.week_ago), m1 = align(y.month_ago), y1 = align(y.year_ago);
  const bp = (a, b) => (isNum(a) && isNum(b) ? Math.round((a - b) * 100) : null);
  $("#ycTable").innerHTML = `<table class="t"><thead><tr><th>Tenor</th><th>Yield</th><th>1W</th><th>1M</th><th>1Y</th></tr></thead><tbody>${labels.map((l, i) => `<tr><td>${l}</td><td><b>${f2(now[i])}%</b></td>${[bp(now[i], w1[i]), bp(now[i], m1[i]), bp(now[i], y1[i])].map((x) => `<td class="${cls(x)}">${x === null ? "—" : (x > 0 ? "+" : "") + x}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const get = (yrs) => y.latest.points.find((p) => Math.abs(p.years - yrs) < 1e-3)?.yield;
  const s2 = isNum(get(10)) && isNum(get(2)) ? get(10) - get(2) : null, s3 = isNum(get(10)) && isNum(get(0.25)) ? get(10) - get(0.25) : null;
  $("#ycRead").innerHTML = `<p><b class="${cls(s2)}">10Y − 2Y: ${s2 === null ? "—" : (s2 * 100).toFixed(0) + " bp"}</b><br><b class="${cls(s3)}">10Y − 3M: ${s3 === null ? "—" : (s3 * 100).toFixed(0) + " bp"}</b></p>
    <p>A <b>normal</b> curve slopes up because lenders want extra yield to lock money up longer. An <b>inverted</b> curve (short rates above long rates) has come before most U.S. recessions, though the lag has varied a lot.</p>
    <p>Right now the curve is <b>${s2 === null ? "—" : s2 < 0 ? "inverted between 2Y and 10Y" : s2 < 0.25 ? "nearly flat between 2Y and 10Y" : "upward-sloping between 2Y and 10Y"}</b>${s3 !== null ? ` and ${s3 < 0 ? "inverted" : "positive"} between 3M and 10Y` : ""}.</p>`;
  chart("ycChart", { type: "line", data: { labels, datasets: [
    { label: `Now (${y.latest.date})`, data: now, borderColor: COLORS.amber, backgroundColor: COLORS.amber, borderWidth: 2.5, pointRadius: 3, tension: 0.25 },
    y.month_ago && { label: `1 month ago (${y.month_ago.date})`, data: m1, borderColor: COLORS.cyan, backgroundColor: COLORS.cyan, borderWidth: 1.5, pointRadius: 2, tension: 0.25, borderDash: [4, 3] },
    y.year_ago && { label: `1 year ago (${y.year_ago.date})`, data: y1, borderColor: COLORS.grey, backgroundColor: COLORS.grey, borderWidth: 1.5, pointRadius: 2, tension: 0.25 }].filter(Boolean) },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { labels: { boxWidth: 12, boxHeight: 2 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${f2(c.parsed.y)}%` } } },
      scales: { x: { grid: GRID, title: { display: true, text: "Maturity" } }, y: { grid: GRID, ticks: { callback: (v) => v.toFixed(2) + "%" } } } } });
  const sp = y.spreads || [];
  chart("spreadChart", { type: "line", data: { labels: sp.map((r) => r[0]), datasets: [
    { label: "10Y − 2Y", data: sp.map((r) => r[1]), borderColor: COLORS.amber, borderWidth: 1.6, pointRadius: 0 }, { label: "10Y − 3M", data: sp.map((r) => r[2]), borderColor: COLORS.cyan, borderWidth: 1.6, pointRadius: 0 }] },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { labels: { boxWidth: 12, boxHeight: 2 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${isNum(c.parsed.y) ? (c.parsed.y * 100).toFixed(0) + " bp" : "—"}` } } },
      scales: { x: { grid: GRID, ticks: { maxTicksLimit: 8 } }, y: { grid: GRID, title: { display: true, text: "percentage points" } } } } });
}

// ======================================================= FX
async function FX(el) {
  const cards = [["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:XPTUSD", "Platinum"], ["OANDA:XCUUSD", "Copper"], ["OANDA:WTICOUSD", "WTI oil"], ["OANDA:BCOUSD", "Brent"], ["FX:EURUSD", "EUR/USD"], ["FX_IDC:USDINR", "USD/INR"]];
  el.innerHTML = `<div class="small dim pad">Click any quote to open its live chart and gauge. Type <b>GOLD</b>, <b>SILVER</b>, <b>EURUSD</b> or <b>USDINR</b> in the command line.</div><div class="grid g4" id="fxCards"></div>
    <div class="grid">${tvPanel("FOREX CROSS RATES", "w-fxcross", 420, { cls: "span2" })}${tvPanel("METALS · FX · ENERGY", "w-fxq", 420)}</div>
    <div class="grid">${tvPanel("CURRENCY STRENGTH HEAT MAP", "w-fxheat", 420, { cls: "span2" })}${panel("GOLD / SILVER RATIO", `<div id="gsr" class="tvbox" style="height:360px"></div>`, { meta: "ounces of silver per ounce of gold" })}</div>
    <div class="panel" style="margin-bottom:8px"><div class="ph"><span>METALS · ENERGY · FX · CRYPTO (BACKUP SOURCE)</span><span class="meta" id="fxSnapMeta"></span></div><div class="pbody" id="fxSnap"></div></div>
    <div class="grid"><div class="panel"><div class="ph"><span>ECB REFERENCE RATES</span><span class="meta" id="ecbMeta">official · per 1 USD</span></div><div class="pbody" id="ecb"></div></div>
      <div class="panel span2"><div class="ph"><span>CRYPTO MARKETS</span><span class="meta">CoinGecko · live</span></div><div class="pbody scroll-x" id="cg"></div></div></div>`;
  $("#fxCards").innerHTML = cards.map(([s], i) => `<div class="panel clickable" data-s="${s}"><div class="tvbox mini-card" id="fc${i}"></div></div>`).join("");
  cards.forEach(([s], i) => tvMini(`fc${i}`, s));
  tv("w-fxcross", "forex-cross-rates", { width: "100%", height: "100%", currencies: ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "CNY", "INR"] });
  tv("w-fxq", "market-quotes", { width: "100%", height: "100%", showSymbolLogo: true, symbolsGroups: [
    { name: "Metals", symbols: [["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:XPTUSD", "Platinum"], ["OANDA:XPDUSD", "Palladium"], ["OANDA:XCUUSD", "Copper"]].map(([name, displayName]) => ({ name, displayName })) },
    { name: "Forex", symbols: [["FX:EURUSD", "EUR/USD"], ["FX:GBPUSD", "GBP/USD"], ["FX:USDJPY", "USD/JPY"], ["FX:AUDUSD", "AUD/USD"], ["FX:USDCAD", "USD/CAD"], ["FX:USDCHF", "USD/CHF"], ["FX_IDC:USDINR", "USD/INR"]].map(([name, displayName]) => ({ name, displayName })) },
    { name: "Energy", symbols: [["OANDA:WTICOUSD", "WTI"], ["OANDA:BCOUSD", "Brent"], ["OANDA:NATGASUSD", "Natural gas"]].map(([name, displayName]) => ({ name, displayName })) }] });
  tv("w-fxheat", "forex-heat-map", { width: "100%", height: "100%", currencies: ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD", "CNY", "INR"] });
  tv("gsr", "mini-symbol-overview", { symbol: "OANDA:XAUUSD/OANDA:XAGUSD", width: "100%", height: "100%", dateRange: "60M", autosize: true });
  snapshot($("#fxSnap"), $("#fxSnapMeta"), ["Metals", "Energy", "FX", "Crypto"]);
  ecbTable("USD").then((j) => {
    if (!j?.rates) { $("#ecb").innerHTML = empty("ECB rates unavailable right now."); return; }
    $("#ecbMeta").textContent = `official · per 1 USD · ${fDate(j.date)}`;
    const names = { EUR: "Euro", JPY: "Japanese yen", GBP: "British pound", CHF: "Swiss franc", CAD: "Canadian dollar", AUD: "Australian dollar", CNY: "Chinese yuan", INR: "Indian rupee", HKD: "Hong Kong dollar", SGD: "Singapore dollar", KRW: "South Korean won", MXN: "Mexican peso", BRL: "Brazilian real", ZAR: "South African rand", SEK: "Swedish krona", NZD: "New Zealand dollar" };
    $("#ecb").innerHTML = `<table class="t compact"><tbody>${Object.keys(names).filter((c) => j.rates[c]).map((c) => `<tr data-k="USD${c}" class="clickrow"><td><b>${c}</b> <span class="dim">${names[c]}</span></td><td>${f2(j.rates[c], j.rates[c] > 100 ? 2 : 4)}</td></tr>`).join("")}</tbody></table><div class="small">European Central Bank daily reference rates (via Frankfurter). Used as an independent cross-check for live FX quotes.</div>`;
    $("#ecb").querySelectorAll("tr[data-k]").forEach((tr) => tr.addEventListener("click", () => (location.hash = "#/" + tr.dataset.k)));
  });
  cryptoMarkets(12).then((rows) => {
    if (!Array.isArray(rows)) { $("#cg").innerHTML = empty("CoinGecko is unavailable right now (free-tier rate limit). Try again in a minute."); return; }
    $("#cg").innerHTML = `<table class="t"><thead><tr><th>Coin</th><th>Price</th><th>24h</th><th>7d</th><th>Market cap</th><th>Volume 24h</th><th>7 days</th></tr></thead><tbody>${rows.map((c) => `<tr data-k="${esc(c.symbol.toUpperCase())}" class="clickrow"><td><b>${esc(c.symbol.toUpperCase())}</b> <span class="dim">${esc(c.name)}</span></td><td>${f2(c.current_price, c.current_price < 1 ? 4 : 2)}</td><td>${pctC(c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h)}</td><td>${pctC(c.price_change_percentage_7d_in_currency)}</td><td>${fBig(c.market_cap)}</td><td>${fBig(c.total_volume)}</td><td style="width:90px">${sparkSVG(c.sparkline_in_7d?.price || [], { w: 90, h: 20 })}</td></tr>`).join("")}</tbody></table><div class="small">Powered by CoinGecko.</div>`;
    $("#cg").querySelectorAll("tr[data-k]").forEach((tr) => tr.addEventListener("click", () => (location.hash = "#/" + tr.dataset.k)));
  });
}

// ======================================================= IMAP
async function IMAP(el) {
  el.innerHTML = `<div class="grid">${tvPanel("S&amp;P 500 HEATMAP", "w-heat", 720, { cls: "span3", meta: "size = market cap · color = % change · click to drill in" })}</div>
    <div class="grid">${tvPanel("ETF HEATMAP", "w-eheat", 520, { cls: "span2" })}${tvPanel("CRYPTO HEATMAP", "w-cheat", 520)}</div>`;
  tv("w-heat", "stock-heatmap", { exchanges: [], dataSource: "SPX500", grouping: "sector", blockSize: "market_cap_basic", blockColor: "change", symbolUrl: SELF, hasTopBar: true, isDataSetEnabled: true, isZoomEnabled: true, hasSymbolTooltip: true, isMonoSize: false, width: "100%", height: "100%" });
  tv("w-eheat", "etf-heatmap", { dataSource: "AllUSEtf", blockSize: "aum", blockColor: "change", grouping: "asset_class", symbolUrl: SELF, hasTopBar: true, isDataSetEnabled: true, isZoomEnabled: true, hasSymbolTooltip: true, isMonoSize: false, width: "100%", height: "100%" });
  tv("w-cheat", "crypto-coins-heatmap", { dataSource: "Crypto", blockSize: "market_cap_calc", blockColor: "change", symbolUrl: "", hasTopBar: false, isDataSetEnabled: false, isZoomEnabled: true, hasSymbolTooltip: true, isMonoSize: false, width: "100%", height: "100%" });
}

// ======================================================= EQS (screener)
const PRESETS = {
  all: ["All", () => true],
  value: ["Value: P/E < 15, upside > 10%", (x) => isNum(x.pe) && x.pe > 0 && x.pe < 15 && (x.upside ?? 0) > 10],
  growth: ["Growth: revenue +20%, net margin > 10%", (x) => (x.rg ?? 0) > 0.2 && (x.pm ?? 0) > 0.1],
  quality: ["Quality: margin > 20%, fwd P/E < 30", (x) => (x.pm ?? 0) > 0.2 && isNum(x.fpe) && x.fpe > 0 && x.fpe < 30],
  income: ["Income: yield > 3%", (x) => isNum(x.dy) && x.dy > 3],
  momentum: ["Momentum: 1Y +30%, signal ≥ +2", (x) => (x.r1y ?? 0) > 30 && (x.score ?? 0) >= 2],
  oversold: ["Oversold: RSI < 30", (x) => isNum(x.rsi) && x.rsi < 30],
  bull: ["Strong bullish signal", (x) => (x.verdict || "").startsWith("STRONG BULL")],
  bear: ["Bearish signal", (x) => (x.verdict || "").includes("BEAR")],
  street: ["Street favorites: Strong Buy consensus, upside > 15%", (x) => isNum(x.rmean) && x.rmean <= 1.8 && (x.upside ?? 0) > 15],
  earn: ["Reporting in the next 14 days", (x) => x.earn && (new Date(x.earn) - Date.now()) / 864e5 >= -1 && (new Date(x.earn) - Date.now()) / 864e5 <= 14],
};
async function EQS(el) {
  const idx = await loadIndex();
  if (!idx) { el.innerHTML = empty("The screener appears after the first data run."); return; }
  const all = Object.values(idx.rows);
  const sectors = [...new Set(all.map((x) => x.sector).filter(Boolean))].sort();
  el.innerHTML = `<div class="panel"><div class="ph"><span>EQUITY SCREENER · ${all.length} SECURITIES</span><span class="meta" id="eqsCount"></span></div><div class="pbody">
      <div class="opt-bar">
        <label>Preset <select id="eqP">${Object.entries(PRESETS).map(([k, [l]]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
        <label>Sector <select id="eqS"><option value="">All sectors</option>${sectors.map((s) => `<option>${esc(s)}</option>`).join("")}</select></label>
        <label>Type <select id="eqT"><option value="">Stocks &amp; ETFs</option><option value="EQUITY">Stocks</option><option value="ETF">ETFs</option></select></label>
        <label>Min mkt cap <select id="eqM"><option value="0">Any</option><option value="1e10">$10B</option><option value="5e10">$50B</option><option value="2e11">$200B</option></select></label>
        <label>Search <input id="eqQ" class="mini-input" placeholder="ticker or name"></label>
      </div><div class="scroll-x scroll-y" style="max-height:720px" id="eqsTbl"></div></div></div>
    <div class="grid" style="margin-top:8px">${tvPanel("TRADINGVIEW SCREENER · ALL US STOCKS", "w-screener", 640, { cls: "span3" })}</div>`;
  const cols = [["s", "Ticker", (v) => tick(v)], ["name", "Name", (v) => `<span class="dim">${esc((v || "").slice(0, 26))}</span>`], ["sector", "Sector", (v) => `<span class="dim">${esc((v || "").slice(0, 16))}</span>`],
    ["p", "Price", (v) => f2(v)], ["chp", "Chg %", (v) => pctC(v)], ["mc", "Mkt cap", (v) => fBig(v)], ["pe", "P/E", ratio], ["fpe", "Fwd P/E", ratio], ["eveb", "EV/EBITDA", ratio],
    ["pm", "Margin", (v) => frac(v, 1)], ["rg", "Rev gr.", (v) => fracS(v, 1)], ["dy", "Yield", pctY], ["ytd", "YTD", (v) => pctC(v, 1)], ["r1y", "1Y", (v) => pctC(v, 1)], ["r5y", "5Y", (v) => pctC(v, 0)],
    ["rsi", "RSI", (v) => f2(v, 0)], ["rating", "Street", (v) => esc((v || "—").replace(/_/g, " "))], ["upside", "Upside", (v) => pctC(v, 1)], ["score", "Signal", (v, x) => verdictPill(x.verdict, v)], ["earn", "Earnings", (v) => (v ? fDate(v, { month: "short", day: "numeric" }) : "—")]];
  const draw = () => {
    const P = PRESETS[$("#eqP").value][1], S = $("#eqS").value, T = $("#eqT").value, M = +$("#eqM").value, Q = $("#eqQ").value.toUpperCase();
    const rows = all.filter((x) => P(x) && (!S || x.sector === S) && (!T || x.type === T) && (x.mc || 0) >= M && (!Q || x.s.includes(Q) || (x.name || "").toUpperCase().includes(Q)));
    $("#eqsCount").textContent = `${rows.length} match · data ${ago(idx.generated)}`;
    sortTable($("#eqsTbl"), cols, rows, { key: "mc", onRow: (s) => (location.hash = `#/${s}`) });
  };
  ["eqP", "eqS", "eqT", "eqM"].forEach((id) => $("#" + id).addEventListener("change", draw));
  $("#eqQ").addEventListener("input", draw);
  draw();
  tv("w-screener", "screener", { width: "100%", height: "100%", defaultColumn: "overview", defaultScreen: "most_capitalized", market: "america", showToolbar: true, largeChartUrl: SELF });
}

// ======================================================= PORT
async function PORT(el, arg) {
  const idx = await loadIndex();
  let port = store.json("port", []);
  const save = () => store.setJSON("port", port);
  const addSym = new URLSearchParams(arg || "").get("add");
  el.innerHTML = `<div class="panel"><div class="ph"><span>PORTFOLIO</span><span class="meta">saved only in this browser · prices from the hourly data</span></div><div class="pbody">
      <form id="pAdd" class="opt-bar"><label>Ticker <input id="pS" class="mini-input" value="${esc(addSym || "")}" required></label><label>Shares <input id="pQ" class="mini-input" type="number" step="any" required></label>
        <label>Avg cost <input id="pC" class="mini-input" type="number" step="any" required></label><button class="btn amber">Add / update</button>
        <span style="margin-left:auto"></span><button type="button" class="btn" id="pExp">Export</button><label class="btn">Import<input type="file" id="pImp" accept=".json" hidden></label></form>
      <div id="pSum"></div><div class="scroll-x" id="pTbl"></div></div></div>
    <div class="grid" style="margin-top:8px"><div class="panel"><div class="ph"><span>ALLOCATION BY SECTOR</span></div><div class="pbody" id="pAlloc"></div></div>
      <div class="panel"><div class="ph"><span>RISK</span></div><div class="pbody" id="pRisk"></div></div>
      <div class="panel"><div class="ph"><span>UPCOMING EVENTS</span></div><div class="pbody" id="pEvt"></div></div></div>`;
  let live = {};
  const draw = () => {
    const rows = port.map((h) => {
      const x = { ...(idx?.rows[h.s] || {}) };
      if (live[h.s]) { x.p = live[h.s].p; x.chp = live[h.s].chp; }
      const p = x.p, val = isNum(p) ? p * h.q : null, cost = h.c * h.q;
      return { ...h, name: x.name, sector: x.sector || (x.type === "ETF" ? "ETF" : "—"), p, chp: x.chp, val, cost, pl: isNum(val) ? val - cost : null, plp: isNum(val) && cost ? (val / cost - 1) * 100 : null, day: isNum(val) && isNum(x.chp) ? val - val / (1 + x.chp / 100) : null, beta: x.beta, dy: x.dy, verdict: x.verdict, score: x.score, earn: x.earn };
    });
    const tot = rows.reduce((s, r) => s + (r.val || 0), 0), cost = rows.reduce((s, r) => s + r.cost, 0), day = rows.reduce((s, r) => s + (r.day || 0), 0);
    rows.forEach((r) => (r.w = tot ? ((r.val || 0) / tot) * 100 : null));
    $("#pSum").innerHTML = rows.length ? `<div class="psum"><div><small>Market value</small><b>${fBig(tot)}</b></div><div><small>Cost basis</small><b>${fBig(cost)}</b></div><div><small>Total P/L</small><b class="${cls(tot - cost)}">${fBig(tot - cost)} (${fPct(cost ? (tot / cost - 1) * 100 : null, 1)})</b></div><div><small>Today</small><b class="${cls(day)}">${fBig(day)}</b></div></div>` : empty("Add your holdings above. They stay in this browser and nothing is uploaded.");
    if (rows.length) sortTable($("#pTbl"), [["s", "Ticker", (v) => tick(v)], ["name", "Name", (v) => `<span class="dim">${esc((v || "").slice(0, 22))}</span>`], ["q", "Shares", (v) => f2(v, 2)], ["c", "Avg cost", (v) => f2(v)], ["p", "Price", (v) => f2(v)], ["chp", "Day", (v) => pctC(v)],
      ["val", "Value", (v) => fBig(v)], ["w", "Weight", (v) => fPct(v, 1, false)], ["pl", "P/L", (v) => `<span class="${cls(v)}">${fBig(v)}</span>`], ["plp", "P/L %", (v) => pctC(v, 1)], ["score", "Signal", (v, x) => verdictPill(x.verdict, v)],
      ["s", "", (v) => `<button class="x" data-del="${esc(v)}" title="Remove">✕</button>`]], rows, { key: "val" });
    else $("#pTbl").innerHTML = "";
    $$("[data-del]", el).forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); port = port.filter((h) => h.s !== b.dataset.del); save(); draw(); }));
    const sec = {};
    rows.forEach((r) => (sec[r.sector] = (sec[r.sector] || 0) + (r.w || 0)));
    $("#pAlloc").innerHTML = rows.length ? `<div class="recbars">${Object.entries(sec).sort((a, b) => b[1] - a[1]).map(([k, w]) => `<div class="recbar"><span>${esc(k)}</span><div class="bar"><span style="width:${w}%;background:var(--amber)"></span></div><span class="n">${w.toFixed(1)}%</span></div>`).join("")}</div>` : empty("—");
    const wb = rows.reduce((s, r) => s + (isNum(r.beta) ? r.beta * (r.w || 0) / 100 : 0), 0);
    const inc = rows.reduce((s, r) => s + (isNum(r.dy) && r.val ? r.val * r.dy / 100 : 0), 0);
    const top = rows.length ? Math.max(...rows.map((r) => r.w || 0)) : null;
    $("#pRisk").innerHTML = rows.length ? kv([["Weighted beta", f2(wb)], ["Largest position", fPct(top, 1, false)], ["Holdings", rows.length], ["Est. annual dividends", fBig(inc)], ["Portfolio yield", tot ? fPct((inc / tot) * 100, 2, false) : "—"],
      ["Bearish signals", rows.filter((r) => (r.verdict || "").includes("BEAR")).map((r) => r.s).join(", ") || "none"]]) + `<div class="small">A beta of 1.2 means the portfolio has tended to move about 20% more than the S&P 500.</div>` : empty("—");
    const ev = rows.filter((r) => r.earn && new Date(r.earn) >= new Date(Date.now() - 864e5)).sort((a, b) => a.earn.localeCompare(b.earn));
    $("#pEvt").innerHTML = ev.length ? `<table class="t compact">${ev.map((r) => `<tr><td>${tick(r.s)}</td><td>earnings</td><td>${fDate(r.earn, { weekday: "short", month: "short", day: "numeric" })}</td></tr>`).join("")}</table>` : empty("No scheduled earnings for your holdings.");
  };
  $("#pAdd").addEventListener("submit", (e) => {
    e.preventDefault();
    const s = $("#pS").value.trim().toUpperCase().replace(/\./g, "-"), q = parseFloat($("#pQ").value), c = parseFloat($("#pC").value);
    if (!s || !isFinite(q) || !isFinite(c)) return;
    port = port.filter((h) => h.s !== s);
    port.push({ s, q, c });
    save(); draw();
    $("#pS").value = $("#pQ").value = $("#pC").value = "";
  });
  $("#pExp").addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(port, null, 2)], { type: "application/json" }));
    a.download = "pt-portfolio.json"; a.click();
  });
  $("#pImp").addEventListener("change", async (e) => {
    try { const j = JSON.parse(await e.target.files[0].text()); if (Array.isArray(j)) { port = j.filter((h) => h.s && isFinite(h.q) && isFinite(h.c)); save(); draw(); } } catch { /* ignore */ }
  });
  draw();
  if (addSym) $("#pQ").focus();
  const refresh = async () => {
    if (!store.get("finnhub") || !port.length || !document.body.contains(el)) return;
    live = await liveQuotes(port.map((h) => h.s));
    if (Object.keys(live).length && document.body.contains(el)) {
      draw();
      $("#pSum").insertAdjacentHTML("beforeend", `<div class="small"><span class="lv on">● LIVE</span> prices from Finnhub · ${new Date().toLocaleTimeString()}</div>`);
    }
  };
  refresh();
  const iv = setInterval(() => (document.body.contains(el) ? refresh() : clearInterval(iv)), 60_000);
}

// ======================================================= MY
async function MY(el) {
  const idx = await loadIndex();
  const my = store.json("my", []);
  el.innerHTML = `<div class="panel"><div class="ph"><span>MY LIST</span><span class="meta">star any security with ☆ to add it · saved in this browser</span></div><div class="pbody scroll-x" id="myTbl"></div></div>`;
  if (!my.length) { $("#myTbl").innerHTML = empty("Your list is empty. Open a ticker and click <b>☆ Add to My list</b>."); return; }
  const live = await liveQuotes(my);
  const rows = my.map((s) => ({ s, ...(idx?.rows[s] || { name: "live data only" }), ...(live[s] ? { p: live[s].p, chp: live[s].chp } : {}) }));
  if (Object.keys(live).length) el.querySelector(".ph .meta").innerHTML = `<span class="lv on">● LIVE</span> Finnhub · ${new Date().toLocaleTimeString()}`;
  sortTable($("#myTbl"), [["s", "Ticker", (v) => tick(v)], ["name", "Name", (v) => `<span class="dim">${esc((v || "").slice(0, 30))}</span>`], ["p", "Price", (v) => f2(v)], ["chp", "Chg %", (v) => pctC(v)], ["ytd", "YTD", (v) => pctC(v, 1)],
    ["r1y", "1Y", (v) => pctC(v, 1)], ["pe", "P/E", ratio], ["rating", "Street", (v) => esc((v || "—").replace(/_/g, " "))], ["upside", "Upside", (v) => pctC(v, 1)], ["score", "Signal", (v, x) => verdictPill(x.verdict, v)],
    ["earn", "Earnings", (v) => (v ? fDate(v, { month: "short", day: "numeric" }) : "—")], ["s", "", (v) => `<button class="x" data-del="${esc(v)}" title="Remove">✕</button>`]], rows, { key: "mc", onRow: (s) => (location.hash = `#/${s}`) });
  $$("[data-del]", el).forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); store.setJSON("my", my.filter((x) => x !== b.dataset.del)); MY(el); }));
}

// ======================================================= HELP
async function HELP(el) {
  const sec = [["DES", "Description: overview, signal verdict, key stats, analyst snapshot, executives, events, news"], ["GP", "Graph price: live chart plus a 5-year price and total-return chart vs the S&P 500, risk statistics, calendar-year returns and monthly prices (HP)"],
    ["FA", "Financial analysis: income statement, balance sheet and cash flow (TTM plus 4 fiscal years, or 6 quarters), margins and growth, revenue/profit/FCF chart, DCF calculator, links to the official 10-K/10-Q on SEC EDGAR"], ["ANR", "Analyst recommendations: consensus, price targets, each Wall Street firm's latest rating and target (major banks highlighted), full history"],
    ["EE", "Earnings estimates: next report date, EPS and revenue consensus, surprise history, estimate trend and revisions"], ["HDS", "Holders: institutions, mutual funds, insider transactions (Form 4), short interest"],
    ["DVD", "Dividends: yield, payout, growth, 5-year payment history, splits"], ["RV", "Relative valuation: peers in the same industry ranked on valuation, profitability, growth, momentum and Street upside"],
    ["OMON", "Options monitor: full chain, expected move by expiry, volatility smile, put/call ratios, max pain"], ["CN", "Company news: 50 latest headlines plus a live feed"]];
  const glob = [["WEI", "World equity indices, futures, bonds, FX and crypto, plus S&P 500 breadth and sector performance"], ["TOP", "Top news by topic: markets, Fed, economy, earnings, tech, commodities, FX, crypto, deals"],
    ["MOST", "Biggest gainers, losers and most active stocks"], ["ECO", "Economic dashboard (FRED: inflation, jobs, GDP, rates, credit, dollar) plus the economic calendar"], ["EARN", "Earnings calendar"],
    ["GC", "Treasury yield curve and spreads"], ["FX", "Forex, gold, silver, platinum, copper, oil"], ["IMAP", "Heatmaps"], ["EQS", "Equity screener with presets"], ["STRAT", "Strategies: swing alerts (EBSC, GRC) with paper outcomes, business quality and DCF valuation ranges, and the full evidence and track record"], ["PORT", "Portfolio tracker"], ["MY", "Your starred list"]];
  el.innerHTML = `<div class="grid"><div class="panel span2"><div class="ph"><span>HOW TO USE THE COMMAND LINE</span></div><div class="pbody help">
      <p>Type a <b>ticker</b> (AAPL), a <b>company name</b> (apple, nvidia, berkshire) or an <b>asset</b> (GOLD, SILVER, OIL, EURUSD, USDINR, BTC, SPX, VIX), then press <kbd>Enter</kbd>. Bloomberg-style commands work too:</p>
      <pre>AAPL            → Apple, overview (DES)
AAPL ANR        → Apple analyst ratings by firm
NVDA US Equity FA &lt;GO&gt;  → Nvidia financials
ANR             → analyst page for the security you're on
WEI · TOP · ECO · GC · EQS · PORT → market-wide functions</pre>
      <p>Shortcuts: <kbd>/</kbd> focuses the command line · <kbd>↑</kbd><kbd>↓</kbd> pick a suggestion · <kbd>Esc</kbd> closes it.</p>
      <div class="section-lbl">SECURITY FUNCTIONS</div><table class="t compact">${sec.map(([k, v]) => `<tr><td><b class="amber">${k}</b></td><td style="text-align:left">${v}</td></tr>`).join("")}</table>
      <div class="section-lbl">MARKET FUNCTIONS</div><table class="t compact">${glob.map(([k, v]) => `<tr><td><a href="#/${k}"><b>${k}</b></a></td><td style="text-align:left">${v}</td></tr>`).join("")}</table></div></div>
    ${panel("WHERE THE DATA COMES FROM", `<ul class="plain">
      <li><b>Live prices, charts, gauges, heatmaps:</b> TradingView widgets, streaming in the browser (U.S. stocks are 15 minutes delayed by exchange rules; forex, crypto and metals are live)</li>
      <li><b>Real-time U.S. stocks:</b> Finnhub, with your own free key (⚙ Settings → LIVE mode)</li>
      <li><b>Cross-checks:</b> CoinGecko (crypto), ECB reference rates (forex), an open-source currency API (forex and precious metals), and our hourly backup data for 44 indices, rates, metals, energy, FX and crypto. Every price shows its source and age.</li>
      <li><b>Hourly for ~600 securities</b> (S&amp;P 500, Nasdaq-100, major ETFs, <a href="${REPO}/blob/main/watchlist.txt" target="_blank" rel="noopener">your watchlist</a>): last price, technicals and signals via Yahoo Finance (yfinance)</li>
      <li><b>Refreshed at least daily:</b> analyst ratings and targets by firm, estimates, holders, insiders, dividends, statements, options chains (the most active names refresh hourly while the market is open)</li>
      <li><b>Official filings:</b> one click from FA to every 10-K and 10-Q on SEC EDGAR</li>
      <li><b>Economy:</b> BLS (CPI, jobs, unemployment), U.S. Treasury, Yahoo Finance (VIX, dollar, oil); FRED when reachable · <b>Headlines:</b> Google News RSS</li>
      <li><b>Search:</b> about 13,000 U.S.-listed stocks and ETFs (Nasdaq Trader symbol directory)</li></ul>
      <p class="small">Everything is free and runs on GitHub Actions and Pages. Hourly data shows its "as of" time. Live widgets may be delayed under exchange rules. <b>For research and education, not investment advice.</b></p>`)}</div>`;
}
