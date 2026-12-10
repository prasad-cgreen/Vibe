from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace

import pytest

from core.transcription import TranscriptionError, transcribe_openai


def _install_fake_openai(monkeypatch: pytest.MonkeyPatch, create) -> None:
    module = ModuleType("openai")

    class FakeOpenAI:
        def __init__(self, **_kwargs) -> None:
            self.audio = SimpleNamespace(transcriptions=SimpleNamespace(create=create))

    module.OpenAI = FakeOpenAI
    monkeypatch.setitem(sys.modules, "openai", module)


def test_gpt_4o_transcribe_uses_json_without_diarization(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    def create(**request):
        captured.update(request)
        return SimpleNamespace(text="hello", language="en", segments=[])

    _install_fake_openai(monkeypatch, create)

    result = transcribe_openai(
        b"audio",
        "call.mp3",
        "test-key",
        "gpt-4o-transcribe",
        "en",
    )

    assert result.text == "hello"
    assert result.model == "gpt-4o-transcribe"
    assert result.speaker_aware is False
    assert captured["response_format"] == "json"
    assert "chunking_strategy" not in captured


def test_openai_401_is_reported_as_a_credential_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def create(**_request):
        raise RuntimeError("401 invalid_api_key")

    _install_fake_openai(monkeypatch, create)

    with pytest.raises(TranscriptionError, match="before transcription.*not a gpt-4o-transcribe model error"):
        transcribe_openai(b"audio", "call.mp3", "test-key", "gpt-4o-transcribe")
