from __future__ import annotations

from datetime import datetime
from pathlib import Path

import core.storage as storage


def test_local_storage_uses_date_folders_and_safe_names() -> None:
    expected_folder = storage.FILES_ROOT / "2026-10-21" / "audio"

    assert storage.dated_folder("audio", datetime(2026, 10, 21, 12, 0)) == expected_folder
    assert storage.safe_filename("../../unsafe:call?.mp3") == "unsafe_call.mp3"
    assert expected_folder == Path(storage.PROJECT_ROOT) / "Files" / "2026-10-21" / "audio"


def test_saved_references_follow_the_files_root(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(storage, "FILES_ROOT", tmp_path)
    saved = tmp_path / "2026-12-02" / "transcripts" / "123_transcript_1.txt"
    saved.parent.mkdir(parents=True)
    saved.write_text("hello", encoding="utf-8")

    assert storage.portable_reference(saved) == "2026-12-02/transcripts/123_transcript_1.txt"
    assert storage.resolve_reference("2026-12-02/transcripts/123_transcript_1.txt") == saved
    # A path saved on a Windows PC still resolves after the data folder moves.
    windows_path = r"C:\Users\someone\Desktop\app\Files\2026-12-02\transcripts\123_transcript_1.txt"
    assert storage.resolve_reference(windows_path) == saved
    assert storage.resolve_reference("/srv/old/Files/2026-12-02/transcripts/123_transcript_1.txt") == saved
    assert storage.resolve_reference("2026-12-02/transcripts/missing.txt") is None
    assert storage.resolve_reference("") is None
