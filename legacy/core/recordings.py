from __future__ import annotations

import ipaddress
import mimetypes
import socket
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests

from core.constants import AUDIO_EXTENSIONS, MAX_AUDIO_BYTES


class RecordingError(ValueError):
    """Raised when a recording is unsafe, invalid, or unavailable."""


@dataclass
class RecordingAsset:
    call_id: str
    filename: str
    content: bytes
    mime_type: str
    source: str
    source_url: str = ""

    def as_session_dict(self) -> dict[str, object]:
        return {
            "call_id": self.call_id,
            "filename": self.filename,
            "content": self.content,
            "mime_type": self.mime_type,
            "source": self.source,
            "source_url": self.source_url,
            "size_bytes": len(self.content),
        }


def _public_host(hostname: str) -> None:
    if not hostname:
        raise RecordingError("The recording URL has no hostname.")
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(hostname, None)}
    except socket.gaierror as exc:
        raise RecordingError("The recording hostname could not be resolved.") from exc
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if any(
            (
                ip.is_private,
                ip.is_loopback,
                ip.is_link_local,
                ip.is_reserved,
                ip.is_multicast,
                ip.is_unspecified,
            )
        ):
            raise RecordingError("Private or local recording URLs are not permitted.")


def validate_recording_url(url: str) -> str:
    parsed = urlparse(str(url).strip())
    if parsed.scheme not in {"http", "https"}:
        raise RecordingError("Only HTTP and HTTPS recording URLs are supported.")
    if parsed.username or parsed.password:
        raise RecordingError("Recording URLs with embedded credentials are not permitted.")
    _public_host(parsed.hostname or "")
    return parsed.geturl()


def _filename_from_response(url: str, content_type: str) -> str:
    name = Path(urlparse(url).path).name or "recording"
    if Path(name).suffix:
        return name
    extension = mimetypes.guess_extension(content_type.split(";", 1)[0].strip()) or ".bin"
    return f"{name}{extension}"


def fetch_recording(call_id: str, url: str, timeout_seconds: int = 20) -> RecordingAsset:
    current_url = validate_recording_url(url)
    headers = {"User-Agent": "Vibe/0.1"}

    with requests.Session() as session:
        response = None
        for _ in range(4):
            response = session.get(
                current_url,
                headers=headers,
                stream=True,
                timeout=(4, timeout_seconds),
                allow_redirects=False,
            )
            if response.is_redirect or response.is_permanent_redirect:
                location = response.headers.get("Location")
                response.close()
                if not location:
                    raise RecordingError("The recording server returned an invalid redirect.")
                current_url = validate_recording_url(urljoin(current_url, location))
                continue
            break

        if response is None:
            raise RecordingError("The recording request did not return a response.")
        try:
            response.raise_for_status()
        except requests.RequestException as exc:
            raise RecordingError(f"Recording download failed with HTTP {response.status_code}.") from exc

        declared_size = response.headers.get("Content-Length")
        if declared_size and declared_size.isdigit() and int(declared_size) > MAX_AUDIO_BYTES:
            raise RecordingError("The recording is larger than the 25 MB processing limit.")

        content_type = response.headers.get("Content-Type", "application/octet-stream")
        filename = _filename_from_response(current_url, content_type)
        if not content_type.lower().startswith("audio/") and Path(filename).suffix.lower() not in AUDIO_EXTENSIONS:
            raise RecordingError("The URL did not return a supported audio file.")

        chunks: list[bytes] = []
        size = 0
        for chunk in response.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            size += len(chunk)
            if size > MAX_AUDIO_BYTES:
                raise RecordingError("The recording exceeded the 25 MB processing limit while downloading.")
            chunks.append(chunk)
        content = b"".join(chunks)

    validate_audio_bytes(content, filename)
    return RecordingAsset(
        call_id=call_id,
        filename=filename,
        content=content,
        mime_type=content_type.split(";", 1)[0],
        source="url",
        source_url=url,
    )


def validate_audio_bytes(content: bytes, filename: str) -> None:
    suffix = Path(filename).suffix.lower()
    if suffix not in AUDIO_EXTENSIONS:
        raise RecordingError(f"Unsupported recording format: {suffix or 'unknown'}.")
    if not content:
        raise RecordingError("The uploaded recording is empty.")
    if len(content) > MAX_AUDIO_BYTES:
        raise RecordingError("The recording exceeds the 25 MB processing limit.")

    signatures = {
        ".wav": content.startswith(b"RIFF") and content[8:12] == b"WAVE",
        ".ogg": content.startswith(b"OggS"),
        ".webm": content.startswith(b"\x1aE\xdf\xa3"),
        ".mp4": b"ftyp" in content[:32],
        ".m4a": b"ftyp" in content[:32],
        ".mp3": content.startswith(b"ID3") or (len(content) > 1 and content[0] == 0xFF),
        ".mpeg": content.startswith(b"ID3") or (len(content) > 1 and content[0] == 0xFF),
        ".mpga": content.startswith(b"ID3") or (len(content) > 1 and content[0] == 0xFF),
    }
    if suffix in signatures and not signatures[suffix]:
        raise RecordingError("The file content does not match its audio extension.")


def recording_from_upload(call_id: str, filename: str, content: bytes, mime_type: str | None) -> RecordingAsset:
    validate_audio_bytes(content, filename)
    return RecordingAsset(
        call_id=call_id,
        filename=Path(filename).name,
        content=content,
        mime_type=mime_type or mimetypes.guess_type(filename)[0] or "application/octet-stream",
        source="manual",
    )

