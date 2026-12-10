from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta
from io import BytesIO
from pathlib import Path
from typing import Any

import pandas as pd

from core.constants import FIELD_ALIASES, MAX_EXCEL_BYTES
from core.identity import IdentitySource, match_call_identities


class WorkbookValidationError(ValueError):
    """Raised when an uploaded workbook cannot be safely processed."""


@dataclass
class WorkbookResult:
    name: str
    sheet_name: str
    raw: pd.DataFrame
    normalized: pd.DataFrame
    profile: pd.DataFrame
    mapping: dict[str, str | None]
    metrics: dict[str, Any]
    warnings: list[str]
    identity_sources: list[IdentitySource] = field(default_factory=list)


def _normalized_name(value: object) -> str:
    text = str(value).strip().lower()
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def validate_workbook_upload(file_bytes: bytes, filename: str) -> None:
    suffix = Path(filename).suffix.lower()
    if suffix not in {".xlsx", ".xlsm", ".csv"}:
        raise WorkbookValidationError("Upload an .xlsx, .xlsm, or .csv file.")
    if not file_bytes:
        raise WorkbookValidationError("The uploaded workbook is empty.")
    if len(file_bytes) > MAX_EXCEL_BYTES:
        raise WorkbookValidationError("The workbook exceeds the 100 MB application limit.")
    if suffix != ".csv" and not file_bytes.startswith(b"PK"):
        raise WorkbookValidationError("The file does not appear to be a valid modern Excel workbook.")


def list_sheet_names(file_bytes: bytes, filename: str) -> list[str]:
    validate_workbook_upload(file_bytes, filename)
    if Path(filename).suffix.lower() == ".csv":
        return ["CSV data"]
    try:
        with pd.ExcelFile(BytesIO(file_bytes), engine="openpyxl") as workbook:
            return list(workbook.sheet_names)
    except Exception as exc:  # pandas/openpyxl expose several parser errors
        raise WorkbookValidationError(f"Could not read the workbook: {exc}") from exc


def _identifier_columns(columns: list[object]) -> dict[str, str]:
    tokens = ("id", "phone", "mobile", "caller", "contact", "did", "e164", "number", "employee code", "e code")
    return {str(column): "string" for column in columns if any(token in _normalized_name(column) for token in tokens)}


def read_sheet(file_bytes: bytes, filename: str, sheet_name: str) -> pd.DataFrame:
    validate_workbook_upload(file_bytes, filename)
    try:
        if Path(filename).suffix.lower() == ".csv":
            try:
                dataframe = pd.read_csv(BytesIO(file_bytes), encoding="utf-8-sig", dtype=str)
            except UnicodeDecodeError:
                dataframe = pd.read_csv(BytesIO(file_bytes), encoding="cp1252", dtype=str)
        else:
            header = pd.read_excel(BytesIO(file_bytes), sheet_name=sheet_name, nrows=0, engine="openpyxl")
            dtype = _identifier_columns(list(header.columns))
            dataframe = pd.read_excel(
                BytesIO(file_bytes),
                sheet_name=sheet_name,
                engine="openpyxl",
                dtype=dtype or None,
            )
    except Exception as exc:
        raise WorkbookValidationError(f"Could not read sheet '{sheet_name}': {exc}") from exc

    dataframe.columns = [str(column).strip() for column in dataframe.columns]
    dataframe = dataframe.dropna(how="all").reset_index(drop=True)
    if dataframe.empty:
        raise WorkbookValidationError(f"Sheet '{sheet_name}' contains no data rows.")
    if dataframe.columns.duplicated().any():
        duplicates = dataframe.columns[dataframe.columns.duplicated()].tolist()
        raise WorkbookValidationError(f"Duplicate column names are not supported: {duplicates}")
    return dataframe


def guess_field_mapping(columns: list[str]) -> dict[str, str | None]:
    normalized = {_normalized_name(column): column for column in columns}
    mapping: dict[str, str | None] = {}
    for field, aliases in FIELD_ALIASES.items():
        mapping[field] = next((normalized[alias] for alias in aliases if alias in normalized), None)
    return mapping


