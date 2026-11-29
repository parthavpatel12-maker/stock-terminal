// Multi-source quote engine: asks every available source in parallel, shows the freshest,
// and cross-checks it against a second independent source.
//   Finnhub      – real-time U.S. stocks/ETFs (viewer's own free key)
//   CoinGecko    – live crypto (no key)
//   ECB          – official daily FX reference rates via Frankfurter (no key)
//   Open currency API – open-source daily FX + precious metals (jsDelivr CDN, no key)
//   Yahoo hourly – our GitHub Actions data (stocks, indices, metals, energy, FX, crypto, rates)
import { getJSON, store, isNum, f2, fPct, esc, ago, cls } from "./util.js";

const SYN = { XAU: "GOLD", XAUUSD: "GOLD", XAG: "SILVER", XAGUSD: "SILVER", XPTUSD: "PLATINUM", XPDUSD: "PALLADIUM", WTI: "OIL", CRUDE: "OIL",
  BTCUSD: "BTC", BITCOIN: "BTC", ETHUSD: "ETH", ETHEREUM: "ETH", SOLUSD: "SOL", SP500: "SPX", NASDAQ: "NDX", DJI: "DOW" };
const CG = { BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XRP: "ripple", DOGE: "dogecoin", ADA: "cardano", LTC: "litecoin", BNB: "binancecoin", AVAX: "avalanche-2", DOT: "polkadot", LINK: "chainlink" };
const ECB_CCY = ["USD", "EUR", "JPY", "GBP", "CHF", "AUD", "CAD", "CNY", "INR", "HKD", "SGD", "SEK", "NOK", "MXN", "ZAR", "TRY", "KRW", "BRL", "PLN", "DKK", "THB", "NZD"];

export const assetId = (r) => (r && r.kind !== "equity" ? SYN[r.key] || SYN[r.label] || r.key.replace(/^.*:/, "") : null);
const cryptoId = (r) => {
  const k = (assetId(r) || "").replace(/USDT?$/, "");
  return CG[k] ? { id: CG[k], k } : null;
};
const fxPair = (r) => {
  const k = r.kind === "fx" ? r.key.replace(/^.*:/, "") : null;
  return k && /^[A-Z]{6}$/.test(k) && ECB_CCY.includes(k.slice(0, 3)) && ECB_CCY.includes(k.slice(3)) ? [k.slice(0, 3), k.slice(3)] : null;
};

// ------------------------------------------------------------ individual sources
async function fetchJSON(url, ms = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}

async function srcFinnhub(r) {
  const key = store.get("finnhub");
  if (!key || r.kind !== "equity" || !r.yahoo) return null;
  const q = await fetchJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(r.yahoo.replace(/-/g, "."))}&token=${encodeURIComponent(key)}`);
  if (!q || !isNum(q.c) || q.c <= 0) return null;
  return { src: "Finnhub", live: true, note: "real-time", p: q.c, pc: q.pc, ch: q.d, chp: q.dp, h: q.h, l: q.l, o: q.o, t: q.t ? q.t * 1000 : Date.now() };
}

async function srcCoinGecko(r) {
  const c = cryptoId(r);
  if (!c) return null;
  const j = await fetchJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${c.id}&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true`);
  const d = j?.[c.id];
  if (!d || !isNum(d.usd)) return null;
  return { src: "CoinGecko", live: true, note: "live · change is 24h", p: d.usd, chp: d.usd_24h_change, t: (d.last_updated_at || Date.now() / 1000) * 1000 };
}

async function srcECB(r) {
  const pr = fxPair(r);
  if (!pr) return null;
  const j = await fetchJSON(`https://api.frankfurter.dev/v1/latest?base=${pr[0]}&symbols=${pr[1]}`);
  const v = j?.rates?.[pr[1]];
  if (!isNum(v)) return null;
  // ECB publishes around 16:00 CET on the given date
  return { src: "ECB", live: false, note: "official daily reference rate", p: v, t: new Date(j.date + "T15:00:00Z").getTime() };
}

