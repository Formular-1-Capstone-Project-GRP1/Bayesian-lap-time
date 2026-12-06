import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd
from openpyxl.utils.exceptions import InvalidFileException
from pandas.api.types import is_string_dtype, is_timedelta64_dtype
from pyarrow import ArrowException
from xlrd.biffh import XLRDError


CONFIG_DIR = Path(__file__).resolve().parent
SUPPORTED_FORMATS = {
    ".csv": "csv",
    ".tsv": "tsv",
    ".parquet": "parquet",
    ".xlsx": "excel",
    ".xls": "excel",
    ".xlsm": "excel",
    ".json": "json",
    ".jsonl": "jsonl",
    ".ndjson": "jsonl",
}
SCHEMA_BY_DATASET_TYPE = {
    "laps": "lap_times",
    "results": "race_results",
    "session_status": "session_status",
    "track_status": "track_status",
    "race_control": "race_events",
    "weather": "weather",
}
TIME_FIELDS_SECONDS = {
    "lap_time_seconds",
    "elapsed_seconds",
    "pit_in_time_seconds",
    "pit_out_time_seconds",
    "race_time_seconds",
}
MISSING_TEXT_VALUES = {"", "na", "n/a", "null"}
KNOWN_TYRE_COMPOUNDS = {
    "hard",
    "intermediate",
    "medium",
    "soft",
    "unknown",
    "wet",
}


class DatasetLoadError(ValueError):
    """Raised when a discovered data file cannot be loaded."""


@dataclass(frozen=True)
class DatasetFile:
    path: Path
    relative_path: str
    file_format: str
    stage: str


def _read_json(path: Path, lines: bool) -> pd.DataFrame:
    if lines:
        return pd.read_json(path, lines=True)

    content = json.loads(path.read_text(encoding="utf-8-sig"))
    if isinstance(content, list):
        return pd.json_normalize(content)
    if isinstance(content, dict):
        for key in ("data", "records", "results"):
            records = content.get(key)
            if isinstance(records, list):
                return pd.json_normalize(records)
        return pd.json_normalize(content)
    raise ValueError("JSON root must be an object or an array of records")


def load_dataset(path: Path) -> pd.DataFrame:
    """Load a supported tabular format without changing the source file."""
    path = Path(path)
    file_format = SUPPORTED_FORMATS.get(path.suffix.lower())
    if file_format is None:
        raise DatasetLoadError(
            f"Unsupported dataset format '{path.suffix or '<no extension>'}': {path}"
        )
    if not path.is_file():
        raise DatasetLoadError(f"Dataset file does not exist: {path}")

    try:
        if file_format == "csv":
            return pd.read_csv(path, low_memory=False)
        if file_format == "tsv":
            return pd.read_csv(path, sep="\t", low_memory=False)
        if file_format == "parquet":
            return pd.read_parquet(path)
        if file_format == "excel":
            return pd.read_excel(path, sheet_name=0)
        return _read_json(path, lines=file_format == "jsonl")
    except (
        ArrowException,
        ImportError,
        InvalidFileException,
        OSError,
        UnicodeDecodeError,
        ValueError,
        XLRDError,
        pd.errors.ParserError,
    ) as exc:
        raise DatasetLoadError(f"Could not load dataset '{path}': {exc}") from exc


def discover_datasets(
    data_root: Path,
    combined_root: Path | None = None,
) -> list[DatasetFile]:
    """Discover supported files under data areas, independent of file naming."""
    root = Path(data_root).resolve()
    search_roots = (
        root / "raw",
        root / "processed",
        root / "external",
        root / "synthetic",
        root / "metadata",
    )
    discovered: dict[str, DatasetFile] = {}
    for search_root in search_roots:
        if not search_root.exists():
            continue
        for path in search_root.rglob("*"):
            if not path.is_file():
                continue
            file_format = SUPPORTED_FORMATS.get(path.suffix.lower())
            if file_format is None:
                continue
            relative_path = path.relative_to(root).as_posix()
            stage = path.relative_to(root).parts[0]
            discovered[relative_path] = DatasetFile(
                path=path,
                relative_path=relative_path,
                file_format=file_format,
                stage=stage,
            )
    if combined_root is not None:
        combined = Path(combined_root).resolve()
        if combined.is_dir():
            for current_dir, directories, filenames in os.walk(combined):
                directories[:] = sorted(
                    directory
                    for directory in directories
                    if directory.casefold() != ".venv"
                )
                for filename in sorted(filenames):
                    path = Path(current_dir) / filename
                    file_format = SUPPORTED_FORMATS.get(path.suffix.lower())
                    if file_format is None:
                        continue
                    relative_path = Path(
                        "combined",
                        path.relative_to(combined),
                    ).as_posix()
                    discovered[relative_path] = DatasetFile(
                        path=path,
                        relative_path=relative_path,
                        file_format=file_format,
                        stage="combined",
                    )
    return [discovered[key] for key in sorted(discovered)]


