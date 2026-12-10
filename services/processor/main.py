from __future__ import annotations

import math
import json
import mimetypes
import os
import re
import sys
from io import BytesIO
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from dotenv import load_dotenv
from pydantic import BaseModel, Field
from services.processor.object_store import ObjectStore


PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env", override=False)

LEGACY_ROOT = PROJECT_ROOT / "legacy"
if str(LEGACY_ROOT) not in sys.path:
    sys.path.insert(0, str(LEGACY_ROOT))

from core.analysis import InsightError, analyze_with_openai, conservative_keyword_review  # noqa: E402
from core.excel import WorkbookValidationError, analyze_workbook, list_sheet_names, read_sheet  # noqa: E402
from core.gemini import analyze_with_gemini, transcribe_gemini  # noqa: E402
from core.identity import IdentitySource, normalize_phone  # noqa: E402
from core.persistence import _percentages, load_call_insights, overall_insights, upsert_call_insight  # noqa: E402
from core.overall_reporting import build_overall_chart_png, build_overall_excel_report, build_overall_pdf_report  # noqa: E402
from core.recordings import RecordingError, fetch_recording, recording_from_upload  # noqa: E402
from core.reporting import build_excel_report  # noqa: E402
from core.storage import FILES_ROOT, portable_reference, resolve_reference, safe_filename, save_bytes, save_text  # noqa: E402
from core.transcription import TranscriptionError, transcribe_faster_whisper, transcribe_openai  # noqa: E402


app = FastAPI(title="Vibe Processing API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.getenv("API_ORIGINS", "http://localhost:4000").split(",")],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

STORAGE_ROOT = Path(os.getenv("PROCESSOR_STORAGE_DIR", PROJECT_ROOT / ".processor-data")).resolve()
OBJECT_STORE = ObjectStore(STORAGE_ROOT)


class RetrieveRequest(BaseModel):
    call_id: str = Field(min_length=1, max_length=256)
    url: str = Field(min_length=8, max_length=4096)


class TranscriptionRequest(BaseModel):
    asset_id: str = Field(pattern=r"^[a-f0-9-]{36}$")
    call_id: str = Field(default="", max_length=256)
    provider: Literal["gemini", "openai", "local"]
    model: str = Field(min_length=1, max_length=100)
    language: str = Field(default="Auto-detect", max_length=30)


class InsightRequest(BaseModel):
    transcript: str = Field(min_length=1)
    context: dict[str, Any]
    provider: Literal["gemini", "openai", "keyword"]
    model: str = Field(min_length=1, max_length=100)
    dataset_name: str = Field(default="", max_length=512)
    sheet_name: str = Field(default="", max_length=512)
    recording_reference: str = ""
    custom_instructions: str = Field(default="", max_length=5000)


class ExportRequest(BaseModel):
    dataset_name: str
    analyses: list[dict[str, Any]]


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "agent-analyser-processor"}


@app.post("/v1/workbooks/analyse")
async def analyse_uploaded_workbook(
    calling_workbook: UploadFile = File(...),
    agents_workbook: UploadFile | None = File(default=None),
) -> dict[str, Any]:
    calling_bytes = await calling_workbook.read()
    agents_bytes = await agents_workbook.read() if agents_workbook else None
    save_bytes("spreadsheets", calling_workbook.filename or "calling-data.xlsx", calling_bytes)
    OBJECT_STORE.put("workbooks", calling_workbook.filename or "calling-data.xlsx", calling_bytes)
    if agents_workbook and agents_bytes:
        save_bytes("spreadsheets", agents_workbook.filename or "agents-data.xlsx", agents_bytes)
        OBJECT_STORE.put("workbooks", agents_workbook.filename or "agents-data.xlsx", agents_bytes)
    return _analyse_bytes(
        calling_bytes,
        calling_workbook.filename or "calling-data.xlsx",
        agents_bytes,
        agents_workbook.filename if agents_workbook else None,
    )


