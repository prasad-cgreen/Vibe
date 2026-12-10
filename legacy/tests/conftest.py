from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest


@pytest.fixture(autouse=True)
def isolated_insight_database(monkeypatch):
    folder = Path.cwd() / ".test_artifacts"
    folder.mkdir(parents=True, exist_ok=True)
    database = folder / f"agent_insights_{uuid4().hex}.sqlite3"
    monkeypatch.setenv("AGENT_INSIGHTS_DB_PATH", str(database))
    yield database
    for suffix in ("", "-wal", "-shm"):
        Path(f"{database}{suffix}").unlink(missing_ok=True)
