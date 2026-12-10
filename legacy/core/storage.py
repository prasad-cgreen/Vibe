from __future__ import annotations

import re
import os
import hashlib
from datetime import datetime
from pathlib import Path, PurePosixPath, PureWindowsPath


PROJECT_ROOT = Path(__file__).resolve().parents[2]
FILES_ROOT = Path(os.getenv("FILES_ROOT", PROJECT_ROOT / "Files")).expanduser().resolve()
ALLOWED_CATEGORIES = {
    "spreadsheets",
    "audio",
    "transcripts",
    "insights",
    "overall-insights",
    "json",
    "charts",
    "reports",
}


class StorageError(RuntimeError):
    """Raised when a local artefact cannot be stored safely."""


def dated_folder(category: str, now: datetime | None = None) -> Path:
    if category not in ALLOWED_CATEGORIES:
        raise StorageError(f"Unsupported storage category: {category}")
    local_now = now or datetime.now().astimezone()
    return FILES_ROOT / local_now.date().isoformat() / category


def ensure_daily_folders(now: datetime | None = None) -> Path:
    local_now = now or datetime.now().astimezone()
    day_root = FILES_ROOT / local_now.date().isoformat()
    try:
        for category in sorted(ALLOWED_CATEGORIES):
            (day_root / category).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise StorageError(f"Could not create local storage folders: {exc}") from exc
    return day_root


def safe_filename(filename: str, fallback: str = "file") -> str:
    name = Path(str(filename)).name.strip()
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", Path(name).stem).strip(" ._") or fallback
    suffix = re.sub(r"[^A-Za-z0-9.]", "", Path(name).suffix)[:16]
    return f"{stem}{suffix}"


def save_bytes(category: str, filename: str, content: bytes) -> Path:
    if not content:
        raise StorageError("Cannot store an empty file.")
    day_root = ensure_daily_folders()
    folder = day_root / category
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise StorageError(f"Could not create local storage folder: {exc}") from exc

    clean_name = safe_filename(filename)
    base = Path(clean_name).stem
    suffix = Path(clean_name).suffix
    content_hash = hashlib.sha256(content).digest()
    for index in range(10_000):
        candidate = folder / (clean_name if index == 0 else f"{base}_{index}{suffix}")
        try:
            with candidate.open("xb") as handle:
                handle.write(content)
            return candidate
        except FileExistsError:
            try:
                if hashlib.sha256(candidate.read_bytes()).digest() == content_hash:
                    return candidate
            except OSError as exc:
                raise StorageError(f"Could not compare existing file '{clean_name}': {exc}") from exc
            continue
        except OSError as exc:
            raise StorageError(f"Could not store '{clean_name}': {exc}") from exc
    raise StorageError(f"Could not create a unique filename for '{clean_name}'.")


def save_text(category: str, filename: str, content: str) -> Path:
    return save_bytes(category, filename, content.encode("utf-8"))


# Saved records keep file references relative to FILES_ROOT (for example
# "2026-12-02/transcripts/123_transcript.txt") so the data folder can be moved
# to another machine or server by changing FILES_ROOT only.
_DATE_FOLDER = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def portable_reference(path: Path | str) -> str:
    """Path relative to FILES_ROOT (with "/" separators) when it lies inside it."""
    try:
        return Path(path).resolve().relative_to(FILES_ROOT).as_posix()
    except ValueError:
        return str(path)


def resolve_reference(reference: str | None) -> Path | None:
    """Find a saved file from a stored reference.

    Accepts references relative to FILES_ROOT, absolute paths that still exist,
    and absolute paths saved on another machine (e.g. a Windows path such as
    C:\\...\\Files\\2026-12-02\\transcripts\\x.txt on a Linux server), which are
    re-rooted at the dated folder under the current FILES_ROOT.
    """
    text = str(reference or "").strip()
    if not text:
        return None
    direct = Path(text)
    if direct.is_absolute() and direct.is_file():
        return direct
    windows_style = "\\" in text or re.match(r"^[A-Za-z]:", text) is not None
    parts = PureWindowsPath(text).parts if windows_style else PurePosixPath(text).parts
    if not direct.is_absolute() and not re.match(r"^[A-Za-z]:", text):
        candidate = FILES_ROOT.joinpath(*parts)
        if candidate.is_file():
            return candidate
    for index in range(len(parts) - 1, -1, -1):
        if _DATE_FOLDER.match(parts[index]):
            candidate = FILES_ROOT.joinpath(*parts[index:])
            if candidate.is_file():
                return candidate
            break
    return None
