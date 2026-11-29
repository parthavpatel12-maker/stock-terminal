// PT Terminal — routing, command line, autocomplete.
import { $, $$, esc, store, getJSON, loadIndex, indexSync, clearCache, destroyCharts, ago, SELF } from "./util.js";
import { tv, resolve, ALIASES } from "./tv.js";
import { renderSecurity, SEC_FUNCS } from "./security.js";
import { renderGlobal, GLOBAL_FUNCS } from "./global.js";
import { stopLive, testFinnhub } from "./quote.js";

const GSET = new Set(GLOBAL_FUNCS.map((f) => f[0]));
const SSET = new Set(SEC_FUNCS.map((f) => f[0]));
const ALIAS_CMD = { WATCH: "MY", WATCHLIST: "MY", MARKETS: "WEI", NEWS: "TOP", ECONOMY: "ECO", MACRO: "ECO", RATES: "GC", YIELDS: "GC", FOREX: "FX", METALS: "FX",
  HEATMAP: "IMAP", SCREENER: "EQS", PORTFOLIO: "PORT", MOVERS: "MOST", STRATEGIES: "STRAT", STRATEGY: "STRAT", SWING: "STRAT", ALERTS: "STRAT", CALENDAR: "ECO", EARNINGS: "EARN", "?": "HELP" };
const SEC_ALIAS = { GIP: "GP", HP: "GP", CHART: "GP", FIN: "FA", ANALYSTS: "ANR", EST: "EE", ERN: "EE", HOLDERS: "HDS", OWN: "HDS", DIV: "DVD", PEERS: "RV", COMP: "RV", OPTIONS: "OMON", OPT: "OMON", NEWS: "CN" };
let current = { sym: null };
let SEARCH = null;