def _normalized_columns(frame: pd.DataFrame) -> dict[str, Any]:
    return {
        re.sub(r"[^a-z0-9]", "", str(column).casefold()): column
        for column in frame.columns
    }


def infer_dataset_type(frame: pd.DataFrame) -> str:
    """Identify a table from its column shape, not its filename."""
    columns = set(_normalized_columns(frame))
    if {"laps", "results", "weather", "trackstatus", "racecontrol"} <= columns:
        return "ingestion_log"
    if "airtemp" in columns and "tracktemp" in columns:
        return "weather"
    if {"category", "message"} <= columns and (
        "flag" in columns or "racingnumber" in columns
    ):
        return "race_control"
    if "lapnumber" in columns and (
        "laptime" in columns or "laptimes" in columns
    ):
        return "laps"
    if "driverid" in columns and (
        "position" in columns or "classifiedposition" in columns
    ):
        return "results"
    if {"status", "message"} <= columns and (
        "time" in columns or "times" in columns
    ):
        return "track_status"
    if {"status", "round"} <= columns and (
        "times" in columns or "time" in columns
    ):
        return "session_status"
    return "unknown"


def _configuration(filename: str) -> dict[str, Any]:
    path = CONFIG_DIR / filename
    return json.loads(path.read_text(encoding="utf-8"))


def _find_column(frame: pd.DataFrame, aliases: list[str]) -> Any | None:
    normalized = _normalized_columns(frame)
    for alias in aliases:
        key = re.sub(r"[^a-z0-9]", "", alias.casefold())
        if key in normalized:
            return normalized[key]
    return None


def _seconds(series: pd.Series) -> pd.Series:
    if is_timedelta64_dtype(series.dtype):
        return series.dt.total_seconds()

    numeric = pd.to_numeric(series, errors="coerce")
    missing = _missing_mask(series)
    if bool((numeric[~missing].notna()).all()):
        return numeric

    timedeltas = pd.to_timedelta(series, errors="coerce").dt.total_seconds()
    return timedeltas.where(timedeltas.notna(), numeric)


def _missing_mask(series: pd.Series) -> pd.Series:
    missing = series.isna()
    if is_string_dtype(series.dtype) or series.dtype == object:
        text_mask = series.map(
            lambda value: isinstance(value, str)
            and value.strip().casefold() in MISSING_TEXT_VALUES
        )
        missing = missing | text_mask
    return missing


def canonicalize_frame(frame: pd.DataFrame, dataset_type: str) -> pd.DataFrame:
    """Add canonical aliases while retaining every original source column."""
    result = frame.copy()
    mappings = _configuration("column_mappings.json")
    aliases_by_field = dict(mappings["common"])
    aliases_by_field.update(mappings["entities"].get(dataset_type, {}))
    time_fields = set(mappings["time_fields_seconds"])

    for canonical_name, aliases in aliases_by_field.items():
        if canonical_name in result.columns:
            continue
        source_column = _find_column(result, aliases)
        if source_column is None:
            continue
        source = result[source_column]
        if canonical_name in time_fields:
            result[canonical_name] = _seconds(source)
        elif canonical_name == "event_timestamp":
            result[canonical_name] = pd.to_datetime(
                source, format="mixed", errors="coerce"
            )
        else:
            result[canonical_name] = source
    return result


