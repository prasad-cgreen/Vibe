from __future__ import annotations

import hashlib
import shutil
import sqlite3
import sys
from pathlib import Path


def digest(path: Path) -> str:
    value = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def copy_unique(source: Path, destination: Path) -> tuple[str, Path]:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not destination.exists():
        shutil.copy2(source, destination)
        return "copied", destination
    if source.stat().st_size == destination.stat().st_size and digest(source) == digest(destination):
        return "skipped", destination
    for index in range(1, 10_000):
        candidate = destination.with_name(f"{destination.stem}_migrated_{index}{destination.suffix}")
        if not candidate.exists():
            shutil.copy2(source, candidate)
            return "renamed", candidate
        if source.stat().st_size == candidate.stat().st_size and digest(source) == digest(candidate):
            return "skipped", candidate
    raise RuntimeError(f"Could not allocate a unique migration filename for {destination}")


def merge_insight_database(source: Path, destination: Path) -> int:
    if not source.exists():
        return 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not destination.exists():
        shutil.copy2(source, destination)
        with sqlite3.connect(destination) as connection:
            return int(connection.execute("SELECT COUNT(*) FROM call_insights").fetchone()[0])

    source_uri = f"file:{source.as_posix()}?mode=ro"
    with sqlite3.connect(source_uri, uri=True) as source_connection, sqlite3.connect(destination) as target_connection:
        source_info = list(source_connection.execute("PRAGMA table_info(call_insights)"))
        target_info = list(target_connection.execute("PRAGMA table_info(call_insights)"))
        source_columns = [row[1] for row in source_info]
        target_columns = [row[1] for row in target_info]
        missing = [column for column in source_columns if column not in target_columns]
        required_extras = [row[1] for row in target_info if row[1] not in source_columns and row[3] and row[4] is None]
        if missing or required_extras or "recording_key" not in source_columns:
            raise RuntimeError(
                f"Incompatible insight database schemas. Missing target columns: {missing}; "
                f"required target-only columns: {required_extras}."
            )
        placeholders = ", ".join("?" for _ in source_columns)
        columns = ", ".join(source_columns)
        updates = ", ".join(
            f"{column}=excluded.{column}"
            for column in source_columns
            if column not in {"recording_key", "created_at_utc"}
        )
        sql = (
            f"INSERT INTO call_insights ({columns}) VALUES ({placeholders}) "
            f"ON CONFLICT(recording_key) DO UPDATE SET {updates} "
            "WHERE excluded.updated_at_utc > call_insights.updated_at_utc"
        )
        rows = source_connection.execute(f"SELECT {columns} FROM call_insights").fetchall()
        with target_connection:
            target_connection.executemany(sql, rows)
        return len(rows)


def migrate(source_root: Path, object_root: Path, target_root: Path) -> dict[str, int]:
    source_root = source_root.resolve()
    object_root = object_root.resolve()
    target_root = target_root.resolve()
    if not source_root.is_dir():
        raise RuntimeError(f"Source Files folder does not exist: {source_root}")
    if target_root == Path(target_root.anchor) or target_root == source_root:
        raise RuntimeError(f"Unsafe migration target: {target_root}")
    target_root.mkdir(parents=True, exist_ok=True)

    totals = {"copied": 0, "renamed": 0, "skipped": 0, "database_rows": 0}
    database_relative = Path("data") / "agent_insights.sqlite3"
    for source in source_root.rglob("*"):
        if not source.is_file():
            continue
        relative = source.relative_to(source_root)
        if relative == database_relative or source.name.endswith(("-wal", "-shm")):
            continue
        status, _ = copy_unique(source, target_root / relative)
        totals[status] += 1

    if object_root.is_dir():
        for source in object_root.rglob("*"):
            if not source.is_file():
                continue
            status, _ = copy_unique(source, target_root / "data" / "object-store" / source.relative_to(object_root))
            totals[status] += 1

    totals["database_rows"] = merge_insight_database(
        source_root / database_relative,
        target_root / database_relative,
    )
    return totals


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Usage: migrate_local_files.py SOURCE_FILES SOURCE_OBJECT_STORE TARGET_FILES")
    result = migrate(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
    print(result)
