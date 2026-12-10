from __future__ import annotations

from datetime import datetime, timezone

import altair as alt
import pandas as pd
import streamlit as st

from core.constants import BEHAVIOUR_CATEGORIES
from core.models import CallInsight
from core.reporting import concerns_dataframe, evidence_dataframe, insights_dataframe
from core.state import has_dataset


if not has_dataset():
    st.info("Upload and analyse a workbook on the Data page first.", icon=":material/upload_file:")
    st.stop()

if not st.session_state.insights:
    st.info(
        "No transcript insights are available. Process a recording or paste a transcript on the Recordings page.",
        icon=":material/transcribe:",
    )
    st.stop()

result = st.session_state.workbook_result
insight_df = insights_dataframe(st.session_state.insights, result.normalized)
evidence_df = evidence_dataframe(st.session_state.insights)
concerns_df = concerns_dataframe(st.session_state.insights)

agents = sorted(value for value in insight_df.get("Agent", pd.Series(dtype=str)).dropna().unique() if value)
intents = sorted(insight_df["Departure intent"].dropna().unique())
categories = sorted(insight_df["Primary category"].dropna().unique())

with st.container(horizontal=True, vertical_alignment="bottom"):
    selected_agents = st.multiselect("Agents", agents, default=agents, key="insight_agents")
    selected_intents = st.multiselect("Intent", intents, default=intents, key="insight_intents")
    selected_categories = st.multiselect("Primary category", categories, default=categories, key="insight_categories")

filtered = insight_df.copy()
if selected_agents:
    filtered = filtered[filtered["Agent"].isin(selected_agents)]
if selected_intents:
    filtered = filtered[filtered["Departure intent"].isin(selected_intents)]
if selected_categories:
    filtered = filtered[filtered["Primary category"].isin(selected_categories)]

with st.container(horizontal=True):
    st.metric("Analysed calls", f"{len(filtered):,}", border=True)
    st.metric("Explicit intent", f"{int((filtered['Departure intent'] == 'explicit').sum()):,}", border=True)
    st.metric("Grounded findings", f"{int((filtered['Evidence status'] == 'grounded').sum()):,}", border=True)
    st.metric("Human reviewed", f"{sum(call_id in st.session_state.reviews for call_id in filtered['Call ID']):,}", border=True)

st.warning(
    "These are decision-support findings, not employment decisions. Low-confidence, speaker-ambiguous, and "
    "unreviewed findings require human validation.",
    title="Human review required",
    icon=":material/warning:",
)

left, right = st.columns(2)
with left:
    with st.container(border=True, height="stretch"):
        st.subheader("Intent classifications", icon=":material/rule:")
        intent_counts = filtered["Departure intent"].value_counts().rename_axis("Intent").reset_index(name="Calls")
        st.bar_chart(intent_counts, x="Intent", y="Calls", alt="Calls by evidence-based departure intent classification")

with right:
    with st.container(border=True, height="stretch"):
        st.subheader("Concern categories", icon=":material/forum:")
        if concerns_df.empty:
            st.caption("No supported concerns are available in the current analyses.")
        else:
            chart = (
                alt.Chart(concerns_df.head(12))
                .mark_bar()
                .encode(
                    x=alt.X("Calls:Q", title="Calls with evidence"),
                    y=alt.Y("Category:N", sort="-x", title=None),
                    tooltip=["Category:N", "Calls:Q"],
                )
            )
            st.altair_chart(chart, alt="Concern categories supported by transcript evidence")

with st.container(border=True):
    st.subheader("Agent-level evidence coverage", icon=":material/group:")
    agent_summary = (
        filtered.groupby("Agent", dropna=False)
        .agg(
            **{
                "Analysed calls": ("Call ID", "count"),
                "Explicit intent": ("Departure intent", lambda values: int((values == "explicit").sum())),
                "Grounded": ("Evidence status", lambda values: int((values == "grounded").sum())),
            }
        )
        .reset_index()
    )
    st.dataframe(agent_summary, hide_index=True, alt="Agent-level count of analysed and grounded calls")
    st.caption("Counts reflect available reviewed evidence only; they are not rankings of agent performance or retention risk.")

