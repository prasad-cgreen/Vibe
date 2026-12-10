from __future__ import annotations

import math
import re
from dataclasses import dataclass
from io import BytesIO
from typing import Any

import pandas as pd
from openpyxl.styles import Font, PatternFill

from core.constants import EXIT_REASON_REFERENCE_WEIGHTS
from core.models import CallInsight


EVIDENCE_COLUMNS = [
    "Call ID",
    "Evidence type",
    "Category",
    "Finding",
    "Confidence",
    "Confidence score %",
    "Quote",
    "Speaker",
    "Start seconds",
    "End seconds",
    "Source reference",
]


@dataclass
class CategoryDistributionResult:
    frame: pd.DataFrame
    status: str
    analysed_calls: int
    eligible_calls: int
    identity_exclusions: int
    evidence_exclusions: int


def _round_percentages_to_100(values: dict[str, float]) -> dict[str, float]:
    floored = {category: math.floor(value * 10) / 10 for category, value in values.items()}
    remaining_tenths = int(round((100.0 - sum(floored.values())) * 10))
    order = sorted(
        values,
        key=lambda category: ((values[category] * 10) - math.floor(values[category] * 10), values[category]),
        reverse=True,
    )
    for category in order[:remaining_tenths]:
        floored[category] += 0.1
    return {category: round(value, 1) for category, value in floored.items()}


def category_distribution(
    insights: dict[str, object],
    normalized: pd.DataFrame | None = None,
    minimum_calls: int = 2,
) -> CategoryDistributionResult:
    """Build a 100% category distribution without summing confidence scores.

    Every eligible call contributes one evidence unit: 100% to its primary reason
    when no secondary reason exists, otherwise 70% to primary and 30% divided
    equally across supported secondary reasons. One reference-equivalent prior
    call initializes the supplied business distribution before observed units are
    added. Percentages are shown only when enough reliable calls are available.
    """
    categories = list(EXIT_REASON_REFERENCE_WEIGHTS)
    observed = {category: 0.0 for category in categories}
    identity_status: dict[str, str] = {}
    if normalized is not None and not normalized.empty and "_identity_status" in normalized:
        identity_status = {
            str(row["_call_id"]): str(row.get("_identity_status", "not_attempted"))
            for _, row in normalized.iterrows()
        }

    eligible_calls = identity_exclusions = evidence_exclusions = 0
    for call_id, value in insights.items():
        insight = _insight(value)
        status = identity_status.get(str(call_id), "not_attempted")
        if status not in {"matched", "not_attempted"}:
            identity_exclusions += 1
            continue
        primary = insight.primary_reason
        if (
            insight.departure_intent not in {"explicit", "implied"}
            or primary is None
            or primary.category not in observed
            or primary.confidence_score < 50
            or not primary.evidence
        ):
            evidence_exclusions += 1
            continue
        secondary = [
            item
            for item in insight.secondary_reasons
            if item.category in observed and item.confidence_score >= 50 and item.evidence
        ]
        if secondary:
            observed[primary.category] += 0.7
            secondary_share = 0.3 / len(secondary)
            for item in secondary:
                observed[item.category] += secondary_share
        else:
            observed[primary.category] += 1.0
        eligible_calls += 1

    reference = {category: weight / 100.0 for category, weight in EXIT_REASON_REFERENCE_WEIGHTS.items()}
    normalized_percentages: dict[str, float | None]
    if eligible_calls < minimum_calls:
        normalized_percentages = {category: None for category in categories}
        required = "one" if minimum_calls == 1 else str(minimum_calls)
        noun = "call is" if minimum_calls == 1 else "calls are"
        status = (
            f"No reliable distribution: at least {required} reliable {noun} required with an "
            "evidence-supported exit reason."
        )
    else:
        denominator = eligible_calls + 1.0
        raw_percentages = {
            category: ((observed[category] + reference[category]) / denominator) * 100.0
            for category in categories
        }
        normalized_percentages = _round_percentages_to_100(raw_percentages)
        status = "Available"

    frame = pd.DataFrame(
        {
            "Category": categories,
            "Observed evidence units": [round(observed[category], 2) for category in categories],
            "Reference weight %": [EXIT_REASON_REFERENCE_WEIGHTS[category] for category in categories],
            "Normalized distribution %": [normalized_percentages[category] for category in categories],
        }
    )
    return CategoryDistributionResult(
        frame=frame,
        status=status,
        analysed_calls=len(insights),
        eligible_calls=eligible_calls,
        identity_exclusions=identity_exclusions,
        evidence_exclusions=evidence_exclusions,
    )


def _insight(value: object) -> CallInsight:
    return value if isinstance(value, CallInsight) else CallInsight.model_validate(value)


