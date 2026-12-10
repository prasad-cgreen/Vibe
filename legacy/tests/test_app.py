from __future__ import annotations

from pathlib import Path

from streamlit.testing.v1 import AppTest

from core.analysis import conservative_keyword_review
from core.persistence import upsert_call_insight


def test_app_starts_without_a_dataset() -> None:
    app_path = Path(__file__).resolve().parents[1] / "streamlit_app.py"
    app = AppTest.from_file(app_path, default_timeout=45).run()

    assert not app.exception
    assert app.title[0].value == "Vibe"
    assert app.info
    assert any(tab.label == ":material/pie_chart: Overall Insights" for tab in app.tabs)
    assert not any(uploader.label == "Upload Agents Data Sheet (optional)" for uploader in app.file_uploader)


def test_sample_workbook_shows_only_six_url_eligible_recordings() -> None:
    app_path = Path(__file__).resolve().parents[1] / "streamlit_app.py"
    app = AppTest.from_file(app_path, default_timeout=45).run()
    app.segmented_control[0].set_value("Use sample").run()
    next(button for button in app.button if button.label == "Analyse workbook").click().run()

    focused = next(selectbox for selectbox in app.selectbox if selectbox.label == "Focused recording")
    generate = next(button for button in app.button if button.label == "Generate insights")

    assert not app.exception
    assert len(focused.options) == 6
    assert generate.disabled
    transcription_provider = next(
        selectbox for selectbox in app.selectbox if selectbox.label == "Transcription model"
    )
    assert "OpenAI GPT-4o Transcribe" in transcription_provider.options
    assert "OpenAI diarization" not in transcription_provider.options
    assert not any(selectbox.label == "Manual upload target" for selectbox in app.selectbox)
    assert not any(button.label == "Attach manual audio" for button in app.button)
    assert any(uploader.label == "Upload Agents Data Sheet (optional)" for uploader in app.file_uploader)
    assert not any(uploader.label == "Upload Agents Excel sheet (optional)" for uploader in app.file_uploader)
    assert any("Showing 6 URL/manual recording record(s)" in caption.value for caption in app.caption)
    assert any("No audio files have been uploaded manually" in caption.value for caption in app.caption)


def test_insights_view_omits_removed_summary_charts() -> None:
    app_path = Path(__file__).resolve().parents[1] / "streamlit_app.py"
    app = AppTest.from_file(app_path, default_timeout=45).run()
    app.segmented_control[0].set_value("Use sample").run()
    next(button for button in app.button if button.label == "Analyse workbook").click().run()

    result = app.session_state["workbook_result"]
    focused = str(result.normalized.loc[result.normalized["_has_recording_link"], "_call_id"].iloc[0])
    insight = conservative_keyword_review(
        "I am resigning because the process change is causing stress.",
        focused,
    )
    other = str(
        result.normalized.loc[
            result.normalized["_has_recording_link"] & (result.normalized["_call_id"].astype(str) != focused),
            "_call_id",
        ].iloc[0]
    )
    old_insight = conservative_keyword_review(
        "I am resigning for a better salary and incentive package.",
        other,
    )
    insight_view = AppTest.from_file(app_path, default_timeout=45)
    insight_view.session_state["workbook_result"] = result
    insight_view.session_state["focused_call_id"] = focused
    insight_view.session_state["insights"] = {
        focused: insight.model_dump(mode="json"),
        other: old_insight.model_dump(mode="json"),
    }
    insight_view.session_state["result_tab"] = ":material/monitoring: Insights"
    insight_view.run()

    headings = {subheader.value for subheader in insight_view.subheader}
    assert not insight_view.exception
    assert insight_view.session_state["result_tab"] == ":material/monitoring: Insights"
    assert "Reasons and concerns" not in headings
    assert "Sentiment trend" not in headings
    assert "Category-wise evidence confidence" in headings
    assert not any(
        "Observed evidence units" in getattr(dataframe.value, "columns", [])
        for dataframe in insight_view.dataframe
    )

    no_current_insight = AppTest.from_file(app_path, default_timeout=45)
    no_current_insight.session_state["workbook_result"] = result
    no_current_insight.session_state["focused_call_id"] = focused
    no_current_insight.session_state["insights"] = {other: old_insight.model_dump(mode="json")}
    no_current_insight.session_state["result_tab"] = ":material/monitoring: Insights"
    no_current_insight.run()

    assert not no_current_insight.exception
    assert "Normalized exit-reason distribution" not in {
        subheader.value for subheader in no_current_insight.subheader
    }


def test_overall_insights_loads_saved_data_in_a_new_app_session(isolated_insight_database) -> None:
    database = isolated_insight_database
    insight = conservative_keyword_review(
        "I am resigning because the collection target pressure is too high.",
        "Calls!row 2",
    )
    upsert_call_insight(
        "Calling Data.xlsx",
        "Calls",
        {
            "call_id": "restart-call-1",
            "original_call_id": "restart-call-1",
            "agent": "Persisted Agent",
            "agent_id": "E100",
            "process": "Collections",
            "identity_status": "matched",
            "identity_source": "Agents Data.xlsx",
            "source_reference": "Calls!row 2",
        },
        insight,
        transcript_reference="restart-call-1_transcript.txt",
        recording_reference="restart-call-1.mp3",
    )

    app_path = Path(__file__).resolve().parents[1] / "streamlit_app.py"
    restarted_app = AppTest.from_file(app_path, default_timeout=45).run()

    assert not restarted_app.exception
    assert next(metric for metric in restarted_app.metric if metric.label == "Classified agents").value == "1"

