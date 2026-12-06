import argparse
import hashlib
import json
import os
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd

from backend.app.core.paths import (
    DATA_ROOT,
    DATASET_REGISTRY_PATH,
    QUALITY_REPORT_PATH,
    REGISTRY_DB_PATH,
)
from backend.app.data_ingestion.ingestion import (
    DatasetFile,
    DatasetLoadError,
    audit_frame,
    canonicalize_frame,
    clean_dataset_frame,
    discover_datasets,
    infer_dataset_type,
    load_dataset,
)
from backend.app.db.registry import register_dataset


CLASSIFICATIONS = {
    "cleaned_ready": "Cleaned and ready for integration",
    "partially_cleaned": "Partially cleaned",
    "raw_or_uncleaned": "Raw or uncleaned",
    "incomplete_unsuitable": "Incomplete or unsuitable for immediate use",
    "duplicate_or_overlapping": "Duplicate or overlapping dataset",
}
DATASET_GUIDANCE = {
    "laps": (
        "Lap timing, driver, tyre, and pit-in/out markers.",
        "Lap replay, tyre analysis, and strategy.",
        "Resolve suspicious lap times and missing timing/tyre fields; validate driver identity.",
    ),
    "results": (
        "Race classification, driver/team details, and starting grid.",
        "Race results, driver/constructor lookups, and grid positions.",
        "Verify missing qualifying/race times and stable IDs; only Race sessions are present.",
    ),
    "race_control": (
        "Timestamped race-control messages, flags, and driver references.",
        "Race events and future neutralization analysis.",
        "Review duplicate messages and sparse optional fields; validate timestamps.",
    ),
    "session_status": (
        "Timestamped race-session state changes.",
        "Session timeline and race-duration context.",
        "Confirm source provenance and whether non-race sessions are required.",
    ),
    "track_status": (
        "Timestamped track-status codes and messages.",
        "Track-condition timelines and future SC/VSC reconstruction.",
        "Document status-code meanings and review exact duplicate rows.",
    ),
    "weather": (
        "Session weather and track measurements.",
        "Weather joins for lap-time and strategy analysis.",
        "Validate units, measurement ranges, and source provenance.",
    ),
    "ingestion_log": (
        "Per-round row-count metadata from a previous data collection process.",
        "Coverage checks and traceability only; not race facts.",
        "Document generation source and reconcile counts with data files.",
    ),
    "unknown": (
        "A supported-format file whose table shape is not recognized.",
        "None until its schema and meaning are reviewed.",
        "Provide a schema or mapping before integration.",
    ),
}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _base_classification(
    stage: str, quality: dict[str, Any], dataset_type: str
) -> str:
    if dataset_type in {"unknown", "ingestion_log"}:
        return "incomplete_unsuitable"
    if quality.get("row_count", 0) == 0:
        return "incomplete_unsuitable"
    if quality.get("missing_required_fields"):
        return "incomplete_unsuitable"
    if stage != "processed":
        return "raw_or_uncleaned"
    has_warnings = any(
        issue.get("severity") in {"warning", "error"}
        for issue in quality.get("issues", [])
    )
    if (
        quality.get("duplicate_rows")
        or quality["missing_values"]["total_cells"]
        or has_warnings
    ):
        return "partially_cleaned"
    return "cleaned_ready"


def _inspect_file(dataset: DatasetFile) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "dataset_id": dataset.relative_path,
        "relative_path": dataset.relative_path,
        "file_format": dataset.file_format,
        "stage": dataset.stage,
        "dataset_type": "unknown",
        "sha256": _sha256(dataset.path),
        "row_count": None,
        "column_count": None,
        "columns": [],
        "quality": {},
        "classification": "incomplete_unsuitable",
        "overlap_candidates": [],
    }
    try:
        frame = load_dataset(dataset.path)
    except DatasetLoadError as exc:
        entry["quality"] = {
            "issues": [
                {
                    "code": "dataset_load_failed",
                    "severity": "error",
                    "message": str(exc),
                }
            ]
        }
        return entry

    dataset_type = infer_dataset_type(frame)
    quality = audit_frame(frame, dataset_type)
    entry.update(
        {
            "dataset_type": dataset_type,
            "row_count": quality["row_count"],
            "column_count": quality["column_count"],
            "columns": quality["columns"],
            "quality": quality,
            "classification": _base_classification(
                dataset.stage, quality, dataset_type
            ),
        }
    )
    return entry


