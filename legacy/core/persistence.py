from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from core.constants import EXIT_REASON_REFERENCE_WEIGHTS
from core.models import CallInsight
from core.reporting import category_confidence_scores
from core.storage import FILES_ROOT


class InsightStoreError(RuntimeError):
    """Raised when persisted insight data cannot be stored or loaded."""


@dataclass
class OverallInsightResult:
    frame: pd.DataFrame
    eligible_agents: int
    analysed_agents: int
    inconclusive_agents: int
    identity_review_records: int
    identity_review_items: list[dict[str, Any]]
    records_by_category: dict[str, list[dict[str, Any]]]
    # Secondary exit reasons of classified agents: one mention per agent and
    # category, excluding the agent's primary category.
    secondary_counts: dict[str, int] = field(default_factory=dict)
    agents_with_secondary: int = 0


def insight_database_path() -> Path:
    override = os.getenv("AGENT_INSIGHTS_DB_PATH", "").strip()
    path = Path(override).expanduser().resolve() if override else FILES_ROOT / "data" / "agent_insights.sqlite3"
    legacy_path = Path(__file__).resolve().parents[1] / "Files" / "data" / "agent_insights.sqlite3"
    if not override and not path.exists() and legacy_path.exists() and path != legacy_path:
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with sqlite3.connect(legacy_path) as source, sqlite3.connect(path) as destination:
                source.backup(destination)
        except sqlite3.Error as exc:
            raise InsightStoreError(f"Could not migrate the existing local insight store: {exc}") from exc
    return path


