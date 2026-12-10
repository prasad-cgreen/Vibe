from __future__ import annotations

import json
import re
from collections.abc import Mapping
from datetime import datetime, timezone
from pathlib import Path

import altair as alt
import pandas as pd
import streamlit as st

from core.analysis import InsightError, analyze_with_openai, conservative_keyword_review
from core.config import gemini_api_key, openai_api_key, openai_api_key_source
from core.constants import (
    APP_NAME,
    APP_VERSION,
    BEHAVIOUR_CATEGORIES,
    EXIT_REASON_REFERENCE_WEIGHTS,
    LOCAL_TRANSCRIPTION_PROVIDER,
    OPENAI_TRANSCRIPTION_PROVIDER,
)
from core.excel import WorkbookValidationError, analyze_workbook, list_sheet_names, privacy_safe_preview, read_sheet
from core.gemini import analyze_with_gemini, is_gemini_permission_denied, transcribe_gemini
from core.identity import IdentitySource
from core.models import CallInsight
from core.persistence import InsightStoreError, load_call_insights, overall_insights, upsert_call_insight
from core.recordings import RecordingError, fetch_recording, recording_from_upload
from core.reporting import build_excel_report, category_confidence_scores, evidence_dataframe, insights_dataframe
from core.state import has_dataset, initialize_state, reset_workspace, safe_call_context
from core.storage import StorageError, save_bytes, save_text
from core.transcription import TranscriptionError, manual_transcript, transcribe_faster_whisper, transcribe_openai


RESULT_TAB_TRANSCRIPT = ":material/description: Transcript"
RESULT_TAB_INSIGHTS = ":material/monitoring: Insights"
RESULT_TAB_OVERALL = ":material/pie_chart: Overall Insights"
RESULT_TAB_JSON = ":material/data_object: JSON"
INACTIVE_DATA_PATH = Path(__file__).resolve().parent / "In-Active Data.xlsx"


st.set_page_config(page_title=APP_NAME, page_icon=":material/analytics:", layout="wide", initial_sidebar_state="collapsed")
initialize_state()
st.session_state.setdefault("result_tab", RESULT_TAB_TRANSCRIPT)

st.html(
    """
    <style>
    .st-key-app_header {background:#fff;border:1px solid #dbe4f0;border-radius:16px;box-shadow:0 4px 18px rgba(32,73,135,.08);padding:.55rem .85rem;margin-bottom:.7rem}
    .st-key-recording_library,.st-key-transcription_card,.st-key-insight_card,.st-key-result_tabs {background:#fff;box-shadow:0 5px 18px rgba(32,73,135,.07)}
    .st-key-recording_queue {background:#f8faff;border-radius:12px}
    .st-key-prompt_launcher {position:fixed;left:24px;bottom:24px;z-index:1000;width:58px}
    .st-key-prompt_launcher button {border:0;border-radius:999px;width:58px;min-width:58px;height:58px;min-height:58px;padding:0;background:#2563eb;color:#fff;box-shadow:0 9px 24px rgba(37,99,235,.34)}
    .st-key-prompt_launcher button:hover {background:#1d4ed8;color:#fff;transform:translateY(-1px)}
    .st-key-prompt_launcher button p {display:none}
    .st-key-results_empty {background:linear-gradient(145deg,#fff 0%,#f7faff 100%)}
    .st-key-result_tabs [data-baseweb="tab-highlight"] {display:none}
    </style>
    """
)


@st.cache_data(max_entries=8, show_spinner=False)
def cached_sheet_names(file_bytes: bytes, filename: str) -> list[str]:
    return list_sheet_names(file_bytes, filename)


@st.cache_data(max_entries=12, show_spinner=False)
def cached_identity_sheet(file_bytes: bytes, filename: str, sheet_name: str) -> pd.DataFrame:
    return read_sheet(file_bytes, filename, sheet_name)


def _clear_processing_state() -> None:
    st.session_state.recordings = {}
    st.session_state.recording_errors = {}
    st.session_state.transcripts = {}
    st.session_state.insights = {}
    st.session_state.reviews = {}
    st.session_state.selected_call_ids = []
    st.session_state.focused_call_id = None
    st.session_state.result_tab = RESULT_TAB_TRANSCRIPT


def _show_transcript_tab() -> None:
    """Return the results panel to the focused recording's transcript."""
    st.session_state.result_tab = RESULT_TAB_TRANSCRIPT


def _log_event(message: str, level: str = "info") -> None:
    timestamp = datetime.now().astimezone().strftime("%H:%M:%S")
    st.session_state.storage_log.append({"time": timestamp, "level": level, "message": message})
    st.session_state.storage_log = st.session_state.storage_log[-100:]


def _remember_path(key: str, path: Path) -> None:
    st.session_state.saved_paths[key] = str(path)


def _store_workbook(
    file_bytes: bytes,
    filename: str,
    sheet_name: str,
    persist: bool = False,
    identity_sources: list[IdentitySource] | None = None,
) -> None:
    result = analyze_workbook(file_bytes, filename, sheet_name, identity_sources=identity_sources)
    st.session_state.dataset_name = filename
    st.session_state.sheet_name = sheet_name
    st.session_state.source_bytes = file_bytes
    st.session_state.workbook_result = result
    _clear_processing_state()
    if persist:
        try:
            path = save_bytes("spreadsheets", filename, file_bytes)
            _remember_path("source", path)
            _log_event(f"Source file stored: {path.relative_to(Path(__file__).resolve().parent)}", "success")
        except StorageError as exc:
            _log_event(str(exc), "error")
            st.warning(str(exc), title="Local storage warning", icon=":material/warning:")


def _retrieve_linked_recordings(call_ids: list[str]) -> tuple[int, int]:
    result = st.session_state.workbook_result
    completed = attempted = 0
    for call_id in call_ids:
        rows = result.normalized[result.normalized["_call_id"].astype(str) == call_id]
        if rows.empty or not bool(rows.iloc[0]["_has_recording_link"]):
            continue
        attempted += 1
        row = rows.iloc[0]
        try:
            asset = fetch_recording(call_id, str(row["_recording_url"]))
            st.session_state.recordings[call_id] = asset.as_session_dict()
            st.session_state.recording_errors.pop(call_id, None)
            try:
                path = save_bytes("audio", asset.filename, asset.content)
                _remember_path(f"audio:{call_id}", path)
                _log_event(f"Recording {call_id} retrieved and stored.", "success")
            except StorageError as exc:
                _log_event(str(exc), "error")
            completed += 1
        except RecordingError as exc:
            st.session_state.recording_errors[call_id] = str(exc)
            _log_event(f"Recording {call_id}: {exc}", "error")
        except Exception as exc:
            st.session_state.recording_errors[call_id] = f"Unexpected retrieval error: {exc}"
    return completed, attempted


def _selected_insight(call_id: str | None) -> CallInsight | None:
    value = st.session_state.insights.get(call_id or "")
    return CallInsight.model_validate(value) if value else None


def _row_for(call_id: str) -> pd.Series:
    frame = st.session_state.workbook_result.normalized
    return frame[frame["_call_id"].astype(str) == call_id].iloc[0]