def _find_overlaps(entries: list[dict[str, Any]]) -> None:
    groups: dict[tuple[str, tuple[Any, ...]], list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        seasons = entry.get("quality", {}).get("available_seasons", [])
        if entry["stage"] == "raw" and seasons:
            groups[(entry["dataset_type"], tuple(seasons))].append(entry)

    for group in groups.values():
        for left_index, left in enumerate(group):
            for right in group[left_index + 1 :]:
                if (
                    left["file_format"] == right["file_format"]
                    or left["row_count"] != right["row_count"]
                    or left["row_count"] is None
                ):
                    continue
                left["overlap_candidates"].append(right["relative_path"])
                right["overlap_candidates"].append(left["relative_path"])
        for entry in group:
            if entry["overlap_candidates"]:
                entry["classification"] = "duplicate_or_overlapping"
                entry["quality"]["issues"].append(
                    {
                        "code": "overlapping_format_export",
                        "severity": "warning",
                        "files": sorted(entry["overlap_candidates"]),
                        "message": (
                            "A same-type, same-season file in another format has the same "
                            "row count. This indicates overlap, not proven value equality."
                        ),
                    }
                )


def _processed_copy_paths(data_root: Path) -> dict[str, Path]:
    return {
        dataset_type: data_root / "processed" / "integrated" / f"{dataset_type}.csv"
        for dataset_type in (
            "laps",
            "results",
            "race_control",
            "session_status",
            "track_status",
            "weather",
        )
    }


def build_processed_copies(data_root: Path) -> list[Path]:
    """Create standardized CSV copies without removing or imputing records."""
    data_root = Path(data_root).resolve()
    grouped: dict[str, list[pd.DataFrame]] = defaultdict(list)
    for dataset in discover_datasets(data_root):
        if dataset.stage != "raw" or dataset.file_format != "csv":
            continue
        frame = load_dataset(dataset.path)
        dataset_type = infer_dataset_type(frame)
        if dataset_type not in _processed_copy_paths(data_root):
            continue
        cleaned = clean_dataset_frame(frame, dataset_type)
        cleaned["source_file"] = dataset.relative_path
        grouped[dataset_type].append(cleaned)

    outputs = []
    for dataset_type, frames in sorted(grouped.items()):
        combined = pd.concat(frames, ignore_index=True, sort=False)
        output_path = _processed_copy_paths(data_root)[dataset_type]
        output_path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path = output_path.with_name(output_path.name + ".tmp")
        combined.to_csv(temporary_path, index=False)
        os.replace(temporary_path, output_path)
        outputs.append(output_path)
    return outputs


def _mark_overlaps_and_classify(entries: list[dict[str, Any]]) -> None:
    _find_overlaps(entries)
    for entry in entries:
        if entry["classification"] == "duplicate_or_overlapping":
            continue
        entry["classification"] = _base_classification(
            entry["stage"], entry["quality"], entry["dataset_type"]
        )


def _mark_exact_combined_duplicates(entries: list[dict[str, Any]]) -> None:
    by_content: dict[tuple[str, str, int], list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        if entry["row_count"] is not None:
            key = (entry["sha256"], entry["dataset_type"], entry["row_count"])
            by_content[key].append(entry)

    for entry in entries:
        if entry["stage"] != "combined" or entry["row_count"] is None:
            continue
        key = (entry["sha256"], entry["dataset_type"], entry["row_count"])
        matches = [
            candidate
            for candidate in by_content[key]
            if candidate["relative_path"] != entry["relative_path"]
        ]
        if not matches:
            continue
        paths = sorted(candidate["relative_path"] for candidate in matches)
        entry["classification"] = "duplicate_or_overlapping"
        entry["overlap_candidates"] = paths
        entry["quality"].setdefault("issues", []).append(
            {
                "code": "exact_content_duplicate",
                "severity": "info",
                "files": paths,
                "sha256": entry["sha256"],
                "message": (
                    "This combined source is byte-for-byte identical to an "
                    "already discovered dataset; it is registered for provenance "
                    "but is not copied into integrated data."
                ),
            }
        )


def _race_keys(frame: pd.DataFrame) -> set[tuple[int, int]]:
    season_column = "season" if "season" in frame else "year"
    if season_column not in frame or "round" not in frame:
        return set()
    seasons = pd.to_numeric(frame[season_column], errors="coerce")
    rounds = pd.to_numeric(frame["round"], errors="coerce")
    valid = seasons.notna() & rounds.notna()
    return {
        (int(season), int(round_number))
        for season, round_number in zip(seasons[valid], rounds[valid])
    }


def _identity_keys(
    frame: pd.DataFrame, fields: tuple[str, ...]
) -> set[tuple[str, ...]]:
    if any(field not in frame for field in fields):
        return set()
    selected = frame.loc[:, list(fields)].dropna().drop_duplicates()
    return {
        tuple(str(value).strip().casefold() for value in row)
        for row in selected.itertuples(index=False, name=None)
    }


def _relationship_checks(
    data_root: Path,
    combined_root: Path | None,
    entries: list[dict[str, Any]],
) -> dict[str, Any]:
    frames: dict[str, pd.DataFrame] = {}
    for dataset_type, path in _processed_copy_paths(data_root).items():
        if path.is_file():
            frames[dataset_type] = canonicalize_frame(
                load_dataset(path), dataset_type
            )

    checks: dict[str, Any] = {}
    reference = frames.get("session_status")
    if reference is not None:
        reference_keys = _race_keys(reference)
        coverage = {}
        metadata_consistency = {}
        for dataset_type, frame in sorted(frames.items()):
            keys = _race_keys(frame)
            coverage[dataset_type] = {
                "race_keys": len(keys),
                "missing_reference_keys": len(reference_keys - keys),
                "extra_race_keys": len(keys - reference_keys),
            }
            if frame is reference:
                continue
            metadata_consistency[dataset_type] = {}
            for field in ("event_name", "circuit_name"):
                if field not in frame or field not in reference:
                    continue
                reference_values = (
                    reference[["season", "round", field]]
                    .dropna()
                    .groupby(["season", "round"])[field]
                    .agg(lambda values: {str(value).strip().casefold() for value in values})
                    .to_dict()
                )
                dataset_values = (
                    frame[["season", "round", field]]
                    .dropna()
                    .groupby(["season", "round"])[field]
                    .agg(lambda values: {str(value).strip().casefold() for value in values})
                    .to_dict()
                )
                comparable_keys = reference_values.keys() & dataset_values.keys()
                metadata_consistency[dataset_type][field] = {
                    "mismatched_race_keys": sum(
                        reference_values[key] != dataset_values[key]
                        for key in comparable_keys
                    ),
                    "unmatched_race_keys": len(
                        reference_values.keys() ^ dataset_values.keys()
                    ),
                }
        checks["race_key_coverage"] = {
            "reference_dataset": "session_status",
            "reference_race_keys": len(reference_keys),
            "datasets": coverage,
        }
        checks["race_metadata_consistency"] = metadata_consistency

    laps = frames.get("laps")
    results = frames.get("results")
    if laps is not None and results is not None:
        driver_fields = ("season", "round", "driver_code")
        lap_drivers = _identity_keys(laps, driver_fields)
        result_drivers = _identity_keys(results, driver_fields)
        checks["lap_driver_race_links"] = {
            "lap_driver_race_keys": len(lap_drivers),
            "unmatched_in_results": len(lap_drivers - result_drivers),
        }
        number_fields = ("season", "round", "driver_number")
        lap_numbers = _identity_keys(laps, number_fields)
        result_numbers = _identity_keys(results, number_fields)
        checks["lap_driver_number_links"] = {
            "lap_driver_race_keys": len(lap_numbers),
            "unmatched_in_results": len(lap_numbers - result_numbers),
        }
        if {"season", "round", "driver_code", "team_name"} <= set(laps.columns) and {
            "season",
            "round",
            "driver_code",
            "constructor_name",
        } <= set(results.columns):
            lap_teams = laps[
                ["season", "round", "driver_code", "team_name"]
            ].dropna().drop_duplicates()
            result_teams = results[
                ["season", "round", "driver_code", "constructor_name"]
            ].dropna().drop_duplicates()
            team_matches = lap_teams.merge(
                result_teams,
                on=["season", "round", "driver_code"],
                how="left",
                validate="many_to_one",
            )
            mismatched_teams = (
                team_matches["constructor_name"].isna()
                | team_matches["team_name"]
                .astype("string")
                .str.casefold()
                .ne(team_matches["constructor_name"].astype("string").str.casefold())
            )
            checks["lap_constructor_links"] = {
                "lap_driver_team_keys": len(lap_teams),
                "unmatched_or_mismatched_results": int(mismatched_teams.sum()),
            }
        checks["constructor_identifiers"] = {
            "missing_result_rows": (
                int(results["constructor_id"].isna().sum())
                if "constructor_id" in results
                else None
            ),
            "independent_catalog_available": any(
                entry["dataset_type"] == "constructor_info"
                for entry in entries
            ),
        }
        checks["tyre_observations"] = {
            "source": "embedded_in_laps",
            "lap_rows": len(laps),
            "missing_compound_rows": (
                int(laps["tyre_compound"].isna().sum())
                if "tyre_compound" in laps
                else None
            ),
            "missing_tyre_age_rows": (
                int(laps["tyre_age_laps"].isna().sum())
                if "tyre_age_laps" in laps
                else None
            ),
            "standalone_dataset_available": any(
                entry["dataset_type"] == "tyre_usage"
                for entry in entries
            ),
        }

        marker_mask = pd.Series(False, index=laps.index)
        for column in ("pit_in_time_seconds", "pit_out_time_seconds"):
            if column in laps:
                marker_mask |= laps[column].notna()
        marker_rows = laps.loc[marker_mask]
        pit_keys = ("season", "round", "driver_number", "lap_number")
        missing_pit_keys = sum(
            int(marker_rows[field].isna().sum())
            for field in pit_keys
            if field in marker_rows
        )
        checks["pit_markers"] = {
            "source": "embedded_in_laps",
            "marker_rows": len(marker_rows),
            "rows_missing_available_race_driver_lap_keys": missing_pit_keys,
            "standalone_dataset_available": any(
                entry["dataset_type"] == "pit_stops"
                for entry in entries
            ),
        }

    race_control = frames.get("race_control")
    if race_control is not None and laps is not None:
        if "lap_number" in race_control and "lap_number" in laps:
            maxima = (
                laps.assign(
                    _lap=pd.to_numeric(laps["lap_number"], errors="coerce")
                )
                .groupby(["season", "round"])["_lap"]
                .max()
                .to_dict()
            )
            event_laps = pd.to_numeric(
                race_control["lap_number"], errors="coerce"
            )
            after_final = []
            unmatched_race_keys = 0
            for position, (_, row) in enumerate(race_control.iterrows()):
                event_lap = event_laps.iloc[position]
                if pd.isna(event_lap):
                    continue
                maximum = maxima.get((row.get("season"), row.get("round")))
                if maximum is None:
                    unmatched_race_keys += 1
                elif event_lap > maximum:
                    after_final.append(
                        {
                            "season": row.get("season"),
                            "round": row.get("round"),
                            "event_lap": int(event_lap),
                            "maximum_timed_lap": int(maximum),
                        }
                    )
            checks["race_control_lap_references"] = {
                "rows_without_timing_race_key": unmatched_race_keys,
                "references_after_final_timed_lap": len(after_final),
                "examples": after_final[:5],
                "handling": "retained; may represent post-race messages",
            }

    if combined_root is not None and reference is not None:
        combined_entries = [
            entry
            for entry in entries
            if entry["stage"] == "combined"
            and entry["dataset_type"] == "session_status"
        ]
        if combined_entries:
            entry = combined_entries[0]
            source_path = Path(combined_root).resolve().joinpath(
                *Path(entry["relative_path"]).parts[1:]
            )
            source = canonicalize_frame(
                load_dataset(source_path), "session_status"
            )
            identity = [
                field
                for field in (
                    "season",
                    "round",
                    "session_type",
                    "event_name",
                    "status",
                    "elapsed_seconds",
                )
                if field in source and field in reference
            ]
            if len(identity) == 6:
                merged = source.merge(
                    reference,
                    on=identity,
                    how="outer",
                    indicator=True,
                    suffixes=("_combined", "_integrated"),
                    validate="one_to_one",
                )
                differences = {}
                for field in ("session_folder", "location"):
                    left = f"{field}_combined"
                    right = f"{field}_integrated"
                    if left not in merged or right not in merged:
                        continue
                    left_values = merged[left].astype("string")
                    right_values = merged[right].astype("string")
                    different = ~(
                        left_values.eq(right_values)
                        | (left_values.isna() & right_values.isna())
                    )
                    case_only = different & left_values.str.casefold().eq(
                        right_values.str.casefold()
                    )
                    differences[field] = {
                        "different_rows": int(different.sum()),
                        "case_only_rows": int(case_only.sum()),
                    }
                checks["combined_session_status_comparison"] = {
                    "source": entry["relative_path"],
                    "matched_rows": int((merged["_merge"] == "both").sum()),
                    "source_only_rows": int((merged["_merge"] == "left_only").sum()),
                    "integrated_only_rows": int(
                        (merged["_merge"] == "right_only").sum()
                    ),
                    "metadata_differences": differences,
                    "records_changed": False,
                }

    return checks


def _summary(entries: list[dict[str, Any]]) -> dict[str, Any]:
    by_type: dict[str, dict[str, Any]] = {}
    for entry in entries:
        group = by_type.setdefault(
            entry["dataset_type"],
            {"files": 0, "rows_by_format": {}, "classifications": {}},
        )
        group["files"] += 1
        if entry["row_count"] is not None:
            format_totals = group["rows_by_format"].setdefault(
                f'{entry["stage"]}/{entry["file_format"]}', 0
            )
            group["rows_by_format"][f'{entry["stage"]}/{entry["file_format"]}'] = (
                format_totals + entry["row_count"]
            )
        classification = entry["classification"]
        group["classifications"][classification] = (
            group["classifications"].get(classification, 0) + 1
        )
    return {
        "dataset_files": len(entries),
        "rows_are_reported_per_file_and_may_overlap": True,
        "by_dataset_type": by_type,
    }


def _inventory_markdown(
    entries: list[dict[str, Any]],
    generated_at: str,
    relationship_checks: dict[str, Any],
) -> str:
    combined_files = [entry for entry in entries if entry["stage"] == "combined"]
    combined_note = (
        f"The audit includes {len(combined_files)} supported file(s) discovered "
        "recursively under `combined/`; exact duplicates are registered for "
        "provenance and are not copied into integrated data."
        if combined_files
        else "No supported data files were found under `combined/`."
    )
    lines = [
        "# Data Inventory and Audit",
        "",
        f"Generated: {generated_at}",
        "",
        combined_note
        + " The audit also covers supported files under `backend/data/raw/`, "
        "`processed/`, `external/`, `synthetic/`, and `metadata/`.",
        "",
        "Raw files are never modified. The pipeline retains missing and suspicious "
        "values, reports exact duplicates, and creates separate standardized copies.",
        "",
        "## Classification summary",
        "",
        "| Classification | Meaning |",
        "| --- | --- |",
        "| Cleaned and ready for integration | Required canonical fields exist and the processed file has no missing or duplicate cells. |",
        "| Partially cleaned | Schema is recognizable, but quality issues still need review. |",
        "| Raw or uncleaned | Structured source data without a verified cleaning history. |",
        "| Incomplete or unsuitable for immediate use | File cannot load, is empty, or lacks required schema fields. |",
        "| Duplicate or overlapping dataset | Same entity, seasons, and row count are present in another format; values are not assumed identical. |",
        "",
        "## Dataset use and follow-up",
        "",
        "| Dataset type | Contents and use | Application module | Follow-up |",
        "| --- | --- | --- | --- |",
    ]
    for dataset_type, (contents, use, follow_up) in sorted(DATASET_GUIDANCE.items()):
        module = {
            "laps": "Lap-time and strategy data",
            "results": "Results, drivers, constructors, starting grid",
            "race_control": "Race events; future SC/VSC reconstruction",
            "session_status": "Session timeline",
            "track_status": "Track-state timeline",
            "weather": "Weather/track-condition joins",
            "ingestion_log": "Ingestion diagnostics only",
            "unknown": "No module until mapped",
        }[dataset_type]
        lines.append(
            f"| `{dataset_type}` | {contents} {use} | {module} | {follow_up} |"
        )
    lines.extend(
        [
            "",
            "## Files discovered",
            "",
            "| File | Format | Rows × columns | Missing cells | Exact duplicates | Driver IDs by source column | Seasons | Circuits / events | Sessions | Classification |",
            "| --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |",
        ]
    )
    for entry in entries:
        quality = entry["quality"]
        shape = (
            f'{entry["row_count"]} × {entry["column_count"]}'
            if entry["row_count"] is not None
            else "unavailable"
        )
        missing = quality.get("missing_values", {}).get("total_cells", "n/a")
        drivers = quality.get("driver_identifiers", {})
        circuits = quality.get("available_circuits", [])
        events = quality.get("available_events", [])
        lines.append(
            "| "
            + " | ".join(
                [
                    f"`{entry['relative_path']}`",
                    entry["file_format"],
                    shape,
                    str(missing),
                    str(quality.get("duplicate_rows", "n/a")),
                    ", ".join(f"{key}: {value}" for key, value in drivers.items()) or "none",
                    ", ".join(map(str, quality.get("available_seasons", []))) or "none",
                    f"{len(circuits)} locations / {len(events)} event names",
                    ", ".join(map(str, quality.get("available_sessions", []))) or "none",
                    CLASSIFICATIONS[entry["classification"]],
                ]
            )
            + " |"
        )
    lines.extend(
        [
            "",
            "## Cross-dataset validation",
            "",
            "Detailed computed checks are in `DATA_QUALITY_REPORT.json` under "
            "`cross_dataset_checks`. The registered integrated tables are the "
            "application/API sources; combined source files are audited separately.",
        ]
    )
    coverage = relationship_checks.get("race_key_coverage")
    if coverage:
        counts = ", ".join(
            f"{name}: {detail['race_keys']} keys "
            f"({detail['missing_reference_keys']} missing, "
            f"{detail['extra_race_keys']} extra)"
            for name, detail in sorted(coverage["datasets"].items())
        )
        lines.append(
            f"- Race-key coverage against session status "
            f"({coverage['reference_race_keys']} reference keys): {counts}."
        )
    metadata_checks = relationship_checks.get("race_metadata_consistency", {})
    if metadata_checks:
        mismatches = [
            f"{dataset_type}.{field}: "
            f"{detail['mismatched_race_keys']} mismatched / "
            f"{detail['unmatched_race_keys']} unmatched"
            for dataset_type, fields in sorted(metadata_checks.items())
            for field, detail in sorted(fields.items())
        ]
        lines.append(
            "- Event/circuit metadata checks against session status: "
            + (", ".join(mismatches) if mismatches else "not comparable")
            + "."
        )
    for check_name, label in (
        ("lap_driver_race_links", "Lap driver-code links"),
        ("lap_driver_number_links", "Lap driver-number links"),
    ):
        check = relationship_checks.get(check_name)
        if check:
            lines.append(
                f"- {label}: {check['unmatched_in_results']} unmatched of "
                f"{check['lap_driver_race_keys']} lap driver/race keys."
            )
    team_check = relationship_checks.get("lap_constructor_links")
    if team_check:
        lines.append(
            "- Lap-to-constructor links: "
            f"{team_check['unmatched_or_mismatched_results']} unmatched or "
            f"mismatched results of {team_check['lap_driver_team_keys']} "
            "driver/team keys."
        )
    constructor_check = relationship_checks.get("constructor_identifiers")
    if constructor_check:
        lines.append(
            "- Constructor IDs: "
            f"{constructor_check['missing_result_rows']} missing result rows; "
            f"independent catalog available: "
            f"{constructor_check['independent_catalog_available']}."
        )
    tire_check = relationship_checks.get("tyre_observations")
    if tire_check:
        lines.append(
            "- Tyre observations are embedded in laps: "
            f"{tire_check['missing_compound_rows']} missing compounds and "
            f"{tire_check['missing_tyre_age_rows']} missing tyre ages; "
            f"standalone table available: "
            f"{tire_check['standalone_dataset_available']}."
        )
    pit_check = relationship_checks.get("pit_markers")
    if pit_check:
        lines.append(
            "- Pit markers are embedded in laps: "
            f"{pit_check['marker_rows']} marker rows, "
            f"{pit_check['rows_missing_available_race_driver_lap_keys']} missing "
            f"available race/driver/lap keys; standalone table available: "
            f"{pit_check['standalone_dataset_available']}."
        )
    event_check = relationship_checks.get("race_control_lap_references")
    if event_check:
        lines.append(
            "- Race-control lap references: "
            f"{event_check['references_after_final_timed_lap']} are beyond the "
            "final timed lap and are retained; they may be post-race messages."
        )
    combined_check = relationship_checks.get("combined_session_status_comparison")
    if combined_check:
        differences = combined_check["metadata_differences"]
        details = ", ".join(
            f"{field}: {values['case_only_rows']} case-only / "
            f"{values['different_rows']} differing rows"
            for field, values in sorted(differences.items())
        )
        lines.append(
            f"- Combined session-status source: "
            f"{combined_check['matched_rows']} matched rows, "
            f"{combined_check['source_only_rows']} source-only, "
            f"{combined_check['integrated_only_rows']} integrated-only; "
            f"metadata differences ({details}). No records were changed."
        )
    lines.extend(
        [
            "",
            "## Quality detail and source columns",
            "",
            "`DATA_QUALITY_REPORT.json` contains the exact column names and detected "
            "data types for each file, nonzero missing counts by column, available "
            "driver/circuit/event/session values, validation issues, and overlap "
            "candidates. `dataset_registry.json` is the machine-readable current "
            "registry; the SQLite registry stores immutable content versions.",
            "",
            "## Standard schemas compared with available data",
            "",
            "Canonical contracts and column mappings live in "
            "`backend/app/data_ingestion/standard_schemas.json` and "
            "`backend/app/data_ingestion/column_mappings.json`. Available tables "
            "cover lap times, race results, embedded driver/constructor information, "
            "tyre use, grid positions, race-control events, session status, track "
            "status, and weather. Driver and constructor records are embedded in "
            "results rather than supplied as independent catalogs. Pit-in/out "
            "markers occur on lap rows, but a standalone pit-stop/duration table is "
            "not available. Race-control and track-status rows are not preassembled "
            "into Safety Car/VSC intervals.",
            "",
            "## Data still needed from group members",
            "",
            "- Stable driver and constructor catalogs with documented identifiers and seasons.",
            "- Explicit pit-stop events with pit-lane entry/exit and stop duration.",
            "- Circuit identifiers, layout metadata, coordinates, length, and turn count.",
            "- Documented track-status code meanings and validated Safety Car/VSC interval boundaries.",
            "- Practice and qualifying sessions if the product needs non-race session coverage.",
            "- Provenance and licenses for current exports, plus quality-checked updates.",
            "- Trained model files accompanied by version, feature schema, training data range, and evaluation metrics.",
            "",
            "## Important limitations",
            "",
            "The raw files cover Race sessions only. CSV and Parquet files with the same "
            "entity/year have matching row counts and are recorded as overlapping "
            "representations; their schemas and data types differ, so no format is "
            "discarded. Source provenance is not independently verified. Lap times "
            "outside 30–600 seconds are flagged for review only; no suspicious rows "
            "or exact duplicates are silently removed.",
            "",
        ]
    )
    return "\n".join(lines)


def run_pipeline(
    data_root: Path = DATA_ROOT,
    registry_db: Path = REGISTRY_DB_PATH,
    process: bool = True,
    combined_root: Path | None = None,
) -> dict[str, Any]:
    data_root = Path(data_root).resolve()
    if combined_root is None and data_root.name == "data":
        candidate = data_root.parent.parent / "combined"
        if candidate.is_dir():
            combined_root = candidate
    if process:
        build_processed_copies(data_root)

    entries = [
        _inspect_file(dataset)
        for dataset in discover_datasets(data_root, combined_root)
    ]
    _mark_overlaps_and_classify(entries)
    _mark_exact_combined_duplicates(entries)
    relationship_checks = _relationship_checks(
        data_root, combined_root, entries
    )
    generated_at = datetime.now(timezone.utc).isoformat()
    quality_report = {
        "schema_version": 1,
        "generated_at": generated_at,
        "summary": _summary(entries),
        "cross_dataset_checks": relationship_checks,
        "datasets": entries,
    }
    registry = {
        "schema_version": 1,
        "generated_at": generated_at,
        "datasets": [
            {
                "dataset_id": entry["dataset_id"],
                "relative_path": entry["relative_path"],
                "file_format": entry["file_format"],
                "dataset_type": entry["dataset_type"],
                "version": entry["sha256"][:16],
                "sha256": entry["sha256"],
                "row_count": entry["row_count"],
                "classification": entry["classification"],
                "columns": entry["columns"],
            }
            for entry in entries
        ],
    }

    quality_path = data_root / QUALITY_REPORT_PATH.name
    registry_path = data_root / DATASET_REGISTRY_PATH.name
    inventory_path = data_root / "DATA_INVENTORY.md"
    quality_path.write_text(
        json.dumps(quality_report, ensure_ascii=False, indent=2, default=str) + "\n",
        encoding="utf-8",
    )
    registry_path.write_text(
        json.dumps(registry, ensure_ascii=False, indent=2, default=str) + "\n",
        encoding="utf-8",
    )
    inventory_path.write_text(
        _inventory_markdown(entries, generated_at, relationship_checks),
        encoding="utf-8",
    )

    for entry in entries:
        register_dataset(
            registry_db,
            {
                **entry,
                "quality": entry["quality"],
            },
        )
    return quality_report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Audit datasets, create non-destructive processed copies, and register versions."
    )
    parser.add_argument(
        "--data-root",
        type=Path,
        default=DATA_ROOT,
        help="Data directory containing raw, processed, metadata, external, and synthetic areas.",
    )
    parser.add_argument(
        "--registry-db",
        type=Path,
        default=REGISTRY_DB_PATH,
        help="SQLite registry path.",
    )
    parser.add_argument(
        "--combined-root",
        type=Path,
        default=None,
        help="Optional cleaned-data directory to audit recursively; defaults to the project combined/ directory.",
    )
    parser.add_argument(
        "--audit-only",
        action="store_true",
        help="Do not create integrated processed copies.",
    )
    args = parser.parse_args()
    report = run_pipeline(
        data_root=args.data_root,
        registry_db=args.registry_db,
        process=not args.audit_only,
        combined_root=args.combined_root,
    )
    summary = report["summary"]
    print(
        f"Audited {summary['dataset_files']} dataset files. "
        f"Inventory: {args.data_root / 'DATA_INVENTORY.md'}"
    )


if __name__ == "__main__":
    main()
