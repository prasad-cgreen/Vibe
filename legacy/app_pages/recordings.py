from __future__ import annotations

import pandas as pd
import streamlit as st

from core.analysis import InsightError, analyze_with_openai, conservative_keyword_review
from core.config import openai_api_key
from core.constants import LOCAL_TRANSCRIPTION_PROVIDER, OPENAI_TRANSCRIPTION_PROVIDER
from core.recordings import RecordingError, fetch_recording, recording_from_upload
from core.state import has_dataset, safe_call_context
from core.transcription import (
    TranscriptionError,
    manual_transcript,
    transcribe_faster_whisper,
    transcribe_openai,
)


if not has_dataset():
    st.info("Upload and analyse a workbook on the Data page first.", icon=":material/upload_file:")
    st.stop()

result = st.session_state.workbook_result
data = result.normalized
call_ids = data["_call_id"].astype(str).tolist()


def queue_dataframe() -> pd.DataFrame:
    rows = []
    for _, row in data.iterrows():
        call_id = str(row["_call_id"])
        rows.append(
            {
                "Call ID": call_id,
                "Agent": row["_agent"] or "Unknown",
                "Call date": row["_call_date"],
                "Call status": row["_status"] or "Unknown",
                "Recording link": "Available" if row["_has_recording_link"] else "Missing",
                "Audio": "Ready" if call_id in st.session_state.recordings else "Missing",
                "Transcript": "Ready" if call_id in st.session_state.transcripts else "Pending",
                "Analysis": "Ready" if call_id in st.session_state.insights else "Pending",
                "Retrieval issue": st.session_state.recording_errors.get(call_id, ""),
            }
        )
    return pd.DataFrame(rows)


with st.container(horizontal=True):
    st.metric("Recording links", f"{int(data['_has_recording_link'].sum()):,}", border=True)
    st.metric("Audio ready", f"{len(st.session_state.recordings):,}", border=True)
    st.metric("Transcripts ready", f"{len(st.session_state.transcripts):,}", border=True)
    st.metric("Analyses ready", f"{len(st.session_state.insights):,}", border=True)

st.dataframe(
    queue_dataframe(),
    hide_index=True,
    column_config={
        "Call ID": st.column_config.TextColumn("Call ID", pinned=True),
        "Call date": st.column_config.DatetimeColumn("Call date", format="DD MMM YYYY"),
    },
    alt="Recording and transcript processing queue",
)

retrieve_section = st.expander("Retrieve recording links", icon=":material/cloud_download:", on_change="rerun")
if retrieve_section.open:
    with retrieve_section:
        pending_links = [
            str(row["_call_id"])
            for _, row in data[data["_has_recording_link"]].iterrows()
            if str(row["_call_id"]) not in st.session_state.recordings
        ]
        selected_links = st.multiselect(
            "Calls to retrieve",
            pending_links,
            default=pending_links[:20],
            max_selections=50,
            key="recording_link_selection",
        )
        if st.button(
            "Retrieve selected",
            icon=":material/cloud_download:",
            type="primary",
            disabled=not selected_links,
        ):
            with st.status("Retrieving recordings", expanded=True) as status:
                successes = 0
                for call_id in selected_links:
                    row = data[data["_call_id"].astype(str) == call_id].iloc[0]
                    st.write(f"Checking call {call_id}")
                    try:
                        asset = fetch_recording(call_id, str(row["_recording_url"]))
                        st.session_state.recordings[call_id] = asset.as_session_dict()
                        st.session_state.recording_errors.pop(call_id, None)
                        successes += 1
                    except RecordingError as exc:
                        st.session_state.recording_errors[call_id] = str(exc)
                    except Exception as exc:
                        st.session_state.recording_errors[call_id] = f"Unexpected retrieval error: {exc}"
                status.update(
                    label=f"Retrieved {successes:,} of {len(selected_links):,} selected recordings",
                    state="complete" if successes else "error",
                    expanded=not bool(successes),
                )
            st.rerun()

manual_section = st.expander("Upload a missing recording", icon=":material/upload_file:", on_change="rerun")
if manual_section.open:
    with manual_section:
        missing_audio = [call_id for call_id in call_ids if call_id not in st.session_state.recordings]
        with st.container(horizontal=True, vertical_alignment="bottom"):
            manual_call_id = st.selectbox("Call ID", missing_audio or call_ids, key="manual_audio_call")
            manual_audio = st.file_uploader(
                "Audio file",
                type=["mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm", "ogg"],
                max_upload_size=25,
                key="manual_audio_upload",
            )
            save_audio = st.button(
                "Attach recording",
                icon=":material/attach_file:",
                type="primary",
                disabled=manual_audio is None,
            )
        if save_audio and manual_audio is not None:
            try:
                asset = recording_from_upload(
                    manual_call_id,
                    manual_audio.name,
                    manual_audio.getvalue(),
                    manual_audio.type,
                )
                st.session_state.recordings[manual_call_id] = asset.as_session_dict()
                st.session_state.recording_errors.pop(manual_call_id, None)
                st.success("Recording attached for this session.", icon=":material/check_circle:")
                st.rerun()
            except RecordingError as exc:
                st.error(str(exc), title="Recording validation failed", icon=":material/error:")

st.subheader("Transcription queue", icon=":material/speech_to_text:")
ready_audio = sorted(st.session_state.recordings)
if not ready_audio:
    st.info("Retrieve or upload at least one recording to enable transcription.", icon=":material/info:")
