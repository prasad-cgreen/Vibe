from __future__ import annotations

import pandas as pd

from core.analysis import conservative_keyword_review
from core.reporting import category_distribution


def _matched_calls() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "_call_id": ["salary", "pressure"],
            "_identity_status": ["matched", "matched"],
        }
    )


def test_distribution_totals_exactly_100_without_adding_confidence_scores() -> None:
    salary = conservative_keyword_review(
        "I am resigning because the salary is too low.",
        "Calls!row 2",
    )
    pressure = conservative_keyword_review(
        "I am quitting because the collection target pressure is too high.",
        "Calls!row 3",
    )
    baseline = category_distribution({"salary": salary, "pressure": pressure}, _matched_calls())

    salary.primary_reason.confidence_score = 99
    pressure.primary_reason.confidence_score = 51
    changed_confidence = category_distribution({"salary": salary, "pressure": pressure}, _matched_calls())

    assert baseline.status == "Available"
    assert baseline.eligible_calls == 2
    assert baseline.frame["Normalized distribution %"].sum() == 100.0
    assert baseline.frame["Normalized distribution %"].tolist() == changed_confidence.frame[
        "Normalized distribution %"
    ].tolist()


def test_distribution_withholds_percentages_when_evidence_is_insufficient() -> None:
    insight = conservative_keyword_review(
        "I am resigning because the salary is too low.",
        "Calls!row 2",
    )
    normalized = pd.DataFrame({"_call_id": ["salary"], "_identity_status": ["matched"]})

    result = category_distribution({"salary": insight}, normalized)

    assert result.status.startswith("No reliable distribution")
    assert result.frame["Normalized distribution %"].isna().all()