def _source_upload() -> None:
    source_mode = st.segmented_control(
        "Workbook source", ["Upload Excel / CSV", "Use sample"], default="Upload Excel / CSV",
        key="library_source_mode", label_visibility="collapsed", width="stretch",
        on_change=_show_transcript_tab,
    )
    file_bytes: bytes | None = None
    filename: str | None = None
    if source_mode == "Use sample":
        samples = sorted(
            (path for path in Path.cwd().glob("*.xlsx") if path.resolve() != INACTIVE_DATA_PATH.resolve()),
            key=lambda path: ("calling data" not in path.name.casefold(), path.name.casefold()),
        )
        if samples:
            file_bytes, filename = samples[0].read_bytes(), samples[0].name
            st.caption(f":material/check_circle: Ready: {filename}")
        else:
            st.warning("No project sample workbook is available.", icon=":material/warning:")
    else:
        upload = st.file_uploader(
            "Upload calling-data workbook", type=["xlsx", "xlsm", "csv"], max_upload_size=100,
            key="library_workbook_upload", help="Excel or CSV files up to 100 MB are supported.",
            on_change=_show_transcript_tab,
        )
        if upload is not None:
            file_bytes, filename = upload.getvalue(), upload.name

    agents_upload = None
    agents_bytes = agents_upload.getvalue() if agents_upload is not None else None
    agents_filename = agents_upload.name if agents_upload is not None else None
    agents_sheet: str | None = None
    if file_bytes and filename:
        agents_upload = st.file_uploader(
            "Upload Agents Data Sheet (optional)",
            type=["xlsx", "xlsm", "csv"],
            max_upload_size=100,
            key="agents_data_upload",
            help="Agent name, Contact No, employee code, and process fields are auto-detected when available.",
            on_change=_show_transcript_tab,
        )
        agents_bytes = agents_upload.getvalue() if agents_upload is not None else None
        agents_filename = agents_upload.name if agents_upload is not None else None
        if agents_bytes and agents_filename:
            try:
                agents_sheets = cached_sheet_names(agents_bytes, agents_filename)
                agents_sheet = (
                    agents_sheets[0]
                    if len(agents_sheets) == 1
                    else st.selectbox("Agents Data worksheet", agents_sheets, key="agents_data_sheet")
                )
            except WorkbookValidationError as exc:
                st.error(str(exc), title="Agents Data Sheet validation failed", icon=":material/error:")

    sheet_name: str | None = None
    if file_bytes and filename:
        try:
            sheet_name = st.selectbox("Worksheet", cached_sheet_names(file_bytes, filename), key="library_sheet")
        except WorkbookValidationError as exc:
            st.error(str(exc), title="Workbook validation failed", icon=":material/error:")
    if st.button(
        "Analyse workbook", icon=":material/table_view:", type="primary", width="stretch",
        disabled=not bool(file_bytes and filename and sheet_name),
    ) and file_bytes and filename and sheet_name:
        try:
            identity_sources: list[IdentitySource] = []
            if agents_bytes and agents_filename and agents_sheet:
                identity_sources.append(
                    IdentitySource(
                        name=agents_filename,
                        sheet_name=agents_sheet,
                        raw=cached_identity_sheet(agents_bytes, agents_filename, agents_sheet),
                    )
                )
            with st.status("Reading workbook", expanded=True) as status:
                _store_workbook(
                    file_bytes,
                    filename,
                    sheet_name,
                    persist=source_mode == "Upload Excel / CSV",
                    identity_sources=identity_sources,
                )
                if agents_upload is not None:
                    path = save_bytes("spreadsheets", agents_upload.name, agents_upload.getvalue())
                    _remember_path(f"identity_source:{agents_upload.name}", path)
                status.update(label="Recording library created", state="complete", expanded=False)
            st.rerun()
        except (WorkbookValidationError, StorageError) as exc:
            st.error(str(exc), title="Workbook analysis failed", icon=":material/error:")


def _field_mapping() -> None:
    result = st.session_state.workbook_result
    panel = st.expander("Detected field mapping", icon=":material/schema:", on_change="rerun")
    if not panel.open:
        return
    labels = {
        "call_id": "Call ID", "agent": "Dialer agent", "agent_id": "Dialer agent ID", "process": "Process",
        "caller_phone": "Caller phone",
        "call_date": "Call date",
        "status": "Call status", "recording_url": "Recording URL", "talk_time": "Talk time",
        "handling_time": "Handling time", "hangup_by": "Hang-up actor", "disposition": "Disposition",
    }
    options = ["Not mapped", *result.raw.columns.tolist()]
    with panel, st.form("library_mapping"):
        selected: dict[str, str | None] = {}
        for field, label in labels.items():
            current = result.mapping.get(field)
            value = st.selectbox(label, options, index=options.index(current) if current in options else 0)
            selected[field] = None if value == "Not mapped" else value
        save = st.form_submit_button("Save mapping", icon=":material/save:", type="primary", width="stretch")
    if save:
        try:
            st.session_state.workbook_result = analyze_workbook(
                st.session_state.source_bytes, st.session_state.dataset_name, st.session_state.sheet_name,
                mapping_override=selected,
                identity_sources=result.identity_sources,
            )
            _clear_processing_state()
            st.toast("Field mapping saved", icon=":material/check_circle:")
            st.rerun()
        except WorkbookValidationError as exc:
            st.error(str(exc), icon=":material/error:")


def _attach_uploads(uploads: list, targets: list[str]) -> tuple[int, list[str]]:
    attached, unmatched = 0, []
    for upload in uploads:
        call_id = targets[0] if len(uploads) == 1 and len(targets) == 1 else next(
            (item for item in targets if item.casefold() in upload.name.casefold()), None
        )
        if not call_id:
            unmatched.append(upload.name)
            continue
        asset = recording_from_upload(call_id, upload.name, upload.getvalue(), upload.type)
        st.session_state.recordings[call_id] = asset.as_session_dict()
        st.session_state.recording_errors.pop(call_id, None)
        try:
            path = save_bytes("audio", upload.name, upload.getvalue())
            _remember_path(f"audio:{call_id}", path)
            _log_event(f"Manual recording attached to {call_id} and stored.", "success")
        except StorageError as exc:
            _log_event(str(exc), "error")
        attached += 1
    return attached, unmatched


def _attach_focused_upload_on_change() -> None:
    """Attach a newly selected manual audio file without a second button click."""
    _show_transcript_tab()
    upload = st.session_state.get("library_audio_upload_v2")
    focused = st.session_state.get("focused_call_id")
    st.session_state.pop("manual_audio_upload_notice", None)
    st.session_state.pop("manual_audio_upload_error", None)
    if upload is None:
        return
    if not focused:
        st.session_state.manual_audio_upload_error = "Select a focused recording before uploading audio."
        return
    try:
        attached, _ = _attach_uploads([upload], [str(focused)])
        if attached:
            st.session_state.manual_audio_upload_notice = "Manual recording attached"
    except RecordingError as exc:
        st.session_state.manual_audio_upload_error = str(exc)


def _recording_library_legacy() -> str | None:
    with st.container(border=True, key="recording_library"):
        st.subheader("Recording library", icon=":material/library_music:")
        _source_upload()
        if not has_dataset():
            st.caption("Upload an Excel workbook to detect agents, calls, and recording URLs.")
            return None
        result = st.session_state.workbook_result
        st.caption(f"{result.name} · {len(result.normalized):,} calls · {result.metrics['recording_links']:,} recording URLs")
        _field_mapping()
        audio_uploads = st.file_uploader(
            "Upload call recordings", type=["mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm", "ogg"],
            accept_multiple_files=True, max_upload_size=25, key="library_audio_uploads",
            help="For batch matching, include each call ID in its audio filename.",
        )
        search = st.text_input(
            "Search recordings", placeholder="Search agent, call ID, or status", icon=":material/search:",
            label_visibility="collapsed", key="library_search",
        )
        frame = result.normalized
        if search.strip():
            haystack = (frame["_call_id"].astype(str) + " " + frame["_agent"].astype(str) + " " + frame["_status"].astype(str)).str.casefold()
            frame = frame[haystack.str.contains(search.strip().casefold(), regex=False)]
        call_ids = result.normalized["_call_id"].astype(str).tolist()
        chosen = {str(item) for item in st.session_state.selected_call_ids if str(item) in call_ids}
        with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
            st.caption(f"{len(chosen)} of {len(call_ids)} selected")
            if st.button("All", type="tertiary", key="select_all_calls"):
                st.session_state.selected_call_ids = call_ids
                for item in call_ids:
                    st.session_state[f"queue_{item}"] = True
                st.rerun()
            if st.button("None", type="tertiary", key="select_no_calls"):
                st.session_state.selected_call_ids = []
                for item in call_ids:
                    st.session_state[f"queue_{item}"] = False
                st.rerun()
        visible_ids = frame["_call_id"].astype(str).tolist()
        with st.container(height=310, border=True, gap=None, key="recording_queue"):
            if not visible_ids:
                st.caption("No recordings match this search.")
            for call_id in visible_ids:
                row = _row_for(call_id)
                checked = st.checkbox(
                    f"{row.get('_agent') or 'Unknown agent'} · {call_id}", value=call_id in chosen,
                    key=f"queue_{call_id}", help=str(row.get("_source_reference") or "Workbook row"),
                )
                chosen.add(call_id) if checked else chosen.discard(call_id)
                url_label = "URL" if bool(row.get("_has_recording_link")) else "No URL"
                audio_label = "Audio ready" if call_id in st.session_state.recordings else "Awaiting audio"
                st.caption(f"{row.get('_status') or 'Unknown status'} · {url_label} · {audio_label}")
        st.session_state.selected_call_ids = [item for item in call_ids if item in chosen]
        focus_options = st.session_state.selected_call_ids or visible_ids or call_ids
        if st.session_state.focused_call_id not in focus_options:
            st.session_state.focused_call_id = focus_options[0] if focus_options else None
        focused = st.selectbox(
            "Focused recording", focus_options, key="focused_call_id",
            help="The right panel displays this recording.",
        ) if focus_options else None
        targets = st.session_state.selected_call_ids or ([focused] if focused else [])
        with st.container(horizontal=True, vertical_alignment="center"):
            retrieve = st.button("Retrieve URLs", icon=":material/cloud_download:", disabled=not bool(targets), width="stretch")
            attach = st.button("Attach audio", icon=":material/attach_file:", disabled=not bool(audio_uploads and targets), width="stretch")
        if retrieve:
            with st.status("Retrieving accessible recordings", expanded=True) as status:
                completed, attempted = _retrieve_linked_recordings(targets)
                status.update(label=f"Retrieved {completed} of {attempted} linked recordings", state="complete" if completed or attempted == 0 else "error", expanded=False)
            st.rerun()
        if attach and audio_uploads:
            try:
                attached, unmatched = _attach_uploads(list(audio_uploads), targets)
                if unmatched:
                    st.warning("Could not match: " + ", ".join(unmatched), icon=":material/warning:")
                if attached:
                    st.toast(f"Attached {attached} recording(s)", icon=":material/check_circle:")
                    st.rerun()
            except RecordingError as exc:
                st.error(str(exc), title="Recording validation failed", icon=":material/error:")
        if focused and focused in st.session_state.recording_errors:
            st.warning(st.session_state.recording_errors[focused], icon=":material/warning:")
        with st.container(horizontal=True, vertical_alignment="center"):
            st.toggle("Privacy-safe display", key="privacy_mode")
            if st.button("Reset", icon=":material/restart_alt:", type="tertiary"):
                reset_workspace()
                st.session_state.result_tab = RESULT_TAB_TRANSCRIPT
                st.rerun()
        return focused