@app.post("/v1/workbooks/sample")
def analyse_sample_workbook() -> dict[str, Any]:
    candidates = sorted(LEGACY_ROOT.glob("*Calling Data.xlsx"))
    if not candidates:
        raise HTTPException(status_code=404, detail="The project sample workbook is unavailable.")
    calling_path = candidates[0]
    agents_path = LEGACY_ROOT / "In-Active Data.xlsx"
    calling_bytes = calling_path.read_bytes()
    agents_bytes = agents_path.read_bytes() if agents_path.exists() else None
    save_bytes("spreadsheets", calling_path.name, calling_bytes)
    if agents_bytes:
        save_bytes("spreadsheets", agents_path.name, agents_bytes)
    return _analyse_bytes(
        calling_bytes,
        calling_path.name,
        agents_bytes,
        agents_path.name if agents_path.exists() else None,
    )


@app.post("/v1/recordings/retrieve")
def retrieve_recording(request: RetrieveRequest) -> dict[str, Any]:
    try:
        asset = fetch_recording(request.call_id, request.url)
        save_bytes("audio", f"{request.call_id}_{asset.filename}", asset.content)
        asset_id = OBJECT_STORE.put("audio", asset.filename, asset.content)
        return {
            "asset_id": asset_id,
            "filename": asset.filename,
            "mime_type": asset.mime_type,
            "size_bytes": len(asset.content),
            "source": asset.source,
        }
    except RecordingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/recordings/upload")
async def upload_recording(call_id: str = Form(...), audio: UploadFile = File(...)) -> dict[str, Any]:
    content = await audio.read()
    try:
        asset = recording_from_upload(call_id, audio.filename or "recording.bin", content, audio.content_type)
        save_bytes("audio", f"{call_id}_{asset.filename}", asset.content)
        asset_id = OBJECT_STORE.put("audio", asset.filename, asset.content)
        return {
            "asset_id": asset_id,
            "filename": asset.filename,
            "mime_type": asset.mime_type,
            "size_bytes": len(asset.content),
            "source": asset.source,
        }
    except RecordingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


AUDIO_MEDIA_TYPES = {
    ".mp3": "audio/mpeg",
    ".mpga": "audio/mpeg",
    ".mpeg": "audio/mpeg",
    ".mpg": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
}


@app.get("/v1/recordings/{asset_id}/audio")
def recording_audio(asset_id: str) -> Response:
    """Return a stored recording so the web app can play it back."""
    if not re.fullmatch(r"[a-f0-9-]{36}", asset_id):
        raise HTTPException(status_code=404, detail="The audio asset is unavailable.")
    try:
        filename, content = OBJECT_STORE.get("audio", asset_id)
    except Exception as exc:  # local FileNotFoundError or S3 missing key
        raise HTTPException(status_code=404, detail="The audio asset is unavailable. Retrieve the recording again.") from exc
    media_type = AUDIO_MEDIA_TYPES.get(Path(filename).suffix.lower()) or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    header_name = safe_filename(filename, "recording").encode("ascii", "ignore").decode("ascii") or "recording"
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'inline; filename="{header_name}"'},
    )


