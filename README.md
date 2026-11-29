# PT Terminal: a free, Bloomberg-style market terminal

**Live → https://parthavpatel12-maker.github.io/stock-terminal/**

Type a ticker, a **company name** (`apple`, `nvidia`, `berkshire`) or an asset (`GOLD`, `SILVER`, `OIL`, `EURUSD`, `USDINR`, `BTC`, `VIX`) and press Enter.
Bloomberg-style commands work too: `AAPL ANR`, `NVDA US Equity FA <GO>`, `WEI`, `ECO`, `GC`.
Running it costs **$0**: no servers, no paid APIs, just GitHub Pages and Actions.

## Functions

| Security | What it shows |
|---|---|
| **DES** | Overview: live quote and chart, signal verdict with full rule breakdown, key stats and valuation, analyst snapshot, executives, events, 1W–5Y returns, news |
| **GP** | Live chart (5Y weekly by default) plus a 5-year price or % vs S&P 500 chart, risk stats (CAGR, volatility, Sharpe, max drawdown, beta), calendar-year returns, monthly OHLC (HP) |
| **FA** | Income statement, balance sheet and cash flow (**TTM + 4 fiscal years**, or 6 quarters) with margins and growth, revenue/NI/FCF chart, **DCF calculator** with sensitivity table, one-click links to the official 10-K/10-Q on SEC EDGAR. The pipeline can also parse SEC XBRL (up to 6 years), but SEC currently blocks GitHub's servers, so that view only appears if access returns. |
| **ANR** | Consensus, price targets, **each Wall Street firm's latest rating and target** (Goldman, Morgan Stanley, JPMorgan, BofA and others highlighted), 90-day upgrade/downgrade momentum, full history |
| **EE** | Next earnings date, EPS and revenue consensus, surprise history chart, estimate trend and revisions |
| **HDS** | Institutional and fund holders, insider transactions (Form 4), short interest |
| **DVD** | Dividend yield, payout, growth, 5-year payment history, splits |
| **RV** | Peer table (same GICS sub-industry) with percentile ranks on valuation, margins, growth, momentum and Street upside |
| **OMON** | Full options chain, expected move by expiry, volatility smile, put/call ratios, max pain |
| **CN** | 50 latest headlines plus a live news feed |

| Market | |
|---|---|
| **WEI** | World indices, futures, bonds, FX, crypto · S&P 500 breadth (advancers, % above 50/200-day) · sector performance |
| **TOP** | Top news by topic: markets, Fed, economy, earnings, tech/AI, commodities, FX, crypto, M&A |
| **MOST** | Gainers, losers, most active |
| **ECO** | Macro dashboard: CPI, core CPI, unemployment, payrolls (BLS), 2Y/10Y yields and spread (Treasury), VIX, dollar, oil, plus FRED series (core PCE, GDP, claims, credit spreads, Fed balance sheet, M2) whenever FRED is reachable; economic calendar |
| **EARN** | Earnings calendar with consensus EPS and beat record |
| **GC** | Treasury yield curve (now, 1M ago, 1Y ago) and 10Y−2Y / 10Y−3M spreads |
| **FX** | Gold, silver, platinum, copper, oil, forex cross rates, currency heat map, gold/silver ratio |
| **IMAP** | S&P 500, ETF and crypto heatmaps |
| **EQS** | Screener over ~650 securities with presets (value, growth, quality, income, momentum, oversold, Street favorites, reporting soon) |
| **PORT** | Portfolio tracker: P/L, weights, sector allocation, weighted beta, dividend income, upcoming earnings (saved in your browser) |
| **MY** | Your starred list |

**✦ Ask Claude** on any security copies a structured research brief (valuation, margins, returns, analyst actions, SEC revenue history, headlines) and opens Claude so you can ask follow-up questions.

## Strategies (#/STRAT)

Decision support only. Nothing connects to a broker; every alert is paper-traded and you make every decision.