// ------------------------------------------------------------ routing
async function route() {
  const raw = location.hash.replace(/^#\/?/, "");
  const qp = new URLSearchParams(location.search).get("tvwidgetsymbol");
  if (qp) { history.replaceState(null, "", location.pathname + "#/" + encodeURIComponent(qp.toUpperCase())); return route(); }
  const [path, arg] = raw.split("?");
  const parts = path.split("/").map(decodeURIComponent).filter(Boolean);
  const first = (parts[0] || "").toUpperCase();
  destroyCharts();
  stopLive();
  loadIndex().then((idx) => { if (idx) $("#dataUpdated").textContent = `data ${ago(idx.generated)} · ${Object.keys(idx.rows).length} securities`; });
  const main = $("#main");
  window.scrollTo({ top: 0 });
  if (!first) return go(store.get("default", "AAPL"));
  if (GSET.has(first)) {
    current.view = first;
    markNav(first);
    document.title = `${first} · PT Terminal`;
    $("#cmdInput").placeholder = commandHint();
    await renderGlobal(main, first, arg, go);
    return;
  }
  const r = resolve(first);
  if (!r) return;
  current = { view: "SEC", sym: r };
  markNav(null);
  const fn = (parts[1] || "DES").toUpperCase();
  document.title = `${r.label} ${fn} · PT Terminal`;
  $("#cmdInput").placeholder = commandHint();
  main.innerHTML = '<div class="loading pad">loading</div>';
  await renderSecurity(main, r, SSET.has(fn) ? fn : "DES", go);
}

function markNav(fn) { $$("#gnav a").forEach((a) => a.classList.toggle("on", a.dataset.f === fn)); }
const commandHint = () => (current.sym ? `${current.sym.label} — try ANR, FA, OMON… or type another ticker / company name` : "Type a ticker or company name — AAPL, nvidia, GOLD, EURUSD … or a function like WEI");

export function go(target) {
  const h = "#/" + target.split("/").map((x, i) => (i === 0 && !x.includes("?") ? encodeURIComponent(x) : x)).join("/");
  if (location.hash === h) route(); else location.hash = h;
}

// ------------------------------------------------------------ command parsing
async function execute(input) {
  let t = String(input || "").trim();
  if (!t) return;
  const up = t.toUpperCase().replace(/<GO>/g, "").replace(/\s+GO$/, "").trim();
  const skip = (x) => ["US", "EQUITY", "CURNCY", "COMDTY", "INDEX", "EQ", "<GO>", "GO"].includes(x.toUpperCase());
  const tokens = up.split(/\s+/).filter((x) => !skip(x));
  const orig = t.split(/\s+/).filter((x) => !skip(x));
  const one = tokens.length === 1 ? tokens[0] : null;
  if (one && (GSET.has(one) || ALIAS_CMD[one])) return go(ALIAS_CMD[one] || one);
  const fnTok = (x) => (SSET.has(x) ? x : SEC_ALIAS[x]);
  if (one && fnTok(one) && current.sym) return go(`${current.sym.key}/${fnTok(one)}`);
  let fn = null;
  if (tokens.length >= 2 && fnTok(tokens[tokens.length - 1])) { fn = fnTok(tokens.pop()); orig.pop(); }
  const q = tokens.join(" ");
  const sym = await lookup(q, orig.join(" "));
  if (sym) go(fn ? `${sym}/${fn}` : sym);
}

async function lookup(q, original) {
  const Q = q.toUpperCase();
  if (ALIASES[Q] || Q.includes(":")) return Q;
  const key = Q.replace(/\./g, "-");
  const idx = indexSync();
  if (idx?.rows[key]) return key;
  await loadSearch();
  if (SEARCH?.byTicker.has(key)) return key;
  const hits = suggest(original);
  const top = hits.find((h) => h.kind === "sec");
  const looksTicker = /^[A-Z0-9.\-=^]{1,6}$/.test(Q) && original === original.toUpperCase();
  if (looksTicker) return resolve(Q)?.key || Q;
  if (top) return top.key;
  return resolve(Q)?.key;
}

// ------------------------------------------------------------ search / autocomplete
async function loadSearch() {
  if (SEARCH) return SEARCH;
  const j = await getJSON("search.json");
  const rows = j?.rows || [];
  SEARCH = { rows, lower: rows.map((r) => (r[1] || "").toLowerCase()), byTicker: new Set(rows.map((r) => r[0])) };
  return SEARCH;
}

function suggest(text) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const Q = q.toUpperCase();
  const out = [];
  const tokens = Q.split(/\s+/);
  const last = tokens[tokens.length - 1];
  for (const [f, l] of GLOBAL_FUNCS) if (f.startsWith(Q) || l.toLowerCase().startsWith(q)) out.push({ kind: "fn", key: f, label: f, desc: l, score: f === Q ? -1 : 2 });
  if (current.sym) for (const [f, l] of SEC_FUNCS) if (f.startsWith(Q) && Q.length >= 2) out.push({ kind: "sfn", key: `${current.sym.key}/${f}`, label: `${current.sym.label} ${f}`, desc: l, score: f === Q ? -1 : 2 });
  if (tokens.length === 2 && SSET.has(last) && /^[A-Z.\-]{1,6}$/.test(text.trim().split(/\s+/)[0])) {
    const base = tokens.slice(0, -1).join(" ");
    out.push({ kind: "sfn", key: `${resolve(base)?.key}/${last}`, label: `${base} ${last}`, desc: SEC_FUNCS.find((f) => f[0] === last)[1], score: -2 });
  }
  for (const [k, a] of Object.entries(ALIASES)) if (k.startsWith(Q) || a[2].toLowerCase().includes(q)) out.push({ kind: "alias", key: k, label: k, desc: a[2], score: k === Q ? 0 : 1.5 });
  if (SEARCH) {
    const idx = indexSync()?.rows || {};
    const { rows, lower } = SEARCH;
    for (let i = 0; i < rows.length && out.length < 400; i++) {
      const [t, n, ex] = rows[i];
      let sc = null;
      if (t === Q) sc = 0;
      else if (t.startsWith(Q)) sc = 1 + t.length / 100;
      else if (q.length >= 2) {
        const nm = lower[i];
        if (nm.startsWith(q)) sc = 1.2;
        else if (nm.includes(" " + q)) sc = 2.5;
        else if (q.length >= 3 && nm.includes(q)) sc = 3;
      }
      if (sc !== null) out.push({ kind: "sec", key: t, label: t, desc: n, ex, full: !!idx[t], score: sc - (idx[t] ? 0.6 : 0) + i / 1e6 });
    }
  }
  const seen = new Set();
  return out.sort((a, b) => a.score - b.score).filter((x) => (seen.has(x.key) ? false : seen.add(x.key))).slice(0, 9);
}

