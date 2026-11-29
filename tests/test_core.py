"""Hand-calculated checks for the research core. Run: python -m pytest tests -q"""
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from research.core import (Calendar, confirmation_session, time_known, simulate_long, window_return, cc_return,  # noqa: E402
                           outcome_stats, wilson, block_bootstrap, beta_binomial_prior, shrink, brier, holm, max_drawdown)

# Jan 2024: MLK day (Mon Jan 15) is a market holiday
SESS = ["2024-01-08", "2024-01-09", "2024-01-10", "2024-01-11", "2024-01-12", "2024-01-16", "2024-01-17",
        "2024-01-18", "2024-01-19", "2024-01-22", "2024-01-23", "2024-01-24", "2024-01-25", "2024-01-26",
        "2024-01-29", "2024-01-30", "2024-01-31"]
CAL = Calendar(SESS)


def day(i):
    return CAL.days[i]


# ---------------------------------------------------------------- timing
def test_friday_after_close_then_holiday():
    i = confirmation_session(pd.Timestamp("2024-01-12 16:05", tz="America/New_York"), CAL)
    assert str(day(i).date()) == "2024-01-16"           # Monday is a holiday -> Tuesday
    assert str(day(i + 1).date()) == "2024-01-17"       # entry the following session


def test_before_open_same_day():
    i = confirmation_session(pd.Timestamp("2024-01-10 07:00", tz="America/New_York"), CAL)
    assert str(day(i).date()) == "2024-01-10"


def test_exactly_at_open_is_next_day():
    i = confirmation_session(pd.Timestamp("2024-01-10 09:30", tz="America/New_York"), CAL)
    assert str(day(i).date()) == "2024-01-11"


def test_intraday_release_is_next_day():
    i = confirmation_session(pd.Timestamp("2024-01-10 12:15", tz="America/New_York"), CAL)
    assert str(day(i).date()) == "2024-01-11"


def test_weekend_release_next_session():
    i = confirmation_session(pd.Timestamp("2024-01-13 10:00", tz="America/New_York"), CAL)  # Saturday
    assert str(day(i).date()) == "2024-01-16"


def test_utc_timestamp_converted():
    # 2024-01-10 13:00 UTC = 08:00 New York -> before open -> same day
    i = confirmation_session(pd.Timestamp("2024-01-10 13:00", tz="UTC"), CAL)
    assert str(day(i).date()) == "2024-01-10"


def test_unknown_time_detected():
    assert not time_known(pd.Timestamp("2024-01-10 00:00", tz="America/New_York"))
    assert time_known(pd.Timestamp("2024-01-10 16:30", tz="America/New_York"))


# ---------------------------------------------------------------- trades
def px_frame(opens, closes, start=0):
    idx = CAL.days[start:start + len(opens)]
    return pd.DataFrame({"Open": opens, "Close": closes}, index=idx)


def test_hand_calculated_winner_with_dividend():
    # entry open 100.00, exit close (10th session) 105.00, 10 bps per side, $0.50 dividend inside the window
    opens = [100.0] + [101.0] * 9
    closes = [100.5] * 9 + [105.0]
    px = px_frame(opens, closes)
    divs = pd.Series([0.50], index=[day(3)])
    t = simulate_long(px, divs, 0, 10, CAL, 10)
    entry_fill, exit_fill = 100.0 * 1.001, 105.0 * 0.999
    expected = (exit_fill + 0.50 - entry_fill) / entry_fill
    assert t.filled and t.win
    assert t.entry_fill == pytest.approx(100.10)
    assert t.exit_fill == pytest.approx(104.895)
    assert t.net_return == pytest.approx(expected)          # = 0.052897...
    assert t.net_return == pytest.approx(0.0528971028971029)
    assert t.sessions_held == 10
    assert t.exit_day == str(day(9).date())


