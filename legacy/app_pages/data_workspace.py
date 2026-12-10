from __future__ import annotations

from pathlib import Path

import pandas as pd
import streamlit as st

from core.excel import (
    WorkbookValidationError,
    analyze_workbook,
    list_sheet_names,
    privacy_safe_preview,
)
from core.recordings import RecordingError, fetch_recording


@st.cache_data(max_entries=8, show_spinner=False)
def cached_sheet_names(file_bytes: bytes, filename: str) -> list[str]:
    return list_sheet_names(file_bytes, filename)


def store_result(file_bytes: bytes, filename: str, sheet_name: str, retrieve: bool) -> None:
    result = analyze_workbook(file_bytes, filename, sheet_name)
    st.session_state.dataset_name = filename
    st.session_state.sheet_name = sheet_name
    st.session_state.source_bytes = file_bytes
    st.session_state.workbook_result = result
    st.session_state.recordings = {}
    st.session_state.recording_errors = {}
    st.session_state.transcripts = {}
    st.session_state.insights = {}
    st.session_state.reviews = {}

    if retrieve:
        linked = result.normalized[result.normalized["_has_recording_link"]].head(20)
        if not linked.empty:
            with st.status("Retrieving accessible recording links", expanded=True) as status:
                for _, row in linked.iterrows():
                    call_id = str(row["_call_id"])
                    st.write(f"Checking call {call_id}")
                    try:
                        asset = fetch_recording(call_id, str(row["_recording_url"]))
                        st.session_state.recordings[call_id] = asset.as_session_dict()
                    except RecordingError as exc:
                        st.session_state.recording_errors[call_id] = str(exc)
                    except Exception as exc:
                        st.session_state.recording_errors[call_id] = f"Unexpected retrieval error: {exc}"
                status.update(
                    label=f"Retrieved {len(st.session_state.recordings):,} accessible recordings",
                    state="complete",
                    expanded=False,
                )


st.markdown(
    "Upload an Excel workbook and confirm how its columns map to call records. Source data remains in this "
    "browser session and is not written to the project directory."
)

source_mode = st.segmented_control(
    "Data source",
    ["Upload workbook", "Use project sample"],
    default="Upload workbook",
    key="data_source_mode",
)

file_bytes: bytes | None = None
filename: str | None = None

if source_mode == "Use project sample":
    samples = sorted(Path.cwd().glob("*.xlsx"))
    if samples:
        sample = samples[0]
        filename = sample.name
        file_bytes = sample.read_bytes()
        st.caption(f"Sample available: {filename}")
    else:
        st.warning("No sample workbook was found in the project folder.", icon=":material/warning:")
else:
    uploaded = st.file_uploader(
        "Excel workbook",
        type=["xlsx", "xlsm"],
        max_upload_size=100,
        help="Modern Excel workbooks up to 100 MB are supported.",
        key="workbook_upload",
    )
    if uploaded is not None:
        filename = uploaded.name
        file_bytes = uploaded.getvalue()

if file_bytes and filename:
    try:
        sheets = cached_sheet_names(file_bytes, filename)
    except WorkbookValidationError as exc:
        st.error(str(exc), title="Workbook validation failed", icon=":material/error:")
        st.stop()

    with st.container(horizontal=True, vertical_alignment="bottom"):
        sheet_name = st.selectbox("Worksheet", sheets, key="worksheet_selection")
        retrieve_links = st.toggle(
            "Retrieve recording links after import",
            value=True,
            help="Only public HTTP(S) audio links are attempted. Private and local network addresses are blocked.",
            key="retrieve_on_import",
        )
        analyse = st.button(
            "Analyse workbook",
            type="primary",
            icon=":material/analytics:",
            key="analyse_workbook",
        )

    if analyse:
        try:
            with st.skeleton(height=220):
                store_result(file_bytes, filename, sheet_name, retrieve_links)
            st.success("Workbook analysed successfully.", icon=":material/check_circle:")
        except WorkbookValidationError as exc:
            st.error(str(exc), title="Workbook analysis failed", icon=":material/error:")

result = st.session_state.get("workbook_result")
if result is None:
    st.info("Choose a workbook and run the analysis to inspect its structure.", icon=":material/info:")
    st.stop()

with st.container(horizontal=True):
    st.metric("Rows", f"{result.metrics['rows']:,}", border=True)
    st.metric("Columns", f"{len(result.raw.columns):,}", border=True)
    st.metric("Agents detected", f"{result.metrics['agents']:,}", border=True)
    st.metric("Recording links", f"{result.metrics['recording_links']:,}", border=True)
    st.metric("Answer rate", f"{result.metrics['answer_rate']:.1%}", border=True)

for warning in result.warnings:
    st.warning(warning, icon=":material/warning:")

mapping_panel = st.expander("Review field mapping", icon=":material/schema:", on_change="rerun")
if mapping_panel.open:
    with mapping_panel:
        options = ["Not mapped", *result.raw.columns.tolist()]
        labels = {
            "call_id": "Call ID",
            "agent": "Agent name",
            "agent_id": "Agent ID",
            "call_date": "Call date",
            "start_time": "Start time",
            "status": "Call status",
            "recording_url": "Recording URL",
            "talk_time": "Talk time",
            "handling_time": "Handling time",
            "wrap_time": "Wrap-up time",
            "answer_time": "Time to answer",
            "hangup_by": "Hang-up actor",
            "disposition": "Disposition",
        }
        with st.form("field_mapping_form"):
            columns = st.columns(3)
            selected: dict[str, str | None] = {}
            for index, (field, label) in enumerate(labels.items()):
                current = result.mapping.get(field)
                selected_value = columns[index % 3].selectbox(
                    label,
                    options,
                    index=options.index(current) if current in options else 0,
                    key=f"mapping_{field}",
                )
                selected[field] = None if selected_value == "Not mapped" else selected_value
            save_mapping = st.form_submit_button(
                "Save mapping",
                icon=":material/save:",
                type="primary",
            )

        if save_mapping:
            try:
                updated = analyze_workbook(
                    st.session_state.source_bytes,
                    st.session_state.dataset_name,
                    st.session_state.sheet_name,
                    mapping_override=selected,
                )
                st.session_state.workbook_result = updated
                st.success("Field mapping updated.", icon=":material/check_circle:")
                st.rerun()
            except WorkbookValidationError as exc:
                st.error(str(exc), icon=":material/error:")

schema_tab, preview_tab = st.tabs(
    ["Column profile", "Data preview"],
    key="data_tabs",
    on_change="rerun",
)
if schema_tab.open:
    with schema_tab:
        st.dataframe(
            result.profile,
            hide_index=True,
            column_config={
                "Missing %": st.column_config.ProgressColumn(
                    "Missing %", min_value=0, max_value=100, format="%.1f%%"
                ),
            },
            alt="Column completeness and sensitivity profile",
        )
if preview_tab.open:
    with preview_tab:
        preview = privacy_safe_preview(result.raw) if st.session_state.privacy_mode else result.raw
        if not st.session_state.privacy_mode:
            st.warning(
                "Privacy-safe display is off. Phone numbers and recording URLs may be sent to the browser.",
                icon=":material/visibility:",
            )
        st.dataframe(preview.head(100), hide_index=True, alt="Preview of the imported workbook rows")

