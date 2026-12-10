from __future__ import annotations

from pathlib import Path

from core.analysis import conservative_keyword_review
from core.persistence import load_call_insights, overall_insights, upsert_call_insight


def _context(call_id: str, agent: str, agent_id: str) -> dict[str, str]:
    return {
        "call_id": call_id,
        "original_call_id": call_id,
        "agent": agent,
        "agent_id": agent_id,
        "process": "Collections",
        "identity_status": "matched",
        "identity_source": "Agents Data.xlsx",
        "source_reference": f"Calls!{call_id}",
    }


def _save(database: Path, call_id: str, agent: str, agent_id: str, transcript: str) -> None:
    insight = conservative_keyword_review(transcript, f"Calls!{call_id}")
    upsert_call_insight(
        "Calling Data.xlsx",
        "Calls",
        _context(call_id, agent, agent_id),
        insight,
        transcript_reference=f"{call_id}_transcript.txt",
        recording_reference=f"{call_id}.mp3",
        database_path=database,
    )


def test_persistent_store_upserts_the_same_recording_without_duplicates(isolated_insight_database) -> None:
    database = isolated_insight_database
    _save(database, "call-1", "Agent One", "E1", "I am resigning because the salary is too low.")
    _save(
        database,
        "call-1",
        "Agent One",
        "E1",
        "I am resigning because the collection target pressure is too high.",
    )

    restarted_records = load_call_insights(database)

    assert len(restarted_records) == 1
    assert restarted_records[0]["primary_category"] == "Collection Target Pressure"
    assert restarted_records[0]["transcript_reference"] == "call-1_transcript.txt"
    assert restarted_records[0]["evidence"]


def test_overall_distribution_counts_each_agent_once_and_totals_100(isolated_insight_database) -> None:
    database = isolated_insight_database
    pressure = "I am resigning because the collection target pressure is too high."
    management = "I am resigning because my team leader misbehaves with me."
    _save(database, "call-1", "Agent One", "E1", pressure)
    _save(database, "call-2", "Agent Two", "E2", pressure)
    _save(database, "call-3", "Agent Three", "E3", management)
    _save(database, "call-4", "Agent Four", "E4", management)
    _save(database, "call-5", "Agent One", "E1", pressure)
    _save(database, "call-6", "Agent Five", "E5", "Thank you for calling. Everything is fine.")
    uncertain = conservative_keyword_review(pressure, "Calls!call-7")
    uncertain_context = _context("call-7", "", "")
    uncertain_context["identity_status"] = "ambiguous"
    upsert_call_insight(
        "Calling Data.xlsx",
        "Calls",
        uncertain_context,
        uncertain,
        database_path=database,
    )

    distribution = overall_insights(load_call_insights(database))
    percentages = distribution.frame.set_index("Category")["Distribution %"]

    # The inconclusive call (call-6) is left out of the analysed and review counts.
    assert distribution.analysed_agents == 5
    assert distribution.eligible_agents == 5
    assert distribution.inconclusive_agents == 1
    assert distribution.identity_review_records == 0
    assert len(distribution.identity_review_items) == 1
    assert distribution.identity_review_items[0]["call_id"] == "call-6"
    assert percentages["Collection Target Pressure"] == 60.0
    assert percentages["Team Leader/Management Issues"] == 40.0
    assert distribution.frame["Distribution %"].sum() == 100.0


def test_overall_prefers_classified_call_and_links_calls_by_phone(isolated_insight_database) -> None:
    database = isolated_insight_database
    pressure = "I am resigning because the collection target pressure is too high."
    # Agent One: an earlier classified call, then a later short inconclusive call.
    first = _context("call-1", "Agent One", "E1")
    first["caller_no"] = "+91 98765 43210"
    upsert_call_insight(
        "Calling Data.xlsx", "Calls", first, conservative_keyword_review(pressure, "Calls!call-1"), database_path=database
    )
    # The later call from the same number was not matched to a name.
    later = _context("call-2", "", "")
    later["identity_status"] = "unmatched"
    later["caller_no"] = "9876543210"
    upsert_call_insight(
        "Calling Data.xlsx",
        "Calls",
        later,
        conservative_keyword_review("Hello? Yes. Okay.", "Calls!call-2"),
        database_path=database,
    )

    distribution = overall_insights(load_call_insights(database))

    # Both calls belong to one employee, and the classified call is the one counted.
    assert distribution.analysed_agents == 1
    assert distribution.inconclusive_agents == 0
    assert distribution.identity_review_items == []
    assert distribution.records_by_category["Collection Target Pressure"][0]["call_id"] == "call-1"