// Open-source daily currency API (jsDelivr CDN): any FX pair plus gold/silver/platinum/palladium per ounce
const METAL = { GOLD: "xau", SILVER: "xag", PLATINUM: "xpt", PALLADIUM: "xpd" };
let fawaz = null;
async function fawazUSD() {
  if (!fawaz) fawaz = fetchJSON("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json", 8000);
  return fawaz;
}
async function srcOpenFX(r) {
  const id = assetId(r);
  const k = r.kind === "fx" ? r.key.replace(/^.*:/, "") : null;
  if (!METAL[id] && !(k && /^[A-Z]{6}$/.test(k))) return null;
  const j = await fawazUSD();
  const u = j?.usd;
  if (!u) return null;
  let p = null;
  if (METAL[id] && isNum(u[METAL[id]]) && u[METAL[id]] > 0) p = 1 / u[METAL[id]];
  else if (k) {
    const a = k.slice(0, 3).toLowerCase(), b = k.slice(3).toLowerCase();
    const ua = a === "usd" ? 1 : u[a], ub = b === "usd" ? 1 : u[b];
    if (isNum(ua) && isNum(ub) && ua > 0) p = ub / ua;
  }
  if (!isNum(p)) return null;
  return { src: "Open currency API", live: false, note: "daily, open source", p, t: new Date(j.date + "T00:00:00Z").getTime() };
}

const closeTime = (d) => new Date(d + "T21:00:00Z").getTime(); // 4pm New York ≈ 21:00 UTC
async function srcHourly(r, rec) {
  if (r.kind === "equity") {
    rec = rec || (r.yahoo ? await getJSON(`t/${r.yahoo}.json`) : null);
    const q = rec?.quote;
    if (!q || !isNum(q.p)) return null;
    const gen = rec.gen_fast ? new Date(rec.gen_fast).getTime() : closeTime(q.asof);
    return { src: "Yahoo", live: false, note: "hourly snapshot", p: q.p, pc: q.pc, ch: q.ch, chp: q.chp, h: q.h, l: q.l, o: q.o, t: Math.min(gen, closeTime(q.asof)) };
  }
  const id = assetId(r);
  const a = id ? await getJSON(`a/${id}.json`) : null;
  if (!a || !isNum(a.p)) return null;
  const gen = new Date(a.generated).getTime();
  // 24-hour markets: the last daily bar is the price at fetch time; exchange-traded indices close once a day
  const t = ["FX", "Crypto"].includes(a.group) ? gen : Math.min(gen, closeTime(a.asof));
  return { src: "Yahoo", live: false, note: `hourly · ${esc(a.label)}`, p: a.p, pc: a.pc, ch: a.ch, chp: a.chp, t };
}

// ------------------------------------------------------------ combine
export async function getQuote(r, rec) {
  const all = (await Promise.all([srcFinnhub(r), srcCoinGecko(r), srcECB(r), srcOpenFX(r), srcHourly(r, rec)])).filter(Boolean);
  if (!all.length) return null;
  // prefer real-time sources, then the most recent timestamp
  all.sort((a, b) => (b.live - a.live) || (b.t - a.t));
  // if the freshest source has no daily change of its own, prefer a similarly fresh one that does,
  // so price and change always describe the same instrument
  if (!isNum(all[0].chp) && !all[0].live) {
    const j = all.findIndex((x) => isNum(x.chp) && all[0].t - x.t < 864e5);
    if (j > 0) all.unshift(all.splice(j, 1)[0]);
  }
  const best = { ...all[0] };
  // fill missing change from a source that has the previous close
  if (!isNum(best.chp)) {
    // borrow the % move from another source (never its previous close: spot and futures, or two venues,
    // can sit at slightly different levels, which would distort the change)
    const ref = all.find((x) => isNum(x.chp));
    if (ref) { best.chp = ref.chp; best.ch = best.p - best.p / (1 + ref.chp / 100); best.pc = best.p - best.ch; best.note += ` · day change from ${ref.src}`; }
  }
  const check = all.slice(1).map((x) => ({ src: x.src, p: x.p, t: x.t, diff: (x.p / best.p - 1) * 100 }));
  return { ...best, sources: all.map((x) => x.src), check };
}

