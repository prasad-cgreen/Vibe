from __future__ import annotations

import os
from pathlib import Path

import streamlit as st
from dotenv import dotenv_values


PROJECT_ROOT = Path(__file__).resolve().parents[1]
PROJECT_ENV_FILE = PROJECT_ROOT / ".env"


def _session_value(name: str) -> str:
    return str(st.session_state.get(name.casefold(), "")).strip()


def _secret_value(name: str) -> str:
    try:
        return str(st.secrets.get(name, "")).strip()
    except Exception:
        return ""


def _project_env_value(name: str) -> str:
    """Read the project .env on demand so edits are not shadowed by stale values."""
    try:
        return str(dotenv_values(PROJECT_ENV_FILE).get(name, "") or "").strip()
    except (OSError, ValueError):
        return ""


def _provider_api_key(name: str) -> str:
    # Session values are an explicit per-user override. Deployment secrets come
    # next, followed by the local project file and finally the process environment.
    return (
        _session_value(name)
        or _secret_value(name)
        or _project_env_value(name)
        or os.getenv(name, "").strip()
    )


def _provider_api_key_source(name: str) -> str:
    if _session_value(name):
        return "Provider settings"
    if _secret_value(name):
        return "Streamlit secrets"
    if _project_env_value(name):
        return "project .env"
    if os.getenv(name, "").strip():
        return "process environment"
    return "missing"


def openai_api_key() -> str:
    return _provider_api_key("OPENAI_API_KEY")


def openai_api_key_source() -> str:
    return _provider_api_key_source("OPENAI_API_KEY")


def gemini_api_key() -> str:
    return _provider_api_key("GEMINI_API_KEY")


def gemini_api_key_source() -> str:
    return _provider_api_key_source("GEMINI_API_KEY")

