/* PT Terminal — free, static, open-source market terminal.
 * Live data: TradingView embeddable widgets (no key).
 * Deep data: JSON files built hourly by GitHub Actions (see scripts/fetch_data.py).
 * Optional: user's own free Finnhub key (stored in localStorage only).
 */
(() => {
  "use strict";

  const TV = "https://s3.tradingview.com/external-embedding/embed-widget-";
  const SELF = location.origin + location.pathname;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const store = {
    get(k, d = "") { try { return localStorage.getItem("pt." + k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("pt." + k, v); } catch { /* private mode */ } },
  };

  // ------------------------------------------------------------ symbols
  const ALIASES = {
    GOLD: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"],
    XAU: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"],
    XAUUSD: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"],
    SILVER: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"],
    XAG: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"],
    XAGUSD: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"],
    PLATINUM: ["OANDA:XPTUSD", "metal", "Platinum spot"],
    XPTUSD: ["OANDA:XPTUSD", "metal", "Platinum spot"],
    PALLADIUM: ["OANDA:XPDUSD", "metal", "Palladium spot"],
    XPDUSD: ["OANDA:XPDUSD", "metal", "Palladium spot"],
    COPPER: ["OANDA:XCUUSD", "metal", "Copper"],
    OIL: ["OANDA:WTICOUSD", "commodity", "WTI crude oil"],
    WTI: ["OANDA:WTICOUSD", "commodity", "WTI crude oil"],
    BRENT: ["OANDA:BCOUSD", "commodity", "Brent crude oil"],
    NATGAS: ["OANDA:NATGASUSD", "commodity", "Natural gas"],
    BTC: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin"],
    BTCUSD: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin"],
    BITCOIN: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin"],
    ETH: ["BITSTAMP:ETHUSD", "crypto", "Ethereum"],
    ETHUSD: ["BITSTAMP:ETHUSD", "crypto", "Ethereum"],
    SOL: ["COINBASE:SOLUSD", "crypto", "Solana"],
    SOLUSD: ["COINBASE:SOLUSD", "crypto", "Solana"],
    XRP: ["BITSTAMP:XRPUSD", "crypto", "XRP"],
    DOGE: ["BINANCE:DOGEUSDT", "crypto", "Dogecoin"],
    SPX: ["FOREXCOM:SPXUSD", "index", "S&P 500", "SPY"],
    SP500: ["FOREXCOM:SPXUSD", "index", "S&P 500", "SPY"],
    NDX: ["FOREXCOM:NSXUSD", "index", "Nasdaq 100", "QQQ"],
    NASDAQ: ["FOREXCOM:NSXUSD", "index", "Nasdaq 100", "QQQ"],
    DOW: ["FOREXCOM:DJI", "index", "Dow Jones", "DIA"],
    DJI: ["FOREXCOM:DJI", "index", "Dow Jones", "DIA"],
    VIX: ["CAPITALCOM:VIX", "index", "Volatility index"],
    DXY: ["CAPITALCOM:DXY", "index", "U.S. Dollar index"],
    NIFTY: ["NSE:NIFTY", "index", "Nifty 50"],
    SENSEX: ["BSE:SENSEX", "index", "BSE Sensex"],
    US10Y: ["TVC:US10Y", "rate", "U.S. 10-year yield"],
    US02Y: ["TVC:US02Y", "rate", "U.S. 2-year yield"],
    US30Y: ["TVC:US30Y", "rate", "U.S. 30-year yield"],
  };
  const CCY = ["USD", "EUR", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD", "CNY", "CNH", "INR", "HKD", "SGD", "SEK", "NOK", "MXN", "ZAR", "TRY", "KRW", "BRL", "PLN", "DKK", "THB", "AED", "SAR"];
  const FX_MAJOR = ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD"];
  const CRYPTO = ["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE", "LTC", "BNB", "AVAX", "DOT", "LINK", "MATIC"];

  function resolve(raw) {
    let s = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!s) return null;
    if (s.includes(":")) {
      const [ex, tk] = s.split(":");
      const al = Object.entries(ALIASES).find(([, a]) => a[0] === s);
      if (al) return { input: al[0], tv: s, yahoo: null, kind: al[1][1], label: al[1][2], etf: al[1][3] };
      if (/^[A-Z]{6}$/.test(tk) && CCY.includes(tk.slice(0, 3)) && CCY.includes(tk.slice(3))) return { input: s, tv: s, yahoo: null, kind: "fx", label: `${tk.slice(0, 3)}/${tk.slice(3)}` };
      if (/^(BITSTAMP|COINBASE|BINANCE|KRAKEN|BYBIT|OKX|CRYPTO)$/.test(ex)) return { input: s, tv: s, yahoo: null, kind: "crypto", label: tk };
      if (/^(TVC|CAPITALCOM|INDEX|FOREXCOM|OANDA|CME|CME_MINI|COMEX|NYMEX|CBOT|ICEUS|EUREX|SP|DJ|FX|FX_IDC)$/.test(ex)) return { input: s, tv: s, yahoo: null, kind: "other", label: tk };
      return { input: s, tv: s, yahoo: tk.replace(/\./g, "-"), kind: "equity", label: tk };
    }
    if (ALIASES[s]) {
      const [tv, kind, label, etf] = ALIASES[s];
      return { input: s, tv, yahoo: null, kind, label, etf };
    }
    const sl = s.replace("/", "");
    if (/^[A-Z]{6}$/.test(sl) && CCY.includes(sl.slice(0, 3)) && CCY.includes(sl.slice(3))) {
      const ex = FX_MAJOR.includes(sl.slice(0, 3)) && FX_MAJOR.includes(sl.slice(3)) ? "FX" : "FX_IDC";
      return { input: sl, tv: `${ex}:${sl}`, yahoo: null, kind: "fx", label: `${sl.slice(0, 3)}/${sl.slice(3)}` };
    }
    const cm = sl.match(/^([A-Z]{2,5})(USD|USDT)$/);
    if (cm && CRYPTO.includes(cm[1])) {
      return { input: sl, tv: `${cm[2] === "USDT" ? "BINANCE" : "COINBASE"}:${sl}`, yahoo: null, kind: "crypto", label: sl };
    }
    // Equity / ETF. Yahoo uses BRK-B, TradingView uses BRK.B
    const yahoo = s.replace(/\./g, "-");
    return { input: yahoo, tv: yahoo.replace(/-/g, "."), yahoo, kind: "equity", label: yahoo };
  }

  // -------------------------------------------------------- formatting
  const isNum = (v) => typeof v === "number" && isFinite(v);
  const f2 = (v, d = 2) => (isNum(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
  const fInt = (v) => (isNum(v) ? Math.round(v).toLocaleString("en-US") : "—");
  const fPct = (v, d = 2, sign = true) => (isNum(v) ? `${sign && v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
  const fBig = (v, cur = "$") => {
    if (!isNum(v)) return "—";
    const a = Math.abs(v), sg = v < 0 ? "-" : "";
    if (a >= 1e12) return `${sg}${cur}${(a / 1e12).toFixed(2)}T`;
    if (a >= 1e9) return `${sg}${cur}${(a / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${sg}${cur}${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `${sg}${cur}${(a / 1e3).toFixed(1)}K`;
    return `${sg}${cur}${a.toFixed(2)}`;
  };
  const ratio = (v) => (isNum(v) ? `${v.toFixed(2)}×` : "—");
  const frac = (v) => (isNum(v) ? fPct(v * 100, 2, false) : "—");
  const divYield = (v) => (isNum(v) ? fPct(v < 0.2 ? v * 100 : v, 2, false) : "—"); // yfinance returns % in newer versions
  const cls = (v) => (isNum(v) ? (v > 0 ? "up" : v < 0 ? "down" : "") : "");
  const ago = (iso) => {
    if (!iso) return "";
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!isFinite(s)) return "";
    if (s < 90) return "just now";
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  // ----------------------------------------------------------- TradingView
  function tv(target, widget, cfg) {
    const el = typeof target === "string" ? document.getElementById(target) : target;
    if (!el) return;
    el.innerHTML = "";
    const wrap = document.createElement("div");
    wrap.className = "tradingview-widget-container";
    const inner = document.createElement("div");
    inner.className = "tradingview-widget-container__widget";
    inner.style.height = "100%";
    wrap.appendChild(inner);
    const sc = document.createElement("script");
    sc.type = "text/javascript";
    sc.async = true;
    sc.src = TV + widget + ".js";
    sc.innerHTML = JSON.stringify(Object.assign({ locale: "en", colorTheme: "dark", isTransparent: true }, cfg));
    wrap.appendChild(sc);
    el.appendChild(wrap);
  }

  const TAPE = [
    ["FOREXCOM:SPXUSD", "S&P 500"], ["FOREXCOM:NSXUSD", "Nasdaq 100"], ["FOREXCOM:DJI", "Dow 30"],
    ["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:WTICOUSD", "WTI Oil"],
    ["FX:EURUSD", "EUR/USD"], ["FX:GBPUSD", "GBP/USD"], ["FX:USDJPY", "USD/JPY"], ["FX_IDC:USDINR", "USD/INR"],
    ["BITSTAMP:BTCUSD", "Bitcoin"], ["BITSTAMP:ETHUSD", "Ether"], ["TVC:US10Y", "US 10Y"],
    ["NASDAQ:AAPL", "AAPL"], ["NASDAQ:NVDA", "NVDA"], ["NASDAQ:MSFT", "MSFT"], ["NASDAQ:TSLA", "TSLA"],
  ];

  function renderTape() {
    tv("tape", "ticker-tape", {
      symbols: TAPE.map(([proName, title]) => ({ proName, title })),
      showSymbolLogo: true, displayMode: "adaptive", largeChartUrl: SELF,
    });
  }

  // ----------------------------------------------------------- data
  const cache = new Map();
  async function getJSON(url) {
    if (cache.has(url)) return cache.get(url);
    const p = fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    cache.set(url, p);
    const v = await p;
    if (v === null) cache.delete(url);
    return v;
  }
  const dataUrl = (rel) => `data/${rel}`;
  let INDEX = null;

  async function finnhub(path, params) {
    const key = store.get("finnhub");
    if (!key) return null;
    const qs = new URLSearchParams({ ...params, token: key });
    try {
      const r = await fetch(`https://finnhub.io/api/v1/${path}?${qs}`);
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  // ------------------------------------------------------------ views
  const VIEWS = ["equity", "watch", "markets", "fx", "rates", "heatmap", "screener", "calendar"];
  const rendered = new Set();
  let current = { view: "equity", sym: null };

  function showView(view) {
    if (!VIEWS.includes(view)) view = "equity";
    current.view = view;
    VIEWS.forEach((v) => $(`#view-${v}`).classList.toggle("hidden", v !== view));
    $$("#fkeys button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    if (!rendered.has(view) && STATIC[view]) { STATIC[view](); rendered.add(view); }
    window.scrollTo({ top: 0 });
  }

  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    const qp = new URLSearchParams(location.search).get("tvwidgetsymbol");
    if (qp) {
      history.replaceState(null, "", location.pathname + "#/" + qp.toUpperCase());
      return route();
    }
    const low = h.toLowerCase();
    if (VIEWS.includes(low) && low !== "equity") return showView(low);
    const sym = h || store.get("default", "AAPL") || "AAPL";
    showView("equity");
    loadSymbol(sym);
  }

  function go(input) {
    const t = String(input || "").trim();
    if (!t) return;
    const low = t.toLowerCase();
    const cmds = { watch: "watch", watchlist: "watch", markets: "markets", fx: "fx", forex: "fx", metals: "fx", rates: "rates", yields: "rates", heatmap: "heatmap", screener: "screener", calendar: "calendar" };
    if (cmds[low]) { location.hash = "#/" + cmds[low]; return; }
    const r = resolve(t);
    if (!r) return;
    const target = "#/" + r.input;
    if (location.hash === target) route(); else location.hash = target;
  }

  // ------------------------------------------------------ equity view
  let loadSeq = 0;
  async function loadSymbol(raw) {
    const r = resolve(raw);
    if (!r) return;
    const seq = ++loadSeq;
    current.sym = r;
    document.title = `${r.label} · PT Terminal`;
    $("#cmdInput").value = "";
    $("#cmdInput").placeholder = `${r.label} — type another ticker …`;
    const eq = r.kind === "equity";
    $$("#view-equity .eq-only").forEach((p) => p.classList.toggle("hidden", !eq));

    tv("w-syminfo", "symbol-info", { symbol: r.tv, width: "100%" });
    tv("w-chart", "advanced-chart", {
      autosize: true, symbol: r.tv, interval: "D", timezone: "America/New_York", theme: "dark", style: "1",
      backgroundColor: "rgba(10,10,11,1)", gridColor: "rgba(255,255,255,0.04)", allow_symbol_change: false,
      withdateranges: true, hide_side_toolbar: false, details: false, hotlist: false, calendar: false,
      studies: ["STD;MA%Ribbon", "STD;RSI"], support_host: "https://www.tradingview.com",
    });
    tv("w-tech", "technical-analysis", { interval: "1D", width: "100%", height: "100%", symbol: r.tv, showIntervalTabs: true, displayMode: "multiple" });

    const note = $("#assetNote");
    if (r.etf) {
      note.innerHTML = `${esc(r.label)} — live price, chart and gauge above. For options, signals and analyst-style data on this asset, open its ETF: <a href="#/${r.etf}">${r.etf}</a>.`;
      note.classList.remove("hidden");
    } else if (!eq) {
      note.innerHTML = `${esc(r.label)} — live quote, chart and technical gauge. Fundamentals, options and analyst panels apply to stocks and ETFs.`;
      note.classList.remove("hidden");
    } else note.classList.add("hidden");

    if (eq) {
      tv("w-fund", "financials", { displayMode: "regular", width: "100%", height: "100%", symbol: r.tv, largeChartUrl: SELF });
      tv("w-profile", "symbol-profile", { width: "100%", height: "100%", symbol: r.tv });
    }

    ["verdict", "stats", "analyst", "income", "options", "news"].forEach((id) => ($(`#${id}`).innerHTML = '<div class="loading">loading</div>'));
    ["verdictMeta", "statsMeta", "analystMeta", "incomeMeta", "optMeta", "newsMeta"].forEach((id) => ($(`#${id}`).textContent = ""));

    if (!eq) {
      renderNoVerdict(r);
      renderNewsWidget(r);
      return;
    }
    const [rec, opt] = await Promise.all([getJSON(dataUrl(`tickers/${r.yahoo}.json`)), getJSON(dataUrl(`options/${r.yahoo}.json`))]);
    if (seq !== loadSeq) return;

    if (rec) {
      const stamp = `${rec.stale ? "⚠ stale · " : ""}updated ${ago(rec.generated)}`;
      renderVerdict(rec); $("#verdictMeta").textContent = stamp;
      renderStats(rec); $("#statsMeta").textContent = rec.quote?.exchange || "";
      renderAnalyst(rec.analyst, rec.quote?.price); $("#analystMeta").textContent = rec.analyst?.num_analysts ? `${rec.analyst.num_analysts} analysts` : "";
      renderIncome(rec.income); $("#incomeMeta").textContent = rec.income?.columns?.length ? `${rec.income.columns.length} fiscal years · Yahoo Finance` : "";
      renderNews(rec.news, r);
    } else {
      renderNoVerdict(r);
      await renderFallback(r, seq);
    }
    if (seq !== loadSeq) return;
    if (opt) renderOptions(opt);
    else $("#options").innerHTML = notInWatch(r, "Full options chains");
  }

  function notInWatch(r, what) {
    return `<div class="empty">${what} are published for the <a href="#/watch">${INDEX?.watchlist?.length || "50"} watchlist tickers</a>, refreshed hourly. <b>${esc(r.label)}</b> isn't on it yet. To add it, put it in <a href="https://github.com/parthavpatel12-maker/stock-terminal/edit/main/watchlist.txt" target="_blank" rel="noopener">watchlist.txt</a> and commit.</div>`;
  }

  function sparkSVG(points, color) {
    if (!points || points.length < 2) return "";
    const ys = points.map((p) => p[1]);
    const min = Math.min(...ys), max = Math.max(...ys), w = 300, h = 48;
    const d = ys.map((y, i) => `${i ? "L" : "M"}${((i / (ys.length - 1)) * w).toFixed(1)},${(h - 3 - ((y - min) / (max - min || 1)) * (h - 6)).toFixed(1)}`).join("");
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function renderVerdict(rec) {
    const s = rec.signals;
    if (!s || !s.items?.length) { $("#verdict").innerHTML = '<div class="empty">Not enough history to compute signals.</div>'; return; }
    const kind = s.verdict.includes("BULL") ? "bull" : s.verdict.includes("BEAR") ? "bear" : "neutral";
    const neu = s.count - s.bulls - s.bears;
    const color = kind === "bull" ? "#22d37a" : kind === "bear" ? "#ff5454" : "#c9b458";
    const ic = { bull: '<span class="ic up">▲</span>', bear: '<span class="ic down">▼</span>', neutral: '<span class="ic neu">●</span>' };
    $("#verdict").innerHTML = `
      <div class="verdict-top">
        <div class="verdict-word ${kind}">${esc(s.verdict)}</div>
        <div class="score"><b>${s.score > 0 ? "+" : ""}${s.score}</b>net score</div>
      </div>
      <div class="meter" title="${s.bulls} bullish · ${neu} neutral · ${s.bears} bearish">
        <span style="width:${(s.bulls / s.count) * 100}%;background:var(--up)"></span>
        <span style="width:${(neu / s.count) * 100}%;background:var(--neutral);opacity:.6"></span>
        <span style="width:${(s.bears / s.count) * 100}%;background:var(--down)"></span>
      </div>
      <div class="small" style="margin-bottom:4px">${s.bulls} bullish · ${neu} neutral · ${s.bears} bearish · 6-month price</div>
      ${sparkSVG(rec.spark, color)}
      <ul class="sig-list">${s.items.map((i) => `
        <li>${ic[i.signal]}<span class="nm">${esc(i.name)}</span><span class="vl ${i.signal === "bull" ? "up" : i.signal === "bear" ? "down" : "neu"}">${esc(i.value)}</span>
        <span class="dt">${esc(i.detail)}</span></li>`).join("")}</ul>
      <div class="small" style="margin-top:8px">Mechanical rule count, not advice. Scores of +2 or more read as bullish and −2 or less as bearish.</div>`;
  }

  function renderNoVerdict(r) {
    $("#verdict").innerHTML = `<div class="empty">The <b>live technical gauge</b> below rates ${esc(r.label)} right now from ~26 moving averages and oscillators.</div>
      ${r.kind === "equity" ? notInWatch(r, "Full signal breakdowns (50/200-day MA, RSI, MACD, analyst upside, valuation)") : ""}`;
  }

  function renderStats(rec) {
    const q = rec.quote || {}, v = rec.valuation || {}, t = rec.technicals || {};
    const cur = q.currency === "USD" || !q.currency ? "$" : q.currency + " ";
    const p = q.price;
    const vsMA = (ma) => (isNum(p) && isNum(ma) ? ` <small class="${cls(p - ma)}">${fPct((p / ma - 1) * 100, 1)}</small>` : "");
    const rows = [
      ["Price", `${f2(p)} <small class="${cls(q.change_pct)}">${fPct(q.change_pct)}</small>`],
      ["Market cap", fBig(q.market_cap, cur)],
      ["Volume", fBig(q.volume, "")],
      ["Avg volume", fBig(q.avg_volume, "")],
      ["Day range", isNum(q.day_low) ? `${f2(q.day_low)} – ${f2(q.day_high)}` : "—"],
      ["52W range", isNum(t.low52) ? `${f2(t.low52)} – ${f2(t.high52)}` : "—"],
      "VALUATION",
      ["P/E (TTM)", ratio(v.trailing_pe)],
      ["Forward P/E", ratio(v.forward_pe)],
      ["PEG", ratio(v.peg)],
      ["EV/EBITDA", ratio(v.ev_ebitda)],
      ["EV/Revenue", ratio(v.ev_revenue)],
      ["Price/Book", ratio(v.price_to_book)],
      ["Price/Sales", ratio(v.price_to_sales)],
      ["Enterprise value", fBig(v.ev, cur)],
      ["EPS (TTM)", f2(v.eps_ttm)],
      ["EPS (forward)", f2(v.eps_forward)],
      "QUALITY & RISK",
      ["Profit margin", frac(v.profit_margin)],
      ["Operating margin", frac(v.operating_margin)],
      ["ROE", frac(v.roe)],
      ["Revenue growth", frac(v.revenue_growth)],
      ["Dividend yield", divYield(v.dividend_yield)],
      ["Beta", f2(v.beta)],
      "TREND",
      ["50-day MA", f2(t.sma50) + vsMA(t.sma50)],
      ["200-day MA", f2(t.sma200) + vsMA(t.sma200)],
      ["RSI (14)", f2(t.rsi14, 1)],
      ["1-year return", `<span class="${cls(t.ret_1y)}">${fPct(t.ret_1y, 1)}</span>`],
    ];
    if (isNum(v.expense_ratio)) rows.push(["Expense ratio", fPct(v.expense_ratio, 2, false)]);
    if (isNum(v.total_assets)) rows.push(["Fund assets", fBig(v.total_assets, cur)]);
    $("#stats").innerHTML = `<div class="kv">${rows.map((r) => (typeof r === "string" ? `<div class="section-lbl">${r}</div>` : `<div><span>${r[0]}</span><span>${r[1]}</span></div>`)).join("")}</div>`;
  }

  const REC_COLORS = { strongBuy: "#12a85d", buy: "#22d37a", hold: "#c9b458", sell: "#ff8a3d", strongSell: "#ff5454" };
  const REC_LBL = { strongBuy: "Strong Buy", buy: "Buy", hold: "Hold", sell: "Sell", strongSell: "Strong Sell" };

  function trendHTML(trend) {
    if (!trend?.length) return "";
    const cur = trend[0];
    const keys = Object.keys(REC_LBL);
    const tot = keys.reduce((a, k) => a + (cur[k] || 0), 0) || 1;
    const bars = keys.map((k) => `<div class="recbar"><span>${REC_LBL[k]}</span><div class="bar"><span style="width:${((cur[k] || 0) / tot) * 100}%;background:${REC_COLORS[k]}"></span></div><span class="n">${cur[k] || 0}</span></div>`).join("");
    const hist = trend.slice(0, 4).reverse();
    const maxTot = Math.max(...hist.map((t) => keys.reduce((a, k) => a + (t[k] || 0), 0))) || 1;
    const lbl = (p) => (/^-?\d+m$/.test(p || "") ? (p === "0m" ? "now" : p.replace("-", "−")) : String(p || "").slice(0, 7));
    const cols = hist.map((t) => {
      const total = keys.reduce((a, k) => a + (t[k] || 0), 0);
      return `<div class="col" style="height:${(total / maxTot) * 100}%">${keys.map((k) => `<span style="flex:${t[k] || 0};background:${REC_COLORS[k]}"></span>`).join("")}</div>`;
    }).join("");
    return `<div class="recbars">${bars}</div>
      <div class="small">Rating mix, last ${hist.length} months</div>
      <div class="trend">${cols}</div><div class="trend lbl" style="height:auto">${hist.map((t) => `<span>${lbl(t.period)}</span>`).join("")}</div>`;
  }

  function renderAnalyst(a, price) {
    if (!a || (!a.recommendation_mean && !a.trend?.length && !a.targets?.mean)) {
      $("#analyst").innerHTML = '<div class="empty">No analyst coverage for this symbol (ETFs and funds usually have none).</div>';
      return;
    }
    const m = a.recommendation_mean;
    const key = (a.recommendation_key || "").replace(/_/g, " ");
    const kc = m ? (m <= 2 ? "up" : m >= 3 ? "down" : "neu") : "";
    let html = `<div class="rating"><span class="big ${kc}">${esc(key || "—")}</span><span class="dim">${m ? `mean ${m.toFixed(2)}` : ""}</span></div>`;
    if (m) html += `<div class="scale"><i style="left:${((m - 1) / 4) * 100}%"></i></div><div class="scale-lbl"><span>Strong Buy</span><span>Hold</span><span>Sell</span></div>`;
    html += trendHTML(a.trend);
    const t = a.targets || {};
    if (isNum(t.low) && isNum(t.high) && t.high > t.low) {
      const cur = isNum(price) ? price : t.current;
      const lo = Math.min(t.low, cur ?? t.low), hi = Math.max(t.high, cur ?? t.high);
      const pos = (v) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
      html += `<div class="target"><div class="small">12-month price targets · upside to mean <b class="${cls(a.upside_pct)}">${fPct(a.upside_pct, 1)}</b></div>
        <div class="rail"><div class="rng" style="left:${pos(t.low)};width:calc(${pos(t.high)} - ${pos(t.low)})"></div>
          ${isNum(cur) ? `<div class="mk cur" style="left:${pos(cur)}"><em>now ${f2(cur)}</em></div>` : ""}
          ${isNum(t.mean) ? `<div class="mk mean" style="left:${pos(t.mean)}"><em>mean ${f2(t.mean)}</em></div>` : ""}
        </div>
        <div class="ends"><span>low ${f2(t.low)}</span><span>median ${f2(t.median)}</span><span>high ${f2(t.high)}</span></div></div>`;
    }
    $("#analyst").innerHTML = html;
  }

  function renderIncome(inc) {
    if (!inc?.columns?.length || !inc.rows?.length) { $("#income").innerHTML = '<div class="empty">No income statement (ETFs and funds don’t file one). The Fundamentals panel may have more.</div>'; return; }
    const yrs = inc.columns.map((c) => `FY ${c.slice(0, 4)}`);
    const fmt = (key, v) => (key.includes("EPS") ? f2(v) : key.includes("Shares") ? fBig(v, "") : fBig(v));
    const byKey = Object.fromEntries(inc.rows.map((r) => [r.key, r.values]));
    const growth = (vals) => vals.map((v, i) => (isNum(v) && isNum(vals[i + 1]) && vals[i + 1] !== 0 ? ((v / vals[i + 1] - 1) * 100) : null));
    let body = "";
    for (const r of inc.rows) {
      const hl = ["Total Revenue", "Gross Profit", "Operating Income", "Net Income", "Diluted EPS"].includes(r.key);
      body += `<tr class="${hl ? "hl" : ""}"><td>${esc(r.label)}</td>${r.values.map((v) => `<td class="${isNum(v) && v < 0 ? "down" : ""}">${fmt(r.key, v)}</td>`).join("")}</tr>`;
      if (r.key === "Total Revenue") body += `<tr class="sub"><td>&nbsp;&nbsp;YoY growth</td>${growth(r.values).map((g) => `<td class="${cls(g)}">${isNum(g) ? fPct(g, 1) : ""}</td>`).join("")}</tr>`;
      if (r.key === "Gross Profit" && byKey["Total Revenue"]) body += `<tr class="sub"><td>&nbsp;&nbsp;Gross margin</td>${r.values.map((v, i) => `<td>${isNum(v) && byKey["Total Revenue"][i] ? fPct((v / byKey["Total Revenue"][i]) * 100, 1, false) : ""}</td>`).join("")}</tr>`;
      if (r.key === "Operating Income" && byKey["Total Revenue"]) body += `<tr class="sub"><td>&nbsp;&nbsp;Operating margin</td>${r.values.map((v, i) => `<td>${isNum(v) && byKey["Total Revenue"][i] ? fPct((v / byKey["Total Revenue"][i]) * 100, 1, false) : ""}</td>`).join("")}</tr>`;
      if (r.key === "Net Income") {
        if (byKey["Total Revenue"]) body += `<tr class="sub"><td>&nbsp;&nbsp;Net margin</td>${r.values.map((v, i) => `<td>${isNum(v) && byKey["Total Revenue"][i] ? fPct((v / byKey["Total Revenue"][i]) * 100, 1, false) : ""}</td>`).join("")}</tr>`;
        body += `<tr class="sub"><td>&nbsp;&nbsp;YoY growth</td>${growth(r.values).map((g) => `<td class="${cls(g)}">${isNum(g) ? fPct(g, 1) : ""}</td>`).join("")}</tr>`;
      }
    }
    $("#income").innerHTML = `<table class="t"><thead><tr><th>USD</th>${yrs.map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function renderNews(items, r) {
    if (!items?.length) return renderNewsWidget(r);
    $("#newsMeta").textContent = `${items.length} latest headlines`;
    $("#news").innerHTML = `<ol>${items.map((n) => `<li><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><span class="src">${esc(n.source || "")}${n.published ? " · " + ago(n.published) : ""}</span></li>`).join("")}</ol>`;
  }

  function renderNewsWidget(r) {
    $("#newsMeta").textContent = "live · TradingView";
    $("#news").innerHTML = '<div class="tvbox" id="w-news"></div>';
    tv("w-news", "timeline", { feedMode: "symbol", symbol: r.tv, displayMode: "regular", width: "100%", height: "100%" });
  }

  async function renderFallback(r, seq) {
    const key = store.get("finnhub");
    if (!key) {
      $("#stats").innerHTML = `<div class="empty">Live valuation ratios for ${esc(r.label)} are in the <b>Fundamentals</b> panel.</div>${notInWatch(r, "Detailed stats")}<div class="small" style="margin-top:8px">Tip: add a free Finnhub key in ⚙ settings to get stats and analyst ratings for any ticker.</div>`;
      $("#analyst").innerHTML = notInWatch(r, "Analyst consensus and price targets");
      $("#income").innerHTML = `<div class="empty">The annual income statement for ${esc(r.label)} is in the <b>Fundamentals</b> panel (switch to “Income statement”).</div>`;
      renderNewsWidget(r);
      return;
    }
    const today = new Date(), from = new Date(today - 30 * 864e5);
    const ymd = (d) => d.toISOString().slice(0, 10);
    const [rec, met, news] = await Promise.all([
      finnhub("stock/recommendation", { symbol: r.yahoo }),
      finnhub("stock/metric", { symbol: r.yahoo, metric: "all" }),
      finnhub("company-news", { symbol: r.yahoo, from: ymd(from), to: ymd(today) }),
    ]);
    if (seq !== loadSeq) return;
    if (Array.isArray(rec) && rec.length) {
      $("#analystMeta").textContent = "Finnhub";
      $("#analyst").innerHTML = `<div class="small" style="margin-bottom:8px">Recommendation trend (price targets need a paid plan)</div>${trendHTML(rec.map((x) => ({ ...x, period: x.period })))}`;
    } else $("#analyst").innerHTML = notInWatch(r, "Analyst consensus and price targets");
    const m = met?.metric;
    if (m) {
      $("#statsMeta").textContent = "Finnhub";
      const rows = [
        ["Market cap", fBig(m.marketCapitalization * 1e6)], ["P/E (TTM)", ratio(m.peTTM ?? m.peBasicExclExtraTTM)],
        ["Forward P/E", ratio(m.forwardPE)], ["EV/EBITDA", ratio(m.evEbitdaTTM ?? m["enterpriseValue/ebitdaTTM"])],
        ["Price/Book", ratio(m.pbQuarterly ?? m.pbAnnual)], ["Price/Sales", ratio(m.psTTM)],
        ["EPS (TTM)", f2(m.epsTTM ?? m.epsBasicExclExtraItemsTTM)], ["Dividend yield", fPct(m.dividendYieldIndicatedAnnual, 2, false)],
        ["Beta", f2(m.beta)], ["Net margin", fPct(m.netProfitMarginTTM, 2, false)], ["ROE", fPct(m.roeTTM, 2, false)],
        ["Revenue growth", fPct(m.revenueGrowthTTMYoy, 2)], ["52W high", f2(m["52WeekHigh"])], ["52W low", f2(m["52WeekLow"])],
        ["13-week return", fPct(m["13WeekPriceReturnDaily"], 1)], ["52-week return", fPct(m["52WeekPriceReturnDaily"], 1)],
      ];
      $("#stats").innerHTML = `<div class="kv">${rows.map((x) => `<div><span>${x[0]}</span><span>${x[1]}</span></div>`).join("")}</div>`;
    } else $("#stats").innerHTML = notInWatch(r, "Detailed stats");
    $("#income").innerHTML = `<div class="empty">The annual income statement for ${esc(r.label)} is in the <b>Fundamentals</b> panel (switch to “Income statement”).</div>`;
    if (Array.isArray(news) && news.length) {
      renderNews(news.slice(0, 50).map((n) => ({ title: n.headline, link: n.url, source: n.source, published: new Date(n.datetime * 1000).toISOString() })), r);
      $("#newsMeta").textContent += " · Finnhub";
    } else renderNewsWidget(r);
  }

  // ----------------------------------------------------------- options
  function renderOptions(o) {
    const exps = Object.keys(o.chains || {});
    if (!exps.length) { $("#options").innerHTML = '<div class="empty">No listed options.</div>'; return; }
    $("#optMeta").textContent = `${o.stale ? "⚠ stale · " : ""}${exps.length} of ${o.expirations.length} expirations · updated ${ago(o.generated)}`;
    $("#options").innerHTML = `
      <div class="opt-bar">
        <label>Expiry <select id="optExp">${exps.map((e) => `<option value="${e}">${new Date(e + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} (${Math.max(0, Math.round((new Date(e + "T16:00:00") - Date.now()) / 864e5))}d)</option>`).join("")}</select></label>
        <label>Strikes <select id="optRange"><option value="all">All</option><option value="10">±10 near money</option><option value="20">±20 near money</option></select></label>
        <label>Show <select id="optSide"><option value="both">Calls &amp; Puts</option><option value="c">Calls</option><option value="p">Puts</option></select></label>
        <div class="opt-stats" id="optStats"></div>
      </div>
      <div class="opt-wrap" id="optTable"></div>`;
    const draw = () => drawChain(o, $("#optExp").value, $("#optRange").value, $("#optSide").value);
    ["optExp", "optRange", "optSide"].forEach((id) => $("#" + id).addEventListener("change", draw));
    draw();
  }

  function drawChain(o, exp, range, side) {
    const ch = o.chains[exp];
    const S = o.underlying;
    // rows: [strike, last, bid, ask, change, volume, oi, iv, itm]
    const map = new Map();
    for (const c of ch.calls) map.set(c[0], { k: c[0], c });
    for (const p of ch.puts) (map.get(p[0]) || map.set(p[0], { k: p[0] }).get(p[0])).p = p;
    let rows = [...map.values()].sort((a, b) => a.k - b.k);
    const nearest = (rs) => { let j = 0; if (isNum(S)) rs.forEach((r, i) => { if (Math.abs(r.k - S) < Math.abs(rs[j].k - S)) j = i; }); return j; };
    const atmIdx = nearest(rows);
    const atmK = isNum(S) ? rows[atmIdx]?.k : null;
    if (range !== "all") {
      const n = +range;
      rows = rows.slice(Math.max(0, atmIdx - n), atmIdx + n + 1);
    }

    // summary stats over the full expiry
    const sum = (arr, i) => arr.reduce((a, r) => a + (isNum(r[i]) ? r[i] : 0), 0);
    const cv = sum(ch.calls, 5), pv = sum(ch.puts, 5), coi = sum(ch.calls, 6), poi = sum(ch.puts, 6);
    const strikes = [...new Set([...ch.calls, ...ch.puts].map((r) => r[0]))];
    let maxPain = null, best = Infinity;
    for (const K of strikes) {
      const pay = ch.calls.reduce((a, r) => a + (r[6] || 0) * Math.max(0, K - r[0]), 0) + ch.puts.reduce((a, r) => a + (r[6] || 0) * Math.max(0, r[0] - K), 0);
      if (pay < best) { best = pay; maxPain = K; }
    }
    const atmRow = map.get(atmK);
    const atmIV = atmRow ? [atmRow.c?.[7], atmRow.p?.[7]].filter(isNum) : [];
    $("#optStats").innerHTML = `<span>Spot <b>${f2(S)}</b></span><span>ATM IV <b>${atmIV.length ? fPct((atmIV.reduce((a, b) => a + b, 0) / atmIV.length) * 100, 1, false) : "—"}</b></span>
      <span>P/C vol <b>${cv ? (pv / cv).toFixed(2) : "—"}</b></span><span>P/C OI <b>${coi ? (poi / coi).toFixed(2) : "—"}</b></span><span>Max pain <b>${f2(maxPain)}</b></span>`;

    const cells = (r, itm) => {
      if (!r) return "<td></td>".repeat(7);
      const c = itm ? "itm" : "";
      return `<td class="${c}">${f2(r[1])}</td><td class="${c} ${cls(r[4])}">${isNum(r[4]) && r[4] !== 0 ? (r[4] > 0 ? "+" : "") + r[4].toFixed(2) : "—"}</td><td class="${c}">${f2(r[2])}</td><td class="${c}">${f2(r[3])}</td><td class="${c}">${fInt(r[5])}</td><td class="${c}">${fInt(r[6])}</td><td class="${c}">${isNum(r[7]) ? (r[7] * 100).toFixed(1) + "%" : "—"}</td>`;
    };
    const hdr = "<th>Last</th><th>Chg</th><th>Bid</th><th>Ask</th><th>Vol</th><th>OI</th><th>IV</th>";
    const showC = side !== "p", showP = side !== "c";
    const head = `<thead><tr>${showC ? '<th class="side c" colspan="7">CALLS</th>' : ""}<th class="k"></th>${showP ? '<th class="side p" colspan="7">PUTS</th>' : ""}</tr>
      <tr>${showC ? hdr : ""}<th class="k">STRIKE</th>${showP ? hdr : ""}</tr></thead>`;
    const body = rows.map((r) => `<tr class="${r.k === atmK ? "atm" : ""}">${showC ? cells(r.c, r.c ? r.c[8] : isNum(S) && r.k < S) : ""}<td class="k">${f2(r.k)}</td>${showP ? cells(r.p, r.p ? r.p[8] : isNum(S) && r.k > S) : ""}</tr>`).join("");
    const wrap = $("#optTable");
    wrap.innerHTML = `<table class="t opt">${head}<tbody>${body}</tbody></table>`;
    const atmEl = wrap.querySelector("tr.atm");
    if (atmEl) wrap.scrollTop = Math.max(0, atmEl.offsetTop - wrap.clientHeight / 2);
  }

  // ----------------------------------------------------------- watchlist
  let watchSort = { key: "market_cap", dir: -1 };
  function renderWatch() {
    const el = $("#watch");
    if (!INDEX?.tickers) { el.innerHTML = '<div class="empty">Watchlist data is being built. The first update takes a few minutes after deploy.</div>'; return; }
    const q = ($("#watchFilter").value || "").toUpperCase();
    let rows = Object.entries(INDEX.tickers).map(([sym, t]) => ({ sym, ...t }))
      .filter((r) => !q || r.sym.includes(q) || (r.name || "").toUpperCase().includes(q));
    const k = watchSort.key;
    rows.sort((a, b) => {
      const x = a[k], y = b[k];
      if (typeof x === "string" || typeof y === "string") return String(x || "").localeCompare(String(y || "")) * watchSort.dir;
      return ((isNum(x) ? x : -Infinity) - (isNum(y) ? y : -Infinity)) * watchSort.dir;
    });
    const cols = [["sym", "Symbol"], ["name", "Name"], ["price", "Price"], ["change_pct", "Chg %"], ["market_cap", "Mkt cap"], ["pe", "P/E"], ["rating", "Analysts"], ["upside", "Upside"], ["score", "Signal"]];
    el.innerHTML = `<table class="t sortable watch"><thead><tr>${cols.map(([key, l]) => `<th data-k="${key}">${l}${watchSort.key === key ? (watchSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead><tbody>
      ${rows.map((r) => {
        const v = r.verdict || "";
        const pk = v.includes("BULL") ? "bull" : v.includes("BEAR") ? "bear" : "neutral";
        return `<tr data-s="${esc(r.sym)}"><td><a href="#/${esc(r.sym)}">${esc(r.sym)}</a>${r.stale ? ' <span class="stale" title="stale">⚠</span>' : ""}</td><td style="text-align:left" class="dim">${esc((r.name || "").slice(0, 34))}</td>
          <td>${f2(r.price)}</td><td class="${cls(r.change_pct)}">${fPct(r.change_pct)}</td><td>${fBig(r.market_cap)}</td><td>${ratio(r.pe)}</td>
          <td>${esc((r.rating || "—").replace(/_/g, " "))}</td><td class="${cls(r.upside)}">${fPct(r.upside, 1)}</td>
          <td>${v ? `<span class="pill ${pk}">${esc(v)} ${r.score > 0 ? "+" : ""}${r.score ?? ""}</span>` : "—"}</td></tr>`;
      }).join("")}</tbody></table>
      <div class="small" style="margin-top:8px">Updated ${ago(INDEX.generated)}. Click a column to sort and a row to open it. Change % is as of the last hourly update; live prices are in the equity view.</div>`;
    $$("th[data-k]", el).forEach((th) => th.addEventListener("click", () => {
      const key = th.dataset.k;
      watchSort = { key, dir: watchSort.key === key ? -watchSort.dir : (key === "sym" || key === "name" ? 1 : -1) };
      renderWatch();
    }));
    $$("tbody tr", el).forEach((tr) => tr.addEventListener("click", () => go(tr.dataset.s)));
  }

  // ------------------------------------------------------------- rates
  async function renderRates() {
    const y = await getJSON(dataUrl("yields.json"));
    const rateCards = $("#rateCards");
    const rc = ["TVC:US02Y", "TVC:US10Y", "TVC:US30Y", "CAPITALCOM:DXY"];
    rateCards.innerHTML = rc.map((_, i) => `<div class="panel"><div class="tvbox metal-card" id="rc${i}"></div></div>`).join("");
    rc.forEach((s, i) => tv(`rc${i}`, "mini-symbol-overview", { symbol: s, width: "100%", height: "100%", dateRange: "12M", autosize: true, largeChartUrl: SELF }));
    if (!y) { $("#ycTable").innerHTML = '<div class="empty">Yield data is being built. Check back in a few minutes.</div>'; return; }
    $("#ycMeta").textContent = `${y.stale ? "⚠ stale · " : ""}as of ${y.latest.date} · ${y.source.split("—")[0].trim()}`;
    const labels = y.latest.points.map((p) => p.label.replace(" Month", " Mo").replace(" Mo", "M").replace(" Yr", "Y"));
    const align = (row) => (row ? y.latest.points.map((p) => row.points.find((q) => Math.abs(q.years - p.years) < 1e-3)?.yield ?? null) : []);
    const now = y.latest.points.map((p) => p.yield), m1 = align(y.month_ago), y1 = align(y.year_ago), w1 = align(y.week_ago);

    const bp = (a, b) => (isNum(a) && isNum(b) ? Math.round((a - b) * 100) : null);
    $("#ycTable").innerHTML = `<table class="t yc"><thead><tr><th>Tenor</th><th>Yield</th><th>1W</th><th>1M</th><th>1Y</th></tr></thead><tbody>
      ${labels.map((l, i) => { const d = [bp(now[i], w1[i]), bp(now[i], m1[i]), bp(now[i], y1[i])]; return `<tr><td>${l}</td><td>${f2(now[i])}%</td>${d.map((x) => `<td class="${cls(x)}">${x === null ? "—" : (x > 0 ? "+" : "") + x}</td>`).join("")}</tr>`; }).join("")}</tbody></table>`;

    const get = (yrs) => y.latest.points.find((p) => Math.abs(p.years - yrs) < 1e-3)?.yield;
    const s102 = isNum(get(10)) && isNum(get(2)) ? get(10) - get(2) : null;
    const s103m = isNum(get(10)) && isNum(get(0.25)) ? get(10) - get(0.25) : null;
    $("#ycRead").innerHTML = `
      <p><b class="${cls(s102)}">10Y − 2Y: ${s102 === null ? "—" : (s102 * 100).toFixed(0) + " bp"}</b><br><b class="${cls(s103m)}">10Y − 3M: ${s103m === null ? "—" : (s103m * 100).toFixed(0) + " bp"}</b></p>
      <p>A <b>normal</b> curve slopes up: lenders want more yield to tie money up longer. An <b>inverted</b> curve (short rates above long rates) has come before most U.S. recessions, though the lag varies widely.</p>
      <p>Currently the curve is <b>${s102 === null ? "—" : s102 < 0 ? "inverted between 2Y and 10Y" : s102 < 0.25 ? "nearly flat between 2Y and 10Y" : "upward-sloping between 2Y and 10Y"}</b>${s103m !== null ? ` and ${s103m < 0 ? "inverted" : "positive"} between 3M and 10Y` : ""}.</p>`;

    const wait = () => new Promise((res) => { const t = () => (window.Chart ? res() : setTimeout(t, 100)); t(); });
    await wait();
    Chart.defaults.color = "#8b8b94";
    Chart.defaults.font.family = "IBM Plex Mono, monospace";
    Chart.defaults.font.size = 11;
    const grid = { color: "rgba(255,255,255,0.05)" };
    new Chart($("#ycChart"), {
      type: "line",
      data: { labels, datasets: [
        { label: `Now (${y.latest.date})`, data: now, borderColor: "#ff9f1a", backgroundColor: "#ff9f1a", borderWidth: 2.5, pointRadius: 3, tension: 0.25 },
        y.month_ago && { label: `1 month ago (${y.month_ago.date})`, data: m1, borderColor: "#4cc9f0", backgroundColor: "#4cc9f0", borderWidth: 1.5, pointRadius: 2, tension: 0.25, borderDash: [4, 3] },
        y.year_ago && { label: `1 year ago (${y.year_ago.date})`, data: y1, borderColor: "#6b6b75", backgroundColor: "#6b6b75", borderWidth: 1.5, pointRadius: 2, tension: 0.25 },
      ].filter(Boolean) },
      options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { boxWidth: 12, boxHeight: 2 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${f2(c.parsed.y)}%` } } },
        scales: { x: { grid, title: { display: true, text: "Maturity" } }, y: { grid, title: { display: true, text: "Yield (%)" }, ticks: { callback: (v) => v.toFixed(2) + "%" } } } },
    });
    const sp = y.spreads || [];
    new Chart($("#spreadChart"), {
      type: "line",
      data: { labels: sp.map((r) => r[0]), datasets: [
        { label: "10Y − 2Y", data: sp.map((r) => r[1]), borderColor: "#ff9f1a", borderWidth: 1.6, pointRadius: 0, tension: 0.1 },
        { label: "10Y − 3M", data: sp.map((r) => r[2]), borderColor: "#4cc9f0", borderWidth: 1.6, pointRadius: 0, tension: 0.1 },
      ] },
      options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { boxWidth: 12, boxHeight: 2 } }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${isNum(c.parsed.y) ? (c.parsed.y * 100).toFixed(0) + " bp" : "—"}` } } },
        scales: { x: { grid, ticks: { maxTicksLimit: 8 } }, y: { grid, title: { display: true, text: "Spread (percentage points)" } } } },
    });
  }

  // ------------------------------------------------------- static views
  const STATIC = {
    watch: () => { renderWatch(); $("#watchFilter").addEventListener("input", renderWatch); },
    markets: () => {
      tv("w-overview", "market-overview", {
        dateRange: "12M", showChart: true, width: "100%", height: "100%", largeChartUrl: SELF, showSymbolLogo: true, showFloatingTooltip: true,
        plotLineColorGrowing: "rgba(34,211,122,1)", plotLineColorFalling: "rgba(255,84,84,1)", gridLineColor: "rgba(255,255,255,0.04)",
        scaleFontColor: "rgba(139,139,148,1)", belowLineFillColorGrowing: "rgba(34,211,122,0.12)", belowLineFillColorFalling: "rgba(255,84,84,0.12)",
        belowLineFillColorGrowingBottom: "rgba(34,211,122,0)", belowLineFillColorFallingBottom: "rgba(255,84,84,0)", symbolActiveColor: "rgba(255,159,26,0.12)",
        tabs: [
          { title: "Indices", symbols: [["FOREXCOM:SPXUSD", "S&P 500"], ["FOREXCOM:NSXUSD", "Nasdaq 100"], ["FOREXCOM:DJI", "Dow 30"], ["INDEX:NKY", "Nikkei 225"], ["INDEX:DEU40", "DAX"], ["FOREXCOM:UKXGBP", "FTSE 100"], ["NSE:NIFTY", "Nifty 50"]].map(([s, d]) => ({ s, d })) },
          { title: "Futures", symbols: [["CME_MINI:ES1!", "S&P 500 E-mini"], ["CME_MINI:NQ1!", "Nasdaq E-mini"], ["COMEX:GC1!", "Gold"], ["COMEX:SI1!", "Silver"], ["NYMEX:CL1!", "WTI Crude"], ["NYMEX:NG1!", "Natural Gas"], ["CBOT:ZC1!", "Corn"]].map(([s, d]) => ({ s, d })) },
          { title: "Bonds", symbols: [["TVC:US02Y", "US 2Y"], ["TVC:US10Y", "US 10Y"], ["TVC:US30Y", "US 30Y"], ["TVC:DE10Y", "Germany 10Y"], ["TVC:JP10Y", "Japan 10Y"], ["TVC:IN10Y", "India 10Y"]].map(([s, d]) => ({ s, d })) },
          { title: "Forex", symbols: [["FX:EURUSD", "EUR/USD"], ["FX:GBPUSD", "GBP/USD"], ["FX:USDJPY", "USD/JPY"], ["FX:USDCHF", "USD/CHF"], ["FX:AUDUSD", "AUD/USD"], ["FX:USDCAD", "USD/CAD"], ["FX_IDC:USDINR", "USD/INR"]].map(([s, d]) => ({ s, d })) },
          { title: "Crypto", symbols: [["BITSTAMP:BTCUSD", "Bitcoin"], ["BITSTAMP:ETHUSD", "Ethereum"], ["COINBASE:SOLUSD", "Solana"], ["BITSTAMP:XRPUSD", "XRP"], ["BINANCE:DOGEUSDT", "Dogecoin"]].map(([s, d]) => ({ s, d })) },
        ],
      });
      tv("w-hot", "hotlists", { dateRange: "12M", exchange: "US", showChart: true, largeChartUrl: SELF, showSymbolLogo: true, showFloatingTooltip: false, width: "100%", height: "100%",
        plotLineColorGrowing: "rgba(34,211,122,1)", plotLineColorFalling: "rgba(255,84,84,1)", gridLineColor: "rgba(255,255,255,0.04)", scaleFontColor: "rgba(139,139,148,1)", symbolActiveColor: "rgba(255,159,26,0.12)" });
      tv("w-marketnews", "timeline", { feedMode: "all_symbols", displayMode: "regular", width: "100%", height: "100%" });
      tv("w-crypto", "market-quotes", { width: "100%", height: "100%", symbolsGroups: [{ name: "Crypto", symbols: [["BITSTAMP:BTCUSD", "Bitcoin"], ["BITSTAMP:ETHUSD", "Ethereum"], ["COINBASE:SOLUSD", "Solana"], ["BITSTAMP:XRPUSD", "XRP"], ["BINANCE:BNBUSDT", "BNB"], ["BINANCE:DOGEUSDT", "Dogecoin"], ["COINBASE:ADAUSD", "Cardano"], ["COINBASE:LINKUSD", "Chainlink"]].map(([name, displayName]) => ({ name, displayName })) }], showSymbolLogo: true });
    },
    fx: () => {
      const cards = [["OANDA:XAUUSD", "GOLD"], ["OANDA:XAGUSD", "SILVER"], ["OANDA:XPTUSD", "PLATINUM"], ["OANDA:XCUUSD", "COPPER"], ["OANDA:WTICOUSD", "OIL"], ["FX:EURUSD", "EURUSD"], ["FX_IDC:USDINR", "USDINR"], ["BITSTAMP:BTCUSD", "BTC"]];
      $("#metalCards").innerHTML = cards.map((c, i) => `<div class="panel"><div class="tvbox metal-card" id="mc${i}"></div></div>`).join("");
      cards.forEach(([s], i) => tv(`mc${i}`, "mini-symbol-overview", { symbol: s, width: "100%", height: "100%", dateRange: "12M", autosize: true, largeChartUrl: SELF }));
      tv("w-fxcross", "forex-cross-rates", { width: "100%", height: "100%", currencies: ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "INR"] });
      tv("w-fxover", "market-quotes", { width: "100%", height: "100%", showSymbolLogo: true, symbolsGroups: [
        { name: "Metals", symbols: [["OANDA:XAUUSD", "Gold"], ["OANDA:XAGUSD", "Silver"], ["OANDA:XPTUSD", "Platinum"], ["OANDA:XPDUSD", "Palladium"], ["OANDA:XCUUSD", "Copper"]].map(([name, displayName]) => ({ name, displayName })) },
        { name: "Forex", symbols: [["FX:EURUSD", "EUR/USD"], ["FX:GBPUSD", "GBP/USD"], ["FX:USDJPY", "USD/JPY"], ["FX:AUDUSD", "AUD/USD"], ["FX:USDCAD", "USD/CAD"], ["FX:USDCHF", "USD/CHF"], ["FX_IDC:USDINR", "USD/INR"]].map(([name, displayName]) => ({ name, displayName })) },
        { name: "Energy", symbols: [["OANDA:WTICOUSD", "WTI"], ["OANDA:BCOUSD", "Brent"], ["OANDA:NATGASUSD", "Nat Gas"]].map(([name, displayName]) => ({ name, displayName })) },
      ] });
      tv("w-fxheat", "forex-heat-map", { width: "100%", height: "100%", currencies: ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD", "CNY", "INR"] });
    },
    rates: () => renderRates(),
    heatmap: () => {
      tv("w-heat", "stock-heatmap", { exchanges: [], dataSource: "SPX500", grouping: "sector", blockSize: "market_cap_basic", blockColor: "change", symbolUrl: SELF, hasTopBar: true, isDataSetEnabled: true, isZoomEnabled: true, hasSymbolTooltip: true, isMonoSize: false, width: "100%", height: "100%" });
      tv("w-cheat", "crypto-coins-heatmap", { dataSource: "Crypto", blockSize: "market_cap_calc", blockColor: "change", symbolUrl: "", hasTopBar: false, isDataSetEnabled: false, isZoomEnabled: true, hasSymbolTooltip: true, isMonoSize: false, width: "100%", height: "100%" });
    },
    screener: () => tv("w-screener", "screener", { width: "100%", height: "100%", defaultColumn: "overview", defaultScreen: "most_capitalized", market: "america", showToolbar: true, largeChartUrl: SELF }),
    calendar: () => tv("w-events", "events", { width: "100%", height: "100%", importanceFilter: "0,1", countryFilter: "us,eu,gb,jp,cn,in,ca,au" }),
  };

  // ------------------------------------------------------------- clock
  function tickClock() {
    const now = new Date();
    const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
    const d = ny.getDay(), m = ny.getHours() * 60 + ny.getMinutes();
    let st = "closed", txt = "MARKET CLOSED";
    if (d > 0 && d < 6) {
      if (m >= 570 && m < 960) { st = "open"; txt = "NYSE OPEN"; }
      else if (m >= 240 && m < 570) { st = "pre"; txt = "PRE-MARKET"; }
      else if (m >= 960 && m < 1200) { st = "post"; txt = "AFTER-HOURS"; }
    }
    const el = $("#mktStatus");
    el.className = "mkt " + st; el.textContent = txt;
    $("#nyTime").textContent = "NEW YORK " + now.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  // -------------------------------------------------------------- init
  async function init() {
    renderTape();
    tickClock(); setInterval(tickClock, 1000);

    $("#cmd").addEventListener("submit", (e) => { e.preventDefault(); go($("#cmdInput").value); });
    $$("#fkeys button").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.view;
      location.hash = v === "equity" ? "#/" + (current.sym?.input || store.get("default", "AAPL")) : "#/" + v;
    }));
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
      if (e.key === "/" && !typing) { e.preventDefault(); $("#cmdInput").focus(); return; }
      if (e.key === "Escape") { $("#cmdInput").blur(); return; }
      if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-8]$/.test(e.key)) $$("#fkeys button")[+e.key - 1].click();
    });

    const dlg = $("#settings");
    $("#settingsBtn").addEventListener("click", () => {
      $("#setDefault").value = store.get("default", "AAPL");
      $("#setFinnhub").value = store.get("finnhub");
      dlg.showModal();
    });
    $("#setSave").addEventListener("click", () => {
      store.set("default", ($("#setDefault").value || "AAPL").trim().toUpperCase());
      store.set("finnhub", $("#setFinnhub").value.trim());
      cache.clear();
      if (current.view === "equity" && current.sym) loadSymbol(current.sym.input);
    });

    window.addEventListener("hashchange", route);
    route();

    INDEX = await getJSON(dataUrl("index.json"));
    if (INDEX) {
      $("#dataUpdated").textContent = `data updated ${ago(INDEX.generated)}`;
      const opts = [...INDEX.watchlist, "GOLD", "SILVER", "PLATINUM", "COPPER", "OIL", "BTC", "ETH", "EURUSD", "GBPUSD", "USDJPY", "USDINR", "SPX", "NDX", "DOW", "VIX", "US10Y"];
      $("#symList").innerHTML = opts.map((s) => `<option value="${s}">${esc(INDEX.tickers[s]?.name || ALIASES[s]?.[2] || "")}</option>`).join("");
      if (current.view === "watch") renderWatch();
    }
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