def _recording_library() -> str | None:
    """Render the URL-eligible recording workflow and focused-call selector."""
    with st.container(border=True, key="recording_library"):
        st.subheader("Recording library", icon=":material/library_music:")
        _source_upload()
        if not has_dataset():
            st.caption("Upload an Excel or CSV file to detect agents, calls, and recording URLs.")
            return None

        result = st.session_state.workbook_result
        st.caption(
            f"{result.name} · {len(result.normalized):,} records · "
            f"{result.metrics['recording_links']:,} usable recording URLs"
        )
        st.markdown("**Upload call recordings**")
        eligible_ids = [
            str(row["_call_id"])
            for _, row in result.normalized.iterrows()
            if bool(row["_has_recording_link"]) or str(row["_call_id"]) in st.session_state.recordings
        ]
        st.caption(
            f"Showing {len(eligible_ids)} URL/manual recording record(s). "
            "Rows without a usable URL stay hidden until audio is attached."
        )
        search = st.text_input(
            "Search recordings", placeholder="Search agent, call ID, or status", icon=":material/search:",
            label_visibility="collapsed", key="library_search_v2", type="search",
        )
        frame = result.normalized[result.normalized["_call_id"].astype(str).isin(eligible_ids)].copy()
        if search.strip():
            haystack = (
                frame["_call_id"].astype(str)
                + " "
                + frame["_agent"].astype(str)
                + " "
                + frame["_dialer_agent"].astype(str)
                + " "
                + frame["_status"].astype(str)
            ).str.casefold()
            frame = frame[haystack.str.contains(search.strip().casefold(), regex=False)]
        visible_ids = frame["_call_id"].astype(str).tolist()

        if visible_ids:
            display = pd.DataFrame(
                {
                    "Agent": frame["_agent"].replace("", "Manual verification required"),
                    "Call ID": frame["_call_id"].astype(str),
                    "Call status": frame["_status"].replace("", "Unknown"),
                    "Source": frame["_call_id"].astype(str).map(
                        lambda item: (
                            "Manual audio"
                            if st.session_state.recordings.get(item, {}).get("source") == "manual"
                            else "Recording URL"
                        )
                    ),
                    "Audio": frame["_call_id"].astype(str).map(
                        lambda item: "Ready" if item in st.session_state.recordings else "Retrieve"
                    ),
                }
            )
            st.dataframe(
                display, hide_index=True, height=min(300, 38 + 35 * len(display)),
                alt="Records with usable recording URLs or manually attached audio",
            )
        else:
            st.info("No eligible recording matches this search.", icon=":material/search_off:")

        focus_options = visible_ids if search.strip() else eligible_ids
        if st.session_state.focused_call_id not in focus_options:
            st.session_state.focused_call_id = focus_options[0] if focus_options else None
        focused = st.selectbox(
            "Focused recording", focus_options, key="focused_call_id",
            format_func=lambda item: (
                f"{_row_for(item).get('_agent') or 'Manual verification required'} · {item}"
            ),
            help="Transcription, insights, and the right panel use this one recording.",
            on_change=_show_transcript_tab,
        ) if focus_options else None
        st.session_state.selected_call_ids = [focused] if focused else []

        retrieve = st.button(
            "Retrieve focused URL", icon=":material/cloud_download:", type="primary", width="stretch",
            disabled=not bool(
                focused
                and bool(_row_for(focused).get("_has_recording_link"))
                and focused not in st.session_state.recordings
            ),
        )
        if retrieve and focused:
            _show_transcript_tab()
            with st.status("Retrieving focused recording", expanded=True) as status:
                completed, attempted = _retrieve_linked_recordings([focused])
                status.update(
                    label=f"Retrieved {completed} of {attempted} linked recordings",
                    state="complete" if completed else "error",
                    expanded=not bool(completed),
                )
            st.rerun()

        st.markdown("**Manual uploads**")
        if focused:
            st.caption(
                f"New audio will be attached to the focused recording: "
                f"{_row_for(focused).get('_agent') or 'Manual verification required'} · {focused}."
            )
        else:
            st.caption("Select a focused recording before uploading fallback audio.")
        st.file_uploader(
            "Upload audio for focused recording", type=["mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm", "ogg"],
            accept_multiple_files=False, max_upload_size=25, key="library_audio_upload_v2",
            on_change=_attach_focused_upload_on_change,
        )
        upload_notice = st.session_state.pop("manual_audio_upload_notice", None)
        upload_error = st.session_state.pop("manual_audio_upload_error", None)
        if upload_notice:
            st.toast(upload_notice, icon=":material/check_circle:")
        if upload_error:
            st.error(upload_error, title="Recording validation failed", icon=":material/error:")

        manual_assets = [
            {
                "File": str(asset.get("filename", "Recording")),
                "Call ID": str(call_id),
                "Agent": str(_row_for(str(call_id)).get("_agent") or "Manual verification required"),
            }
            for call_id, asset in st.session_state.recordings.items()
            if asset.get("source") == "manual"
        ]
        if manual_assets:
            st.dataframe(
                pd.DataFrame(manual_assets), hide_index=True,
                height=min(220, 38 + 35 * len(manual_assets)),
                alt="Audio files manually uploaded by the user",
            )
        else:
            st.caption("No audio files have been uploaded manually.")

        if focused and focused in st.session_state.recording_errors:
            st.warning(
                st.session_state.recording_errors[focused] + " Upload this call manually below.",
                icon=":material/warning:",
            )
        return focused


@st.dialog("Prompt", icon=":material/chat:", width="large", position="left")
def _prompt_assistant() -> None:
    st.badge("Collection", color="blue")
    with st.chat_message("assistant", avatar=":material/smart_toy:"):
        st.markdown(
            "Tell the analyser what to focus on. Your instruction supplements fixed evidence and employment-safety rules; "
            "it does not fine-tune or permanently train a model."
        )
    presets = {
        "Retention risk": "Focus on explicit or strongly implied departure intent and evidence-linked reasons for leaving.",
        "Workplace concerns": "Focus on workload, management, culture, scheduling, tools, respect, and unresolved workplace barriers.",
        "Manager coaching": "Focus on supported coaching opportunities, follow-up questions, and process improvements without judging personality.",
    }
    if "prompt_draft" not in st.session_state:
        st.session_state.prompt_draft = st.session_state.custom_analysis_prompt

    def apply_preset() -> None:
        selected = st.session_state.get("prompt_preset")
        if selected:
            st.session_state.prompt_draft = presets[selected]

    def restore_default_prompt() -> None:
        st.session_state.prompt_draft = (
            "Identify evidence-backed departure intent, reasons for leaving, workplace concerns, salary or benefits issues, "
            "management challenges, workload, scheduling, career growth, job satisfaction, and useful follow-up questions."
        )

    st.pills(
        "Prompt starters", list(presets), label_visibility="collapsed",
        key="prompt_preset", on_change=apply_preset,
    )
    draft = st.text_area(
        "Analysis instructions", key="prompt_draft", height=260, max_chars=4_000,
        placeholder="Example: Focus on salary concerns and quote every supporting statement.",
    )
    st.caption("These instructions are saved only for this Streamlit session.")
    with st.container(horizontal=True, horizontal_alignment="right"):
        st.button("Restore default", type="tertiary", on_click=restore_default_prompt)
        if st.button("Save prompt profile", icon=":material/send:", type="primary"):
            st.session_state.custom_analysis_prompt = draft.strip()
            st.session_state.prompt_messages.append({"role": "user", "content": draft.strip()})
            st.toast("Analysis prompt profile saved", icon=":material/check_circle:")
            st.rerun()