def category_confidence_scores(value: object, include_zero: bool = False) -> dict[str, int]:
    """Return the strongest evidence-confidence score for each exit-reason category."""
    insight = _insight(value)
    scores = {category: 0 for category in EXIT_REASON_REFERENCE_WEIGHTS}
    findings = []
    if insight.primary_reason:
        findings.append(insight.primary_reason)
    findings.extend(insight.secondary_reasons)
    findings.extend(insight.recurring_concerns)
    findings.extend(insight.detected_subtopics)
    for finding in findings:
        category = str(finding.category)
        if category in scores:
            scores[category] = max(scores[category], int(finding.confidence_score))
    return scores if include_zero else {category: score for category, score in scores.items() if score > 0}


def insights_dataframe(insights: dict[str, object], normalized: pd.DataFrame | None = None) -> pd.DataFrame:
    metadata: dict[str, dict[str, Any]] = {}
    if normalized is not None and not normalized.empty:
        for _, row in normalized.iterrows():
            metadata[str(row["_call_id"])] = {
                "Original Call ID": row.get("_original_call_id", row.get("_call_id", "")),
                "Agent": row.get("_agent", ""),
                "Agent ID": row.get("_agent_id", ""),
                "Process": row.get("_process", ""),
                "Identity status": row.get("_identity_status", "not_attempted"),
                "Identity source": row.get("_identity_source", ""),
                "Identity source reference": row.get("_identity_source_reference", ""),
                "Dialer agent": row.get("_dialer_agent", ""),
                "Call date": row.get("_call_date"),
                "Call status": row.get("_status", ""),
                "Source reference": row.get("_source_reference", ""),
            }

    rows: list[dict[str, Any]] = []
    for call_id, value in insights.items():
        insight = _insight(value)
        primary = insight.primary_reason
        row = {
            "Call ID": call_id,
            **metadata.get(str(call_id), {}),
            "Summary": insight.summary,
            "Departure intent": insight.departure_intent,
            "Intent confidence": insight.intent_confidence,
            "Intent evidence quotes": len(insight.intent_evidence),
            "Primary category": primary.category if primary else "Inconclusive",
            "Primary reason": primary.label if primary else "",
            "Primary confidence %": primary.confidence_score if primary else "",
            "Secondary categories": ", ".join(
                f"{item.category} ({item.confidence_score}%)" for item in insight.secondary_reasons
            ),
            "Concern categories": ", ".join(
                f"{item.category} ({item.confidence_score}%)" for item in insight.recurring_concerns
            ),
            "Detected subtopics": ", ".join(
                f"{item.label} → {item.category} ({item.confidence_score}% evidence confidence)"
                for item in insight.detected_subtopics
            ),
            "Sentiment": insight.sentiment,
            "Evidence status": insight.evidence_status,
            "Analysis mode": insight.analysis_mode,
            "Model": insight.model_name,
            "Prompt version": insight.prompt_version,
            "Uncertainties": " | ".join(insight.uncertainties),
            "Follow-up questions": " | ".join(insight.recommended_follow_up_questions),
        }
        rows.append(row)
    return pd.DataFrame(rows)


def evidence_dataframe(insights: dict[str, object]) -> pd.DataFrame:
    rows: list[dict[str, Any]] = []
    for call_id, value in insights.items():
        insight = _insight(value)
        for evidence in insight.intent_evidence:
            rows.append(
                {
                    "Call ID": call_id,
                    "Evidence type": "Departure intent",
                    "Category": "Departure intent",
                    "Finding": insight.departure_intent,
                    "Confidence": insight.intent_confidence,
                    "Confidence score %": "",
                    "Quote": evidence.quote,
                    "Speaker": evidence.speaker,
                    "Start seconds": evidence.start_seconds,
                    "End seconds": evidence.end_seconds,
                    "Source reference": evidence.source_reference,
                }
            )
        groups = []
        if insight.primary_reason:
            groups.append(("Primary reason", insight.primary_reason))
        groups.extend(("Secondary reason", item) for item in insight.secondary_reasons)
        groups.extend(("Concern", item) for item in insight.recurring_concerns)
        for evidence_type, concern in groups:
            for evidence in concern.evidence:
                rows.append(
                    {
                        "Call ID": call_id,
                        "Evidence type": evidence_type,
                        "Category": concern.category,
                        "Finding": concern.label,
                        "Confidence": concern.confidence,
                        "Confidence score %": concern.confidence_score,
                        "Quote": evidence.quote,
                        "Speaker": evidence.speaker,
                        "Start seconds": evidence.start_seconds,
                        "End seconds": evidence.end_seconds,
                        "Source reference": evidence.source_reference,
                    }
                )
        for subtopic in insight.detected_subtopics:
            for evidence in subtopic.evidence:
                rows.append(
                    {
                        "Call ID": call_id,
                        "Evidence type": "Subtopic",
                        "Category": subtopic.category,
                        "Finding": subtopic.label,
                        "Confidence": "",
                        "Confidence score %": subtopic.confidence_score,
                        "Quote": evidence.quote,
                        "Speaker": evidence.speaker,
                        "Start seconds": evidence.start_seconds,
                        "End seconds": evidence.end_seconds,
                        "Source reference": evidence.source_reference,
                    }
                )
    return pd.DataFrame(rows, columns=EVIDENCE_COLUMNS)