def clean_dataset_frame(
    frame: pd.DataFrame, dataset_type: str
) -> pd.DataFrame:
    """Normalize sentinel blanks and aliases without imputing or dropping rows."""
    cleaned = frame.copy()
    for column in cleaned.columns:
        series = cleaned[column]
        if is_string_dtype(series.dtype) or series.dtype == object:
            stripped = series.map(
                lambda value: value.strip() if isinstance(value, str) else value
            )
            sentinel_mask = stripped.map(
                lambda value: isinstance(value, str)
                and value.casefold() in MISSING_TEXT_VALUES
            )
            cleaned[column] = stripped.mask(sentinel_mask, pd.NA)
    return canonicalize_frame(cleaned, dataset_type)


def _python_value(value: Any) -> Any:
    if pd.isna(value):
        return None
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    if isinstance(value, pd.Timedelta):
        return value.total_seconds()
    if hasattr(value, "item"):
        return value.item()
    return value


def _unique_values(series: pd.Series | None) -> list[Any]:
    if series is None:
        return []
    values = []
    for value in series.dropna().unique().tolist():
        values.append(_python_value(value))
    return sorted(values, key=lambda value: str(value))


def _schema_issues(
    canonical: pd.DataFrame, dataset_type: str
) -> tuple[str | None, list[str], list[str]]:
    schemas = _configuration("standard_schemas.json")
    schema_name = SCHEMA_BY_DATASET_TYPE.get(dataset_type)
    if schema_name is None:
        return None, [], []
    schema = schemas[schema_name]
    missing_required = [
        name for name in schema["required"] if name not in canonical.columns
    ]
    missing_optional = [
        name for name in schema["optional"] if name not in canonical.columns
    ]
    return schema_name, missing_required, missing_optional