| View | What it shows |
|---|---|
| **Swing opportunities** | Live alerts from two frozen rule sets. **EBSC v1**: an S&P 500 earnings beat confirmed by a positive sector-relative return in the first full session; paper entry at the next open, exit at the 10th session's close, 10 bps a side. **GRC v1**: full-year guidance raises detected in headlines by fixed regular expressions, with the same confirmation and exit. Each card shows the published time, when our system first saw it, entry/exit rules, marked paper P/L and the historical estimate. Probabilities stay hidden unless a model passes the predeclared test. |
| **Business quality & valuation** | For each company: a bear/base/bull FCFF DCF, the enterprise-to-equity bridge, a reverse DCF (the growth today's price implies), WACC × terminal-growth and margin × growth sensitivities, and nine Buffett–Munger style checks. Banks, insurers and REITs are labelled *Specialized valuation required*. Every input names its line item and period, with a link to SEC EDGAR. |
| **Evidence & track record** | The predeclared promotion test, ALL / BEAT / EBSC / sector-ETF comparison under identical timing and costs, block-bootstrap intervals, walk-forward reliability, selectivity, paper portfolio vs SPY, ablation, beta-binomial shrinkage, the experiment registry with Holm-adjusted p-values, lineage, and the calendar & cycle experiments (turn of month, Sell in May, Monday, pre-holiday, January, December, spectral cycles, variance ratios). |

Rules are versioned in `config/strategies/*.json`. Research runs weekly (and on any change to the rules or research code) in `.github/workflows/research.yml`, and every result is committed to the append-only [`ledger` branch](../../tree/ledger), together with every live alert state change. Reproduce locally:

```bash
pip install yfinance pandas numpy scipy scikit-learn lxml pytest
python -m pytest tests -q                       # trade math, timing, statistics, value engine, extractor, state machines
cd scripts && python -m research.run            # EBSC event study (add --offline to reuse cached raw data)
python -m research.cycles                       # calendar & cycle experiments
```

See [`docs/strategies-report.md`](docs/strategies-report.md) for results, coverage and known limits.

## How it works

```
GitHub Actions, hourly (free) ─► scripts/run.py
   FAST   : daily bars for all ~650 tickers → price, change, technicals, signals
   OPTIONS: most-active chains refresh hourly while the market is open
   DEEP   : rolling, time-budgeted refresh of the stalest tickers (each ≤ ~20h old):
            5Y history, Yahoo statements (+SEC XBRL when reachable), analyst actions by firm, estimates,
            holders, insiders, dividends, ETF holdings, news, options
   MARKET : Treasury curve, macro (BLS/Treasury/Yahoo; FRED when reachable), Google News topics, breadth/sectors, earnings calendar
   data/ persists between runs (actions/cache) → deployed with the site to GitHub Pages

Browser ─► index.html + assets/js/* (ES modules) ─► data/*.json + TradingView live widgets
```

Coverage: S&P 500 + Nasdaq-100 + ~60 ETFs + [`watchlist.txt`](watchlist.txt). Any other ticker still gets live TradingView panels. Name search covers about 13,000 U.S.-listed stocks and ETFs.

## Multiple sources, automatic fallback

Every price shows **where it came from and how old it is**, and is cross-checked against a second independent source:

| Asset | Sources, freshest first |
|---|---|
| U.S. stocks & ETFs | Finnhub real-time (your free key, LIVE mode) → Yahoo hourly → TradingView widget (15-min delayed) |
| Crypto | CoinGecko live → Yahoo hourly → TradingView |
| Forex | Yahoo hourly → ECB official reference rate → open-source currency API → TradingView |
| Gold, silver, platinum, palladium | Yahoo futures (hourly) → open-source currency API (spot) → TradingView (OANDA spot) |
| Indices, energy, rates | Yahoo hourly → TradingView (OANDA / FRED symbols allowed on embedded sites) |

When TradingView refuses a symbol on embedded sites (all `TVC:` symbols, CME/COMEX/NYMEX futures, NSE indices), the terminal uses allowed equivalents (FRED yields, OANDA index and commodity CFDs) or our own backup chart.

**Refresh:** each GitHub Actions run schedules the next one (about every 10 minutes during U.S. market hours, 40 minutes otherwise), with cron as a backup.

## Data sources

TradingView widgets (U.S. stocks 15-minute delayed; FX/crypto/metals live) · Finnhub (real-time, your own free key) · CoinGecko · ECB reference rates (Frankfurter) · open-source currency API (fawazahmed0, jsDelivr) · Yahoo Finance via [yfinance](https://github.com/ranaroussi/yfinance) · U.S. Treasury · BLS · FRED (when reachable) · Nasdaq Trader symbol directory · Google News RSS · SEC EDGAR (filing links) · optional Finnhub (your own free key, kept in your browser).

## Disclaimer

For education and research only. This is **not investment advice**. Verdicts are mechanical rule counts and DCF values are rough models. Free data can be delayed or wrong, so verify before you trade.