def concerns_dataframe(insights: dict[str, object]) -> pd.DataFrame:
    counts: dict[str, int] = {}
    for value in insights.values():
        insight = _insight(value)
        categories = {item.category for item in insight.recurring_concerns}
        if insight.primary_reason:
            categories.add(insight.primary_reason.category)
        for category in categories:
            counts[category] = counts.get(category, 0) + 1
    return pd.DataFrame(
        sorted(counts.items(), key=lambda item: (-item[1], item[0])),
        columns=["Category", "Calls"],
    )


def reviews_dataframe(reviews: dict[str, dict[str, Any]]) -> pd.DataFrame:
    rows = [{"Call ID": call_id, **review} for call_id, review in reviews.items()]
    return pd.DataFrame(rows)


def identity_matches_dataframe(normalized: pd.DataFrame | None) -> pd.DataFrame:
    columns = [
        "Call ID",
        "Original Call ID",
        "Agent",
        "Agent ID",
        "Process",
        "Identity status",
        "Identity source",
        "Calling source reference",
        "Identity source reference",
        "Dialer agent",
    ]
    if normalized is None or normalized.empty:
        return pd.DataFrame(columns=columns)
    return pd.DataFrame(
        {
            "Call ID": normalized["_call_id"].astype(str),
            "Original Call ID": normalized.get("_original_call_id", normalized["_call_id"]).astype(str),
            "Agent": normalized.get("_agent", ""),
            "Agent ID": normalized.get("_agent_id", ""),
            "Process": normalized.get("_process", ""),
            "Identity status": normalized.get("_identity_status", "not_attempted"),
            "Identity source": normalized.get("_identity_source", ""),
            "Calling source reference": normalized.get("_source_reference", ""),
            "Identity source reference": normalized.get("_identity_source_reference", ""),
            "Dialer agent": normalized.get("_dialer_agent", ""),
        },
        columns=columns,
    )


def build_excel_report(
    insights: dict[str, object],
    normalized: pd.DataFrame | None,
    reviews: dict[str, dict[str, Any]],
    source_data: pd.DataFrame | None = None,
    identity_source_data: dict[str, pd.DataFrame] | None = None,
) -> bytes:
    output = BytesIO()
    insight_df = insights_dataframe(insights, normalized)
    evidence_df = evidence_dataframe(insights)
    concern_df = concerns_dataframe(insights)
    review_df = reviews_dataframe(reviews)
    identity_df = identity_matches_dataframe(normalized)
    distribution = category_distribution(insights, normalized)

    summary = pd.DataFrame(
        {
            "Metric": [
                "Calls with analysis",
                "Explicit departure intent",
                "Calls with grounded evidence",
                "Human-reviewed calls",
                "Identity-matched calls",
                "Distribution status",
            ],
            "Value": [
                len(insight_df),
                int((insight_df.get("Departure intent", pd.Series(dtype=str)) == "explicit").sum()),
                int((insight_df.get("Evidence status", pd.Series(dtype=str)) == "grounded").sum()),
                len(review_df),
                int((identity_df.get("Identity status", pd.Series(dtype=str)) == "matched").sum()),
                distribution.status,
            ],
        }
    )

    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        summary.to_excel(writer, sheet_name="Summary", index=False)
        insight_df.to_excel(writer, sheet_name="Call insights", index=False)
        evidence_df.to_excel(writer, sheet_name="Evidence", index=False)
        concern_df.to_excel(writer, sheet_name="Concern counts", index=False)
        distribution.frame.to_excel(writer, sheet_name="Exit distribution", index=False)
        identity_df.to_excel(writer, sheet_name="Identity matches", index=False)
        review_df.to_excel(writer, sheet_name="Human review", index=False)
        if source_data is not None:
            source_data.to_excel(writer, sheet_name="Source data", index=False)
        for index, (label, frame) in enumerate((identity_source_data or {}).items(), start=1):
            safe_label = re.sub(r"[^A-Za-z0-9 ]+", " ", label).strip()
            sheet_name = (safe_label or f"Identity source {index}")[:31]
            if sheet_name in writer.book.sheetnames:
                sheet_name = f"Identity source {index}"[:31]
            frame.to_excel(writer, sheet_name=sheet_name, index=False)

        for sheet in writer.book.worksheets:
            sheet.freeze_panes = "A2"
            sheet.auto_filter.ref = sheet.dimensions
            for cell in sheet[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill(fill_type="solid", fgColor="2563EB")
            for column_cells in sheet.columns:
                max_length = max((len(str(cell.value)) for cell in column_cells if cell.value is not None), default=10)
                sheet.column_dimensions[column_cells[0].column_letter].width = min(max(max_length + 2, 12), 48)

    return output.getvalue()