@app.post("/v1/transcriptions")
def transcribe(request: TranscriptionRequest) -> dict[str, Any]:
    try:
        filename, content = OBJECT_STORE.get("audio", request.asset_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="The audio asset is unavailable. Upload or retrieve it again.") from exc
    language = None if request.language == "Auto-detect" else request.language
    try:
        if request.provider == "gemini":
            result = transcribe_gemini(content, filename, os.getenv("GEMINI_API_KEY", ""), request.model, language)
        elif request.provider == "openai":
            result = transcribe_openai(content, filename, os.getenv("OPENAI_API_KEY", ""), request.model, language)
        else:
            result = transcribe_faster_whisper(content, filename, request.model, language)
        transcript = result.as_session_dict()
        transcript_name = request.call_id or request.asset_id
        save_text("transcripts", f"{transcript_name}_transcript.txt", result.text)
        save_text(
            "transcripts",
            f"{transcript_name}_transcript.json",
            json.dumps(transcript, ensure_ascii=False, indent=2, default=str),
        )
        return transcript
    except (TranscriptionError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/v1/insights")
def generate_insight(request: InsightRequest) -> dict[str, Any]:
    context = _legacy_context(request.context)
    try:
        if request.provider == "gemini":
            insight = analyze_with_gemini(
                request.transcript,
                context,
                os.getenv("GEMINI_API_KEY", ""),
                request.model,
                request.custom_instructions,
            )
        elif request.provider == "openai":
            insight = analyze_with_openai(
                request.transcript,
                context,
                os.getenv("OPENAI_API_KEY", ""),
                request.model,
                request.custom_instructions,
            )
        else:
            insight = conservative_keyword_review(request.transcript, context.get("source_reference", "Transcript"))
        call_id = str(context.get("call_id") or "agent")
        transcript_path = save_text("transcripts", f"{call_id}_transcript.txt", request.transcript)
        transcript_record_path = save_text(
            "transcripts",
            f"{call_id}_transcript_record.json",
            json.dumps(
                {
                    "dataset_name": request.dataset_name,
                    "sheet_name": request.sheet_name,
                    "metadata": context,
                    "recording_reference": request.recording_reference,
                    "transcript": request.transcript,
                },
                ensure_ascii=False,
                indent=2,
                default=str,
            ),
        )
        record_key = upsert_call_insight(
            request.dataset_name,
            request.sheet_name,
            context,
            insight,
            transcript_reference=portable_reference(transcript_path),
            recording_reference=request.recording_reference,
        )
        insight_payload = insight.model_dump(mode="json")
        agent_name = str(context.get("agent") or "agent")
        report_name = _safe_report_name(f"{agent_name}_{call_id}")
        saved_payload = {
            "recording_key": record_key,
            "dataset_name": request.dataset_name,
            "sheet_name": request.sheet_name,
            "metadata": context,
            "recording_reference": request.recording_reference,
            "transcript_reference": portable_reference(transcript_record_path),
            "transcript": request.transcript,
            "insight": insight_payload,
        }
        encoded_payload = json.dumps(saved_payload, ensure_ascii=False, indent=2, default=str)
        save_text("insights", f"{report_name}_insight.json", encoded_payload)
        save_text("json", f"{report_name}_result.json", encoded_payload)
        _save_overall_artifacts(request.dataset_name, request.sheet_name)
        return insight_payload
    except (InsightError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/v1/insights/overall")
def saved_overall_insights(dataset_name: str = "", sheet_name: str = "") -> dict[str, Any]:
    records = _saved_insight_records(dataset_name, sheet_name)
    result = overall_insights(records)
    payload = _overall_payload(result)
    if dataset_name or sheet_name:
        _save_overall_artifacts(dataset_name, sheet_name)
    return payload


@app.get("/v1/insights/saved")
def saved_individual_insights(dataset_name: str = "", sheet_name: str = "") -> dict[str, Any]:
    analyses: list[dict[str, Any]] = []
    for record in _saved_insight_records(dataset_name, sheet_name):
        call_id = str(record.get("call_id") or "")
        analyses.append({
            "call_id": call_id,
            "metadata": {
                "callId": call_id,
                "originalCallId": str(record.get("original_call_id") or call_id),
                "agent": str(record.get("agent") or ""),
                "agentId": str(record.get("agent_id") or ""),
                "process": str(record.get("process") or ""),
                "callerNo": str(record.get("caller_no") or ""),
                "callerMasked": "",
                "callDate": None,
                "durationSeconds": None,
                "status": "Answered",
                "hasRecording": bool(record.get("recording_reference")),
                "identityStatus": str(record.get("identity_status") or "not_attempted"),
                "identitySource": str(record.get("identity_source") or ""),
                "sourceReference": str(record.get("source_reference") or ""),
            },
            "transcript": _load_saved_transcript(record),
            "insight": record.get("insight") or {},
            "updated_at_utc": str(record.get("updated_at_utc") or ""),
        })
    return {"analyses": analyses}


def _overall_payload(result) -> dict[str, Any]:
    distribution = result.frame.set_index("Category")
    categories: list[dict[str, Any]] = []
    for category, category_records in result.records_by_category.items():
        categories.append({
            "category": category,
            "count": len(category_records),
            "percentage": float(distribution.loc[category, "Distribution %"]),
            "agents": [
                {
                    "call_id": str(record.get("call_id") or ""),
                    "agent": str(record.get("agent") or "Manual identity review"),
                    "agent_id": str(record.get("agent_id") or ""),
                    "caller_no": str(record.get("caller_no") or ""),
                    "identity_status": str(record.get("identity_status") or "not_attempted"),
                    "confidence_score": int(record.get("primary_confidence") or 0),
                    "summary": str(record.get("summary") or ""),
                }
                for record in category_records
            ],
        })
    secondary_counts = result.secondary_counts or {category: 0 for category in result.records_by_category}
    secondary_total = sum(secondary_counts.values())
    secondary_percentages = _percentages(secondary_counts, secondary_total)
    return {
        "secondary_categories": [
            {"category": category, "count": count, "percentage": secondary_percentages[category]}
            for category, count in secondary_counts.items()
        ],
        "agents_with_secondary": result.agents_with_secondary,
        "analysed_agents": result.analysed_agents,
        "classified_agents": result.eligible_agents,
        "inconclusive_agents": result.inconclusive_agents,
        "identity_review_records": result.identity_review_records,
        "review_records": [
            {
                "call_id": str(record.get("call_id") or ""),
                "agent": str(record.get("agent") or ""),
                "caller_no": str(record.get("caller_no") or ""),
                "category": str(record.get("primary_category") or "Inconclusive"),
                "confidence_score": int(record.get("primary_confidence") or 0),
                "summary": str(record.get("summary") or ""),
            }
            for record in result.identity_review_items
        ],
        "categories": categories,
    }


@app.get("/v1/insights/overall/export")
def export_saved_overall_insights(
    dataset_name: str = "",
    sheet_name: str = "",
    format: Literal["xlsx", "pdf"] = "xlsx",
) -> Response:
    result = overall_insights(_saved_insight_records(dataset_name, sheet_name))
    safe_name = "".join(
        character if character.isalnum() or character in "-_" else "_"
        for character in (dataset_name.rsplit(".", 1)[0] or "agent_analysis")
    )
    if format == "pdf":
        content = build_overall_pdf_report(result, dataset_name, sheet_name)
        filename = f"{safe_name}_overall_insights.pdf"
        media_type = "application/pdf"
    else:
        content = build_overall_excel_report(result, dataset_name, sheet_name)
        filename = f"{safe_name}_overall_insights.xlsx"
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    save_bytes("reports", filename, content)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/v1/export/xlsx")
def export_xlsx(request: ExportRequest) -> Response:
    insights: dict[str, Any] = {}
    rows: list[dict[str, Any]] = []
    for analysis in request.analyses:
        call_id = str(analysis.get("callId") or "")
        if not call_id or not isinstance(analysis.get("insight"), dict):
            continue
        insights[call_id] = analysis["insight"]
        metadata = analysis.get("metadata") or {}
        rows.append({
            "_call_id": call_id,
            "_original_call_id": metadata.get("originalCallId", call_id),
            "_agent": metadata.get("agent", ""),
            "_agent_id": metadata.get("agentId", ""),
            "_process": metadata.get("process", ""),
            "_identity_status": metadata.get("identityStatus", "not_attempted"),
            "_identity_source": metadata.get("identitySource", ""),
            "_source_reference": metadata.get("sourceReference", ""),
            "_dialer_agent": metadata.get("agent", ""),
            "_call_date": metadata.get("callDate"),
            "_status": metadata.get("status", ""),
        })
    import pandas as pd

    normalized = pd.DataFrame(rows)
    content = build_excel_report(insights, normalized, {})
    safe_name = "".join(character if character.isalnum() or character in "-_" else "_" for character in request.dataset_name.rsplit(".", 1)[0]) or "agent_analysis"
    save_bytes("reports", f"{safe_name}_analysis.xlsx", content)
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_analysis.xlsx"'},
    )


def _analyse_bytes(
    calling_bytes: bytes,
    calling_name: str,
    agents_bytes: bytes | None,
    agents_name: str | None,
) -> dict[str, Any]:
    agents_raw = None
    try:
        sheets = list_sheet_names(calling_bytes, calling_name)
        sheet_name = sheets[0]
        identity_sources: list[IdentitySource] = []
        if agents_bytes and agents_name:
            agents_sheet = list_sheet_names(agents_bytes, agents_name)[0]
            agents_raw = read_sheet(agents_bytes, agents_name, agents_sheet)
            identity_sources.append(
                IdentitySource(
                    name=agents_name,
                    sheet_name=agents_sheet,
                    raw=agents_raw,
                )
            )
        result = analyze_workbook(
            calling_bytes,
            calling_name,
            sheet_name,
            identity_sources=identity_sources,
        )
    except WorkbookValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    source_columns = _overall_source_columns(result.normalized.columns)
    workforce = _workforce_rows(agents_raw) if agents_raw is not None else []
    workforce_by_phone = {
        phone_key: member
        for member in workforce
        for phone_key in member.get("_phone_keys", [])
    }
    eligible = result.normalized[
        result.normalized["_status"].astype(str).str.strip().str.casefold().eq("answered")
        & result.normalized["_has_recording_link"].fillna(False)
    ].copy()
    recordings: list[dict[str, Any]] = []
    for _, row in eligible.iterrows():
        member = workforce_by_phone.get(normalize_phone(row.get("_caller_phone_key")), {})
        duration = row.get("_talk_seconds")
        if duration is None or (isinstance(duration, float) and math.isnan(duration)):
            duration = row.get("_handling_seconds")
        recordings.append({
            "call_id": _text(row.get("_call_id")),
            "original_call_id": _text(row.get("_original_call_id")),
            "agent": _text(row.get("_agent")),
            "agent_id": _text(row.get("_agent_id")),
            "process": _text(row.get("_process")),
            "caller_no": _text(row.get("_caller_phone_key")),
            "caller_masked": _text(row.get("_caller_phone_masked")),
            "call_date": _text(row.get("_call_date")) or None,
            "duration_seconds": _number_or_none(duration),
            "status": _text(row.get("_status")),
            "has_recording": bool(row.get("_has_recording_link", False)),
            "identity_status": _text(row.get("_identity_status")) or "not_attempted",
            "identity_source": _text(row.get("_identity_source")),
            "source_reference": _text(row.get("_source_reference")),
            "recording_url": _text(row.get("_recording_url")) or None,
            # Optional workforce context is carried as recording metadata so
            # Overall Insights can enrich its view without changing storage or
            # the transcription/analysis workflow.
            "overall_agent": member.get("agent") or _text(row.get(source_columns.get("overall_agent"))) or None,
            "overall_agent_id": member.get("agent_id") or _text(row.get(source_columns.get("overall_agent_id"))) or None,
            "tenure_days": member.get("tenure_days") if member else _number_or_none(row.get(source_columns.get("tenure_days"))),
            "last_known_process": member.get("last_known_process") or _text(row.get(source_columns.get("last_known_process"))) or None,
            "team_leader": member.get("team_leader") or _text(row.get(source_columns.get("team_leader"))) or None,
            "assistant_manager": member.get("assistant_manager") or _text(row.get(source_columns.get("assistant_manager"))) or None,
            "exit_type": member.get("exit_type") or _display_exit_type(row.get(source_columns.get("exit_type"))) or None,
        })
    metrics = dict(result.metrics)
    metrics.update({
        "source_rows": result.metrics.get("rows", len(result.normalized)),
        "rows": len(recordings),
        "answered": len(recordings),
        "unanswered": 0,
        "recording_links": len(recordings),
        "agents": int(eligible["_agent"].replace("", None).dropna().nunique()),
        "workforce_agents": len(workforce),
    })
    return {
        "name": result.name,
        "sheet_name": result.sheet_name,
        "metrics": _json_safe(metrics),
        "warnings": result.warnings,
        "recordings": recordings,
        "workforce": [{key: value for key, value in member.items() if key != "_phone_keys"} for member in workforce],
    }


def _overall_source_columns(columns: Any) -> dict[str, str | None]:
    normalized = {
        re.sub(r"[^a-z0-9]+", " ", str(column).strip().casefold()).strip(): str(column)
        for column in columns
        if not str(column).startswith("_")
    }
    aliases = {
        "overall_agent": ("name of employee", "emp name", "employee name", "agent name", "agent", "employee"),
        "overall_agent_id": ("emp id", "employee id", "agent id", "employee code", "e code"),
        "tenure_days": ("tenure days", "tenure day", "tenure"),
        "last_known_process": ("last known process", "process", "process name", "campaign", "department"),
        "team_leader": ("team leader", "tl", "reporting team leader"),
        "assistant_manager": ("asst manager", "assistant manager", "manager"),
        "exit_type": ("exit type", "separation type", "departure type"),
        "phone": ("phone number", "phone no", "mobile number", "mobile no", "contact no", "contact number"),
    }
    return {
        field: next((normalized[alias] for alias in field_aliases if alias in normalized), None)
        for field, field_aliases in aliases.items()
    }


def _display_exit_type(value: Any) -> str:
    exit_type = _text(value)
    return "Ask to Leave" if exit_type.casefold() == "other" else exit_type


def _workforce_rows(raw: Any) -> list[dict[str, Any]]:
    columns = _overall_source_columns(raw.columns)
    rows: list[dict[str, Any]] = []
    exit_type_column = columns.get("exit_type")
    uses_exit_records = bool(exit_type_column and any(_text(value) for value in raw[exit_type_column]))
    by_key: dict[str, dict[str, Any]] = {}
    for index, row in raw.iterrows():
        agent = _text(row.get(columns.get("overall_agent")))
        agent_id = _text(row.get(columns.get("overall_agent_id")))
        phone_key = normalize_phone(row.get(columns.get("phone")))
        exit_type = _display_exit_type(row.get(columns.get("exit_type")))
        if not agent and not agent_id:
            continue
        # The Exit Data sheet also contains incomplete lookup rows. An exit
        # record is complete only when Exit Type is populated.
        if uses_exit_records and not exit_type:
            continue
        key = (f"id:{agent_id.casefold()}" if agent_id else f"phone:{phone_key}" if phone_key else f"name:{agent.casefold()}")
        # The sheet can hold one row per call (CDR columns), so an employee may
        # repeat. Each employee is counted once; every phone number they appear
        # with still maps back to them for recording enrichment.
        existing = by_key.get(key)
        if existing is not None:
            if phone_key and phone_key not in existing["_phone_keys"]:
                existing["_phone_keys"].append(phone_key)
            continue
        by_key[key] = {
            "agent": agent or "Employee name unavailable",
            "agent_id": agent_id,
            "tenure_days": _number_or_none(row.get(columns.get("tenure_days"))),
            "last_known_process": _text(row.get(columns.get("last_known_process"))) or None,
            "team_leader": _text(row.get(columns.get("team_leader"))) or None,
            "assistant_manager": _text(row.get(columns.get("assistant_manager"))) or None,
            "exit_type": exit_type,
            "source_reference": f"Exit Data!row {int(index) + 2}",
            "_phone_keys": [phone_key] if phone_key else [],
        }
    rows.extend(by_key.values())
    return rows


def _legacy_context(value: dict[str, Any]) -> dict[str, Any]:
    return {
        "call_id": value.get("callId", ""),
        "original_call_id": value.get("originalCallId", value.get("callId", "")),
        "agent": value.get("agent", ""),
        "agent_id": value.get("agentId", ""),
        "process": value.get("process", ""),
        "caller_no": value.get("callerNo", ""),
        "identity_status": value.get("identityStatus", "not_attempted"),
        "identity_source": value.get("identitySource", ""),
        "source_reference": value.get("sourceReference", ""),
        "call_date": value.get("callDate"),
        "status": value.get("status", ""),
    }


def _saved_insight_records(dataset_name: str, sheet_name: str) -> list[dict[str, Any]]:
    records = load_call_insights()
    if dataset_name:
        records = [record for record in records if str(record.get("dataset_name") or "") == dataset_name]
    if sheet_name:
        records = [record for record in records if str(record.get("sheet_name") or "") == sheet_name]
    return records


def _save_overall_artifacts(dataset_name: str, sheet_name: str) -> None:
    result = overall_insights(_saved_insight_records(dataset_name, sheet_name))
    safe_name = _safe_report_name(dataset_name.rsplit(".", 1)[0] or "agent_analysis")
    payload = {
        "dataset_name": dataset_name,
        "sheet_name": sheet_name,
        **_overall_payload(result),
    }
    encoded = json.dumps(payload, ensure_ascii=False, indent=2, default=str)
    save_text("overall-insights", f"{safe_name}_overall_insights.json", encoded)
    save_text("json", f"{safe_name}_overall_insights.json", encoded)
    save_bytes("charts", f"{safe_name}_overall_insights.png", build_overall_chart_png(result))
    save_bytes("reports", f"{safe_name}_overall_insights.xlsx", build_overall_excel_report(result, dataset_name, sheet_name))
    save_bytes("reports", f"{safe_name}_overall_insights.pdf", build_overall_pdf_report(result, dataset_name, sheet_name))


def _safe_report_name(value: str) -> str:
    return "".join(character if character.isalnum() or character in "-_" else "_" for character in value) or "agent_analysis"


def _load_saved_transcript(record: dict[str, Any]) -> dict[str, Any]:
    call_id = str(record.get("call_id") or "")
    candidates: list[Path] = []
    # The stored reference may be relative to FILES_ROOT or an absolute path
    # saved on another machine; resolve_reference handles both.
    reference = resolve_reference(record.get("transcript_reference"))
    if reference is not None:
        candidates.append(reference)
    clean_call_id = safe_filename(call_id, "recording")
    for pattern in ("_transcript*.json", "_transcript*.txt"):
        candidates.extend(FILES_ROOT.glob(f"*/transcripts/{clean_call_id}{pattern}"))
    candidates = sorted({path.resolve() for path in candidates if path.is_file()}, key=lambda path: path.stat().st_mtime, reverse=True)
    for path in candidates:
        try:
            if path.suffix.casefold() == ".json":
                payload = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(payload, dict) and isinstance(payload.get("text"), str):
                    return payload
                if isinstance(payload, dict) and isinstance(payload.get("transcript"), str):
                    return {
                        "text": payload["transcript"],
                        "provider": "saved",
                        "model": "saved transcript",
                        "language": None,
                        "speaker_aware": False,
                        "segments": [],
                    }
            else:
                return {
                    "text": path.read_text(encoding="utf-8"),
                    "provider": "saved",
                    "model": "saved transcript",
                    "language": None,
                    "speaker_aware": False,
                    "segments": [],
                }
        except (OSError, json.JSONDecodeError):
            continue
    return {
        "text": "",
        "provider": "saved",
        "model": "transcript unavailable",
        "language": None,
        "speaker_aware": False,
        "segments": [],
    }


def _text(value: Any) -> str:
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return ""
    return str(value).strip()


def _number_or_none(value: Any) -> float | None:
    if value is None or value is ...:
        return None
    try:
        if bool(value is not None and math.isnan(float(value))):
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def _json_safe(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if hasattr(value, "item"):
        return _json_safe(value.item())
    if isinstance(value, float) and math.isnan(value):
        return None
    return value
