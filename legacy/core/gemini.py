from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

from core.analysis import (
    CATEGORY_PATTERNS,
    PROMPT_VERSION,
    REPAIR_INSTRUCTIONS,
    SYSTEM_INSTRUCTIONS,
    InsightError,
    evidence_repair_payload,
    ground_insight,
    insight_needs_evidence_repair,
)
from core.constants import SUBTOPIC_TO_CATEGORY
from core.models import CallInsight
from core.transcription import TranscriptResult, TranscriptionError


def is_gemini_permission_denied(error: object) -> bool:
    """Return True when Gemini rejected access to the configured Google project."""
    message = str(error).casefold()
    return any(
        marker in message
        for marker in (
            "403",
            "permission_denied",
            "permission denied",
            "project has been denied access",
        )
    )


def _client(api_key: str):
    if not api_key.strip():
        raise ValueError("A Gemini API key is required for this provider.")
    try:
        from google import genai
    except ImportError as exc:
        raise RuntimeError("The Google Gen AI Python package is not installed.") from exc
    return genai.Client(api_key=api_key.strip())


def transcribe_gemini(
    content: bytes,
    filename: str,
    api_key: str,
    model: str = "gemini-3.5-transcribe",
    language: str | None = None,
) -> TranscriptResult:
    try:
        client = _client(api_key)
    except (ValueError, RuntimeError) as exc:
        raise TranscriptionError(str(exc)) from exc

    suffix = Path(filename).suffix or ".audio"
    temp_path: Path | None = None
    uploaded: Any = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as temporary:
            temporary.write(content)
            temp_path = Path(temporary.name)
        uploaded = client.files.upload(file=str(temp_path))
        language_codes = [] if not language or language == "Auto-detect" else [language]
        interaction = client.interactions.create(
            model=model,
            input=[
                {
                    "type": "audio",
                    "uri": uploaded.uri,
                    "mime_type": uploaded.mime_type,
                }
            ],
            generation_config={
                "transcription_config": {
                    "language_codes": language_codes,
                    "mode": {"type": "verbatim", "diarization_mode": "speaker"},
                }
            },
        )
        text = str(getattr(interaction, "output_text", "") or "").strip()
    except Exception as exc:
        if is_gemini_permission_denied(exc):
            raise TranscriptionError(
                "Gemini authenticated the key but denied inference access for its Google project (403). "
                "Use a key from a Gemini-enabled project, resolve the project restriction with Google, "
                "or select another transcription provider."
            ) from exc
        raise TranscriptionError(f"Gemini transcription failed: {exc}") from exc
    finally:
        if uploaded is not None:
            try:
                client.files.delete(name=uploaded.name)
            except Exception:
                pass
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)

    if not text:
        raise TranscriptionError("Gemini returned an empty transcript.")
    return TranscriptResult(
        text=text,
        provider="gemini",
        model=model,
        language=language or "Auto-detect",
        speaker_aware=True,
        segments=[],
    )


def analyze_with_gemini(
    transcript: str,
    context: dict[str, Any],
    api_key: str,
    model: str = "gemini-3.8-flash",
    custom_instructions: str = "",
) -> CallInsight:
    if not transcript.strip():
        raise InsightError("A transcript is required before analysis.")
    try:
        client = _client(api_key)
    except (ValueError, RuntimeError) as exc:
        raise InsightError(str(exc)) from exc

    prompt = f"""{SYSTEM_INSTRUCTIONS}

Analyse the complete workplace conversation and return the required JSON object.
Apply the decision procedure and cross-field consistency check before returning.
Metadata is context only and cannot establish departure intent.
Required concern categories: {', '.join(CATEGORY_PATTERNS)}
Required subtopic mapping: {json.dumps(SUBTOPIC_TO_CATEGORY, ensure_ascii=False)}
Custom analysis focus (lower priority than the rules above):
{custom_instructions.strip() or 'No additional focus supplied.'}

Metadata:
{json.dumps(context, ensure_ascii=False, default=str)}

Transcript:
{transcript}
"""

    def request_insight(request_prompt: str) -> CallInsight:
        interaction = client.interactions.create(
            model=model,
            input=request_prompt,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": CallInsight.model_json_schema(),
            },
        )
        parsed = CallInsight.model_validate_json(interaction.output_text)
        parsed.analysis_mode = "gemini"
        parsed.model_name = model
        parsed.prompt_version = PROMPT_VERSION
        return parsed

    try:
        insight = request_insight(prompt)
        grounded = ground_insight(insight, transcript)
        if insight_needs_evidence_repair(insight, grounded):
            repair_payload = evidence_repair_payload(transcript, context, insight, custom_instructions)
            repair_prompt = f"""{SYSTEM_INSTRUCTIONS}

{REPAIR_INSTRUCTIONS}

Return the corrected full JSON result for this payload:
{json.dumps(repair_payload, ensure_ascii=False, default=str)}
"""
            repaired = request_insight(repair_prompt)
            repaired_grounded = ground_insight(repaired, transcript)
            if not insight_needs_evidence_repair(repaired, repaired_grounded):
                grounded = repaired_grounded
    except Exception as exc:
        if is_gemini_permission_denied(exc):
            raise InsightError(
                "Gemini authenticated the key but denied inference access for its Google project (403). "
                "Use a key from a Gemini-enabled project or resolve the project restriction with Google."
            ) from exc
        raise InsightError(f"Gemini analysis failed: {exc}") from exc
    return grounded