st.subheader("Detailed evidence review", icon=":material/fact_check:")
eligible_calls = filtered["Call ID"].astype(str).tolist()
if not eligible_calls:
    st.info("No calls match the current filters.", icon=":material/filter_list_off:")
    st.stop()

selected_call = st.selectbox("Call ID", eligible_calls, key="insight_call", bind="query-params")
insight = CallInsight.model_validate(st.session_state.insights[selected_call])
metadata = filtered[filtered["Call ID"].astype(str) == selected_call].iloc[0]

summary_col, review_col = st.columns([3, 2])
with summary_col:
    with st.container(border=True, height="stretch"):
        with st.container(horizontal=True, horizontal_alignment="distribute", vertical_alignment="center"):
            st.subheader("Evidence-backed finding")
            color = "green" if insight.evidence_status == "grounded" else "orange" if insight.evidence_status == "partial" else "red"
            st.badge(insight.evidence_status.title(), icon=":material/fact_check:", color=color)
        st.markdown(insight.summary)
        st.table(
            {
                "Agent": metadata.get("Agent") or "Unknown",
                "Intent": insight.departure_intent.replace("_", " ").title(),
                "Confidence": insight.intent_confidence.title(),
                "Primary reason": insight.primary_reason.label if insight.primary_reason else "Not established",
                "Sentiment": insight.sentiment.title(),
                "Analysis mode": insight.analysis_mode.replace("_", " ").title(),
            },
            border="horizontal",
            width="content",
            alt="Selected call insight summary",
        )
        if insight.uncertainties:
            st.markdown("**Uncertainties**")
            for uncertainty in insight.uncertainties:
                st.markdown(f"- {uncertainty}")

with review_col:
    with st.container(border=True, height="stretch"):
        st.subheader("Human validation", icon=":material/rate_review:")
        existing = st.session_state.reviews.get(selected_call, {})
        with st.form(f"review_{selected_call}"):
            review_statuses = [
                "Unreviewed",
                "Confirmed explicit intent",
                "Confirmed no explicit intent",
                "Needs clarification",
            ]
            current_status = existing.get("Review status", "Unreviewed")
            review_status = st.selectbox(
                "Review status",
                review_statuses,
                index=review_statuses.index(current_status) if current_status in review_statuses else 0,
            )
            current_category = existing.get("Validated category", "Not established")
            validated_category = st.selectbox(
                "Validated category",
                BEHAVIOUR_CATEGORIES,
                index=BEHAVIOUR_CATEGORIES.index(current_category) if current_category in BEHAVIOUR_CATEGORIES else 0,
            )
            reviewer = st.text_input("Reviewer", value=existing.get("Reviewer", ""))
            notes = st.text_area("Review notes", value=existing.get("Review notes", ""), height=100)
            save_review = st.form_submit_button("Save review", icon=":material/save:", type="primary")
        if save_review:
            st.session_state.reviews[selected_call] = {
                "Review status": review_status,
                "Validated category": validated_category,
                "Reviewer": reviewer.strip(),
                "Review notes": notes.strip(),
                "Reviewed at UTC": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            st.success("Human review saved for this session.", icon=":material/check_circle:")

call_evidence = evidence_df[evidence_df["Call ID"].astype(str) == selected_call]
if call_evidence.empty:
    st.warning("No verifiable transcript quote is attached to this finding.", icon=":material/warning:")
else:
    st.markdown("**Source evidence**")
    for index, row in call_evidence.iterrows():
        with st.container(border=True):
            with st.container(horizontal=True, horizontal_alignment="distribute"):
                st.badge(str(row["Category"]), color="blue")
                st.caption(f"{row['Speaker']} · {row['Source reference'] or 'Transcript'}")
            st.markdown(f"> {row['Quote']}")

transcript_panel = st.expander("Transcript", icon=":material/subject:", on_change="rerun")
if transcript_panel.open:
    with transcript_panel:
        transcript = st.session_state.transcripts.get(selected_call, {})
        st.text(transcript.get("text", "Transcript not available."))

