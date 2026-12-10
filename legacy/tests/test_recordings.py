from __future__ import annotations

import socket

import pytest

from core.recordings import RecordingError, validate_audio_bytes, validate_recording_url


def test_private_recording_url_is_blocked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda *_args, **_kwargs: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))],
    )

    with pytest.raises(RecordingError, match="Private or local"):
        validate_recording_url("http://internal.example/recording.mp3")


def test_wav_signature_validation() -> None:
    validate_audio_bytes(b"RIFF\x00\x00\x00\x00WAVEfmt ", "call.wav")


def test_invalid_audio_signature_is_rejected() -> None:
    with pytest.raises(RecordingError, match="does not match"):
        validate_audio_bytes(b"not-a-wave", "call.wav")

