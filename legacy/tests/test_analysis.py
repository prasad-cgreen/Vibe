from __future__ import annotations

from core.analysis import (
    PROMPT_VERSION,
    SYSTEM_INSTRUCTIONS,
    conservative_keyword_review,
    ground_insight,
    insight_needs_evidence_repair,
)
from core.models import CallInsight, Concern, Evidence
from core.reporting import evidence_dataframe


def test_keyword_review_requires_supported_departure_language() -> None:
    result = conservative_keyword_review(
        "The workload is difficult and the manager changes targets every day.",
        "Calls!row 2",
    )

    assert result.departure_intent == "not_expressed"
    assert result.primary_reason is None
    assert result.recurring_concerns


def test_keyword_review_links_reason_only_when_same_evidence_supports_it() -> None:
    result = conservative_keyword_review(
        "I am resigning because the salary is too low.",
        "Calls!row 3",
    )

    assert result.departure_intent == "explicit"
    assert result.primary_reason is not None
    assert result.primary_reason.category == "Better Salary/Incentives"
    assert result.primary_reason.confidence_score == 60
    assert "salary" in result.primary_reason.evidence[0].quote.lower()
    assert result.intent_evidence
    assert "resigning" in result.intent_evidence[0].quote.lower()


def test_keyword_review_supports_bad_language_as_primary_exit_reason() -> None:
    result = conservative_keyword_review(
        "I am resigning because they used abusive language and gaali with me.",
        "Calls!row 4",
    )

    assert result.primary_reason is not None
    assert result.primary_reason.category == "Bad Language"
    assert result.primary_reason.evidence


def test_keyword_review_preserves_supported_intent_without_inventing_a_reason() -> None:
    result = conservative_keyword_review(
        "I am resigning next week. Thank you for the opportunity.",
        "Calls!row 5",
    )

    assert result.departure_intent == "explicit"
    assert result.intent_evidence
    assert result.primary_reason is None


def test_keyword_review_keeps_business_weight_separate_from_agent_confidence() -> None:
    result = conservative_keyword_review(
        "I am resigning because the collection target pressure is too high.",
        "Calls!row 6",
    )

    assert result.primary_reason is not None
    assert result.primary_reason.category == "Collection Target Pressure"
    assert result.primary_reason.confidence_score == 60
    assert result.primary_reason.confidence_score != 18


def test_keyword_review_does_not_invent_concerns() -> None:
    result = conservative_keyword_review("Thank you for calling. Goodbye.", "Calls!row 4")

    assert result.departure_intent == "not_expressed"
    assert result.recurring_concerns == []
    assert result.evidence_status == "insufficient"
    assert evidence_dataframe({"4": result}).empty
    assert "Quote" in evidence_dataframe({"4": result}).columns


def test_keyword_review_maps_requested_subtopics_to_main_categories() -> None:
    result = conservative_keyword_review(
        "I am resigning because I am unable to handle the write-off and the break timing is difficult.",
        "Calls!row 7",
    )

    mapping = {item.label: item.category for item in result.detected_subtopics}
    assert mapping["Unable to Handle the Write-off"] == "Difficult Portfolio/Collection Bucket"
    assert mapping["Break Timing"] == "Working Hours/Leave/Work Environment"
    assert all(item.evidence for item in result.detected_subtopics)


def _ai_draft(
    *,
    primary_reason: Concern | None,
    intent_evidence: list[Evidence],
) -> CallInsight:
    return CallInsight(
        summary=(
            "The employee left after a requested process change was denied and they were told to remain in the "
            "current process or leave."
        ),
        departure_intent="explicit",
        intent_confidence="high",
        intent_evidence=intent_evidence,
        primary_reason=primary_reason,
        secondary_reasons=[],
        recurring_concerns=[],
        detected_subtopics=[],
        sentiment="negative",
        uncertainties=[],
        recommended_follow_up_questions=[],
        analysis_mode="gemini",
        evidence_status="grounded",
        model_name="test-model",
        prompt_version=PROMPT_VERSION,
    )


