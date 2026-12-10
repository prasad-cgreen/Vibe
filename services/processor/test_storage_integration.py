from __future__ import annotations

from fastapi.testclient import TestClient

from services.processor import main
from services.processor.object_store import ObjectStore
import core.storage as storage
from core.transcription import TranscriptResult


def test_processing_artifacts_are_saved_in_datewise_files_folders(tmp_path, monkeypatch) -> None:
    files_root = tmp_path / "Files"
    monkeypatch.setattr(storage, "FILES_ROOT", files_root)
    monkeypatch.setenv("AGENT_INSIGHTS_DB_PATH", str(files_root / "data" / "agent_insights.sqlite3"))
    monkeypatch.setattr(main, "OBJECT_STORE", ObjectStore(tmp_path / "objects"))
    monkeypatch.setattr(
        main,
        "transcribe_gemini",
        lambda *_args, **_kwargs: TranscriptResult(
            text="I am resigning because the salary is too low.",
            provider="gemini",
            model="test-model",
            language="en",
            speaker_aware=False,
            segments=[],
        ),
    )
    client = TestClient(main.app)

    workbook = client.post("/v1/workbooks/sample")
    assert workbook.status_code == 200

    wav = b"RIFF" + (b"\x00" * 4) + b"WAVE" + (b"\x00" * 32)
    upload = client.post(
        "/v1/recordings/upload",
        data={"call_id": "storage-test"},
        files={"audio": ("storage-test.wav", wav, "audio/wav")},
    )
    assert upload.status_code == 200

    transcription = client.post(
        "/v1/transcriptions",
        json={
            "asset_id": upload.json()["asset_id"],
            "call_id": "storage-test",
            "provider": "gemini",
            "model": "test-model",
            "language": "en",
        },
    )
    assert transcription.status_code == 200

    insight = client.post(
        "/v1/insights",
        json={
            "transcript": transcription.json()["text"],
            "context": {
                "callId": "storage-test",
                "originalCallId": "storage-test",
                "agent": "Storage Agent",
                "agentId": "ST1",
                "process": "Collections",
                "identityStatus": "matched",
                "sourceReference": "Calls!storage-test",
                "status": "Answered",
            },
            "provider": "keyword",
            "model": "deterministic-keyword-review",
            "dataset_name": "Storage Test.xlsx",
            "sheet_name": "Calls",
            "recording_reference": upload.json()["asset_id"],
        },
    )
    assert insight.status_code == 200

    date_folders = [path for path in files_root.iterdir() if path.is_dir() and path.name != "data"]
    assert len(date_folders) == 1
    day = date_folders[0]
    assert {path.name for path in day.iterdir() if path.is_dir()} == {
        "audio", "charts", "insights", "json", "overall-insights",
        "reports", "spreadsheets", "transcripts",
    }
    assert any((day / "audio").iterdir())
    assert any((day / "insights").glob("*_insight.json"))
    assert any((day / "json").glob("*_result.json"))
    assert any((day / "json").glob("*_overall_insights.json"))
    assert any((day / "overall-insights").glob("*_overall_insights.json"))
    assert any((day / "charts").glob("*_overall_insights.png"))
    assert any((day / "reports").glob("*_overall_insights.xlsx"))
    assert any((day / "reports").glob("*_overall_insights.pdf"))
    assert any((day / "spreadsheets").iterdir())
    assert any((day / "transcripts").glob("*_transcript.txt"))
    assert any((day / "transcripts").glob("*_transcript.json"))

    counts_before = {
        folder.name: len(list(folder.iterdir()))
        for folder in day.iterdir()
        if folder.is_dir()
    }
    repeated = client.post("/v1/insights", json={
        "transcript": transcription.json()["text"],
        "context": {
            "callId": "storage-test",
            "originalCallId": "storage-test",
            "agent": "Storage Agent",
            "agentId": "ST1",
            "process": "Collections",
            "identityStatus": "matched",
            "sourceReference": "Calls!storage-test",
            "status": "Answered",
        },
        "provider": "keyword",
        "model": "deterministic-keyword-review",
        "dataset_name": "Storage Test.xlsx",
        "sheet_name": "Calls",
        "recording_reference": upload.json()["asset_id"],
    })
    assert repeated.status_code == 200
    counts_after = {
        folder.name: len(list(folder.iterdir()))
        for folder in day.iterdir()
        if folder.is_dir()
    }
    assert counts_after == counts_before
