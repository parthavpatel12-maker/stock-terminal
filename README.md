# PT Terminal — a free, Bloomberg-style market terminal

**Live site → https://parthavpatel12-maker.github.io/stock-terminal/**

Type a ticker such as `AAPL`, `NVDA`, `GOLD`, `SILVER`, `EURUSD` or `BTC` and press Enter. The site is static and runs on GitHub Pages and GitHub Actions. It needs no server or paid API, and running it costs **$0**.

## What you get

| Panel | What it shows | Source |
|---|---|---|
| Live quote + chart | Streaming price, candles, MA ribbon, RSI | TradingView widgets |
| Live technical gauge | Buy/Sell rating from ~26 moving averages and oscillators (1m to 1M intervals) | TradingView |
| **Signal verdict** | Bullish/Bearish verdict with the exact rule breakdown: price vs 50- and 200-day MA, golden/death cross, RSI, MACD, momentum, 52-week range, analyst consensus, upside to target, forward vs trailing P/E | computed hourly from Yahoo Finance data |
| Key stats & valuation | P/E, forward P/E, PEG, EV/EBITDA, P/B, P/S, margins, ROE, beta, dividend yield, 50/200-day MA | Yahoo Finance (yfinance) |
| Analyst consensus | Buy/Hold/Sell mix, 4-month trend, low/mean/median/high price targets | Yahoo Finance |
| Income statement | Annual revenue → EPS with YoY growth and margins | Yahoo Finance |
| Options chain | Every strike, calls and puts for the nearest 4 expirations, with ITM shading, ATM IV, put/call ratios and max pain | Yahoo Finance |
| News | 50 latest headlines | Google News RSS + Yahoo |
| FX & Metals | Gold, silver, platinum, copper, oil, forex cross rates, forex heat map | TradingView |
| Rates | U.S. Treasury yield curve (now vs 1M vs 1Y), 10Y−2Y and 10Y−3M spreads | U.S. Treasury (FRED fallback) |
| Markets / Heatmap / Screener / Calendar | Global indices, futures, bonds, movers, S&P 500 and crypto heatmaps, screener, economic calendar | TradingView |

## How it works

```
GitHub Actions (hourly on market days, free) ──► scripts/fetch_data.py ──► data/*.json
                                                                              │
Browser ──► index.html + assets/app.js ──► reads data/*.json + embeds TradingView live widgets
```

* Tickers in [`watchlist.txt`](watchlist.txt) get the full package (signals, options, analyst targets, income statement, 50 headlines).
* **Every other ticker** still gets the live quote, chart, technical gauge, fundamentals, profile and news widgets.
* Optional: paste a free [Finnhub](https://finnhub.io/register) key in ⚙ Settings to add analyst ratings, key metrics and recent headlines for tickers that aren't on the watchlist. The key stays in your browser.

## Add a ticker

Edit `watchlist.txt` on GitHub, add one symbol per line in Yahoo format (for example `BRK-B` or `RELIANCE.NS`), and commit. The workflow redeploys automatically.

## Keyboard

`/` focuses the command bar · `1`–`8` switch views · type `watch`, `fx`, `rates` or `heatmap` as commands.

## Disclaimer

For education and research only. This is **not investment advice**. Signal verdicts are mechanical rule counts. Quotes may be delayed under exchange rules. Data comes from third-party free sources and comes with no guarantee.
