from __future__ import annotations

from io import BytesIO

import pandas as pd

from core.excel import analyze_workbook, privacy_safe_preview


def workbook_bytes() -> bytes:
    frame = pd.DataFrame(
        {
            "Call ID": ["0001", "0002"],
            "Agent": ["Agent A", "Agent B"],
            "Call Date": ["2026-10-20", "2026-10-21"],
            "Status": ["Answered", "Unanswered"],
            "Talk Time": ["00:00:45", "00:00:00"],
            "Recording URL": ["https://example.com/a.mp3", None],
            "Caller No": ["9999991234", "9999995678"],
        }
    )
    output = BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        frame.to_excel(writer, sheet_name="Calls", index=False)
    return output.getvalue()


def test_workbook_analysis_maps_fields_and_metrics() -> None:
    result = analyze_workbook(workbook_bytes(), "calls.xlsx", "Calls")

    assert result.mapping["call_id"] == "Call ID"
    assert result.mapping["recording_url"] == "Recording URL"
    assert result.metrics["rows"] == 2
    assert result.metrics["agents"] == 2
    assert result.metrics["answered"] == 1
    assert result.metrics["recording_links"] == 1
    assert result.metrics["meaningful_connects"] == 1
    assert result.normalized["_caller_phone_key"].tolist() == ["9999991234", "9999995678"]


def test_privacy_preview_masks_sensitive_values() -> None:
    result = analyze_workbook(workbook_bytes(), "calls.xlsx", "Calls")
    preview = privacy_safe_preview(result.raw)

    assert preview.loc[0, "Caller No"] == "••••1234"
    assert preview.loc[0, "Recording URL"] == "Available"
    assert preview.loc[1, "Recording URL"] == "Missing"


def test_csv_analysis_and_strict_recording_url_filter() -> None:
    content = (
        "Call ID,Agent,Recording URL\n"
        "1,Agent A,https://example.com/a.mp3\n"
        "2,Agent B,http://\n"
        "3,Agent C,not-a-url\n"
    ).encode("utf-8")

    result = analyze_workbook(content, "calls.csv", "CSV data")

    assert result.metrics["rows"] == 3
    assert result.metrics["recording_links"] == 1


def test_duplicate_call_ids_receive_stable_row_qualified_keys() -> None:
    content = (
        "Call ID,Agent,Caller No\n"
        "1,Agent A,9999991234\n"
        "1,Agent B,9999995678\n"
    ).encode("utf-8")

    result = analyze_workbook(content, "calls.csv", "CSV data")

    assert result.normalized["_original_call_id"].tolist() == ["1", "1"]
    assert result.normalized["_call_id"].is_unique
    assert all("::row-" in value for value in result.normalized["_call_id"])
    assert any("Stable row-qualified record keys" in warning for warning in result.warnings)