function setupCommand() {
  const input = $("#cmdInput"), box = $("#suggest");
  let items = [], sel = -1;
  const close = () => { box.classList.add("hidden"); sel = -1; };
  const render = () => {
    if (!items.length) return close();
    box.innerHTML = items.map((x, i) => `<div class="sg ${i === sel ? "on" : ""}" data-i="${i}"><b>${esc(x.label)}</b><span>${esc(x.desc || "")}</span><em>${x.kind === "fn" || x.kind === "sfn" ? "FUNCTION" : x.kind === "alias" ? "ASSET" : x.full ? "● FULL DATA" : esc(x.ex || "")}</em></div>`).join("");
    box.classList.remove("hidden");
  };
  input.addEventListener("focus", () => loadSearch());
  input.addEventListener("input", async () => { await loadSearch(); items = suggest(input.value); sel = -1; render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && items.length) { e.preventDefault(); sel = (sel + 1) % items.length; render(); }
    else if (e.key === "ArrowUp" && items.length) { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; render(); }
    else if (e.key === "Escape") { close(); input.blur(); }
    else if (e.key === "Tab" && items.length) { e.preventDefault(); input.value = items[Math.max(0, sel)].label + " "; items = suggest(input.value); render(); }
  });
  box.addEventListener("mousedown", (e) => {
    const d = e.target.closest(".sg");
    if (!d) return;
    e.preventDefault();
    const x = items[+d.dataset.i];
    close(); input.value = ""; input.blur();
    go(x.key);
  });
  $("#cmd").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value;
    const pick = sel >= 0 ? items[sel] : null;
    close(); input.value = ""; input.blur();
    if (pick) go(pick.key); else execute(v);
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}

// ------------------------------------------------------------ chrome
const TAPE = [["FOREXCOM:SPXUSD", "S&P 500"], ["FOREXCOM:NSXUSD", "Nasdaq 100"], ["FOREXCOM:DJI", "Dow 30"], ["OANDA:US2000USD", "Russell 2000"], ["CAPITALCOM:VIX", "VIX"],
  ["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:WTICOUSD", "WTI"], ["FRED:DGS10", "US 10Y (daily)"], ["CAPITALCOM:DXY", "DXY"], ["FX:EURUSD", "EUR/USD"],
  ["FX:USDJPY", "USD/JPY"], ["FX_IDC:USDINR", "USD/INR"], ["BITSTAMP:BTCUSD", "Bitcoin"], ["BITSTAMP:ETHUSD", "Ether"], ["BSE:SENSEX", "Sensex"]];

function tickClock() {
  const now = new Date();
  const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const d = ny.getDay(), m = ny.getHours() * 60 + ny.getMinutes();
  let st = "closed", txt = "US MARKET CLOSED";
  if (d > 0 && d < 6) {
    if (m >= 570 && m < 960) { st = "open"; txt = "NYSE OPEN"; } else if (m >= 240 && m < 570) { st = "pre"; txt = "PRE-MARKET"; } else if (m >= 960 && m < 1200) { st = "post"; txt = "AFTER-HOURS"; }
  }
  const el = $("#mktStatus");
  el.className = "mkt " + st; el.textContent = txt;
  const fmt = (tz) => now.toLocaleTimeString("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
  $("#nyTime").textContent = `NY ${fmt("America/New_York")} · LDN ${fmt("Europe/London")} · TKY ${fmt("Asia/Tokyo")} · IST ${fmt("Asia/Kolkata")}`;
}

async function init() {
  $("#gnav").innerHTML = GLOBAL_FUNCS.map(([f, l]) => `<a href="#/${f}" data-f="${f}"><b>${f}</b><span>${l}</span></a>`).join("");
  tv("tape", "ticker-tape", { symbols: TAPE.map(([proName, title]) => ({ proName, title })), showSymbolLogo: true, displayMode: "adaptive", largeChartUrl: SELF });
  tickClock(); setInterval(tickClock, 1000);
  setupCommand();
  document.addEventListener("keydown", (e) => {
    const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
    if (!typing && (e.key === "/" || (e.key.length === 1 && /[a-z]/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey))) {
      if (e.key === "/") e.preventDefault();
      $("#cmdInput").focus();
    }
  });
  const dlg = $("#settings");
  $("#settingsBtn").addEventListener("click", () => { $("#setDefault").value = store.get("default", "AAPL"); $("#setFinnhub").value = store.get("finnhub"); dlg.showModal(); });
  $("#setTest").addEventListener("click", async (e) => {
    e.preventDefault();
    const k = $("#setFinnhub").value.trim();
    $("#setTestOut").textContent = k ? "testing…" : "Paste a key first.";
    if (k) $("#setTestOut").textContent = await testFinnhub(k);
  });
  $("#setSave").addEventListener("click", () => {
    store.set("default", ($("#setDefault").value || "AAPL").trim().toUpperCase());
    store.set("finnhub", $("#setFinnhub").value.trim());
    clearCache(); route();
  });
  window.addEventListener("hashchange", route);
  const idxP = loadIndex();
  route();
  const idx = await idxP;
  if (idx) $("#dataUpdated").textContent = `data ${ago(idx.generated)} · ${Object.keys(idx.rows).length} securities`;
}

document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