def audit_frame(
    frame: pd.DataFrame, dataset_type: str
) -> dict[str, Any]:
    canonical = canonicalize_frame(frame, dataset_type)
    column_profiles = []
    missing_by_column = {}
    for column in frame.columns:
        missing_count = int(_missing_mask(frame[column]).sum())
        column_profiles.append(
            {
                "name": str(column),
                "dtype": str(frame[column].dtype),
                "missing_values": missing_count,
            }
        )
        if missing_count:
            missing_by_column[str(column)] = missing_count

    issues: list[dict[str, Any]] = []
    duplicate_rows: int | None
    try:
        duplicate_rows = int(frame.duplicated().sum())
    except TypeError as exc:
        duplicate_rows = None
        issues.append(
            {
                "code": "duplicate_check_unavailable",
                "severity": "warning",
                "message": f"Exact duplicate detection failed: {exc}",
            }
        )
    if duplicate_rows:
        issues.append(
            {
                "code": "exact_duplicate_rows",
                "severity": "warning",
                "count": duplicate_rows,
                "message": "Exact duplicate rows are reported but not removed.",
            }
        )
    if missing_by_column:
        issues.append(
            {
                "code": "missing_values",
                "severity": "warning",
                "count": sum(missing_by_column.values()),
                "columns": missing_by_column,
                "message": "Missing values are retained; field-level interpretation is required.",
            }
        )

    schema_name, missing_required, missing_optional = _schema_issues(
        canonical, dataset_type
    )
    if missing_required:
        issues.append(
            {
                "code": "required_schema_fields_missing",
                "severity": "error",
                "fields": missing_required,
                "message": "The dataset does not satisfy its required canonical schema.",
            }
        )
    if missing_optional:
        issues.append(
            {
                "code": "optional_schema_fields_missing",
                "severity": "info",
                "fields": missing_optional,
                "message": "These canonical fields are not supplied by this dataset.",
            }
        )

    invalid_time_values: dict[str, int] = {}
    for field in TIME_FIELDS_SECONDS:
        if field not in canonical.columns:
            continue
        parsed = pd.to_numeric(canonical[field], errors="coerce")
        original_column = _find_column(
            frame,
            _configuration("column_mappings.json")["entities"]
            .get(dataset_type, {})
            .get(field, [field]),
        )
        if original_column is None:
            continue
        invalid_count = int(
            (
                ~_missing_mask(frame[original_column])
                & parsed.isna()
            ).sum()
        )
        if invalid_count:
            invalid_time_values[field] = invalid_count
    if invalid_time_values:
        issues.append(
            {
                "code": "invalid_time_values",
                "severity": "warning",
                "counts_by_field": invalid_time_values,
                "message": "Non-empty time values that could not be parsed are retained.",
            }
        )
    invalid_timestamps = 0
    if "event_timestamp" in canonical.columns:
        source_column = _find_column(
            frame,
            _configuration("column_mappings.json")["entities"]
            .get(dataset_type, {})
            .get("event_timestamp", ["event_timestamp", "Time"]),
        )
        if source_column is not None:
            parsed_timestamps = pd.to_datetime(
                frame[source_column],
                format="mixed",
                errors="coerce",
                utc=True,
            )
            invalid_timestamps = int(
                (
                    ~_missing_mask(frame[source_column])
                    & parsed_timestamps.isna()
                ).sum()
            )
            if invalid_timestamps:
                issues.append(
                    {
                        "code": "invalid_timestamp_values",
                        "severity": "warning",
                        "count": invalid_timestamps,
                        "message": "Non-empty timestamps that could not be parsed are retained.",
                    }
                )

    pit_marker_rows = 0
    invalid_pit_marker_rows = 0
    marker_fields = [
        field
        for field in ("pit_in_time_seconds", "pit_out_time_seconds")
        if field in canonical.columns
    ]
    if marker_fields:
        marker_mask = pd.concat(
            [
                (~_missing_mask(canonical[field])).rename(field)
                for field in marker_fields
            ],
            axis=1,
        ).any(axis=1)
        pit_marker_rows = int(marker_mask.sum())
        if pit_marker_rows and "lap_number" in canonical.columns:
            lap_number = pd.to_numeric(canonical["lap_number"], errors="coerce")
            valid_lap = lap_number.notna() & (lap_number >= 1) & (lap_number % 1 == 0)
            invalid_pit_marker_rows = int((marker_mask & ~valid_lap).sum())
        if invalid_pit_marker_rows:
            issues.append(
                {
                    "code": "invalid_pit_marker_records",
                    "severity": "warning",
                    "count": invalid_pit_marker_rows,
                    "message": "Pit markers with invalid lap numbers are retained for review.",
                }
            )

    season_values = _unique_values(canonical.get("season"))
    round_values = _unique_values(canonical.get("round"))
    circuit_values = _unique_values(canonical.get("circuit_name"))
    event_values = _unique_values(canonical.get("event_name"))
    session_values = _unique_values(canonical.get("session_type"))
    if session_values == ["Race"]:
        issues.append(
            {
                "code": "race_sessions_only",
                "severity": "info",
                "message": "Only Race sessions are present; practice and qualifying are not available.",
            }
        )

    driver_columns = [
        column
        for column in (
            "driver_id",
            "driver_number",
            "driver_code",
            "DriverId",
            "DriverNumber",
            "RacingNumber",
            "Driver",
        )
        if column in canonical.columns
    ]
    driver_identifiers = {
        str(column): int(canonical[column].nunique(dropna=True))
        for column in driver_columns
    }
    missing_driver_identifier_rows = 0
    if dataset_type in {"laps", "results", "race_control"}:
        available_driver_fields = [
            field
            for field in ("driver_id", "driver_number", "driver_code")
            if field in canonical.columns
        ]
        if available_driver_fields:
            missing_driver_identifier_rows = int(
                pd.concat(
                    [
                        _missing_mask(canonical[field]).rename(field)
                        for field in available_driver_fields
                    ],
                    axis=1,
                )
                .all(axis=1)
                .sum()
            )
            if missing_driver_identifier_rows:
                issues.append(
                    {
                        "code": "missing_driver_identifiers",
                        "severity": "warning",
                        "count": missing_driver_identifier_rows,
                        "message": "Rows without any mapped driver identifier are retained.",
                    }
                )

    missing_constructor_identifier_rows = 0
    if "constructor_id" in canonical.columns:
        missing_constructor_identifier_rows = int(
            _missing_mask(canonical["constructor_id"]).sum()
        )
        if missing_constructor_identifier_rows:
            issues.append(
                {
                    "code": "missing_constructor_identifiers",
                    "severity": "warning",
                    "count": missing_constructor_identifier_rows,
                    "message": "Rows without a constructor identifier are retained.",
                }
            )

    inconsistent_session_keys = 0
    session_values = _unique_values(canonical.get("session_type"))
    if {"season", "round", "session_type"} <= set(canonical.columns):
        sessions_per_race = canonical.groupby(
            ["season", "round"], dropna=False
        )["session_type"].nunique(dropna=True)
        inconsistent_session_keys = int((sessions_per_race > 1).sum())
        if inconsistent_session_keys:
            issues.append(
                {
                    "code": "multiple_sessions_per_race_key",
                    "severity": "warning",
                    "count": inconsistent_session_keys,
                    "message": "A season/round key contains multiple session types; verify source session identity.",
                }
            )
    recognized_sessions = {
        "race",
        "qualifying",
        "practice 1",
        "practice 2",
        "practice 3",
        "sprint",
        "sprint qualifying",
        "testing",
    }
    unknown_sessions = sorted(
        str(value)
        for value in session_values
        if str(value).strip().casefold() not in recognized_sessions
    )
    if unknown_sessions:
        issues.append(
            {
                "code": "unrecognized_session_types",
                "severity": "warning",
                "values": unknown_sessions,
                "message": "Session labels outside the recognized set are retained for review.",
            }
        )

    invalid_lap_numbers = 0
    if "lap_number" in canonical.columns:
        lap_number = pd.to_numeric(canonical["lap_number"], errors="coerce")
        invalid_lap_numbers = int(
            (lap_number.isna() | (lap_number < 1) | (lap_number % 1 != 0)).sum()
        )
        if invalid_lap_numbers:
            issues.append(
                {
                    "code": "invalid_lap_numbers",
                    "severity": "warning",
                    "count": invalid_lap_numbers,
                    "message": "Lap numbers must be positive whole numbers; records are retained.",
                }
            )

    suspicious_lap_times = 0
    if "lap_time_seconds" in canonical.columns:
        lap_time = pd.to_numeric(canonical["lap_time_seconds"], errors="coerce")
        suspicious = lap_time.notna() & ((lap_time < 30) | (lap_time > 600))
        suspicious_lap_times = int(suspicious.sum())
        if suspicious_lap_times:
            issues.append(
                {
                    "code": "suspicious_lap_time",
                    "severity": "warning",
                    "count": suspicious_lap_times,
                    "threshold_seconds": {"minimum": 30, "maximum": 600},
                    "message": "Lap times outside broad plausibility bounds are flagged, not removed.",
                }
            )

    unknown_compounds = []
    if "tyre_compound" in canonical.columns:
        compounds = {
            str(value).strip().casefold()
            for value in canonical["tyre_compound"].dropna().unique()
        }
        unknown_compounds = sorted(compounds - KNOWN_TYRE_COMPOUNDS)
        if unknown_compounds:
            issues.append(
                {
                    "code": "unknown_tyre_compounds",
                    "severity": "warning",
                    "values": unknown_compounds,
                    "message": "Unrecognized compound values are retained for review.",
                }
            )

    return {
        "row_count": int(len(frame)),
        "column_count": int(len(frame.columns)),
        "columns": column_profiles,
        "missing_values": {
            "total_cells": int(sum(missing_by_column.values())),
            "by_column": missing_by_column,
        },
        "duplicate_rows": duplicate_rows,
        "driver_identifiers": driver_identifiers,
        "missing_driver_identifier_rows": missing_driver_identifier_rows,
        "missing_constructor_identifier_rows": missing_constructor_identifier_rows,
        "available_seasons": season_values,
        "available_rounds": round_values,
        "available_circuits": circuit_values,
        "available_events": event_values,
        "available_sessions": session_values,
        "inconsistent_session_keys": inconsistent_session_keys,
        "schema_name": schema_name,
        "missing_required_fields": missing_required,
        "missing_optional_fields": missing_optional,
        "suspicious_lap_times": suspicious_lap_times,
        "invalid_lap_numbers": invalid_lap_numbers,
        "unknown_tyre_compounds": unknown_compounds,
        "invalid_time_values": invalid_time_values,
        "invalid_timestamps": invalid_timestamps,
        "pit_marker_rows": pit_marker_rows,
        "invalid_pit_marker_rows": invalid_pit_marker_rows,
        "issues": issues,
    }


def missing_dataset_message(dataset_name: str) -> dict[str, Any]:
    return {
        "available": False,
        "message": f"{dataset_name} data is not available in the integrated datasets.",
        "data": [],
    }