def _connect(database_path: Path | None = None) -> sqlite3.Connection:
    path = database_path or insight_database_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS call_insights (
                recording_key TEXT PRIMARY KEY,
                dataset_name TEXT NOT NULL,
                sheet_name TEXT NOT NULL,
                call_id TEXT NOT NULL,
                original_call_id TEXT NOT NULL,
                agent TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                process TEXT NOT NULL,
                caller_no TEXT NOT NULL,
                identity_status TEXT NOT NULL,
                identity_source TEXT NOT NULL,
                recording_reference TEXT NOT NULL,
                transcript_reference TEXT NOT NULL,
                source_reference TEXT NOT NULL,
                departure_intent TEXT NOT NULL,
                evidence_status TEXT NOT NULL,
                primary_category TEXT NOT NULL,
                primary_reason TEXT NOT NULL,
                primary_confidence INTEGER,
                summary TEXT NOT NULL,
                secondary_reasons_json TEXT NOT NULL,
                category_confidence_json TEXT NOT NULL,
                evidence_json TEXT NOT NULL,
                insight_json TEXT NOT NULL,
                created_at_utc TEXT NOT NULL,
                updated_at_utc TEXT NOT NULL
            )
            """
        )
        columns = {str(row[1]) for row in connection.execute("PRAGMA table_info(call_insights)")}
        if "caller_no" not in columns:
            connection.execute("ALTER TABLE call_insights ADD COLUMN caller_no TEXT NOT NULL DEFAULT ''")
            connection.commit()
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_call_insights_primary ON call_insights(primary_category)"
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_call_insights_agent ON call_insights(agent_id, agent)"
        )
        return connection
    except (OSError, sqlite3.Error) as exc:
        raise InsightStoreError(f"Could not open the local insight store: {exc}") from exc


def recording_key(dataset_name: str, sheet_name: str, context: dict[str, Any]) -> str:
    original_call_id = str(context.get("original_call_id") or context.get("call_id") or "").strip()
    if original_call_id and not original_call_id.casefold().startswith("row-"):
        identity = f"call-id:{original_call_id}"
    else:
        identity = "\x1f".join(
            [
                str(dataset_name).strip(),
                str(sheet_name).strip(),
                original_call_id,
                str(context.get("source_reference") or "").strip(),
            ]
        )
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()


def _evidence_payload(insight: CallInsight) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []

    def append_evidence(evidence_type: str, category: str, finding: str, confidence: int | None, items) -> None:
        for item in items:
            rows.append(
                {
                    "evidence_type": evidence_type,
                    "category": category,
                    "finding": finding,
                    "confidence_score": confidence,
                    **item.model_dump(mode="json"),
                }
            )

    append_evidence("Departure intent", "Departure intent", insight.departure_intent, None, insight.intent_evidence)
    if insight.primary_reason:
        append_evidence(
            "Primary reason",
            insight.primary_reason.category,
            insight.primary_reason.label,
            insight.primary_reason.confidence_score,
            insight.primary_reason.evidence,
        )
    for reason in insight.secondary_reasons:
        append_evidence("Secondary reason", reason.category, reason.label, reason.confidence_score, reason.evidence)
    for concern in insight.recurring_concerns:
        append_evidence("Concern", concern.category, concern.label, concern.confidence_score, concern.evidence)
    for subtopic in insight.detected_subtopics:
        append_evidence("Subtopic", subtopic.category, subtopic.label, subtopic.confidence_score, subtopic.evidence)
    return rows


def upsert_call_insight(
    dataset_name: str,
    sheet_name: str,
    context: dict[str, Any],
    insight_value: CallInsight | dict[str, Any],
    transcript_reference: str = "",
    recording_reference: str = "",
    database_path: Path | None = None,
) -> str:
    insight = insight_value if isinstance(insight_value, CallInsight) else CallInsight.model_validate(insight_value)
    key = recording_key(dataset_name, sheet_name, context)
    primary = insight.primary_reason
    now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    secondary = [item.model_dump(mode="json") for item in insight.secondary_reasons]
    category_scores = category_confidence_scores(insight, include_zero=True)
    evidence = _evidence_payload(insight)
    values = {
        "recording_key": key,
        "dataset_name": str(dataset_name or ""),
        "sheet_name": str(sheet_name or ""),
        "call_id": str(context.get("call_id") or ""),
        "original_call_id": str(context.get("original_call_id") or context.get("call_id") or ""),
        "agent": str(context.get("agent") or ""),
        "agent_id": str(context.get("agent_id") or ""),
        "process": str(context.get("process") or ""),
        "caller_no": str(context.get("caller_no") or ""),
        "identity_status": str(context.get("identity_status") or "not_attempted"),
        "identity_source": str(context.get("identity_source") or ""),
        "recording_reference": str(recording_reference or ""),
        "transcript_reference": str(transcript_reference or ""),
        "source_reference": str(context.get("source_reference") or ""),
        "departure_intent": insight.departure_intent,
        "evidence_status": insight.evidence_status,
        "primary_category": primary.category if primary else "",
        "primary_reason": primary.label if primary else "",
        "primary_confidence": primary.confidence_score if primary else None,
        "summary": insight.summary,
        "secondary_reasons_json": json.dumps(secondary, ensure_ascii=False),
        "category_confidence_json": json.dumps(category_scores, ensure_ascii=False),
        "evidence_json": json.dumps(evidence, ensure_ascii=False),
        "insight_json": json.dumps(insight.model_dump(mode="json"), ensure_ascii=False),
        "created_at_utc": now,
        "updated_at_utc": now,
    }
    columns = list(values)
    update_columns = [column for column in columns if column not in {"recording_key", "created_at_utc"}]
    sql = (
        f"INSERT INTO call_insights ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)}) "
        "ON CONFLICT(recording_key) DO UPDATE SET "
        + ", ".join(f"{column}=excluded.{column}" for column in update_columns)
    )
    try:
        with closing(_connect(database_path)) as connection:
            with connection:
                connection.execute(sql, [values[column] for column in columns])
        return key
    except sqlite3.Error as exc:
        raise InsightStoreError(f"Could not save the generated insight locally: {exc}") from exc


def load_call_insights(database_path: Path | None = None) -> list[dict[str, Any]]:
    try:
        with closing(_connect(database_path)) as connection:
            rows = connection.execute(
                "SELECT * FROM call_insights ORDER BY updated_at_utc DESC, recording_key"
            ).fetchall()
    except sqlite3.Error as exc:
        raise InsightStoreError(f"Could not load locally saved insights: {exc}") from exc

    records: list[dict[str, Any]] = []
    for row in rows:
        record = dict(row)
        try:
            record["secondary_reasons"] = json.loads(record.pop("secondary_reasons_json"))
            record["category_confidence"] = json.loads(record.pop("category_confidence_json"))
            record["evidence"] = json.loads(record.pop("evidence_json"))
            record["insight"] = json.loads(record.pop("insight_json"))
        except (TypeError, json.JSONDecodeError) as exc:
            raise InsightStoreError("A locally saved insight record is invalid and requires review.") from exc
        records.append(record)
    return records


def _agent_key(record: dict[str, Any]) -> str | None:
    if str(record.get("identity_status") or "not_attempted") not in {"matched", "not_attempted"}:
        return None
    agent_id = re.sub(r"[^a-z0-9]+", "", str(record.get("agent_id") or "").casefold())
    if agent_id:
        return f"id:{agent_id}"
    agent = re.sub(r"[^a-z0-9]+", " ", str(record.get("agent") or "").casefold()).strip()
    return f"name:{agent}" if agent else None


def _phone_key(record: dict[str, Any]) -> str:
    digits = re.sub(r"\D+", "", str(record.get("caller_no") or ""))
    return digits[-10:] if len(digits) >= 10 else ""


def _is_reliable(insight: CallInsight) -> bool:
    primary = insight.primary_reason
    return bool(
        primary
        and primary.category in EXIT_REASON_REFERENCE_WEIGHTS
        and primary.confidence_score >= 50
        and primary.evidence
        and insight.evidence_status != "insufficient"
    )


def _selection_rank(record: dict[str, Any]) -> tuple[bool, str]:
    try:
        reliable = _is_reliable(CallInsight.model_validate(record["insight"]))
    except (KeyError, ValueError):
        reliable = False
    return reliable, str(record.get("updated_at_utc", ""))


def _percentages(counts: dict[str, int], total: int) -> dict[str, float]:
    if total <= 0:
        return {category: 0.0 for category in counts}
    raw = {category: count * 100.0 / total for category, count in counts.items()}
    floored = {category: int(value * 10) / 10 for category, value in raw.items()}
    remaining = int(round((100.0 - sum(floored.values())) * 10))
    order = sorted(
        raw,
        key=lambda category: ((raw[category] * 10) - int(raw[category] * 10), counts[category]),
        reverse=True,
    )
    for category in order[:remaining]:
        floored[category] += 0.1
    return {category: round(value, 1) for category, value in floored.items()}


def overall_insights(records: list[dict[str, Any]]) -> OverallInsightResult:
    categories = list(EXIT_REASON_REFERENCE_WEIGHTS)
    # Calls from the same phone number belong to the same employee, even when
    # only one of them was matched to a name: reuse that employee's key.
    key_by_phone: dict[str, str] = {}
    for record in records:
        number = _phone_key(record)
        key = _agent_key(record)
        if number and key:
            key_by_phone.setdefault(number, key)
    latest_by_agent: dict[str, dict[str, Any]] = {}
    for record in records:
        number = _phone_key(record)
        key = _agent_key(record) or key_by_phone.get(number) or (f"phone:{number}" if number else None)
        if key is None:
            # Missing identity does not make a successfully classified call a
            # review record. Keep it as an individual analysed call instead.
            key = f"review:{record.get('recording_key') or record.get('call_id') or len(latest_by_agent)}"
        existing = latest_by_agent.get(key)
        # Prefer a call with a classified exit reason over an inconclusive one
        # (e.g. a later short call that said nothing), then the latest call.
        if existing is None or _selection_rank(record) > _selection_rank(existing):
            latest_by_agent[key] = record

    records_by_category = {category: [] for category in categories}
    secondary_counts = {category: 0 for category in categories}
    agents_with_secondary = 0
    inconclusive_agents = 0
    identity_review_items: list[dict[str, Any]] = []
    for record in latest_by_agent.values():
        try:
            insight = CallInsight.model_validate(record["insight"])
        except (KeyError, ValueError):
            inconclusive_agents += 1
            identity_review_items.append(record)
            continue
        primary = insight.primary_reason
        if not _is_reliable(insight):
            inconclusive_agents += 1
            identity_review_items.append(record)
            continue
        records_by_category[primary.category].append(record)
        valid_secondary = [
            reason
            for reason in insight.secondary_reasons
            if reason.category in secondary_counts
            and reason.category != primary.category
            and reason.confidence_score >= 50
            and reason.evidence
        ]
        if valid_secondary:
            # One secondary reason per employee: the most confident one (the
            # first listed wins a tie), so mentions equal employees.
            best = max(valid_secondary, key=lambda reason: reason.confidence_score)
            secondary_counts[best.category] += 1
            agents_with_secondary += 1

    for category in records_by_category:
        records_by_category[category].sort(
            key=lambda item: (str(item.get("agent") or "").casefold(), str(item.get("call_id") or ""))
        )
    counts = {category: len(items) for category, items in records_by_category.items()}
    eligible_agents = sum(counts.values())
    percentages = _percentages(counts, eligible_agents)
    frame = pd.DataFrame(
        {
            "Category": categories,
            "Record count": [counts[category] for category in categories],
            "Distribution %": [percentages[category] for category in categories],
        }
    )
    return OverallInsightResult(
        frame=frame,
        eligible_agents=eligible_agents,
        # Inconclusive calls carry no usable exit reason, so they are not counted
        # as analysed insights or identity-review records. They stay listed in
        # identity_review_items so employee views can still mark them Inconclusive.
        analysed_agents=eligible_agents,
        inconclusive_agents=inconclusive_agents,
        identity_review_records=len(identity_review_items) - inconclusive_agents,
        identity_review_items=identity_review_items,
        records_by_category=records_by_category,
        secondary_counts=secondary_counts,
        agents_with_secondary=agents_with_secondary,
    )
