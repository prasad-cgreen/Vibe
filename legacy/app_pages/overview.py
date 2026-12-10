from __future__ import annotations

import altair as alt
import pandas as pd
import streamlit as st

from core.reporting import concerns_dataframe, insights_dataframe
from core.state import has_dataset


if not has_dataset():
    with st.container(border=True):
        st.subheader("Evidence before interpretation", icon=":material/fact_check:")
        st.markdown(
            "Upload an Excel workbook, connect its call records to recordings, transcribe the conversations, "
            "and review evidence-backed findings. The application never treats a missing recording or a call "
            "outcome as proof that an agent has no concerns."
        )
        st.info("Open the Data page to upload the first workbook.", icon=":material/upload_file:")

    workflow = pd.DataFrame(
        {
            "Stage": ["1. Import", "2. Recordings", "3. Transcribe", "4. Analyse", "5. Review", "6. Export"],
            "Control": [
                "Validate workbook and map fields",
                "Retrieve safe public links or upload manually",
                "Create speaker-aware text where supported",
                "Extract only transcript-supported signals",
                "Confirm evidence and correct labels",
                "Download auditable Excel or CSV results",
            ],
        }
    )
    st.table(workflow, hide_index=True, border="horizontal", alt="Application workflow and controls")
    st.stop()

result = st.session_state.workbook_result
normalized = result.normalized
insight_df = insights_dataframe(st.session_state.insights, normalized)

with st.container(horizontal=True):
    st.metric("Agents in data", f"{result.metrics['agents']:,}", border=True)
    st.metric("Call records", f"{result.metrics['rows']:,}", border=True)
    st.metric("Audio available", f"{len(st.session_state.recordings):,}", border=True)
    st.metric("Transcripts", f"{len(st.session_state.transcripts):,}", border=True)
    explicit_count = int((insight_df.get("Departure intent", pd.Series(dtype=str)) == "explicit").sum())
    st.metric("Explicit intent", f"{explicit_count:,}", border=True)

if len(st.session_state.transcripts) < result.metrics["rows"]:
    st.warning(
        "Coverage is incomplete. Dashboard findings describe only processed evidence and must not be interpreted as "
        "the absence of concerns in unprocessed calls.",
        title="Partial evidence coverage",
        icon=":material/warning:",
    )

left, right = st.columns(2)
with left:
    with st.container(border=True, height="stretch"):
        st.subheader("Call outcomes", icon=":material/call:")
        outcomes = (
            normalized["_status"].replace("", "Unknown").value_counts().rename_axis("Outcome").reset_index(name="Calls")
        )
        st.bar_chart(
            outcomes,
            x="Outcome",
            y="Calls",
            horizontal=True,
            alt="Call outcomes by record count",
        )

with right:
    with st.container(border=True, height="stretch"):
        st.subheader("Evidence coverage", icon=":material/fact_check:")
        coverage = pd.DataFrame(
            {
                "Stage": ["Excel rows", "Recording links", "Audio stored", "Transcripts", "Analysed"],
                "Count": [
                    len(normalized),
                    int(normalized["_has_recording_link"].sum()),
                    len(st.session_state.recordings),
                    len(st.session_state.transcripts),
                    len(st.session_state.insights),
                ],
            }
        )
        st.bar_chart(
            coverage,
            x="Stage",
            y="Count",
            alt="Evidence processing coverage from source rows through analyses",
        )

concerns = concerns_dataframe(st.session_state.insights)
if not concerns.empty:
    chart, table = st.columns([3, 2])
    with chart:
        with st.container(border=True):
            st.subheader("Recurring concerns", icon=":material/forum:")
            concern_chart = (
                alt.Chart(concerns.head(12))
                .mark_bar()
                .encode(
                    x=alt.X("Calls:Q", title="Calls with evidence"),
                    y=alt.Y("Category:N", sort="-x", title=None),
                    tooltip=["Category:N", "Calls:Q"],
                )
            )
            st.altair_chart(concern_chart, alt="Concern categories ranked by calls with transcript evidence")
    with table:
        with st.container(border=True):
            st.subheader("Intent review", icon=":material/rule:")
            intent_counts = (
                insight_df["Departure intent"].value_counts().rename_axis("Intent classification").reset_index(name="Calls")
            )
            st.dataframe(intent_counts, hide_index=True, alt="Departure intent classifications")
else:
    st.info(
        "No transcript analyses are available yet. Operational metrics are shown above without inferring behaviour.",
        icon=":material/info:",
    )

with st.container(border=True):
    st.subheader("Current data readiness", icon=":material/data_check:")
    readiness = pd.DataFrame(
        {
            "Layer": ["Operational analysis", "Audio processing", "Behaviour classification", "Model training"],
            "Status": [
                "Ready" if len(normalized) else "Not ready",
                "In progress" if st.session_state.recordings else "Waiting for audio",
                "In progress" if st.session_state.insights else "Waiting for transcripts",
                "Not ready" if len(st.session_state.reviews) < 50 else "Pilot-ready",
            ],
            "Evidence": [
                f"{len(normalized):,} validated records",
                f"{len(st.session_state.recordings):,} recordings stored in this session",
                f"{len(st.session_state.insights):,} analysed transcripts",
                f"{len(st.session_state.reviews):,} human-reviewed labels",
            ],
        }
    )
    st.dataframe(
        readiness,
        hide_index=True,
        column_config={
            "Status": st.column_config.TextColumn("Status", pinned=True),
        },
        alt="Readiness of each application layer",
    )