def _transcription_card_legacy() -> None:
    with st.container(border=True, key="transcription_card"):
        st.subheader("Transcription", icon=":material/graphic_eq:")
        provider = st.selectbox(
            "Transcription model",
            ["Gemini 3.5 Transcribe", OPENAI_TRANSCRIPTION_PROVIDER, LOCAL_TRANSCRIPTION_PROVIDER],
            key="transcription_provider", label_visibility="collapsed",
        )
        language = st.selectbox(
            "Language", ["Auto-detect", "en-US", "hi-IN", "mr-IN"],
            key="transcription_language", label_visibility="collapsed",
        )
        targets = [item for item in st.session_state.selected_call_ids if item in st.session_state.recordings]
        run = st.button("Run transcription", icon=":material/play_arrow:", type="primary", width="stretch", disabled=not bool(targets))
        if run:
            errors: list[str] = []
            with st.status("Transcribing selected recordings", expanded=True) as status:
                for index, call_id in enumerate(targets, start=1):
                    status.write(f"{index}/{len(targets)} · {call_id}")
                    asset = st.session_state.recordings[call_id]
                    try:
                        if provider == "Gemini 3.5 Transcribe":
                            transcript = transcribe_gemini(asset["content"], asset["filename"], gemini_api_key(), st.session_state.gemini_transcription_model, language)
                        elif provider == OPENAI_TRANSCRIPTION_PROVIDER:
                            hint = "Auto-detect" if language == "Auto-detect" else language.split("-", 1)[0]
                            transcript = transcribe_openai(asset["content"], asset["filename"], openai_api_key(), st.session_state.transcription_model, hint)
                        else:
                            hint = "Auto-detect" if language == "Auto-detect" else language.split("-", 1)[0]
                            transcript = transcribe_faster_whisper(asset["content"], asset["filename"], language=hint)
                        st.session_state.transcripts[call_id] = transcript.as_session_dict()
                        st.session_state[f"transcript_editor_{call_id}"] = transcript.text
                    except TranscriptionError as exc:
                        errors.append(f"{call_id}: {exc}")
                status.update(label=f"Transcribed {len(targets)-len(errors)} of {len(targets)} recordings", state="error" if errors else "complete", expanded=bool(errors))
            for error in errors:
                st.error(error, icon=":material/error:")
            if not errors:
                st.rerun()
        st.caption(f"{len(targets)} selected recording(s) ready" if targets else "Select one or more calls with audio to enable transcription.")


def _analysis_card_legacy() -> None:
    with st.container(border=True, key="insight_card"):
        st.subheader("Insight generation", icon=":material/auto_awesome:")
        provider = st.selectbox(
            "Insight model", ["Gemini 3.8 Flash", "OpenAI structured analysis", "Evidence scan"],
            key="analysis_provider", label_visibility="collapsed",
        )
        targets = [item for item in st.session_state.selected_call_ids if item in st.session_state.transcripts]
        run = st.button("Generate insights", icon=":material/psychology:", type="primary", width="stretch", disabled=not bool(targets))
        if run:
            errors: list[str] = []
            with st.status("Generating evidence-grounded insights", expanded=True) as status:
                for index, call_id in enumerate(targets, start=1):
                    status.write(f"{index}/{len(targets)} · {call_id}")
                    transcript = str(st.session_state.transcripts[call_id]["text"])
                    context = safe_call_context(call_id)
                    try:
                        if provider == "Gemini 3.8 Flash":
                            insight = analyze_with_gemini(transcript, context, gemini_api_key(), st.session_state.gemini_analysis_model, st.session_state.custom_analysis_prompt)
                        elif provider == "OpenAI structured analysis":
                            insight = analyze_with_openai(transcript, context, openai_api_key(), st.session_state.analysis_model, st.session_state.custom_analysis_prompt)
                        else:
                            insight = conservative_keyword_review(transcript, context.get("source_reference", call_id))
                        st.session_state.insights[call_id] = insight.model_dump(mode="json")
                    except InsightError as exc:
                        errors.append(f"{call_id}: {exc}")
                status.update(label=f"Analysed {len(targets)-len(errors)} of {len(targets)} transcripts", state="error" if errors else "complete", expanded=bool(errors))
            for error in errors:
                st.error(error, icon=":material/error:")
            if not errors:
                st.rerun()
        st.caption(f"{len(targets)} selected transcript(s) ready" if targets else "Select calls with transcripts to enable insight generation.")


def _persist_transcript(call_id: str, text: str) -> None:
    try:
        path = save_text("transcripts", f"{call_id}_transcript.txt", text)
        _remember_path(f"transcript:{call_id}", path)
        _log_event(f"Transcript {call_id} stored locally.", "success")
    except StorageError as exc:
        _log_event(str(exc), "error")
        st.warning(str(exc), title="Transcript storage warning", icon=":material/warning:")


def _persist_report() -> None:
    result = st.session_state.workbook_result
    source = privacy_safe_preview(result.raw)
    identity_source_data = {
        f"Identity {index} {identity.name}": privacy_safe_preview(identity.raw)
        for index, identity in enumerate(result.identity_sources, start=1)
    }
    report = build_excel_report(
        st.session_state.insights,
        result.normalized,
        st.session_state.reviews,
        source_data=source,
        identity_source_data=identity_source_data,
    )
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", result.name.rsplit(".", 1)[0]).strip("_") or "analysis"
    path = save_bytes("reports", f"{safe_name}_behavior_analysis.xlsx", report)
    _remember_path("latest_report", path)
    _log_event(f"Analysis report stored: {path.relative_to(Path(__file__).resolve().parent)}", "success")


def _persist_insight_record(call_id: str, insight: CallInsight) -> None:
    context = safe_call_context(call_id)
    upsert_call_insight(
        dataset_name=str(st.session_state.dataset_name or ""),
        sheet_name=str(st.session_state.sheet_name or ""),
        context=context,
        insight_value=insight,
        transcript_reference=str(st.session_state.saved_paths.get(f"transcript:{call_id}", "")),
        recording_reference=str(st.session_state.saved_paths.get(f"audio:{call_id}", "")),
    )
    _log_event(f"Persistent insight updated for {call_id}.", "success")


def _provider_ready(provider: str) -> tuple[bool, str]:
    if provider.startswith("OpenAI"):
        return bool(openai_api_key()), "OpenAI"
    if provider.startswith("Gemini"):
        return bool(gemini_api_key()), "Gemini"
    return True, "Local"


