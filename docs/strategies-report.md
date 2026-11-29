# Strategies: final report (v1, 29 Nov 2026)

Live at [`#/STRAT`](https://parthavpatel12-maker.github.io/stock-terminal/#/STRAT). Results in this report come from research run `20261129T085023Z` (code `c275555`, EBSC config sha `699aa9c36bce9487`), stored on the append-only [`ledger` branch](https://github.com/parthavpatel12-maker/stock-terminal/tree/ledger). The app always shows the latest run. This file is a snapshot.

**Bottom line:** none of the strategies has earned a probability or a "buy" label. EBSC v1 failed its predeclared promotion test. The calendar effects that were real in 1950–1999 faded after 2000. The guidance-raise strategy (GRC) is collecting live evidence. The value engine produces ranges, not predictions.

## The six questions

1. **What works today?**
   - *As software:* the live EBSC and GRC alert ledgers (hourly, append-only), the value engine (549 companies), the event-study and evaluation stack, and the cycle experiments. All of it is covered by 68 unit tests plus synthetic positive and negative controls.
   - *As a strategy:* nothing yet. EBSC v1 is **NOT PROMOTED (research only)**. It failed edge, costs, calibration, portfolio and tails.
2. **Does the model beat the simplest benchmark?**
   - *Walk-forward out of sample (2019–2024, n = 4,728):* no. The logistic model's Brier score was 0.2556 against 0.2482 for the base rate (lower is better). The gradient-boosted challenger scored 0.2498 against 0.2486, also worse.
   - *Untouched test:* the logistic model was marginally better than the base rate (0.2493 vs 0.2502), but miscalibrated. It forecast a 57.4% average win rate against 51.7% realized.
3. **How many genuine out-of-sample observations?**
   - 1,672 EBSC trades in the untouched test (2025-01-01 to 2026-11-27).
   - 0 closed forward live alerts so far. The ledgers started today.
4. **Untouched-test results for EBSC:**
   - Win rate 51.7% (95% block-bootstrap CI 46.4–57.7%).
   - Mean net return +0.21% per 10-session trade after 10 bps a side; −0.09% under stressed costs.
   - Excess vs sector ETF −0.37% (CI −0.79% to +0.03%).
   - Paper portfolio +0.7% vs SPY +27.0%; maximum drawdown −16.7%.
   - About 913 alerts a year.
5. **Did the LLM help?** Not measured, because no strategy uses language-model features. Every number is produced by deterministic code. GRC headline parsing uses fixed regular expressions, not an LLM.
6. **Is a 90–95% win probability achievable?** **UNSUPPORTED.**
   - No calibrated forecast reached 90%. The 90–95% reliability band is empty, and the app shows it empty rather than relabelling the top-ranked signals.
   - The highest forecast was 71%. The 65–70% band realized 68% over 171 trades.

## Strategy 1: EBSC v1 (earnings beat + sector confirmation)

| Untouched test | Trades | Win rate | Mean net | Excess vs sector (95% CI) | Stressed-cost mean |
|---|---:|---:|---:|---:|---:|
| All earnings releases | 3,871 | 52.0% | +0.40% | −0.22% (−0.66 to +0.14) | +0.10% |
| Beats | 3,111 | 52.3% | +0.42% | −0.23% (−0.60 to +0.09) | +0.12% |
| **EBSC (beat + confirmation)** | **1,672** | **51.7%** | **+0.21%** | **−0.37% (−0.79 to +0.03)** | **−0.09%** |
| Sector ETF, same windows | 1,672 | 52.8% | +0.37% | — | +0.07% |

Development (2016–2024) told the same story. EBSC excess was −0.21% (CI −0.37 to −0.04) over 6,795 trades, no better than all releases (−0.23%). The confirmation rule added nothing.

All eight registry variants have Holm-adjusted p = 1.00 for "excess > 0":

- 5- and 20-session holds
- open-to-close confirmation
- top surprise tercile
- a miss-and-drop control

Things to know when reading these numbers:

- **Excess is negative for every group.** This includes all earnings releases, partly because equally weighted stocks lagged the cap-weighted sector ETFs over 2016–2026. The fair comparison is EBSC against ALL and BEAT under identical timing and costs, and EBSC does not beat them.
- **Positive raw returns are market exposure, not signal.**
  - Monthly test win rates swing from 26% to 76% with the market. Excess vs sector is negative in most months.
  - Without the April–May 2025 rebound, the test mean net return is −0.16%.
  - The model's top-ranked 24% (frozen cutoff 0.58: 399 trades, 63% wins, +1.6% mean) looks good for the same reason. Trades taken with SPY below its 200-day average won 70% of the time; the rest won 49%. One untouched sample cannot separate skill from that regime, and the model failed calibration, so this is not evidence of an edge.
- **Shrinkage.** Beta-binomial shrinkage by sector uses a prior fit on development data (mean 54.3%, strength about 304 signals). Sector differences shrink almost entirely to the prior.

## Strategy 2: GRC v1.0.1 (guidance raise + confirmation), forward ledger

It is not backtested, on purpose. A fair test needs the old and new guidance with publication timestamps. The free source (SEC EDGAR 8-K exhibits) blocks GitHub's servers, and rebuilding the history from today's news archives would leak hindsight.

How it works:

- Each hour it scans Google News headlines with fixed regular expressions. These classify raise, lower, reaffirm or mixed; full-year vs quarter; and GAAP vs adjusted.
- Headlines are matched to S&P 500 company names exactly.
- Every state change is appended to `alerts/grc_v1.jsonl`.

The first live run matched 9 headlines, which became 8 distinct events:

- Correct raises: Textron, Constellation Energy, Cintas and Nvidia.
- Correctly rejected: a Nike reaffirm, an opinion piece and a bank's price target.
- One false positive: "Goldman Sachs Lifts December 2026 Brent Price Forecast" was read as a full-year raise.

Extractor v1.0.1 fixes that false positive, and a test now covers it. The original record stays in the ledger, and a correction record is appended. Results stay **Unmeasured** until 100 forward alerts have closed.

## Strategy 3: value engine v1 (business quality and valuation)

Coverage on 29 Nov: 549 companies.

| Status | Companies |
|---|---:|
| Valued | 414 |
| Valued, stale statements | 4 |
| Specialized valuation required (banks, insurers, REITs) | 86 |
| Negative FCFF, not valued | 40 |
| Insufficient data | 5 |

What each company page shows:

- Bear/base/bull FCFF DCF with 10 explicit years, a fade to terminal growth, terminal growth capped at the 10-year Treasury yield, and CAPM WACC with a 5% equity risk premium.
- The enterprise-to-equity bridge: cash, debt including leases when reported, minority interest and preferred stock.
- A reverse DCF: the growth today's price implies.
- Two sensitivity tables: WACC × terminal growth, and margin × growth.
- Nine rule-based quality checks: ROIC, FCF positive and conversion, gross-margin stability, leverage, interest cover, dilution, growth and stock-based compensation.

Every input names its Yahoo line item and period, with a link to the company's SEC filings for verification. The DCF, bridge, WACC, reverse DCF and ROIC are each checked against hand calculations in `tests/test_value.py`. The engine makes no forecast of short-term price moves and no win-rate claim.

## Calendar and cycle experiments (S&P 500 daily, development 1950–1999, test 2000–2026)

| Experiment | Development effect | Holm p | Test effect (95% CI) | Verdict |
|---|---:|---:|---:|---|
| Turn of the month | +12.4 bp/day | 0.004 | +3.4 (−3.3 to +10.4) | FADED |
| Sell in May (Nov–Apr minus May–Oct) | +6.3% per half-year | 0.004 | +2.5% (−2.4 to +6.8) | FADED |
| Monday effect | −14.9 bp/day | 0.004 | −0.7 (−8.4 to +6.4) | FADED |
| Pre-holiday | +20.5 bp/day | 0.004 | +7.7 (−3.9 to +19.1) | FADED |
| Late-December rally | +11.3 bp/day | 0.004 | +0.8 (−9.5 to +10.0) | FADED |
| January (large caps) | +4.1 bp/day | 0.22 | −3.2 | NO EVIDENCE |
| Strongest repeating cycle (spectral) | 5.6-day peak, null p 0.07 | 0.22 | sign hit 50.7% vs 53.6% always-up | NO EVIDENCE |
| Variance ratio | VR(5) 1.11 (trending) | 0.22 | VR(5) 0.83, p 0.005 (mean-reverting) | NO EVIDENCE |

Points to note:

- Every effect that was significant before 2000 lost most of its size and its significance after.
- The short-horizon autocorrelation of the index reversed sign: it trended before 2000 and mean-reverted after.
- As trading rules over 2000–2026, at 5 bps per switch:

  | Rule | CAGR | Max drawdown |
  |---|---:|---:|
  | Turn of the month | +1.2% | −22% |
  | Sell in May | +4.1% | −38% |
  | Buy and hold | +6.2% | −57% |

- Presidential cycles, long waves, Elliott waves, Gann angles and Fibonacci levels are listed as not testable, with reasons.

## Validation

- **Unit tests (68).** Trade math against hand calculations: entry/exit fills, dividends, splits, flats, delistings. Timing rules: before or at the open, weekends, holidays, unknown times. Statistics: Wilson, block bootstrap, Brier, Holm, shrinkage, drawdown. The value engine, cycle flags, the headline extractor and name matcher, and the live state machines, including late detection (EXPIRED) and the append-only correction path.
- **Synthetic controls.**
  - EBSC: pure noise → not promoted; a planted 1.2% drift → detected but not promoted.
  - Cycles: noise → nothing found; a planted turn-of-month effect → only that effect found; a planted 250-day cycle → found (p = 0.003) and confirmed out of sample.
- **Real-data failures found and fixed during the build:**
  - The S&P 500 change log moved to a new Wikipedia article.
  - Change rows with empty tickers.
  - Month-edge flags at the ends of the sample.
  - An empty pre-holiday group was being read as significant.
  - Sector-ETF stressed costs.
  - The GRC Brent false positive.

## Coverage and exclusions (EBSC)

- **Universe:** 742 tickers were S&P 500 members at some point since 2015. 613 have Yahoo prices and 604 have earnings history. All 503 current members are covered.
- **Excluded events** (20,712 rows): not a member on the event date 5,246; EPS missing or event in the future 985; below the liquidity floor 69; insufficient history 21; below $5 21; unknown time 8; no price on the event date 5.

## Known biases and unresolved dependencies

- **Survivorship.** 129 former members have no Yahoo price history and cannot be tested; they are listed in the app. Ticker renames (for example ACE to CB) are among them, and mapping renames would recover some.
- **SEC EDGAR blocks GitHub's servers.** This rules out filing-level verification of consensus, timestamps and statements, and it is why GRC has no backtest. Running the research on another host, or with an EDGAR mirror, would lift this.
- **Unverified Yahoo data.** Consensus EPS and announcement times come from Yahoo and are not checked against the original releases. Sector assignment uses today's GICS sector.
- **GRC limits.** Detection uses headlines only, so the size of each raise is not measured. Google News timestamps can lag the press release, and alerts our system first saw after the entry open are marked EXPIRED.
- **Membership history.** The point-in-time reconstruction relies on the completeness of Wikipedia's change log.
- **Scheduling.** GitHub's scheduled triggers did not fire for this repository, so refreshes run on a self-scheduling chain (about every 10 minutes in market hours, 40 minutes otherwise). The weekly research schedule depends on the same mechanism.
- **Scope.** Version 1 is long-only, with no broker connection, no automatic orders and no intraday trading, by design.

## Reproduce

```bash
pip install yfinance pandas numpy scipy scikit-learn lxml pytest
python -m pytest tests -q
cd scripts
python -m research.run        # EBSC event study → data/strat/ebsc_v1/{summary,registry,trades}.json   (--offline reuses cached raw data)
python -m research.cycles     # calendar & cycle experiments → data/strat/cycles_v1/summary.json
```

## Files added or changed for Strategies

- **Rules (versioned):** `config/strategies/ebsc_v1.json`, `grc_v1.json`, `value_v1.json`, `cycles_v1.json`
- **Research:** `scripts/research/{core,data,events,evaluate,run,cycles}.py`
- **Live and valuation:** `scripts/strat_live.py` (EBSC + GRC ledgers), `scripts/value_engine.py`, `scripts/run.py` (hooks), plus the Minority Interest and Preferred Stock balance-sheet lines
- **App:** `assets/js/strat.js`, `assets/js/value.js`, `assets/js/global.js`, `assets/js/app.js` (route, nav, help), `assets/style.css`
- **Tests:** `tests/test_core.py`, `test_value.py`, `test_cycles.py`, `test_live.py`
- **Workflows:** `.github/workflows/research.yml` (weekly + on change, writes the ledger), `deploy.yml` (live ledgers, value engine, ledger → site)
- **Docs:** `README.md`, `docs/strategies-report.md`