def test_hand_calculated_loser_stressed_costs():
    px = px_frame([50.0] * 10, [49.0] * 9 + [48.0])
    t = simulate_long(px, None, 0, 10, CAL, 25)
    assert t.entry_fill == pytest.approx(50.125)
    assert t.exit_fill == pytest.approx(47.88)
    assert t.net_return == pytest.approx((47.88 - 50.125) / 50.125)   # -0.044788...
    assert not t.win


def test_dividend_on_entry_day_not_received_but_exit_day_is():
    px = px_frame([100.0] * 10, [100.0] * 10)
    divs = pd.Series([1.0, 0.25], index=[day(0), day(9)])
    t = simulate_long(px, divs, 0, 10, CAL, 0)
    assert t.dividends == pytest.approx(0.25)   # bought at the open of the ex-date: no dividend; ex on exit day: received


def test_split_inside_holding_window_uses_adjusted_prices():
    # A 2:1 split on session 5; split-ADJUSTED closes are continuous (raw would halve)
    px = px_frame([200.0] * 10, [200.0, 201, 202, 203, 204, 205, 206, 207, 208, 210])
    t = simulate_long(px, None, 0, 10, CAL, 0)
    assert t.net_return == pytest.approx(0.05)


def test_missing_open_is_unfilled_not_dropped():
    px = px_frame([np.nan] + [100.0] * 9, [100.0] * 10)
    t = simulate_long(px, None, 0, 10, CAL, 10)
    assert not t.filled and "no_open_on_entry_session" in t.flags


def test_delisting_exits_at_last_close_and_flags():
    px = px_frame([100.0] * 4, [100.0, 99.0, 98.0, 90.0])     # data stops after 4 sessions
    t = simulate_long(px, None, 0, 10, CAL, 0)
    assert t.filled and t.exit_px == 90.0 and t.flags


def test_flat_outcome_counts_in_denominator():
    s = outcome_stats([0.0, 0.01, -0.02])
    assert s["n"] == 3 and s["wins"] == 1 and s["win_rate"] == pytest.approx(1 / 3)


def test_expected_return_decomposition_equals_mean():
    r = [0.05, -0.02, 0.01, -0.07, 0.03]
    s = outcome_stats(r)
    assert s["expected_from_parts"] == pytest.approx(np.mean(r))


def test_benchmark_window_and_close_to_close():
    px = px_frame([10.0] * 10, [10.0, 10.5, 10.0, 11.0, 11.0, 11.0, 11.0, 11.0, 11.0, 12.0])
    assert window_return(px, None, day(0), day(9)) == pytest.approx(0.2)
    assert cc_return(px, day(1), CAL) == pytest.approx(0.05)


# ---------------------------------------------------------------- statistics
def test_tiny_perfect_sample_is_shrunk():
    a, b = beta_binomial_prior([550, 520, 600, 480], [1000, 1000, 1000, 1000])
    raw = 3 / 3
    post = shrink(3, 3, a, b)
    assert raw == 1.0 and 0.5 < post < 0.7               # 3/3 wins does not become "100%"


def test_wilson_interval():
    lo, hi = wilson(9, 10)
    assert 0.55 < lo < 0.6 and hi > 0.98


def test_block_bootstrap_is_reproducible_and_brackets_mean():
    rng = np.random.default_rng(0)
    v = rng.normal(0.01, 0.05, 400)
    weeks = np.repeat(np.arange(100), 4)
    lo1, hi1, _ = block_bootstrap(v, weeks, block_weeks=4, reps=500, seed=3)
    lo2, hi2, _ = block_bootstrap(v, weeks, block_weeks=4, reps=500, seed=3)
    assert (lo1, hi1) == (lo2, hi2) and lo1 < v.mean() < hi1


def test_brier_and_holm():
    assert brier([0.5, 0.5], [1, 0]) == pytest.approx(0.25)
    adj = holm({"a": 0.01, "b": 0.04, "c": 0.03})
    assert adj["a"] == pytest.approx(0.03) and adj["c"] == pytest.approx(0.06) and adj["b"] == pytest.approx(0.06)


def test_max_drawdown():
    assert max_drawdown([100, 120, 90, 130]) == pytest.approx(-0.25)