def _transcription_card(focused_call: str | None) -> None:
    with st.container(border=True, key="transcription_card"):
        st.subheader("Transcription", icon=":material/graphic_eq:")
        provider = st.selectbox(
            "Transcription model",
            ["Gemini 3.5 Transcribe", OPENAI_TRANSCRIPTION_PROVIDER, LOCAL_TRANSCRIPTION_PROVIDER],
            key="transcription_provider", label_visibility="collapsed",
        )
        language = st.selectbox(
            "Language", ["Auto-detect", "en-US", "hi-IN", "mr-IN"],
            key="transcription_language", label_visibility="collapsed",
        )
        key_ready, provider_name = _provider_ready(provider)
        audio_ready = bool(focused_call and focused_call in st.session_state.recordings)
        if provider_name != "Local":
            source = openai_api_key_source() if provider_name == "OpenAI" else "configured source"
            st.caption(
                f":material/{'check_circle' if key_ready else 'error'}: "
                f"{provider_name} API key "
                f"{'configured from ' + source + ' (not yet validated)' if key_ready else 'missing'}"
            )
        run = st.button(
            "Run transcription", icon=":material/play_arrow:", type="primary", width="stretch",
            disabled=not bool(focused_call and audio_ready and key_ready),
        )
        if run and focused_call:
            _show_transcript_tab()
            asset = st.session_state.recordings[focused_call]
            try:
                with st.status(f"Transcribing {focused_call}", expanded=True) as status:
                    used_openai_fallback = False
                    try:
                        if provider == "Gemini 3.5 Transcribe":
                            try:
                                transcript = transcribe_gemini(
                                    asset["content"], asset["filename"], gemini_api_key(),
                                    st.session_state.gemini_transcription_model, language,
                                )
                            except TranscriptionError as gemini_error:
                                if not is_gemini_permission_denied(gemini_error) or not openai_api_key():
                                    raise
                                status.write(
                                    "Gemini project access was denied. Retrying this recording with OpenAI GPT-4o Transcribe."
                                )
                                hint = "Auto-detect" if language == "Auto-detect" else language.split("-", 1)[0]
                                try:
                                    transcript = transcribe_openai(
                                        asset["content"], asset["filename"], openai_api_key(),
                                        st.session_state.transcription_model, hint,
                                    )
                                except TranscriptionError as openai_error:
                                    raise TranscriptionError(
                                        "Gemini project access was denied, and the OpenAI fallback also failed: "
                                        f"{openai_error}"
                                    ) from openai_error
                                used_openai_fallback = True
                        elif provider == OPENAI_TRANSCRIPTION_PROVIDER:
                            hint = "Auto-detect" if language == "Auto-detect" else language.split("-", 1)[0]
                            transcript = transcribe_openai(
                                asset["content"], asset["filename"], openai_api_key(),
                                st.session_state.transcription_model, hint,
                            )
                        else:
                            hint = "Auto-detect" if language == "Auto-detect" else language.split("-", 1)[0]
                            transcript = transcribe_faster_whisper(
                                asset["content"], asset["filename"], language=hint,
                            )
                    except TranscriptionError:
                        status.update(label="Transcription failed", state="error", expanded=False)
                        raise
                    st.session_state.transcripts[focused_call] = transcript.as_session_dict()
                    st.session_state[f"transcript_editor_{focused_call}"] = transcript.text
                    _persist_transcript(focused_call, transcript.text)
                    if used_openai_fallback:
                        _log_event(
                            f"Gemini denied project access for {focused_call}; OpenAI fallback completed.", "warning"
                        )
                    else:
                        _log_event(f"Transcription completed for {focused_call}.", "success")
                    status.update(
                        label="Transcription complete with OpenAI fallback" if used_openai_fallback else "Transcription complete",
                        state="complete", expanded=False,
                    )
                st.rerun()
            except TranscriptionError as exc:
                _log_event(f"Transcription failed for {focused_call}: {exc}", "error")
                st.error(str(exc), title=f"Transcription failed for {focused_call}", icon=":material/error:")
        if not focused_call:
            st.caption("Select a focused recording to begin.")
        elif not audio_ready:
            st.caption("Retrieve the focused URL or attach manual audio first.")
        elif not key_ready:
            st.error(
                f"{provider_name} is selected, but its API key is unavailable. Add it to the project-root .env "
                "file or Provider settings; no restart is required.",
                icon=":material/key_off:",
            )
        elif focused_call in st.session_state.transcripts:
            st.success("Transcript ready. Insight generation is enabled.", icon=":material/check_circle:")


def _analysis_card(focused_call: str | None) -> None:
    with st.container(border=True, key="insight_card"):
        st.subheader("Insight generation", icon=":material/auto_awesome:")
        provider = st.selectbox(
            "Insight model", ["Gemini 3.8 Flash", "OpenAI structured analysis", "Evidence scan"],
            key="analysis_provider", label_visibility="collapsed",
        )
        key_ready, provider_name = _provider_ready(provider)
        transcript_ready = bool(focused_call and focused_call in st.session_state.transcripts)
        run = st.button(
            "Generate insights", icon=":material/psychology:", type="primary", width="stretch",
            disabled=not bool(focused_call and transcript_ready and key_ready),
        )
        if run and focused_call:
            transcript = str(st.session_state.transcripts[focused_call]["text"])
            context = safe_call_context(focused_call)
            try:
                with st.status(f"Analysing {focused_call}", expanded=True) as status:
                    if provider == "Gemini 3.8 Flash":
                        insight = analyze_with_gemini(
                            transcript, context, gemini_api_key(), st.session_state.gemini_analysis_model,
                            st.session_state.custom_analysis_prompt,
                        )
                    elif provider == "OpenAI structured analysis":
                        insight = analyze_with_openai(
                            transcript, context, openai_api_key(), st.session_state.analysis_model,
                            st.session_state.custom_analysis_prompt,
                        )
                    else:
                        insight = conservative_keyword_review(transcript, context.get("source_reference", focused_call))
                    st.session_state.insights[focused_call] = insight.model_dump(mode="json")
                    try:
                        _persist_insight_record(focused_call, insight)
                    except InsightStoreError as exc:
                        _log_event(str(exc), "error")
                        st.warning(str(exc), title="Persistent insight storage warning", icon=":material/warning:")
                    try:
                        _persist_report()
                    except StorageError as exc:
                        _log_event(str(exc), "error")
                        st.warning(str(exc), title="Report storage warning", icon=":material/warning:")
                    _log_event(f"Insights generated for {focused_call}.", "success")
                    status.update(label="Evidence-grounded insights ready", state="complete", expanded=False)
                st.session_state.result_tab = RESULT_TAB_INSIGHTS
                st.rerun()
            except InsightError as exc:
                _log_event(f"Insight generation failed for {focused_call}: {exc}", "error")
                st.error(str(exc), title=f"Insight generation failed for {focused_call}", icon=":material/error:")
        if not transcript_ready:
            st.caption("This button activates after the focused recording has a successful transcript.")
        elif not key_ready:
            st.error(
                f"{provider_name} is selected, but its API key is unavailable. Add it to the project-root .env "
                "file or Provider settings; no restart is required.",
                icon=":material/key_off:",
            )
        else:
            st.caption("Transcript ready for evidence-grounded analysis.")


def _provider_settings() -> None:
    panel = st.expander("Provider settings", icon=":material/key:", on_change="rerun")
    if not panel.open:
        return
    with panel:
        st.caption(
            f"Environment status: OpenAI {'configured' if openai_api_key() else 'missing'} · "
            f"Gemini {'configured' if gemini_api_key() else 'missing'}"
        )
        st.text_input("Gemini API key", type="password", key="gemini_api_key", help="Kept only in this session unless supplied through Streamlit secrets.")
        st.text_input("Gemini transcription model", key="gemini_transcription_model")
        st.text_input("Gemini insight model", key="gemini_analysis_model")
        st.text_input("OpenAI API key", type="password", key="openai_api_key", help="Kept only in this session unless supplied through Streamlit secrets.")
        st.text_input("OpenAI transcription model", key="transcription_model")
        st.text_input("OpenAI insight model", key="analysis_model")
        st.caption("Never commit API keys. Use project keys and rotate any key exposed in chat or source code.")


def _middle_controls(focused_call: str | None) -> None:
    _transcription_card(focused_call)
    _analysis_card(focused_call)
    _provider_settings()
    st.info("Missing audio, silence, or call outcomes never count as evidence that an agent has no concerns.", icon=":material/shield:")


def _processing_log() -> None:
    panel = st.expander("Processing status log", icon=":material/receipt_long:", on_change="rerun")
    if not panel.open:
        return
    with panel:
        if not st.session_state.storage_log:
            st.caption("Upload or process a file to start the log.")
        for item in reversed(st.session_state.storage_log[-20:]):
            icon = {"success": ":material/check_circle:", "error": ":material/error:"}.get(
                item.get("level"), ":material/info:"
            )
            st.caption(f"{icon} {item.get('time')} · {item.get('message')}")


def _privacy_controls() -> None:
    with st.container(border=True):
        st.subheader("Privacy-safe display", icon=":material/shield:")
        st.toggle("Mask identifiers and recording URLs", key="privacy_mode")
        st.caption("Recordings and transcripts are stored locally under the date-wise Files folder.")
        if st.button("Reset workspace", icon=":material/restart_alt:", type="tertiary", width="stretch"):
            reset_workspace()
            st.session_state.result_tab = RESULT_TAB_TRANSCRIPT
            st.rerun()


