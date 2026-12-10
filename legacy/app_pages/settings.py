from __future__ import annotations

import streamlit as st

from core.config import openai_api_key
from core.constants import DEFAULT_ANALYSIS_MODEL, DEFAULT_TRANSCRIPTION_MODEL


st.markdown(
    "Configure optional AI providers. Credentials entered here stay in the current Streamlit session and are not "
    "written to source files. For deployment, use Streamlit secrets or the `OPENAI_API_KEY` environment variable."
)

with st.form("provider_settings"):
    st.subheader("OpenAI provider", icon=":material/api:")
    st.text_input(
        "OpenAI API key",
        type="password",
        key="openai_api_key",
        help="The value is masked and retained only in this user session unless configured through deployment secrets.",
    )
    st.text_input(
        "Transcription model",
        key="transcription_model",
        placeholder=DEFAULT_TRANSCRIPTION_MODEL,
        help="The default uses OpenAI GPT-4o Transcribe and returns a plain JSON transcript without speaker labels.",
    )
    st.text_input(
        "Analysis model",
        key="analysis_model",
        placeholder=DEFAULT_ANALYSIS_MODEL,
        help="Choose a model available to your OpenAI project that supports structured outputs.",
    )
    save = st.form_submit_button("Save settings", icon=":material/save:", type="primary")

if save:
    st.session_state.transcription_model = st.session_state.transcription_model.strip() or DEFAULT_TRANSCRIPTION_MODEL
    st.session_state.analysis_model = st.session_state.analysis_model.strip() or DEFAULT_ANALYSIS_MODEL
    st.success("Provider settings saved for this session.", icon=":material/check_circle:")

with st.container(border=True):
    st.subheader("Connection state", icon=":material/security:")
    if openai_api_key():
        st.badge("API key configured", icon=":material/check_circle:", color="green")
    else:
        st.badge("API key not configured", icon=":material/key_off:", color="orange")
    st.table(
        {
            "Transcription": st.session_state.transcription_model,
            "Structured analysis": st.session_state.analysis_model,
            "Local fallback": "Conservative keyword evidence scan",
            "Storage": "Session memory only",
        },
        border="horizontal",
        width="content",
        alt="Configured analysis providers",
    )

with st.container(border=True):
    st.subheader("Evidence and privacy controls", icon=":material/policy:")
    st.markdown(
        "- Recordings are kept in session memory and are not exported.\n"
        "- Public URL retrieval blocks private, loopback, link-local, and reserved network addresses.\n"
        "- AI responses are requested with `store=False`.\n"
        "- Generated reasons without verifiable transcript quotes are downgraded to uncertain.\n"
        "- Missing recordings and unprocessed calls remain explicitly unassessed.\n"
        "- Human review is required before using findings in employment decisions."
    )

local_panel = st.expander("Optional local transcription", icon=":material/computer:")
with local_panel:
    st.markdown(
        "Install `faster-whisper` and FFmpeg to enable offline transcription. Local output has timestamps but no "
        "speaker attribution, so the app will mark speaker identity as unknown."
    )
    st.code("pip install faster-whisper", language="bash")

