from __future__ import annotations

from datetime import datetime
from pathlib import Path

import core.storage as storage


def test_local_storage_uses_date_folders_and_safe_names() -> None:
    expected_folder = storage.FILES_ROOT / "2026-10-21" / "audio"

    assert storage.dated_folder("audio", datetime(2026, 10, 21, 12, 0)) == expected_folder
    assert storage.safe_filename("../../unsafe:call?.mp3") == "unsafe_call.mp3"
    assert expected_folder == Path(storage.PROJECT_ROOT) / "Files" / "2026-10-21" / "audio"