def _empty_result(message: str) -> None:
    with st.container(border=True, height=560, horizontal_alignment="center"):
        st.space("stretch")
        st.subheader("No recording selected", icon=":material/description:", text_alignment="center")
        st.caption(message, text_alignment="center")
        st.space("stretch")


def _transcript_view(call_id: str | None) -> None:
    if not call_id:
        _empty_result("Select a recording in the library to view or edit its transcript.")
        return
    context = safe_call_context(call_id)
    asset = st.session_state.recordings.get(call_id)
    record = st.session_state.transcripts.get(call_id)
    st.subheader(f"Call {call_id}", icon=":material/transcribe:")
    st.caption(
        f"{context.get('agent') or 'Manual verification required'} · "
        f"{context.get('source_reference') or 'Workbook record'}"
    )
    identity_status = str(context.get("identity_status", "not_attempted"))
    if identity_status not in {"matched", "not_attempted"}:
        st.warning(
            f"Identity status: {identity_status.replace('_', ' ').title()}. Verify the employee before using this result.",
            icon=":material/person_alert:",
        )
    if asset:
        st.audio(asset["content"], format=asset["mime_type"], alt=f"Recording for call {call_id}")
    key = f"transcript_editor_{call_id}"
    if key not in st.session_state:
        st.session_state[key] = record["text"] if record else ""
    text_value = st.text_area("Transcript", key=key, height=470, max_chars=100_000, placeholder="Run transcription or paste a reviewed transcript here.")
    with st.container(horizontal=True, vertical_alignment="center"):
        if record:
            label = "Speaker-aware" if record.get("speaker_aware") else "Speaker labels unverified"
            st.badge(label, color="blue" if record.get("speaker_aware") else "orange")
            st.caption(f"{record.get('provider','').title()} · {record.get('model','')}")
        if st.button("Save transcript", icon=":material/save:", type="primary", disabled=not text_value.strip(), width="stretch"):
            try:
                st.session_state.transcripts[call_id] = manual_transcript(text_value).as_session_dict()
                _persist_transcript(call_id, text_value)
                _log_event(f"Reviewed transcript saved for {call_id}.", "success")
                st.toast("Transcript saved", icon=":material/check_circle:")
                st.rerun()
            except TranscriptionError as exc:
                st.error(str(exc), icon=":material/error:")


