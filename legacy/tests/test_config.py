from __future__ import annotations

from core import config


def test_project_env_edits_replace_a_stale_process_value(monkeypatch) -> None:
    project_values = {"OPENAI_API_KEY": " first-key "}
    monkeypatch.setattr(config, "dotenv_values", lambda _path: dict(project_values))
    monkeypatch.setattr(config, "_session_value", lambda _name: "")
    monkeypatch.setattr(config, "_secret_value", lambda _name: "")
    monkeypatch.setenv("OPENAI_API_KEY", "stale-process-key")

    assert config.openai_api_key() == "first-key"

    project_values["OPENAI_API_KEY"] = "second-key"

    assert config.openai_api_key() == "second-key"


def test_session_key_has_highest_precedence(monkeypatch) -> None:
    monkeypatch.setattr(config, "_session_value", lambda _name: "session-key")
    monkeypatch.setattr(config, "_secret_value", lambda _name: "deployment-secret")

    assert config.gemini_api_key() == "session-key"