def duration_seconds(value: object) -> float | None:
    if value is None or (not isinstance(value, (time, timedelta)) and pd.isna(value)):
        return None
    if isinstance(value, timedelta):
        return value.total_seconds()
    if isinstance(value, time):
        return float(value.hour * 3600 + value.minute * 60 + value.second)
    if isinstance(value, (int, float)):
        # Excel represents time-only values as a fraction of a day.
        return float(value) * 86400 if 0 <= float(value) < 1 else float(value)
    text = str(value).strip()
    if not text:
        return None
    try:
        return pd.to_timedelta(text).total_seconds()
    except (ValueError, TypeError):
        return None


def _safe_string(value: object, fallback: str) -> str:
    if value is None or pd.isna(value):
        return fallback
    text = str(value).strip()
    return text if text else fallback


def normalize_dataframe(raw: pd.DataFrame, mapping: dict[str, str | None], sheet_name: str) -> pd.DataFrame:
    normalized = raw.copy()
    normalized["_excel_row"] = normalized.index + 2

    call_id_col = mapping.get("call_id")
    if call_id_col:
        normalized["_original_call_id"] = [
            _safe_string(value, f"row-{row_number:06d}")
            for value, row_number in zip(normalized[call_id_col], normalized["_excel_row"], strict=True)
        ]
    else:
        normalized["_original_call_id"] = normalized["_excel_row"].map(lambda row: f"row-{row:06d}")
    duplicate_ids = normalized["_original_call_id"].duplicated(keep=False)
    normalized["_call_id"] = normalized["_original_call_id"]
    normalized.loc[duplicate_ids, "_call_id"] = normalized.loc[duplicate_ids].apply(
        lambda row: f"{row['_original_call_id']}::row-{int(row['_excel_row']):06d}",
        axis=1,
    )

    for logical, target in [
        ("agent", "_agent"),
        ("agent_id", "_agent_id"),
        ("process", "_process"),
        ("status", "_status"),
        ("recording_url", "_recording_url"),
        ("hangup_by", "_hangup_by"),
        ("disposition", "_disposition"),
    ]:
        source = mapping.get(logical)
        normalized[target] = normalized[source].map(lambda value: _safe_string(value, "")) if source else ""

    normalized["_dialer_agent"] = normalized["_agent"]
    normalized["_dialer_agent_id"] = normalized["_agent_id"]
    normalized["_dialer_process"] = normalized["_process"]
    normalized["_identity_status"] = "not_attempted"
    normalized["_identity_source"] = ""
    normalized["_identity_source_reference"] = ""
    normalized["_identity_process"] = ""
    normalized["_identity_candidate_count"] = 0

    date_col = mapping.get("call_date")
    normalized["_call_date"] = pd.to_datetime(normalized[date_col], errors="coerce") if date_col else pd.NaT

    for logical, target in [
        ("talk_time", "_talk_seconds"),
        ("handling_time", "_handling_seconds"),
        ("wrap_time", "_wrap_seconds"),
        ("answer_time", "_answer_seconds"),
    ]:
        source = mapping.get(logical)
        normalized[target] = normalized[source].map(duration_seconds) if source else pd.NA

    normalized["_has_recording_link"] = normalized["_recording_url"].map(_is_public_url_shape)
    normalized["_source_reference"] = normalized["_excel_row"].map(lambda row: f"{sheet_name}!row {row}")
    normalized["_meaningful_connect"] = normalized["_talk_seconds"].fillna(0).ge(30)
    return normalized


def _is_public_url_shape(value: object) -> bool:
    text = str(value or "").strip()
    return bool(re.fullmatch(r"https?://[^\s/]+(?:/[^\s]*)?", text, flags=re.IGNORECASE))


def dataframe_profile(raw: pd.DataFrame) -> pd.DataFrame:
    sensitive_tokens = ("phone", "mobile", "caller", "contact", "e164", "recording", "url", "did")
    rows = []
    for column in raw.columns:
        series = raw[column]
        populated = int(series.notna().sum())
        is_sensitive = any(token in _normalized_name(column) for token in sensitive_tokens)
        rows.append(
            {
                "Column": column,
                "Type": str(series.dtype),
                "Populated": populated,
                "Missing": int(series.isna().sum()),
                "Missing %": round(series.isna().mean() * 100, 1),
                "Unique": int(series.nunique(dropna=True)),
                "Sensitivity": "Sensitive" if is_sensitive else "Standard",
            }
        )
    return pd.DataFrame(rows)


