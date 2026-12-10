from __future__ import annotations

import tempfile
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any


class TranscriptionError(RuntimeError):
    """Raised when a transcription provider cannot complete a request."""


@dataclass
class TranscriptResult:
    text: str
    provider: str
    model: str
    language: str
    speaker_aware: bool
    segments: list[dict[str, Any]]

    def as_session_dict(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "provider": self.provider,
            "model": self.model,
            "language": self.language,
            "speaker_aware": self.speaker_aware,
            "segments": self.segments,
        }


def _audio_file(content: bytes, filename: str) -> BytesIO:
    handle = BytesIO(content)
    handle.name = Path(filename).name
    return handle


def _value(item: object, key: str, default: object = None) -> object:
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def transcribe_openai(
    content: bytes,
    filename: str,
    api_key: str,
    model: str,
    language: str | None = None,
) -> TranscriptResult:
    if not api_key.strip():
        raise TranscriptionError("An OpenAI API key is required for this transcription provider.")
    try:
        from openai import OpenAI
    except ImportError as exc:
        raise TranscriptionError("The OpenAI Python package is not installed.") from exc

    client = OpenAI(api_key=api_key.strip(), timeout=30 * 60)
    request: dict[str, Any] = {
        "model": model,
        "file": _audio_file(content, filename),
    }
    if language and language != "Auto-detect":
        request["language"] = language

    speaker_aware = "diarize" in model.lower()
    if speaker_aware:
        request.update(response_format="diarized_json", chunking_strategy="auto")
    else:
        request.update(response_format="json")

    try:
        response = client.audio.transcriptions.create(**request)
    except Exception as exc:
        message = str(exc)
        if "401" in message or "invalid_api_key" in message.lower() or "incorrect api key" in message.lower():
            raise TranscriptionError(
                "OpenAI rejected the credential before transcription (401 invalid_api_key). This is not a "
                "gpt-4o-transcribe model error. Replace the key in the source shown by the app, and confirm that "
                "another project is not using a different cached, environment, or session key."
            ) from exc
        raise TranscriptionError(f"OpenAI transcription failed: {message}") from exc

    segments: list[dict[str, Any]] = []
    response_segments = _value(response, "segments", []) or []
    for index, segment in enumerate(response_segments, start=1):
        segments.append(
            {
                "segment_id": f"seg_{index:04d}",
                "speaker": str(_value(segment, "speaker", "unknown")),
                "start": float(_value(segment, "start", 0.0) or 0.0),
                "end": float(_value(segment, "end", 0.0) or 0.0),
                "text": str(_value(segment, "text", "")).strip(),
            }
        )

    if segments:
        text = "\n".join(
            f"[{segment['segment_id']} | {segment['speaker']} | "
            f"{segment['start']:.1f}-{segment['end']:.1f}s] {segment['text']}"
            for segment in segments
            if segment["text"]
        )
    else:
        text = str(_value(response, "text", "")).strip()

    if not text:
        raise TranscriptionError("The provider returned an empty transcript.")
    detected_language = str(_value(response, "language", language or "unknown"))
    return TranscriptResult(
        text=text,
        provider="openai",
        model=model,
        language=detected_language,
        speaker_aware=speaker_aware and bool(segments),
        segments=segments,
    )


def transcribe_faster_whisper(
    content: bytes,
    filename: str,
    model_size: str = "small",
    language: str | None = None,
) -> TranscriptResult:
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise TranscriptionError(
            "Local transcription is optional. Install `faster-whisper` and FFmpeg to enable it."
        ) from exc

    suffix = Path(filename).suffix or ".audio"
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as temporary:
            temporary.write(content)
            temp_path = Path(temporary.name)
        model = WhisperModel(model_size, device="cpu", compute_type="int8")
        segment_stream, info = model.transcribe(
            str(temp_path),
            language=None if language in (None, "Auto-detect") else language,
            vad_filter=True,
        )
        segments = [
            {
                "segment_id": f"seg_{index:04d}",
                "speaker": "unknown",
                "start": float(segment.start),
                "end": float(segment.end),
                "text": segment.text.strip(),
            }
            for index, segment in enumerate(segment_stream, start=1)
        ]
    except Exception as exc:
        raise TranscriptionError(f"Local transcription failed: {exc}") from exc
    finally:
        if temp_path and temp_path.exists():
            temp_path.unlink(missing_ok=True)

    text = "\n".join(
        f"[{segment['segment_id']} | unknown | {segment['start']:.1f}-{segment['end']:.1f}s] {segment['text']}"
        for segment in segments
        if segment["text"]
    )
    if not text:
        raise TranscriptionError("The local model returned an empty transcript.")
    return TranscriptResult(
        text=text,
        provider="faster-whisper",
        model=model_size,
        language=str(getattr(info, "language", language or "unknown")),
        speaker_aware=False,
        segments=segments,
    )


def manual_transcript(text: str) -> TranscriptResult:
    cleaned = text.strip()
    if not cleaned:
        raise TranscriptionError("Enter transcript text before saving it.")
    return TranscriptResult(
        text=cleaned,
        provider="manual",
        model="human-provided",
        language="unknown",
        speaker_aware=False,
        segments=[],
    )

