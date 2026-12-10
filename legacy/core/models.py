from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quote: str = ""
    speaker: str = "unknown"
    start_seconds: float | None = None
    end_seconds: float | None = None
    source_reference: str = ""


class Concern(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: str
    label: str
    confidence: Literal["high", "medium", "low"]
    confidence_score: int = Field(
        ge=0,
        le=100,
        description="Recording-specific evidence confidence from 0 to 100; never a business reference weight.",
    )
    evidence: list[Evidence] = Field(default_factory=list)


class SubtopicFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    category: str
    confidence_score: int = Field(
        ge=0,
        le=100,
        description="Evidence confidence for this subtopic in one recording, not a category distribution percentage.",
    )
    evidence: list[Evidence] = Field(default_factory=list)


class CallInsight(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str
    departure_intent: Literal["explicit", "implied", "not_expressed", "unclear"]
    intent_confidence: Literal["high", "medium", "low"]
    intent_evidence: list[Evidence] = Field(default_factory=list)
    primary_reason: Concern | None = None
    secondary_reasons: list[Concern] = Field(default_factory=list)
    recurring_concerns: list[Concern] = Field(default_factory=list)
    detected_subtopics: list[SubtopicFinding] = Field(default_factory=list)
    sentiment: Literal["positive", "neutral", "negative", "mixed", "unclear"]
    uncertainties: list[str] = Field(default_factory=list)
    recommended_follow_up_questions: list[str] = Field(default_factory=list)
    analysis_mode: Literal["openai", "gemini", "keyword_review", "human_review"]
    evidence_status: Literal["grounded", "partial", "insufficient"]
    model_name: str = ""
    prompt_version: str = "v1"

