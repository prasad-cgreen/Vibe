from __future__ import annotations

from typing import Any

import streamlit as st

from core.constants import (
    DEFAULT_ANALYSIS_MODEL,
    DEFAULT_TRANSCRIPTION_MODEL,
    LOCAL_TRANSCRIPTION_PROVIDER,
    OPENAI_TRANSCRIPTION_PROVIDER,
)


DEFAULTS: dict[str, Any] = {
    "dataset_name": None,
    "sheet_name": None,
    "source_bytes": None,
    "workbook_result": None,
    "recordings": dict,
    "recording_errors": dict,
    "transcripts": dict,
    "insights": dict,
    "reviews": dict,
    "privacy_mode": True,
    "openai_api_key": "",
    "gemini_api_key": "",
    "transcription_model": DEFAULT_TRANSCRIPTION_MODEL,
    "analysis_model": DEFAULT_ANALYSIS_MODEL,
    "gemini_transcription_model": "gemini-3.5-transcribe",
    "gemini_analysis_model": "gemini-3.8-flash",
    "transcription_provider": "Gemini 3.5 Transcribe",
    "analysis_provider": "Gemini 3.8 Flash",
    "selected_call_ids": list,
    "focused_call_id": None,
    "custom_analysis_prompt": (
        "Identify evidence-backed departure intent, reasons for leaving, workplace concerns, "
        "salary or benefits issues, management challenges, workload, scheduling, career growth, "
        "job satisfaction, and useful follow-up questions."
    ),
    "prompt_messages": list,
    "storage_log": list,
    "saved_paths": dict,
    "overall_category_filter": None,
    "overall_chart_epoch": 0,
}


def initialize_state() -> None:
    for key, default in DEFAULTS.items():
        if key not in st.session_state:
            st.session_state[key] = default() if callable(default) else default
    if st.session_state.get("transcription_model") == "gpt-4o-transcribe-diarize":
        st.session_state.transcription_model = DEFAULT_TRANSCRIPTION_MODEL
    legacy_provider = st.session_state.get("transcription_provider")
    if legacy_provider == "OpenAI diarization":
        st.session_state.transcription_provider = OPENAI_TRANSCRIPTION_PROVIDER
    elif legacy_provider == "OpenAI-whisper":
        st.session_state.transcription_provider = LOCAL_TRANSCRIPTION_PROVIDER


def reset_workspace() -> None:
    for key in (
        "dataset_name",
        "sheet_name",
        "source_bytes",
        "workbook_result",
        "recordings",
        "recording_errors",
        "transcripts",
        "insights",
        "reviews",
        "selected_call_ids",
        "focused_call_id",
        "storage_log",
        "saved_paths",
        "overall_category_filter",
        "overall_chart_epoch",
    ):
        default = DEFAULTS[key]
        st.session_state[key] = default() if callable(default) else default


def has_dataset() -> bool:
    return st.session_state.get("workbook_result") is not None


def get_call_row(call_id: str):
    result = st.session_state.get("workbook_result")
    if result is None:
        return None
    rows = result.normalized[result.normalized["_call_id"] == call_id]
    return None if rows.empty else rows.iloc[0]


def safe_call_context(call_id: str) -> dict[str, Any]:
    row = get_call_row(call_id)
    if row is None:
        return {"call_id": call_id}
    call_date = row.get("_call_date")
    return {
        "call_id": call_id,
        "original_call_id": row.get("_original_call_id", call_id),
        "agent": row.get("_agent", ""),
        "agent_id": row.get("_agent_id", ""),
        "process": row.get("_process", ""),
        "identity_status": row.get("_identity_status", "not_attempted"),
        "identity_source": row.get("_identity_source", ""),
        "identity_source_reference": row.get("_identity_source_reference", ""),
        "dialer_agent": row.get("_dialer_agent", ""),
        "call_date": call_date.isoformat() if getattr(call_date, "isoformat", None) else str(call_date or ""),
        "status": row.get("_status", ""),
        "talk_seconds": row.get("_talk_seconds"),
        "handling_seconds": row.get("_handling_seconds"),
        "hangup_by": row.get("_hangup_by", ""),
        "disposition": row.get("_disposition", ""),
        "source_reference": row.get("_source_reference", ""),
        "metadata_warning": (
            "Call and identity metadata are context only. They are not transcript evidence and cannot establish "
            "departure intent or increase confidence."
        ),
    }

