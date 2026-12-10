from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import pandas as pd


IDENTITY_FIELD_ALIASES = {
    "phone": (
        "contact no",
        "contact number",
        "mobile",
        "mobile no",
        "mobile number",
        "phone",
        "phone no",
        "phone number",
        "caller no",
        "caller number",
    ),
    "name": (
        "name of employee",
        "employee name",
        "agent name",
        "associate name",
        "agent",
        "employee",
        "name",
    ),
    "agent_id": (
        "emp id",
        "e code",
        "ecode",
        "employee code",
        "employee id",
        "agent id",
        "agentid",
    ),
    "process": (
        "last known process",
        "process",
        "process name",
        "campaign",
        "campaign name",
        "skill",
        "department",
    ),
}


@dataclass
class IdentitySource:
    name: str
    sheet_name: str
    raw: pd.DataFrame


def normalized_label(value: object) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(value).strip().casefold()).strip()


def normalize_phone(value: object) -> str:
    """Return a conservative comparable phone key without exposing the source value."""
    if value is None or (not isinstance(value, (list, tuple, dict)) and pd.isna(value)):
        return ""
    if isinstance(value, float) and value.is_integer():
        text = str(int(value))
    else:
        text = str(value).strip()
        if re.fullmatch(r"\d+\.0+", text):
            text = text.split(".", 1)[0]
    digits = re.sub(r"\D", "", text)
    if len(digits) < 7:
        return ""
    return digits[-10:] if len(digits) >= 10 else digits


def mask_phone_key(phone_key: str) -> str:
    return f"••••{phone_key[-4:]}" if phone_key else ""


def _text(value: object) -> str:
    if value is None or pd.isna(value):
        return ""
    return str(value).strip()


def _find_column(columns: list[str], field: str) -> str | None:
    by_normalized = {normalized_label(column): column for column in columns}
    return next(
        (by_normalized[alias] for alias in IDENTITY_FIELD_ALIASES[field] if alias in by_normalized),
        None,
    )


def prepare_identity_source(source: IdentitySource, priority: int = 0) -> tuple[pd.DataFrame, list[str]]:
    raw = source.raw
    columns = [str(column) for column in raw.columns]
    phone_column = _find_column(columns, "phone")
    name_column = _find_column(columns, "name")
    id_column = _find_column(columns, "agent_id")
    process_column = _find_column(columns, "process")
    warnings: list[str] = []
    if not phone_column:
        warnings.append(f"{source.name} has no recognized phone column and was not used for identity matching.")
        return pd.DataFrame(), warnings
    if not name_column and not id_column:
        warnings.append(f"{source.name} has neither an employee name nor employee ID column and was not used.")
        return pd.DataFrame(), warnings

    rows: list[dict[str, Any]] = []
    for index, row in raw.iterrows():
        phone_key = normalize_phone(row.get(phone_column))
        if not phone_key:
            continue
        excel_row = int(index) + 2
        rows.append(
            {
                "phone_key": phone_key,
                "agent": _text(row.get(name_column)) if name_column else "",
                "agent_id": _text(row.get(id_column)) if id_column else "",
                "process": _text(row.get(process_column)) if process_column else "",
                "source": source.name,
                "source_reference": f"{source.name} · {source.sheet_name}!row {excel_row}",
                "priority": priority,
            }
        )
    prepared = pd.DataFrame(rows)
    skipped = len(raw) - len(prepared)
    if skipped:
        warnings.append(f"{source.name} has {skipped} row(s) without a usable phone number.")
    return prepared, warnings


def _resolve_candidates(candidates: pd.DataFrame) -> dict[str, Any]:
    ids = {
        normalized_label(value)
        for value in candidates["agent_id"].tolist()
        if normalized_label(value)
    }
    names = {
        normalized_label(value)
        for value in candidates["agent"].tolist()
        if normalized_label(value)
    }
    ambiguous = len(ids) > 1 or (not ids and len(names) != 1)
    references = " | ".join(dict.fromkeys(candidates["source_reference"].astype(str)))
    sources = ", ".join(dict.fromkeys(candidates["source"].astype(str)))
    if ambiguous:
        return {
            "status": "ambiguous",
            "agent": "",
            "agent_id": "",
            "process": "",
            "sources": sources,
            "references": references,
            "candidate_count": len(candidates),
        }

    ordered = candidates.sort_values(["priority", "source_reference"], kind="stable")
    if ids:
        with_id = ordered[ordered["agent_id"].map(lambda value: bool(normalized_label(value)))]
        chosen = with_id.iloc[0]
    else:
        chosen = ordered.iloc[0]
    agent = _text(chosen["agent"])
    if not agent:
        agent = next((_text(value) for value in ordered["agent"] if _text(value)), "")
    return {
        "status": "matched",
        "agent": agent,
        "agent_id": _text(chosen["agent_id"]),
        "process": next((_text(value) for value in ordered["process"] if _text(value)), ""),
        "sources": sources,
        "references": references,
        "candidate_count": len(candidates),
    }


