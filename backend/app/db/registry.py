import json
import sqlite3
from pathlib import Path
from typing import Any


SCHEMA = """
CREATE TABLE IF NOT EXISTS dataset_versions (
    dataset_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    relative_path TEXT NOT NULL,
    file_format TEXT NOT NULL,
    dataset_type TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    row_count INTEGER,
    classification TEXT NOT NULL,
    columns_json TEXT NOT NULL,
    quality_json TEXT NOT NULL,
    registered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (dataset_id, version)
);
CREATE TABLE IF NOT EXISTS current_datasets (
    dataset_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    FOREIGN KEY (dataset_id, version)
        REFERENCES dataset_versions(dataset_id, version)
);
"""


def initialize_registry(database_path: Path) -> None:
    database_path = Path(database_path)
    database_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(database_path) as connection:
        connection.executescript(SCHEMA)


def register_dataset(database_path: Path, dataset: dict[str, Any]) -> int:
    """Create a new immutable version only when a dataset's content changes."""
    database_path = Path(database_path)
    initialize_registry(database_path)
    dataset_id = str(dataset["dataset_id"])
    sha256 = str(dataset["sha256"])

    with sqlite3.connect(database_path) as connection:
        connection.execute("PRAGMA foreign_keys = ON")
        current = connection.execute(
            """
            SELECT versions.version, versions.sha256
            FROM current_datasets AS current
            JOIN dataset_versions AS versions
              ON versions.dataset_id = current.dataset_id
             AND versions.version = current.version
            WHERE current.dataset_id = ?
            """,
            (dataset_id,),
        ).fetchone()
        if current and current[1] == sha256:
            return int(current[0])

        version = int(current[0]) + 1 if current else 1
        columns_json = json.dumps(dataset.get("columns", []), ensure_ascii=False)
        quality_json = json.dumps(
            dataset.get("quality", {}),
            ensure_ascii=False,
            default=str,
        )
        connection.execute(
            """
            INSERT INTO dataset_versions (
                dataset_id, version, relative_path, file_format, dataset_type,
                sha256, row_count, classification, columns_json, quality_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dataset_id,
                version,
                str(dataset["relative_path"]),
                str(dataset["file_format"]),
                str(dataset["dataset_type"]),
                sha256,
                dataset.get("row_count"),
                str(dataset["classification"]),
                columns_json,
                quality_json,
            ),
        )
        connection.execute(
            """
            INSERT INTO current_datasets (dataset_id, version)
            VALUES (?, ?)
            ON CONFLICT(dataset_id) DO UPDATE SET version = excluded.version
            """,
            (dataset_id, version),
        )
        return version


def list_current_datasets(database_path: Path) -> list[dict[str, Any]]:
    database_path = Path(database_path)
    initialize_registry(database_path)
    with sqlite3.connect(database_path) as connection:
        connection.row_factory = sqlite3.Row
        rows = connection.execute(
            """
            SELECT versions.dataset_id, versions.version,
                   versions.relative_path, versions.file_format,
                   versions.dataset_type, versions.sha256,
                   versions.row_count, versions.classification,
                   versions.registered_at
            FROM current_datasets AS current
            JOIN dataset_versions AS versions
              ON versions.dataset_id = current.dataset_id
             AND versions.version = current.version
            ORDER BY versions.relative_path
            """
        ).fetchall()
    return [dict(row) for row in rows]


def list_dataset_versions(
    database_path: Path, dataset_id: str
) -> list[dict[str, Any]]:
    database_path = Path(database_path)
    initialize_registry(database_path)
    with sqlite3.connect(database_path) as connection:
        connection.row_factory = sqlite3.Row
        rows = connection.execute(
            """
            SELECT dataset_id, version, relative_path, file_format,
                   dataset_type, sha256, row_count, classification,
                   registered_at
            FROM dataset_versions
            WHERE dataset_id = ?
            ORDER BY version
            """,
            (dataset_id,),
        ).fetchall()
    return [dict(row) for row in rows]
