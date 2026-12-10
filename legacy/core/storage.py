from __future__ import annotations

import re
import os
import hashlib
from datetime import datetime
from pathlib import Path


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