def match_call_identities(
    normalized_calls: pd.DataFrame,
    caller_column: str | None,
    sources: list[IdentitySource],
) -> tuple[pd.DataFrame, dict[str, int], list[str]]:
    """Match calling rows to identity sources while retaining all source references."""
    calls = normalized_calls.copy()
    calls["_dialer_agent"] = calls.get("_agent", "")
    calls["_dialer_agent_id"] = calls.get("_agent_id", "")
    calls["_dialer_process"] = calls.get("_process", "")
    if caller_column and caller_column in calls:
        calls["_caller_phone_key"] = calls[caller_column].map(normalize_phone)
    else:
        calls["_caller_phone_key"] = ""
    calls["_caller_phone_masked"] = calls["_caller_phone_key"].map(mask_phone_key)

    prepared_frames: list[pd.DataFrame] = []
    warnings: list[str] = []
    for priority, source in enumerate(sources):
        prepared, source_warnings = prepare_identity_source(source, priority)
        warnings.extend(source_warnings)
        if not prepared.empty:
            prepared_frames.append(prepared)

    if not prepared_frames:
        calls["_identity_status"] = "not_attempted"
        calls["_identity_source"] = ""
        calls["_identity_source_reference"] = ""
        calls["_identity_process"] = ""
        calls["_identity_candidate_count"] = 0
        metrics = {
            "identity_matched": 0,
            "identity_ambiguous": 0,
            "identity_unmatched": 0,
            "identity_missing_phone": int(calls["_caller_phone_key"].eq("").sum()),
        }
        return calls, metrics, warnings

    candidates = pd.concat(prepared_frames, ignore_index=True)
    by_phone = {phone: group for phone, group in candidates.groupby("phone_key", sort=False)}
    resolutions: list[dict[str, Any]] = []
    for phone_key in calls["_caller_phone_key"]:
        if not phone_key:
            resolution = {
                "status": "missing_phone",
                "agent": "",
                "agent_id": "",
                "process": "",
                "sources": "",
                "references": "",
                "candidate_count": 0,
            }
        elif phone_key not in by_phone:
            resolution = {
                "status": "unmatched",
                "agent": "",
                "agent_id": "",
                "process": "",
                "sources": "",
                "references": "",
                "candidate_count": 0,
            }
        else:
            resolution = _resolve_candidates(by_phone[phone_key])
        resolutions.append(resolution)

    calls["_agent"] = [item["agent"] for item in resolutions]
    calls["_agent_id"] = [item["agent_id"] for item in resolutions]
    calls["_identity_process"] = [item["process"] for item in resolutions]
    calls["_process"] = [
        item["process"] or _text(dialer_process)
        for item, dialer_process in zip(resolutions, calls["_dialer_process"], strict=True)
    ]
    calls["_identity_status"] = [item["status"] for item in resolutions]
    calls["_identity_source"] = [item["sources"] for item in resolutions]
    calls["_identity_source_reference"] = [item["references"] for item in resolutions]
    calls["_identity_candidate_count"] = [item["candidate_count"] for item in resolutions]

    counts = calls["_identity_status"].value_counts()
    metrics = {
        "identity_matched": int(counts.get("matched", 0)),
        "identity_ambiguous": int(counts.get("ambiguous", 0)),
        "identity_unmatched": int(counts.get("unmatched", 0)),
        "identity_missing_phone": int(counts.get("missing_phone", 0)),
    }
    if metrics["identity_ambiguous"]:
        warnings.append(
            f"{metrics['identity_ambiguous']} call row(s) match more than one identity and require manual verification."
        )
    if metrics["identity_unmatched"] or metrics["identity_missing_phone"]:
        warnings.append(
            f"{metrics['identity_unmatched'] + metrics['identity_missing_phone']} call row(s) have no reliable identity match."
        )
    return calls, metrics, warnings