// ------------------------------------------------------------ live price block
let timer = null;
export const stopLive = () => { if (timer) { clearInterval(timer); timer = null; } };

export function startLive(el, r, rec) {
  stopLive();
  let last = null;
  const decimals = (p) => (p >= 1000 ? 2 : p >= 1 ? (r.kind === "fx" ? 4 : 2) : 6);
  const render = async () => {
    const q = await getQuote(r, rec);
    if (!document.body.contains(el)) return stopLive();
    if (!q) { el.innerHTML = `<div class="small dim">No quote source answered. The live TradingView widget is on the left.</div>`; return; }
    const d = decimals(q.p);
    const dir = last !== null && q.p !== last ? (q.p > last ? "tick-up" : "tick-down") : "";
    last = q.p;
    const age = Date.now() - q.t;
    const fresh = q.live && age < 20 * 60e3;
    const badge = fresh ? `<span class="lv on">● LIVE</span>` : `<span class="lv">◷ ${age < 864e5 * 4 ? "AS OF " + new Date(q.t).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "STALE"}</span>`;
    el.innerHTML = `<div class="lp-row"><span class="lp-p ${dir}">${q.p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}</span>
        <span class="lp-c ${cls(q.chp)}">${isNum(q.ch) ? (q.ch > 0 ? "+" : "") + q.ch.toFixed(d) : ""} ${isNum(q.chp) ? `(${fPct(q.chp)})` : ""}</span>${badge}</div>
      <div class="lp-src">source <b>${esc(q.src)}</b> · ${esc(q.note)}${q.check.length ? ` · cross-check: ${q.check.map((c) => `${esc(c.src)} ${c.p.toLocaleString("en-US", { maximumFractionDigits: d })} <span class="${Math.abs(c.diff) > 1 ? "down" : "dim"}">(${c.diff > 0 ? "+" : ""}${c.diff.toFixed(2)}%)</span>`).join(", ")}` : ""}</div>
      ${r.kind === "equity" && !store.get("finnhub") ? `<div class="lp-src">Want real-time? <a href="#" data-open-settings>Add a free Finnhub key</a>.</div>` : ""}`;
    el.querySelector("[data-open-settings]")?.addEventListener("click", (e) => { e.preventDefault(); document.getElementById("settingsBtn").click(); });
  };
  render();
  const liveCapable = (r.kind === "equity" && store.get("finnhub")) || cryptoId(r);
  timer = setInterval(render, liveCapable ? 10_000 : 300_000);
  return stopLive;
}

// ------------------------------------------------------------ batch (portfolio / lists)
export async function liveQuotes(symbols, max = 30) {
  const key = store.get("finnhub");
  const out = {};
  if (!key) return out;
  for (const s of symbols.slice(0, max)) {
    const q = await srcFinnhub({ kind: "equity", yahoo: s });
    if (q) out[s] = q;
    await new Promise((res) => setTimeout(res, 120));
  }
  return out;
}

export async function testFinnhub(key) {
  const q = await fetchJSON(`https://finnhub.io/api/v1/quote?symbol=AAPL&token=${encodeURIComponent(key)}`);
  return q && isNum(q.c) && q.c > 0 ? `Key works: AAPL ${f2(q.c)} (${new Date(q.t * 1000).toLocaleString()})` : "That key didn't work. Check that it's copied exactly from finnhub.io/dashboard.";
}

// ECB reference rates for a base currency (FX page table)
export async function ecbTable(base = "USD") {
  return fetchJSON(`https://api.frankfurter.dev/v1/latest?base=${base}`);
}
export async function cryptoMarkets(n = 12) {
  return fetchJSON(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=${n}&page=1&sparkline=true&price_change_percentage=24h,7d`, 8000);
}
export { ago };
