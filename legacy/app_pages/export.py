from __future__ import annotations

import re

import pandas as pd
import streamlit as st

from core.excel import privacy_safe_preview
from core.reporting import build_excel_report, evidence_dataframe, insights_dataframe
from core.state import has_dataset


if not has_dataset():
    st.info("Upload and analyse a workbook on the Data page first.", icon=":material/upload_file:")
    st.stop()

result = st.session_state.workbook_result
insight_df = insights_dataframe(st.session_state.insights, result.normalized)
evidence_df = evidence_dataframe(st.session_state.insights)

with st.container(horizontal=True):
    st.metric("Source rows", f"{len(result.raw):,}", border=True)
    st.metric("Analysed calls", f"{len(insight_df):,}", border=True)
    st.metric("Evidence quotes", f"{len(evidence_df):,}", border=True)
    st.metric("Human reviews", f"{len(st.session_state.reviews):,}", border=True)

st.markdown(
    "Exports include the analysis mode, model and prompt version, uncertainties, source references, and human "
    "review status so that findings remain auditable. Audio files are never included in these downloads."
)

with st.container(border=True):
    st.subheader("Report contents", icon=":material/tune:")
    include_source = st.toggle("Include source rows", value=True, key="export_include_source")
    include_identifiers = st.toggle(
        "Include unmasked identifiers and recording URLs",
        value=False,
        key="export_include_raw",
        help="Leave this off for a privacy-safe report.",
        disabled=not include_source,
    )
    if include_identifiers:
        st.warning(
            "The report will contain personal identifiers and recording URLs. Confirm the destination is access-controlled.",
            icon=":material/lock_open:",
        )

source_export: pd.DataFrame | None = None
if include_source:
    source_export = result.raw if include_identifiers else privacy_safe_preview(result.raw)

safe_name = re.sub(r"[^A-Za-z0-9_-]+", "_", result.name.rsplit(".", 1)[0]).strip("_") or "analysis"
excel_bytes = build_excel_report(
    st.session_state.insights,
    result.normalized,
    st.session_state.reviews,
    source_data=source_export,
)
csv_bytes = insight_df.to_csv(index=False).encode("utf-8-sig")
evidence_csv = evidence_df.to_csv(index=False).encode("utf-8-sig")

download_columns = st.columns(3)
download_columns[0].download_button(
    "Download Excel report",
    data=excel_bytes,
    file_name=f"{safe_name}_behavior_analysis.xlsx",
    mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    icon=":material/download:",
    type="primary",
    width="stretch",
)
download_columns[1].download_button(
    "Download call insights CSV",
    data=csv_bytes,
    file_name=f"{safe_name}_call_insights.csv",
    mime="text/csv",
    icon=":material/download:",
    width="stretch",
)
download_columns[2].download_button(
    "Download evidence CSV",
    data=evidence_csv,
    file_name=f"{safe_name}_evidence.csv",
    mime="text/csv",
    icon=":material/download:",
    width="stretch",
)

with st.container(border=True):
    st.subheader("Export preview", icon=":material/table_view:")
    if insight_df.empty:
        st.info(
            "The report currently contains workbook metadata but no transcript analyses. Process recordings before using it as a behaviour report.",
            icon=":material/info:",
        )
    else:
        preview_columns = [
            "Call ID",
            "Agent",
            "Departure intent",
            "Primary category",
            "Sentiment",
            "Evidence status",
            "Analysis mode",
        ]
        st.dataframe(
            insight_df[[column for column in preview_columns if column in insight_df]],
            hide_index=True,
            alt="Preview of exported call insights",
        )

