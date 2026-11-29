// TradingView widget embedding + symbol resolution.
import { SELF } from "./util.js";

const TV = "https://s3.tradingview.com/external-embedding/embed-widget-";

export function tv(target, widget, cfg) {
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

export const tvChart = (id, symbol, opts = {}) => tv(id, "advanced-chart", Object.assign({
  autosize: true, symbol, interval: "D", timezone: "America/New_York", theme: "dark", style: "1",
  backgroundColor: "rgba(10,10,11,1)", gridColor: "rgba(255,255,255,0.04)", allow_symbol_change: false,
  withdateranges: true, hide_side_toolbar: false, details: false, hotlist: false, calendar: false,
  studies: ["STD;SMA", "STD;RSI"], support_host: "https://www.tradingview.com",
}, opts));

export const tvMini = (id, symbol, range = "12M") => tv(id, "mini-symbol-overview", { symbol, width: "100%", height: "100%", dateRange: range, autosize: true, largeChartUrl: SELF });

// name -> [tradingview symbol, kind, label, related ETF]
export const ALIASES = {
  GOLD: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"], XAU: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"],
  XAUUSD: ["OANDA:XAUUSD", "metal", "Gold spot (USD/oz)", "GLD"], SILVER: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"],
  XAG: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"], XAGUSD: ["OANDA:XAGUSD", "metal", "Silver spot (USD/oz)", "SLV"],
  PLATINUM: ["OANDA:XPTUSD", "metal", "Platinum spot", "PPLT"], XPTUSD: ["OANDA:XPTUSD", "metal", "Platinum spot", "PPLT"],
  PALLADIUM: ["OANDA:XPDUSD", "metal", "Palladium spot"], XPDUSD: ["OANDA:XPDUSD", "metal", "Palladium spot"],
  COPPER: ["OANDA:XCUUSD", "metal", "Copper", "CPER"], OIL: ["OANDA:WTICOUSD", "commodity", "WTI crude oil", "USO"],
  WTI: ["OANDA:WTICOUSD", "commodity", "WTI crude oil", "USO"], CRUDE: ["OANDA:WTICOUSD", "commodity", "WTI crude oil", "USO"],
  BRENT: ["OANDA:BCOUSD", "commodity", "Brent crude oil"], NATGAS: ["OANDA:NATGASUSD", "commodity", "Natural gas", "UNG"],
  BTC: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin", "IBIT"], BTCUSD: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin", "IBIT"],
  BITCOIN: ["BITSTAMP:BTCUSD", "crypto", "Bitcoin", "IBIT"], ETH: ["BITSTAMP:ETHUSD", "crypto", "Ethereum", "ETHA"],
  ETHUSD: ["BITSTAMP:ETHUSD", "crypto", "Ethereum", "ETHA"], ETHEREUM: ["BITSTAMP:ETHUSD", "crypto", "Ethereum", "ETHA"],
  SOL: ["COINBASE:SOLUSD", "crypto", "Solana"], XRP: ["BITSTAMP:XRPUSD", "crypto", "XRP"], DOGE: ["BINANCE:DOGEUSDT", "crypto", "Dogecoin"],
  SPX: ["FOREXCOM:SPXUSD", "index", "S&P 500 index", "SPY"], SP500: ["FOREXCOM:SPXUSD", "index", "S&P 500 index", "SPY"],
  NDX: ["FOREXCOM:NSXUSD", "index", "Nasdaq-100 index", "QQQ"], NASDAQ: ["FOREXCOM:NSXUSD", "index", "Nasdaq-100 index", "QQQ"],
  DOW: ["FOREXCOM:DJI", "index", "Dow Jones Industrial Average", "DIA"], DJI: ["FOREXCOM:DJI", "index", "Dow Jones Industrial Average", "DIA"],
  RUT: ["OANDA:US2000USD", "index", "Russell 2000", "IWM"], VIX: ["CAPITALCOM:VIX", "index", "CBOE Volatility index", "VXX"],
  DXY: ["CAPITALCOM:DXY", "index", "U.S. dollar index"], NIFTY: ["", "index", "Nifty 50", "INDA"],
  SENSEX: ["BSE:SENSEX", "index", "BSE Sensex", "INDA"], NIKKEI: ["OANDA:JP225USD", "index", "Nikkei 225", "EWJ"],
  DAX: ["XETR:DAX", "index", "DAX 40"], FTSE: ["FOREXCOM:UKXGBP", "index", "FTSE 100"],
  US10Y: ["FRED:DGS10", "rate", "U.S. 10-year yield", "IEF"], US02Y: ["FRED:DGS2", "rate", "U.S. 2-year yield", "SHY"],
  US30Y: ["FRED:DGS30", "rate", "U.S. 30-year yield", "TLT"],
  US13W: ["FRED:DGS3MO", "rate", "U.S. 3-month T-bill yield", "SGOV"], US5Y: ["FRED:DGS5", "rate", "U.S. 5-year yield"],
  CCMP: ["", "index", "Nasdaq Composite", "QQQ"], CAC40: ["EURONEXT:PX1", "index", "CAC 40"], SX5E: ["OANDA:EU50EUR", "index", "Euro Stoxx 50"],
  AS51: ["OANDA:AU200AUD", "index", "S&P/ASX 200"], SPTSX: ["TSX:TSX", "index", "S&P/TSX Composite"], IBOV: ["BMFBOVESPA:IBOV", "index", "Bovespa", "EWZ"],
  SHCOMP: ["SSE:000001", "index", "Shanghai Composite", "FXI"], HSI: ["OANDA:HK33HKD", "index", "Hang Seng", "FXI"], NIKKEI225: ["OANDA:JP225USD", "index", "Nikkei 225", "EWJ"],
  PALLADIUMUSD: ["OANDA:XPDUSD", "metal", "Palladium spot"], USDCNY: ["FX_IDC:USDCNY", "fx", "USD/CNY"],
};
const CCY = ["USD", "EUR", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD", "CNY", "CNH", "INR", "HKD", "SGD", "SEK", "NOK", "MXN", "ZAR", "TRY", "KRW", "BRL", "PLN", "DKK", "THB", "AED", "SAR"];
const FX_MAJOR = ["EUR", "USD", "JPY", "GBP", "CHF", "AUD", "CAD", "NZD"];
const CRYPTO = ["BTC", "ETH", "SOL", "XRP", "ADA", "DOGE", "LTC", "BNB", "AVAX", "DOT", "LINK"];

// returns {key, tv, yahoo, kind, label, etf}
export function resolve(raw) {
  let s = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return null;
  if (s.includes(":")) {
    const [ex, tk] = s.split(":");
    const al = Object.entries(ALIASES).find(([, a]) => a[0] === s);
    if (al) return { key: al[0], tv: s, yahoo: null, kind: al[1][1], label: al[1][2], etf: al[1][3] };
    if (/^[A-Z]{6}$/.test(tk) && CCY.includes(tk.slice(0, 3)) && CCY.includes(tk.slice(3))) return { key: s, tv: s, yahoo: null, kind: "fx", label: `${tk.slice(0, 3)}/${tk.slice(3)}` };
    if (/^(BITSTAMP|COINBASE|BINANCE|KRAKEN|BYBIT|OKX|CRYPTO)$/.test(ex)) return { key: s, tv: s, yahoo: null, kind: "crypto", label: tk };
    if (/^(FRED|TVC|CAPITALCOM|INDEX|FOREXCOM|OANDA|CME|CME_MINI|COMEX|NYMEX|CBOT|ICEUS|EUREX|SP|DJ|FX|FX_IDC)$/.test(ex)) return { key: s, tv: s, yahoo: null, kind: "other", label: tk };
    if (/^(NASDAQ|NYSE|AMEX|NYSEARCA|ARCA|BATS|CBOE|OTC)$/.test(ex)) return { key: tk.replace(/\./g, "-"), tv: s, yahoo: tk.replace(/\./g, "-"), kind: "equity", label: tk.replace(/\./g, "-") };
    return { key: s, tv: s, yahoo: null, kind: "intl", label: s };
  }
  if (ALIASES[s]) {
    const [tvs, kind, label, etf] = ALIASES[s];
    return { key: s, tv: tvs, yahoo: null, kind, label, etf };
  }
  const sl = s.replace("/", "");
  if (/^[A-Z]{6}$/.test(sl) && CCY.includes(sl.slice(0, 3)) && CCY.includes(sl.slice(3))) {
    const ex = FX_MAJOR.includes(sl.slice(0, 3)) && FX_MAJOR.includes(sl.slice(3)) ? "FX" : "FX_IDC";
    return { key: sl, tv: `${ex}:${sl}`, yahoo: null, kind: "fx", label: `${sl.slice(0, 3)}/${sl.slice(3)}` };
  }
  const cm = sl.match(/^([A-Z]{2,5})(USD|USDT)$/);
  if (cm && CRYPTO.includes(cm[1])) return { key: sl, tv: `${cm[2] === "USDT" ? "BINANCE" : "COINBASE"}:${sl}`, yahoo: null, kind: "crypto", label: sl };
  const y = s.replace(/\./g, "-");
  return { key: y, tv: y.replace(/-/g, "."), yahoo: y, kind: "equity", label: y };
}