def _metrics(normalized: pd.DataFrame) -> dict[str, Any]:
    statuses = normalized["_status"].str.lower()
    answered = int(statuses.eq("answered").sum())
    agents = normalized["_agent"].replace("", pd.NA).dropna().nunique()
    dates = normalized["_call_date"].dropna()
    return {
        "rows": len(normalized),
        "agents": int(agents),
        "answered": answered,
        "unanswered": int(statuses.eq("unanswered").sum()),
        "answer_rate": answered / len(normalized) if len(normalized) else 0.0,
        "recording_links": int(normalized["_has_recording_link"].sum()),
        "meaningful_connects": int(normalized["_meaningful_connect"].sum()),
        "date_min": dates.min() if not dates.empty else None,
        "date_max": dates.max() if not dates.empty else None,
    }


def _quality_warnings(raw: pd.DataFrame, normalized: pd.DataFrame, mapping: dict[str, str | None]) -> list[str]:
    warnings: list[str] = []
    if not mapping.get("agent") and not mapping.get("agent_id"):
        warnings.append("No agent name or agent ID column was detected.")
    if not mapping.get("recording_url"):
        warnings.append("No recording URL column was detected; recordings must be uploaded manually.")
    if not mapping.get("caller_phone"):
        warnings.append("No caller phone column was detected, so identity matching cannot be performed.")
    if normalized["_original_call_id"].duplicated().any():
        warnings.append(
            "Duplicate call IDs were found. Stable row-qualified record keys were created to preserve transcript and insight traceability."
        )
    call_id_column = mapping.get("call_id")
    if call_id_column:
        original = raw[call_id_column]
        if pd.api.types.is_numeric_dtype(original) and original.dropna().abs().ge(10**15).any():
            warnings.append("Call IDs exceed Excel's safe numeric precision. Export future IDs as text.")
    empty_columns = [column for column in raw.columns if raw[column].isna().all()]
    if empty_columns:
        warnings.append(f"{len(empty_columns)} columns are completely empty and should not be used as model features.")
    constant_columns = [column for column in raw.columns if raw[column].nunique(dropna=True) <= 1]
    if constant_columns:
        warnings.append(f"{len(constant_columns)} columns have no variation in this file.")
    rating_columns = [column for column in raw.columns if "rating" in _normalized_name(column)]
    if rating_columns and all(raw[column].nunique(dropna=True) <= 1 for column in rating_columns):
        warnings.append("Rating fields are constant or empty, so they are not valid behaviour labels.")
    warnings.append("Operational call outcomes must not be treated as evidence of resignation intent without transcript support.")
    return warnings


def analyze_workbook(
    file_bytes: bytes,
    filename: str,
    sheet_name: str,
    mapping_override: dict[str, str | None] | None = None,
    identity_sources: list[IdentitySource] | None = None,
) -> WorkbookResult:
    raw = read_sheet(file_bytes, filename, sheet_name)
    mapping = guess_field_mapping(list(raw.columns))
    if mapping_override:
        mapping.update(mapping_override)
    normalized = normalize_dataframe(raw, mapping, sheet_name)
    normalized, identity_metrics, identity_warnings = match_call_identities(
        normalized,
        mapping.get("caller_phone"),
        identity_sources or [],
    )
    metrics = _metrics(normalized)
    metrics.update(identity_metrics)
    return WorkbookResult(
        name=filename,
        sheet_name=sheet_name,
        raw=raw,
        normalized=normalized,
        profile=dataframe_profile(raw),
        mapping=mapping,
        metrics=metrics,
        warnings=_quality_warnings(raw, normalized, mapping) + identity_warnings,
        identity_sources=list(identity_sources or []),
    )


def mask_value(value: object) -> str:
    if value is None or pd.isna(value):
        return ""
    text = str(value)
    digits = re.sub(r"\D", "", text)
    return f"••••{digits[-4:]}" if len(digits) >= 4 else "••••"


def privacy_safe_preview(raw: pd.DataFrame) -> pd.DataFrame:
    preview = raw.copy()
    for column in list(preview.columns):
        normalized = _normalized_name(column)
        if any(token in normalized for token in ("phone", "mobile", "caller", "contact", "e164", "did")):
            preview[column] = preview[column].map(mask_value)
        elif "recording" in normalized or "url" in normalized:
            preview[column] = preview[column].notna().map({True: "Available", False: "Missing"})
    return preview