def test_grounding_accepts_exact_words_with_only_punctuation_and_spacing_differences() -> None:
    transcript = "I requested a process change, but it was denied; therefore I left the company."
    excerpt = "I requested a process change but it was denied therefore I left the company"
    reason = Concern(
        category="Process Change/Reallocation",
        label="Denied process-change request caused the departure",
        confidence="high",
        confidence_score=90,
        evidence=[Evidence(quote=excerpt, source_reference="Calls!row 11")],
    )
    draft = _ai_draft(
        primary_reason=reason,
        intent_evidence=[Evidence(quote=excerpt, source_reference="Calls!row 11")],
    )

    grounded = ground_insight(draft, transcript)

    assert grounded.departure_intent == "explicit"
    assert grounded.primary_reason is not None
    assert grounded.primary_reason.category == "Process Change/Reallocation"
    assert grounded.primary_reason.evidence[0].quote == transcript.rstrip(".")
    assert not insight_needs_evidence_repair(draft, grounded)


def test_specific_summary_with_unverifiable_quotes_triggers_evidence_repair() -> None:
    transcript = "The transcript establishes a different exact wording."
    invented_quote = "I requested a process change and then I left."
    reason = Concern(
        category="Process Change/Reallocation",
        label="Process change was denied",
        confidence="high",
        confidence_score=85,
        evidence=[Evidence(quote=invented_quote, source_reference="Calls!row 11")],
    )
    draft = _ai_draft(
        primary_reason=reason,
        intent_evidence=[Evidence(quote=invented_quote, source_reference="Calls!row 11")],
    )

    grounded = ground_insight(draft, transcript)

    assert grounded.primary_reason is None
    assert grounded.departure_intent == "unclear"
    assert insight_needs_evidence_repair(draft, grounded)


def test_exit_interview_question_recovers_intent_and_keeps_supported_primary_reason() -> None:
    transcript = (
        "This call is regarding the exit interview. May I know the reason why you left so early? "
        "Actually my team was doing partiality with me and my team leader did not take any action."
    )
    reason_quote = "Actually my team was doing partiality with me and my team leader did not take any action."
    reason = Concern(
        category="Team Leader/Management Issues",
        label="Team leader partiality and failure to act caused the departure",
        confidence="high",
        confidence_score=91,
        evidence=[Evidence(quote=reason_quote, source_reference="Calls!row 12")],
    )
    draft = CallInsight(
        summary="The employee left because of team leader partiality and lack of corrective action.",
        departure_intent="explicit",
        intent_confidence="high",
        intent_evidence=[Evidence(quote="The employee confirmed resigning due to unfair treatment.", source_reference="Calls!row 12")],
        primary_reason=reason,
        secondary_reasons=[],
        recurring_concerns=[],
        detected_subtopics=[],
        sentiment="negative",
        uncertainties=[],
        recommended_follow_up_questions=[],
        analysis_mode="gemini",
        evidence_status="grounded",
        model_name="test-model",
        prompt_version=PROMPT_VERSION,
    )

    grounded = ground_insight(draft, transcript)

    assert grounded.departure_intent == "explicit"
    assert grounded.intent_evidence
    assert grounded.intent_evidence[0].quote == "May I know the reason why you left so early?"
    assert grounded.primary_reason is not None
    assert grounded.primary_reason.category == "Team Leader/Management Issues"
    assert not insight_needs_evidence_repair(draft, grounded)


def test_prompt_reserves_inconclusive_for_genuinely_unsupported_or_ambiguous_calls() -> None:
    assert "Read the complete transcript before deciding" in SYSTEM_INSTRUCTIONS
    assert "exact, contiguous substring" in SYSTEM_INSTRUCTIONS
    assert "genuinely ambiguous" in SYSTEM_INSTRUCTIONS
    assert "cross-field consistency check" in SYSTEM_INSTRUCTIONS

