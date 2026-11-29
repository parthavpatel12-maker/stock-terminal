import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
from research.cycles import flags, variance_ratio, diff_test  # noqa: E402


def _sessions():
    d = pd.bdate_range("2024-06-24", "2024-08-09")
    return d[d != pd.Timestamp("2024-07-04")]  # Independence Day closed


def test_turn_of_month_window():
    f = flags(_sessions())
    tom = f.index[f["TOM"]].strftime("%m-%d").tolist()
    # last trading day of June and July, plus first 3 of July and August; the sample's partial first month
    # (starting June 24) gets no "first 3 days" and its final day (Aug 9) is not treated as a month-end
    assert tom == ["06-28", "07-01", "07-02", "07-03", "07-31", "08-01", "08-02", "08-05"]


def test_preholiday_and_weekend():
    f = flags(_sessions())
    pre = f.index[f["PREHOLIDAY"]].strftime("%m-%d").tolist()
    assert "07-03" in pre            # Wed before the Thursday holiday
    assert "06-28" not in pre        # an ordinary Friday is not pre-holiday
    assert f.loc["2024-07-08", "MONDAY"] and not f.loc["2024-07-09", "MONDAY"]


def test_variance_ratio_iid_near_one():
    r = np.random.default_rng(1).normal(0, 0.01, 20000)
    v = variance_ratio(r, 20)
    assert abs(v["vr"] - 1) < 0.08 and v["p_two_sided"] > 0.01


def test_variance_ratio_detects_trend():
    e = np.random.default_rng(2).normal(0, 0.01, 20000)
    r = np.empty_like(e); r[0] = e[0]
    for i in range(1, len(e)):
        r[i] = 0.2 * r[i - 1] + e[i]           # positive autocorrelation -> VR > 1
    v = variance_ratio(r, 5)
    assert v["vr"] > 1.2 and v["p_two_sided"] < 1e-6


def test_diff_test_guard_empty_group():
    r = np.random.default_rng(0).normal(0, 0.01, 500)
    out = diff_test(r, np.zeros(500, bool), reps=50)
    assert out["insufficient"] and out["p_two_sided"] == 1.0