def _review_panel(call_id: str) -> None:
    panel = st.expander("Human validation", icon=":material/fact_check:", on_change="rerun")
    if not panel.open:
        return
    existing = st.session_state.reviews.get(call_id, {})
    statuses = ["Unreviewed", "Confirmed explicit intent", "Confirmed no explicit intent", "Needs clarification"]
    with panel, st.form(f"review_{call_id}"):
        current = existing.get("Review status", "Unreviewed")
        status = st.selectbox("Review status", statuses, index=statuses.index(current) if current in statuses else 0)
        current_category = existing.get("Validated category", "Not established")
        category = st.selectbox("Validated category", BEHAVIOUR_CATEGORIES, index=BEHAVIOUR_CATEGORIES.index(current_category) if current_category in BEHAVIOUR_CATEGORIES else 0)
        reviewer = st.text_input("Reviewer", value=existing.get("Reviewer", ""))
        notes = st.text_area("Review notes", value=existing.get("Review notes", ""), height=100)
        save = st.form_submit_button("Save validation", icon=":material/save:", type="primary", width="stretch")
    if save:
        st.session_state.reviews[call_id] = {
            "Review status": status, "Validated category": category, "Reviewer": reviewer.strip(),
            "Review notes": notes.strip(), "Reviewed at UTC": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        st.toast("Human validation saved", icon=":material/check_circle:")


def _category_confidence_frame(insight_value: object, include_zero: bool = False) -> pd.DataFrame:
    scores = category_confidence_scores(insight_value, include_zero=include_zero)
    return pd.DataFrame(
        {
            "Category": list(scores),
            "Evidence confidence %": list(scores.values()),
            "Percentage": [f"{score}%" for score in scores.values()],
        }
    )


def _category_confidence_chart(frame: pd.DataFrame) -> alt.LayerChart:
    height = max(120, 36 * len(frame))
    bars = (
        alt.Chart(frame)
        .mark_bar(color="#2563EB", cornerRadiusEnd=5)
        .encode(
            y=alt.Y("Category:N", sort="-x", title=None),
            x=alt.X(
                "Evidence confidence %:Q",
                scale=alt.Scale(domain=[0, 108]),
                axis=alt.Axis(title="Evidence confidence (%)", values=[0, 20, 40, 60, 80, 100]),
            ),
            tooltip=[
                alt.Tooltip("Category:N", title="Exit reason"),
                alt.Tooltip("Evidence confidence %:Q", title="Confidence", format=".0f"),
            ],
        )
    )
    labels = (
        alt.Chart(frame)
        .mark_text(align="left", baseline="middle", dx=5, color="#172033", fontWeight=600)
        .encode(
            y=alt.Y("Category:N", sort="-x"),
            x=alt.X("Evidence confidence %:Q"),
            text=alt.Text("Percentage:N"),
        )
    )
    return (bars + labels).properties(height=height)


def _selected_finding(call_id: str | None) -> None:
    if not call_id:
        _empty_result("Select a recording in the library to inspect evidence-backed insights.")
        return
    insight = _selected_insight(call_id)
    context = safe_call_context(call_id)
    if not insight:
        _empty_result("Transcribe this recording, then generate insights from the middle panel.")
        return
    with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
        with st.container(gap=None):
            st.subheader(f"Key insights · {call_id}", icon=":material/manage_search:")
            st.caption(
                f"{context.get('agent') or 'Manual verification required'} · "
                f"{context.get('source_reference') or 'Workbook record'}"
            )
        st.badge(insight.evidence_status.title(), icon=":material/fact_check:", color="green" if insight.evidence_status == "grounded" else "orange")
    identity_status = str(context.get("identity_status", "not_attempted"))
    if identity_status == "matched":
        st.caption(
            f":material/person_check: Identity matched from {context.get('identity_source') or 'agent source'} · "
            f"{context.get('identity_source_reference') or 'source row retained'}"
        )
    elif identity_status != "not_attempted":
        st.warning(
            f"Identity status: {identity_status.replace('_', ' ').title()}. This insight requires manual identity verification.",
            icon=":material/person_alert:",
        )
    selected_evidence = evidence_dataframe({call_id: insight})
    primary = insight.primary_reason
    metric_cols = st.columns(4)
    metric_cols[0].metric("Primary exit reason", primary.category if primary else "Inconclusive", border=True)
    metric_cols[1].metric("Reason confidence", f"{primary.confidence_score}%" if primary else "—", border=True)
    metric_cols[2].metric("Departure intent", insight.departure_intent.replace("_", " ").title(), border=True)
    metric_cols[3].metric("Evidence quotes", len(selected_evidence.drop_duplicates(subset=["Quote"])), border=True)
    st.info(
        "Agent confidence scores measure evidence strength for this recording. They are not probabilities, do not need to "
        "sum to 100%, and are never copied from the business reference weightages.",
        title="How to read these scores",
        icon=":material/info:",
    )
    with st.container(border=True):
        st.markdown(f"**Summary**  \n{insight.summary}")
        if primary:
            st.markdown(
                f"**Primary exit reason**  \n{primary.category} — {primary.label} "
                f"(**{primary.confidence_score}% evidence confidence**)"
            )
        else:
            st.warning(
                "The available evidence does not establish a supported exit reason. The result is inconclusive.",
                icon=":material/help:",
            )
        if insight.secondary_reasons:
            st.markdown(
                "**Secondary exit reasons**  \n" + " · ".join(
                    f"{item.category} ({item.confidence_score}%)" for item in insight.secondary_reasons
                )
            )

    reason_items = ([primary] if primary else []) + insight.secondary_reasons

    if insight.detected_subtopics:
        st.markdown("**Detected subtopics**")
        for subtopic in insight.detected_subtopics:
            with st.container(border=True):
                st.markdown(
                    f"**{subtopic.label}** → {subtopic.category}  \n"
                    f"{subtopic.confidence_score}% evidence confidence"
                )
                for evidence_item in subtopic.evidence[:2]:
                    st.markdown(f"> {evidence_item.quote}")

    reason_categories = {item.category for item in reason_items}
    additional_issues = [
        item for item in insight.recurring_concerns if item.category not in reason_categories and item.evidence
    ]
    st.markdown("**Additional workplace issues**")
    if additional_issues:
        for item in additional_issues:
            st.markdown(f"- **{item.category} ({item.confidence_score}%)** — {item.label}")
    else:
        st.caption("No additional workplace issue was supported by the available transcript evidence.")

    with st.expander("Business reference distribution — not individual scores", icon=":material/dataset:"):
        reference_frame = pd.DataFrame(
            {
                "Exit-reason category": list(EXIT_REASON_REFERENCE_WEIGHTS),
                "Reference weight": [f"{value}%" for value in EXIT_REASON_REFERENCE_WEIGHTS.values()],
            }
        )
        st.dataframe(
            reference_frame, hide_index=True,
            alt="Business-level reference distribution for the eight exit-reason categories",
        )
        st.caption(
            "These percentages describe the supplied overall business mix. They are context for aggregate reporting only "
            "and do not influence an individual agent's evidence-confidence score."
        )
    evidence = selected_evidence.drop_duplicates(subset=["Evidence type", "Category", "Quote", "Source reference"])
    if not evidence.empty:
        st.markdown("**Traceable evidence**")
        for _, item in evidence.head(8).iterrows():
            with st.container(border=True):
                with st.container(horizontal=True, horizontal_alignment="distribute"):
                    with st.container(horizontal=True):
                        st.badge(str(item["Evidence type"]), color="blue")
                        score = item.get("Confidence score %", "")
                        if str(score).strip() and pd.notna(score):
                            st.badge(f"{int(score)}% confidence", color="blue")
                    st.caption(f"{item['Speaker']} · {item['Source reference'] or 'Transcript'}")
                st.markdown(f"> {item['Quote']}")
    if insight.uncertainties:
        st.warning(" · ".join(insight.uncertainties), title="Uncertainties", icon=":material/warning:")
    if insight.recommended_follow_up_questions:
        with st.expander("Recommended follow-up questions", icon=":material/help:"):
            for question in insight.recommended_follow_up_questions:
                st.markdown(f"- {question}")
    _review_panel(call_id)


def _aggregate_dashboard(call_id: str | None) -> None:
    if not has_dataset():
        return
    result = st.session_state.workbook_result
    with st.container(horizontal=True):
        st.metric("Agents", result.metrics["agents"], border=True)
        st.metric("Recordings", len(st.session_state.recordings), border=True)
        st.metric("Transcripts", len(st.session_state.transcripts), border=True)
        st.metric("Analysed", len(st.session_state.insights), border=True)
    insight_value = st.session_state.insights.get(call_id or "")
    if not call_id or not insight_value:
        return

    insight = CallInsight.model_validate(insight_value)
    confidence_frame = _category_confidence_frame(insight)
    context = safe_call_context(call_id)
    with st.container(border=True):
        with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
            st.subheader("Category-wise evidence confidence", icon=":material/monitoring:")
            with st.container(gap=None, horizontal_alignment="right"):
                st.markdown(f"**{context.get('agent') or 'Manual verification required'}**")
                st.caption(context.get("process") or "Process not available")
        if confidence_frame.empty:
            st.info(
                "No evidence-supported exit-reason confidence is available for this recording.",
                icon=":material/info:",
            )
        else:
            st.altair_chart(
                _category_confidence_chart(confidence_frame),
                alt="Evidence-confidence percentages for exit reasons supported by the focused transcript",
            )


def _exports() -> None:
    if not has_dataset():
        return
    panel = st.expander("Export analysed results", icon=":material/download:", on_change="rerun")
    if not panel.open:
        return
    result = st.session_state.workbook_result
    with panel:
        include_source = st.toggle("Include privacy-safe source rows", value=True, key="export_source")
        include_raw = st.toggle("Include unmasked identifiers and URLs", value=False, disabled=not include_source, key="export_raw")
        if include_raw:
            st.warning("This export contains sensitive identifiers and recording URLs.", icon=":material/lock_open:")
        source_data = result.raw if include_source and include_raw else privacy_safe_preview(result.raw) if include_source else None
        identity_source_data = (
            {
                f"Identity {index} {identity.name}": (
                    identity.raw if include_raw else privacy_safe_preview(identity.raw)
                )
                for index, identity in enumerate(result.identity_sources, start=1)
            }
            if include_source
            else None
        )
        report = build_excel_report(
            st.session_state.insights,
            result.normalized,
            st.session_state.reviews,
            source_data=source_data,
            identity_source_data=identity_source_data,
        )
        insight_df = insights_dataframe(st.session_state.insights, result.normalized)
        safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", result.name.rsplit(".", 1)[0]).strip("_") or "analysis"
        with st.container(horizontal=True):
            st.download_button("Excel report", report, file_name=f"{safe_name}_behavior_analysis.xlsx", mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", icon=":material/download:", type="primary", width="stretch")
            st.download_button("Insights CSV", insight_df.to_csv(index=False).encode("utf-8-sig"), file_name=f"{safe_name}_call_insights.csv", mime="text/csv", icon=":material/download:", width="stretch")


def _insights_view(call_id: str | None) -> None:
    _aggregate_dashboard(call_id)
    _selected_finding(call_id)
    _exports()
    if has_dataset() and st.session_state.workbook_result.warnings:
        with st.expander("Data quality and interpretation", icon=":material/policy:"):
            for warning in st.session_state.workbook_result.warnings:
                st.markdown(f"- {warning}")


def _reset_overall_drilldown() -> None:
    st.session_state.overall_category_filter = None
    st.session_state.overall_chart_epoch = int(st.session_state.get("overall_chart_epoch", 0)) + 1


def _selected_category_from_chart(event: object) -> str | None:
    categories = set(EXIT_REASON_REFERENCE_WEIGHTS)
    selection = getattr(event, "selection", None)
    if selection is None and isinstance(event, Mapping):
        selection = event.get("selection")

    def find_category(value: object) -> str | None:
        if isinstance(value, Mapping):
            direct = value.get("Category")
            if isinstance(direct, str) and direct in categories:
                return direct
            for child in value.values():
                found = find_category(child)
                if found:
                    return found
        elif isinstance(value, (list, tuple)):
            for child in value:
                found = find_category(child)
                if found:
                    return found
        elif isinstance(value, str) and value in categories:
            return value
        return None

    return find_category(selection)


def _overall_pie_chart(frame: pd.DataFrame) -> tuple[alt.LayerChart, str]:
    chart_data = frame[frame["Agent count"] > 0].copy()
    chart_data["Percentage"] = chart_data["Distribution %"].map(lambda value: f"{value:.1f}%")
    categories = list(EXIT_REASON_REFERENCE_WEIGHTS)
    colors = [
        "#5D96C8",  # Better Salary/Incentives - soft blue
        "#F29A4A",  # Collection Target Pressure - soft orange
        "#B77A52",  # Team Leader/Management Issues - soft brown
        "#D7B56D",  # Difficult Portfolio/Collection Bucket - warm yellow
        "#69AE70",  # Process Change/Reallocation - soft green
        "#37AEB8",  # Better Job Opportunity - soft teal
        "#9BCB63",  # Personal/Health/Family Reasons - light green
        "#F3B777",  # Working Hours/Leave/Work Environment - light orange
        "#E45F68",  # Bad Language - soft red
    ]
    selection_name = "category_pick"
    selection = alt.selection_point(name=selection_name, fields=["Category"], on="click", clear="dblclick")
    base = alt.Chart(chart_data).encode(
        theta=alt.Theta("Agent count:Q", stack=True),
        color=alt.Color(
            "Category:N",
            scale=alt.Scale(domain=categories, range=colors),
            legend=alt.Legend(title="Primary exit reason", orient="bottom", columns=2),
        ),
        tooltip=[
            alt.Tooltip("Category:N", title="Exit reason"),
            alt.Tooltip("Agent count:Q", title="Agents"),
            alt.Tooltip("Distribution %:Q", title="Distribution", format=".1f"),
        ],
    )
    arcs = (
        base.mark_arc(innerRadius=55, outerRadius=135, stroke="#FFFFFF", strokeWidth=2)
        .add_params(selection)
        .encode(opacity=alt.condition(selection, alt.value(1.0), alt.value(0.45)))
    )
    labels = base.mark_text(radius=102, color="#FFFFFF", fontSize=12, fontWeight=700).encode(
        text=alt.Text("Percentage:N")
    )
    return (arcs + labels).properties(height=390), selection_name


def _persisted_agent_detail(record: dict[str, object]) -> None:
    insight = CallInsight.model_validate(record["insight"])
    primary = insight.primary_reason
    with st.container(border=True):
        with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
            with st.container(gap=None):
                st.subheader(str(record.get("agent") or "Manual verification required"), icon=":material/person:")
                st.caption(
                    f"{record.get('process') or 'Process not available'} · "
                    f"Recording {record.get('call_id') or 'not available'}"
                )
            st.badge("Saved locally", icon=":material/database:", color="blue")
        metric_columns = st.columns(2)
        metric_columns[0].metric(
            "Primary exit reason",
            primary.category if primary else "Inconclusive",
            border=True,
        )
        metric_columns[1].metric(
            "Reason confidence",
            f"{primary.confidence_score}%" if primary else "—",
            border=True,
        )
        st.markdown(f"**Summary**  \n{insight.summary}")

        st.markdown("**Category-wise evidence confidence**")
        confidence_frame = _category_confidence_frame(insight, include_zero=True)
        st.altair_chart(
            _category_confidence_chart(confidence_frame),
            alt="Evidence-confidence percentages across all eight exit-reason categories for the selected agent",
        )

        st.markdown("**Traceable evidence**")
        seen: set[tuple[str, str, str]] = set()
        evidence_rows = []
        for evidence in record.get("evidence", []):
            key = (
                str(evidence.get("evidence_type") or ""),
                str(evidence.get("category") or ""),
                str(evidence.get("quote") or ""),
            )
            if key in seen or not key[2].strip():
                continue
            seen.add(key)
            evidence_rows.append(evidence)
        if not evidence_rows:
            st.info("No traceable transcript excerpt is available for this saved analysis.", icon=":material/info:")
        for evidence in evidence_rows[:12]:
            with st.container(border=True):
                with st.container(horizontal=True, horizontal_alignment="distribute"):
                    st.badge(str(evidence.get("evidence_type") or "Evidence"), color="blue")
                    confidence = evidence.get("confidence_score")
                    st.caption(
                        f"{f'{confidence}% confidence · ' if confidence is not None else ''}"
                        f"{evidence.get('source_reference') or 'Transcript'}"
                    )
                st.markdown(f"> {evidence.get('quote')}")


def _overall_insights_view() -> None:
    with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
        st.subheader("Overall insights", icon=":material/pie_chart:")
        st.button("Refresh analytics", icon=":material/refresh:", type="tertiary", key="refresh_overall_insights")
    try:
        with st.spinner("Loading saved analytics", show_time=False):
            records = load_call_insights()
            result = overall_insights(records)
    except InsightStoreError as exc:
        st.error(str(exc), title="Overall insights unavailable", icon=":material/error:")
        return

    if not records:
        st.info(
            "No saved insights are available yet. Generate an insight for a recording to populate this dashboard.",
            title="No persisted analysis",
            icon=":material/analytics:",
        )
        return

    with st.container(horizontal=True):
        st.metric("Analysed agents", result.analysed_agents, border=True)
        st.metric("Classified agents", result.eligible_agents, border=True)
        st.metric("Inconclusive agents", result.inconclusive_agents, border=True)
        st.metric("Identity review records", result.identity_review_records, border=True)

    if result.eligible_agents == 0:
        st.warning(
            "No reliable primary exit-reason classifications are available. Inconclusive and uncertain identities are excluded.",
            icon=":material/person_alert:",
        )
        return

    chart, selection_name = _overall_pie_chart(result.frame)
    chart_event = st.altair_chart(
        chart,
        key=f"overall_pie_{st.session_state.overall_chart_epoch}",
        on_select="rerun",
        selection_mode=selection_name,
        alt="Distribution of reliably classified agents by primary exit reason",
    )
    selected_from_chart = _selected_category_from_chart(chart_event)
    if selected_from_chart:
        st.session_state.overall_category_filter = selected_from_chart
    selected_category = st.session_state.get("overall_category_filter")
    if selected_category not in result.records_by_category or not result.records_by_category.get(selected_category):
        selected_category = None
        st.session_state.overall_category_filter = None

    st.caption(
        "Actual distribution only: every reliably identified agent is counted once by primary exit reason. "
        f"{result.inconclusive_agents} inconclusive agent(s) and {result.identity_review_records} identity-review "
        "record(s) are excluded. Secondary reasons and business reference weightages are not counted."
    )
    if not selected_category:
        st.info("Select a pie slice to view the agents in that exit-reason category.", icon=":material/touch_app:")
        return

    with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
        st.subheader(selected_category, icon=":material/group:")
        st.button(
            "Show complete dashboard",
            icon=":material/arrow_back:",
            type="tertiary",
            on_click=_reset_overall_drilldown,
        )
    category_records = result.records_by_category[selected_category]
    agents_frame = pd.DataFrame(
        [
            {
                "Agent": record.get("agent") or "Manual verification required",
                "Process": record.get("process") or "Not available",
                "Primary reason": record.get("primary_reason") or selected_category,
                "Confidence %": record.get("primary_confidence"),
                "Recording": record.get("call_id") or "Not available",
                "Updated UTC": record.get("updated_at_utc") or "",
            }
            for record in category_records
        ]
    )
    agent_event = st.dataframe(
        agents_frame,
        hide_index=True,
        on_select="rerun",
        selection_mode="single-row",
        key=(
            "overall_agents_"
            + re.sub(r"[^a-z0-9]+", "_", selected_category.casefold()).strip("_")
            + f"_{st.session_state.overall_chart_epoch}"
        ),
        alt=f"Agents classified under {selected_category}",
    )
    selected_rows = list(getattr(getattr(agent_event, "selection", None), "rows", []) or [])
    if not selected_rows:
        st.caption("Select an agent row to open the saved individual analysis.")
        return
    selected_index = int(selected_rows[0])
    if 0 <= selected_index < len(category_records):
        _persisted_agent_detail(category_records[selected_index])


def _json_view(call_id: str | None) -> None:
    if not call_id:
        _empty_result("Select a recording to inspect its structured analysis payload.")
        return
    payload = {
        "call_id": call_id, "context": safe_call_context(call_id),
        "transcript": st.session_state.transcripts.get(call_id),
        "insight": st.session_state.insights.get(call_id), "human_review": st.session_state.reviews.get(call_id),
        "prompt_profile": st.session_state.custom_analysis_prompt,
    }
    st.subheader("Structured analysis", icon=":material/data_object:")
    st.caption("Raw session payload for the focused call. API keys are never included.")
    st.json(payload, expanded=2)
    st.download_button("Download JSON", json.dumps(payload, indent=2, ensure_ascii=False, default=str).encode("utf-8"), file_name=f"{call_id}_analysis.json", mime="application/json", icon=":material/download:")


def _results_panel(call_id: str | None) -> None:
    with st.container(border=True, key="result_tabs"):
        transcript_tab, insights_tab, overall_tab, json_tab = st.tabs([
            RESULT_TAB_TRANSCRIPT, RESULT_TAB_INSIGHTS, RESULT_TAB_OVERALL, RESULT_TAB_JSON
        ], key="result_tab", on_change="rerun")
        with transcript_tab:
            _transcript_view(call_id)
        with insights_tab:
            _insights_view(call_id)
        with overall_tab:
            _overall_insights_view()
        with json_tab:
            _json_view(call_id)


with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center", key="app_header"):
    with st.container(horizontal=True, vertical_alignment="center"):
        st.title(APP_NAME, icon=":material/graphic_eq:")
        st.caption("Transcription & evidence-grounded insight generation")
    with st.container(horizontal=True, vertical_alignment="center"):
        if has_dataset():
            st.badge("Collection ready", icon=":material/check:", color="blue")
            st.badge(f"{len(st.session_state.insights)} analysed", color="gray")
        else:
            st.badge("New collection", icon=":material/add:", color="blue")
        st.badge(f"v{APP_VERSION}", color="gray")

library_column, control_column, result_column = st.columns([1.0, 1.0, 2.55], gap="small", wrap=True)
with library_column:
    focused_call = _recording_library()
    _processing_log()
    if has_dataset():
        _field_mapping()
    _privacy_controls()
with control_column:
    _middle_controls(focused_call)
with result_column:
    _results_panel(focused_call)

with st.container(key="prompt_launcher"):
    if st.button(
        "Open prompt assistant", icon=":material/chat:", type="primary",
        help="Open the analysis prompt chatbot",
    ):
        _prompt_assistant()
