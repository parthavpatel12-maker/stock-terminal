// Shared helpers: DOM, formatting, storage, data loading, charts.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const SELF = location.origin + location.pathname;
export const REPO = "https://github.com/parthavpatel12-maker/stock-terminal";

export const store = {
  get(k, d = "") { try { return localStorage.getItem("pt." + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("pt." + k, v); } catch { /* private mode */ } },
  json(k, d) { try { return JSON.parse(localStorage.getItem("pt." + k)) ?? d; } catch { return d; } },
  setJSON(k, v) { try { localStorage.setItem("pt." + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

// ------------------------------------------------------------ formatting
export const isNum = (v) => typeof v === "number" && isFinite(v);
export const f2 = (v, d = 2) => (isNum(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
export const fInt = (v) => (isNum(v) ? Math.round(v).toLocaleString("en-US") : "—");
export const fPct = (v, d = 2, sign = true) => (isNum(v) ? `${sign && v > 0 ? "+" : ""}${v.toFixed(d)}%` : "—");
export const fBig = (v, cur = "$") => {
  if (!isNum(v)) return "—";
  const a = Math.abs(v), sg = v < 0 ? "-" : "";
  if (a >= 1e12) return `${sg}${cur}${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sg}${cur}${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sg}${cur}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sg}${cur}${(a / 1e3).toFixed(1)}K`;
  return `${sg}${cur}${a.toFixed(2)}`;
};
export const ratio = (v) => (isNum(v) ? `${v.toFixed(2)}×` : "—");
export const frac = (v, d = 2) => (isNum(v) ? fPct(v * 100, d, false) : "—");
export const fracS = (v, d = 1) => (isNum(v) ? fPct(v * 100, d, true) : "—");
// yfinance returns dividend yield in percent in newer versions (0.45 = 0.45%), as a fraction in older ones
export const divY = (v) => (isNum(v) ? fPct(v < 0.2 ? v * 100 : v, 2, false) : "—");
// preferred: yield computed in the pipeline as annual dividend / price (always percent)
export const recYield = (rec) => {
  const d = rec?.div || {}, p = rec?.quote?.p;
  if (isNum(d.rate) && d.rate > 0 && isNum(p) && p > 0) return fPct((d.rate / p) * 100, 2, false);
  if (isNum(d.ypct)) return fPct(d.ypct, 2, false);
  return divY(d.yield);
};
export const pctY = (v) => (isNum(v) ? fPct(v, 2, false) : "—");
export const cls = (v) => (isNum(v) ? (v > 0 ? "up" : v < 0 ? "down" : "") : "");
export const sgn = (v, d = 2) => (isNum(v) ? `<span class="${cls(v)}">${v > 0 ? "+" : ""}${v.toFixed(d)}</span>` : "—");
export const pctC = (v, d = 2) => `<span class="${cls(v)}">${fPct(v, d)}</span>`;
export const fDate = (iso, opt = { month: "short", day: "numeric", year: "numeric" }) => {
  if (!iso) return "—";
  const d = new Date(String(iso).length === 10 ? iso + "T12:00:00" : iso);
  return isNaN(d) ? String(iso) : d.toLocaleDateString("en-US", opt);
};
export const ago = (iso) => {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (!isFinite(s)) return "";
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return fDate(iso);
};
export const median = (arr) => {
  const a = arr.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

// ------------------------------------------------------------ data
const cache = new Map();
export async function getJSON(rel) {
  const url = rel.startsWith("http") ? rel : `data/${rel}`;
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  cache.set(url, p);
  const v = await p;
  if (v === null) cache.delete(url);
  return v;
}
export const clearCache = () => cache.clear();

let INDEX = null;
export async function loadIndex() {
  if (INDEX) return INDEX;
  const j = await getJSON("index.json");
  if (!j) return null;
  const c = j.cols;
  const rows = {};
  for (const [s, r] of Object.entries(j.rows)) {
    const o = { s };
    c.forEach((k, i) => (o[k] = r[i]));
    rows[s] = o;
  }
  INDEX = { generated: j.generated, rows };
  return INDEX;
}
export const indexSync = () => INDEX;

export async function finnhub(path, params) {
  const key = store.get("finnhub");
  if (!key) return null;
  try {
    const r = await fetch(`https://finnhub.io/api/v1/${path}?${new URLSearchParams({ ...params, token: key })}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// ------------------------------------------------------------ html bits
export const panel = (title, body, { meta = "", cls: c = "", id = "" } = {}) =>
  `<div class="panel ${c}" ${id ? `id="${id}"` : ""}><div class="ph"><span>${title}</span><span class="meta">${meta}</span></div><div class="pbody">${body}</div></div>`;
export const tvPanel = (title, id, h, { meta = "live · TradingView", cls: c = "" } = {}) =>
  `<div class="panel ${c}"><div class="ph"><span>${title}</span><span class="meta">${meta}</span></div><div id="${id}" class="tvbox" style="height:${h}px"></div></div>`;
export const kv = (rows) => `<div class="kv">${rows.map((r) => (typeof r === "string" ? `<div class="section-lbl">${r}</div>` : `<div><span>${r[0]}</span><span>${r[1]}</span></div>`)).join("")}</div>`;
export const empty = (msg) => `<div class="empty">${msg}</div>`;
export const seg = (name, opts, cur) => `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
export function onSeg(root, name, fn) {
  const el = root.querySelector(`[data-seg="${name}"]`);
  if (!el) return;
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    el.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    fn(b.dataset.v);
  });
}

export function sparkSVG(values, { w = 120, h = 30, color = null, fill = false } = {}) {
  const ys = values.filter(isNum);
  if (ys.length < 2) return "";
  const min = Math.min(...ys), max = Math.max(...ys);
  const col = color || (ys[ys.length - 1] >= ys[0] ? "#22d37a" : "#ff5454");
  const pts = ys.map((y, i) => [((i / (ys.length - 1)) * w).toFixed(1), (h - 2 - ((y - min) / (max - min || 1)) * (h - 4)).toFixed(1)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0]},${p[1]}`).join("");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="height:${h}px">${fill ? `<path d="${d}L${w},${h}L0,${h}Z" fill="${col}" opacity=".12"/>` : ""}<path d="${d}" fill="none" stroke="${col}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

// sortable table: cols = [[key,label,fmt?,align?]], rows = objects
export function sortTable(el, cols, rows, { key, dir = -1, onRow, rowCls } = {}) {
  let sk = key || cols[0][0], sd = dir;
  const txt = new Set(cols.filter(([k], i) => i > 0 && rows.some((r) => typeof r[k] === "string") && !rows.some((r) => typeof r[k] === "number")).map(([k]) => k));
  const draw = () => {
    const rs = [...rows].sort((a, b) => {
      const x = a[sk], y = b[sk];
      if (typeof x === "string" || typeof y === "string") return String(x ?? "").localeCompare(String(y ?? "")) * sd;
      return ((isNum(x) ? x : -Infinity) - (isNum(y) ? y : -Infinity)) * sd;
    });
    el.innerHTML = `<table class="t sortable"><thead><tr>${cols.map(([k, l]) => `<th data-k="${k}" class="${txt.has(k) ? "l" : ""}">${l}${sk === k ? (sd > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rs.map((r) => `<tr data-s="${esc(r.s || "")}" class="${rowCls ? rowCls(r) : ""}">${cols.map(([k, , f]) => `<td class="${txt.has(k) ? "l" : ""}">${f ? f(r[k], r) : esc(r[k] ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    el.querySelectorAll("th[data-k]").forEach((th) => th.addEventListener("click", () => {
      const k = th.dataset.k;
      sd = sk === k ? -sd : (typeof rows[0]?.[k] === "string" ? 1 : -1);
      sk = k;
      draw();
    }));
    if (onRow) el.querySelectorAll("tbody tr").forEach((tr) => tr.addEventListener("click", (e) => { if (!e.target.closest("a")) onRow(tr.dataset.s); }));
  };
  draw();
}

// ------------------------------------------------------------ Chart.js
const charts = new Map();
export async function chart(canvasId, config) {
  await new Promise((res) => { const t = () => (window.Chart ? res() : setTimeout(t, 60)); t(); });
  const C = window.Chart;
  C.defaults.color = "#8b8b94";
  C.defaults.font.family = "IBM Plex Mono, monospace";
  C.defaults.font.size = 11;
  C.defaults.borderColor = "rgba(255,255,255,0.06)";
  const el = document.getElementById(canvasId);
  if (!el) return null;
  charts.get(canvasId)?.destroy();
  const c = new C(el, config);
  charts.set(canvasId, c);
  return c;
}
export const destroyCharts = () => { charts.forEach((c) => c.destroy()); charts.clear(); };
export const GRID = { color: "rgba(255,255,255,0.05)" };
export const COLORS = { amber: "#ff9f1a", up: "#22d37a", down: "#ff5454", cyan: "#4cc9f0", grey: "#6b6b75", neutral: "#c9b458", violet: "#b28dff" };