else:
    with st.container(horizontal=True, vertical_alignment="bottom"):
        transcription_calls = st.multiselect(
            "Calls",
            ready_audio,
            default=[call_id for call_id in ready_audio if call_id not in st.session_state.transcripts][:10],
            max_selections=25,
            key="transcription_calls",
        )
        provider = st.selectbox(
            "Provider",
            [OPENAI_TRANSCRIPTION_PROVIDER, LOCAL_TRANSCRIPTION_PROVIDER],
            key="transcription_provider",
        )
        language = st.selectbox(
            "Language hint",
            ["Auto-detect", "en", "hi", "mr"],
            key="transcription_language",
        )
        transcribe = st.button(
            "Transcribe selected",
            icon=":material/transcribe:",
            type="primary",
            disabled=not transcription_calls,
        )

    if transcribe:
        key = openai_api_key()
        if provider == OPENAI_TRANSCRIPTION_PROVIDER and not key:
            st.error("Add an OpenAI API key on the Settings page before transcription.", icon=":material/key:")
        else:
            with st.status("Transcribing recordings", expanded=True) as status:
                completed = 0
                for call_id in transcription_calls:
                    asset = st.session_state.recordings[call_id]
                    st.write(f"Transcribing call {call_id}")
                    try:
                        if provider == OPENAI_TRANSCRIPTION_PROVIDER:
                            transcript = transcribe_openai(
                                asset["content"],
                                asset["filename"],
                                key,
                                st.session_state.transcription_model,
                                language,
                            )
                        else:
                            transcript = transcribe_faster_whisper(
                                asset["content"],
                                asset["filename"],
                                language=language,
                            )
                        st.session_state.transcripts[call_id] = transcript.as_session_dict()
                        completed += 1
                    except TranscriptionError as exc:
                        st.write(f"Call {call_id}: {exc}")
                status.update(
                    label=f"Transcribed {completed:,} of {len(transcription_calls):,} recordings",
                    state="complete" if completed else "error",
                    expanded=not bool(completed),
                )
            st.rerun()

st.subheader("Call workspace", icon=":material/manage_search:")
selected_call = st.selectbox("Call ID", call_ids, key="recording_detail_call", bind="query-params")
row_context = safe_call_context(selected_call)
asset = st.session_state.recordings.get(selected_call)
transcript_record = st.session_state.transcripts.get(selected_call)

audio_col, transcript_col = st.columns([2, 3])
with audio_col:
    with st.container(border=True, height="stretch"):
        st.markdown("**Recording**")
        if asset:
            st.audio(
                asset["content"],
                format=asset["mime_type"],
                alt=f"Call recording for {selected_call}",
            )
            st.caption(f"{asset['source'].title()} source · {asset['size_bytes'] / 1024:.1f} KB")
        else:
            st.caption("No audio is attached to this call.")
        st.table(
            {
                "Agent": row_context.get("agent") or "Unknown",
                "Call date": row_context.get("call_date") or "Unknown",
                "Call status": row_context.get("status") or "Unknown",
                "Source": row_context.get("source_reference") or "Unknown",
            },
            border="horizontal",
            width="content",
            alt="Selected call metadata",
        )

with transcript_col:
    with st.container(border=True, height="stretch"):
        st.markdown("**Transcript and evidence review**")
        editor_key = f"transcript_editor_{selected_call}"
        if editor_key not in st.session_state:
            st.session_state[editor_key] = transcript_record["text"] if transcript_record else ""
        transcript_text = st.text_area(
            "Transcript",
            key=editor_key,
            height=260,
            placeholder="Paste a transcript here, or transcribe the attached recording.",
        )
        with st.container(horizontal=True):
            if st.button("Save transcript", icon=":material/save:", key=f"save_{selected_call}"):
                try:
                    st.session_state.transcripts[selected_call] = manual_transcript(transcript_text).as_session_dict()
                    st.success("Transcript saved for this session.", icon=":material/check_circle:")
                except TranscriptionError as exc:
                    st.error(str(exc), icon=":material/error:")
            analysis_mode = st.segmented_control(
                "Analysis mode",
                ["AI structured analysis", "Conservative keyword scan"],
                default="AI structured analysis" if openai_api_key() else "Conservative keyword scan",
                key=f"analysis_mode_{selected_call}",
                label_visibility="collapsed",
            )
            run_analysis = st.button(
                "Analyse transcript",
                type="primary",
                icon=":material/psychology:",
                key=f"analyse_{selected_call}",
                disabled=not transcript_text.strip(),
            )

        if run_analysis:
            try:
                if analysis_mode == "AI structured analysis":
                    insight = analyze_with_openai(
                        transcript_text,
                        row_context,
                        openai_api_key(),
                        st.session_state.analysis_model,
                    )
                else:
                    insight = conservative_keyword_review(
                        transcript_text,
                        row_context.get("source_reference", selected_call),
                    )
                st.session_state.insights[selected_call] = insight.model_dump(mode="json")
                st.success("Analysis saved with evidence references.", icon=":material/check_circle:")
                st.rerun()
            except InsightError as exc:
                st.error(str(exc), title="Analysis failed", icon=":material/error:")

        stored_insight = st.session_state.insights.get(selected_call)
        if stored_insight:
            st.markdown(f"**{stored_insight['summary']}**")
            st.caption(
                f"Intent: {stored_insight['departure_intent']} · "
                f"Evidence: {stored_insight['evidence_status']} · "
                f"Mode: {stored_insight['analysis_mode']}"
            )

