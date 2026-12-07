import json
import re
import sqlite3
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.data_ingestion.ingestion import (
    DatasetLoadError,
    audit_frame,
    canonicalize_frame,
    clean_dataset_frame,
    discover_datasets,
    load_dataset,
)
from backend.app.data_ingestion.pipeline import run_pipeline
from backend.app.db.registry import (
    list_current_datasets,
    list_dataset_versions,
    register_dataset,
)
from backend.app.main import create_app
from backend.app.replay.service import ReplayService


def _results_frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "Year": [2024, 2024],
            "Round": [1, 1],
            "DriverId": ["driver-a", "driver-b"],
            "DriverNumber": [1, 2],
            "FullName": ["Driver A", "Driver B"],
            "TeamId": ["team-a", "team-b"],
            "TeamName": ["Team A", "Team B"],
            "Position": [1, 2],
            "GridPosition": [1, 2],
            "Session": ["Race", "Race"],
            "EventName": ["Test Grand Prix", "Test Grand Prix"],
            "Location": ["Test City", "Test City"],
        }
    )


def test_loads_supported_tabular_formats_and_discovers_them(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir()
    frame = _results_frame()
    frame.to_csv(raw_dir / "results.csv", index=False)
    frame.to_parquet(raw_dir / "results.parquet", index=False)
    frame.to_excel(raw_dir / "results.xlsx", index=False)
    (raw_dir / "results.json").write_text(
        frame.to_json(orient="records"), encoding="utf-8"
    )
    (raw_dir / "results.jsonl").write_text(
        frame.to_json(orient="records", lines=True), encoding="utf-8"
    )

    discovered = discover_datasets(tmp_path)
    assert {item.file_format for item in discovered} == {
        "csv",
        "parquet",
        "excel",
        "json",
        "jsonl",
    }
    for item in discovered:
        assert len(load_dataset(item.path)) == len(frame)


def test_invalid_supported_file_returns_a_clear_loader_error(tmp_path: Path) -> None:
    invalid_excel = tmp_path / "invalid.xlsx"
    invalid_excel.write_text("not an Excel workbook", encoding="utf-8")

    with pytest.raises(DatasetLoadError, match="Could not load dataset"):
        load_dataset(invalid_excel)


def test_cleaning_preserves_rows_and_audit_reports_invalid_data() -> None:
    frame = pd.DataFrame(
        {
            "Year": [2024, 2024],
            "Round": [1, 1],
            "LapNumber": [0, 3],
            "DriverNumber": [None, 44],
            "LapTime_s": ["not-a-time", 90.5],
            "Compound": ["unknown-compound", "SOFT"],
            "PitInTime_s": [10.0, None],
        }
    )

    cleaned = clean_dataset_frame(frame, "laps")
    quality = audit_frame(frame, "laps")

    assert len(cleaned) == len(frame)
    assert "lap_time_seconds" in cleaned.columns
    assert quality["invalid_lap_numbers"] == 1
    assert quality["invalid_time_values"]["lap_time_seconds"] == 1
    assert quality["missing_driver_identifier_rows"] == 1
    assert quality["unknown_tyre_compounds"] == ["unknown-compound"]
    assert quality["pit_marker_rows"] == 1
    assert quality["invalid_pit_marker_rows"] == 1
    assert not any(
        issue["code"] == "required_schema_fields_missing"
        for issue in quality["issues"]
    )


def test_audit_flags_multiple_session_types_for_the_same_race() -> None:
    frame = pd.DataFrame(
        {
            "Year": [2024, 2024],
            "Round": [1, 1],
            "DriverNumber": [1, 2],
            "Session": ["Race", "Qualifying"],
            "Position": [1, 2],
        }
    )

    quality = audit_frame(frame, "results")

    assert quality["inconsistent_session_keys"] == 1


def test_timestamp_parsing_accepts_mixed_precision_values() -> None:
    frame = pd.DataFrame(
        {
            "Year": [2024, 2024],
            "Round": [1, 1],
            "Time": [
                "2024-03-02 15:19:58",
                "2024-03-02 15:19:58.000",
            ],
            "Category": ["Flag", "Flag"],
            "Message": ["Yellow flag", "Yellow flag"],
            "Flag": ["YELLOW", "YELLOW"],
        }
    )

    canonical = canonicalize_frame(frame, "race_control")
    quality = audit_frame(frame, "race_control")

    assert canonical["event_timestamp"].notna().all()
    assert quality["invalid_timestamps"] == 0


def test_registry_tracks_content_versions_without_duplicate_versions(
    tmp_path: Path,
) -> None:
    database = tmp_path / "registry.sqlite3"
    dataset = {
        "dataset_id": "raw/results.csv",
        "relative_path": "raw/results.csv",
        "file_format": "csv",
        "dataset_type": "results",
        "sha256": "hash-one",
        "row_count": 2,
        "classification": "raw_or_uncleaned",
        "columns": [],
        "quality": {},
    }

    assert register_dataset(database, dataset) == 1
    assert register_dataset(database, dataset) == 1
    assert register_dataset(database, {**dataset, "sha256": "hash-two"}) == 2
    assert [row["version"] for row in list_dataset_versions(database, "raw/results.csv")] == [1, 2]
    assert len(list_current_datasets(database)) == 1


def test_pipeline_preserves_raw_data_writes_reports_and_is_idempotent(
    tmp_path: Path,
) -> None:
    csv_path = tmp_path / "raw" / "csv" / "results_2024.csv"
    csv_path.parent.mkdir(parents=True)
    frame = _results_frame()
    frame.to_csv(csv_path, index=False)
    original_bytes = csv_path.read_bytes()
    registry_path = tmp_path / "registry.sqlite3"

    first_report = run_pipeline(tmp_path, registry_path)
    second_report = run_pipeline(tmp_path, registry_path)

    assert csv_path.read_bytes() == original_bytes
    integrated = tmp_path / "processed" / "integrated" / "results.csv"
    assert integrated.is_file()
    assert len(pd.read_csv(integrated)) == len(frame)
    assert first_report["summary"]["dataset_files"] == second_report["summary"]["dataset_files"]
    assert (tmp_path / "DATA_INVENTORY.md").is_file()
    report_path = tmp_path / "DATA_QUALITY_REPORT.json"
    registry_json = tmp_path / "dataset_registry.json"
    assert json.loads(report_path.read_text(encoding="utf-8"))["datasets"]
    assert json.loads(registry_json.read_text(encoding="utf-8"))["datasets"]

    with sqlite3.connect(registry_path) as connection:
        versions = connection.execute(
            "SELECT COUNT(*) FROM dataset_versions WHERE dataset_id = ?",
            ("raw/csv/results_2024.csv",),
        ).fetchone()[0]
    assert versions == 1


def test_pipeline_registers_combined_exact_duplicate_without_reintegrating(
    tmp_path: Path,
) -> None:
    data_root = tmp_path / "data"
    integrated = data_root / "processed" / "integrated" / "session_status.csv"
    integrated.parent.mkdir(parents=True)
    frame = pd.DataFrame(
        {
            "Year": [2024, 2024],
            "Round": [1, 1],
            "Session": ["Race", "Race"],
            "Event": ["Test Grand Prix", "Test Grand Prix"],
            "Status": ["Started", "Finished"],
            "Time_s": [0.0, 100.0],
            "Location": ["Test City", "Test City"],
            "session_folder": ["01_Race", "01_Race"],
        }
    )
    frame.to_csv(integrated, index=False)
    original_bytes = integrated.read_bytes()

    combined_root = tmp_path / "combined"
    source = combined_root / "nested" / "cleaned_session.csv"
    source.parent.mkdir(parents=True)
    source.write_bytes(original_bytes)
    ignored = combined_root / ".venv" / "data" / "ignored.csv"
    ignored.parent.mkdir(parents=True)
    ignored.write_text("not,a,dataset\n1,2,3\n", encoding="utf-8")

    report = run_pipeline(
        data_root,
        tmp_path / "registry.sqlite3",
        process=False,
        combined_root=combined_root,
    )

    source_entry = next(
        entry
        for entry in report["datasets"]
        if entry["relative_path"] == "combined/nested/cleaned_session.csv"
    )
    assert source_entry["classification"] == "duplicate_or_overlapping"
    assert source_entry["overlap_candidates"] == [
        "processed/integrated/session_status.csv"
    ]
    assert integrated.read_bytes() == original_bytes
    assert len(pd.read_csv(integrated)) == len(frame)
    assert all(".venv" not in entry["relative_path"] for entry in report["datasets"])
    comparison = report["cross_dataset_checks"][
        "combined_session_status_comparison"
    ]
    assert comparison["matched_rows"] == len(frame)
    assert comparison["source_only_rows"] == 0
    assert comparison["integrated_only_rows"] == 0


def test_api_serves_available_data_and_explains_missing_datasets(
    tmp_path: Path,
) -> None:
    csv_path = tmp_path / "raw" / "csv" / "results_2024.csv"
    csv_path.parent.mkdir(parents=True)
    _results_frame().to_csv(csv_path, index=False)
    client = TestClient(create_app(tmp_path, tmp_path / "registry.sqlite3"))

    assert client.get("/health").json() == {"status": "ok"}
    page = client.get("/")
    assert page.status_code == 200
    assert "F1 Race Replay" in page.text
    assert 'id="root"' in page.text
    script_path = re.search(r'<script[^>]+src="([^"]+\.js)"', page.text)
    stylesheet_path = re.search(r'<link[^>]+href="([^"]+\.css)"', page.text)
    assert script_path is not None
    assert stylesheet_path is not None
    assert client.get(script_path.group(1)).status_code == 200
    assert client.get(stylesheet_path.group(1)).status_code == 200

    response = client.get("/api/results?season=2024&round=1")
    assert response.status_code == 200
    assert response.json()["count"] == 2
    assert response.json()["data"][0]["season"] == 2024

    seasons = client.get("/api/seasons")
    assert seasons.status_code == 200
    assert seasons.json()["data"] == [2024]

    missing = client.get("/api/laps")
    assert missing.status_code == 404
    assert "not available" in missing.json()["detail"]


def test_replay_never_reads_unregistered_or_raw_only_datasets(
    tmp_path: Path,
) -> None:
    raw_dir = tmp_path / "raw" / "csv"
    raw_dir.mkdir(parents=True)
    _results_frame().to_csv(raw_dir / "results_2024.csv", index=False)
    registry = tmp_path / "registry.sqlite3"
    client = TestClient(create_app(tmp_path, registry))

    response = client.get("/api/replay/seasons")
    assert response.status_code == 200
    assert response.json() == {"available": False, "count": 0, "data": []}

    integrated = tmp_path / "processed" / "integrated"
    integrated.mkdir(parents=True)
    _results_frame().to_csv(integrated / "results.csv", index=False)
    response = client.get("/api/replay/seasons")
    assert response.status_code == 200
    assert response.json() == {"available": False, "count": 0, "data": []}

    register_dataset(
        registry,
        {
            "dataset_id": "processed/integrated/results.csv",
            "relative_path": "processed/integrated/results.csv",
            "file_format": "csv",
            "dataset_type": "results",
            "sha256": "stale-content-hash",
            "row_count": 2,
            "classification": "partially_cleaned",
            "columns": [],
            "quality": {},
        },
    )
    client = TestClient(create_app(tmp_path, registry))
    response = client.get("/api/replay/seasons")
    assert response.status_code == 200
    assert response.json() == {"available": False, "count": 0, "data": []}


def test_replay_caches_race_scoped_frames(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = ReplayService(tmp_path, tmp_path / "registry.sqlite3")
    frame = pd.DataFrame(
        {
            "season": [2024, 2024],
            "round": [1, 2],
            "session_type": ["Race", "Race"],
            "lap_number": [1, 1],
        }
    )
    monkeypatch.setattr(service, "table", lambda _: frame)

    first = service.race_frame("laps", 2024, 1)
    second = service.race_frame("laps", 2024, 1)

    assert first is second
    assert len(first) == 1


def test_replay_race_coverage_selects_best_registered_complete_race() -> None:
    client = TestClient(create_app())

    response = client.get("/api/replay/races/coverage")

    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is True
    assert payload["count"] == len(payload["data"])
    assert payload["fully_supported_count"] == sum(
        race["fully_supported"] for race in payload["data"]
    )
    assert payload["fully_supported_count"] > 0

    best = payload["best_supported_race"]
    assert best["fully_supported"] is True
    assert (best["season"], best["round"], best["event_name"]) == (
        2021,
        13,
        "Dutch Grand Prix",
    )
    assert best["lap_count"] == best["max_lap"] == 72
    assert best["lap_number_coverage"]["complete_from_lap_1"] is True
    assert best["driver_count"] == 20
    assert best["position_coverage"] == {
        "rows_with_positions": 1361,
        "total_lap_rows": 1361,
        "percentage": 100.0,
        "complete": True,
    }
    assert best["result_coverage"]["matched_driver_count"] == 20
    assert best["result_coverage"]["result_driver_count"] == 20
    assert best["result_coverage"]["percentage"] == 100.0
    assert best["event_coverage"] == {
        "race_control_count": 130,
        "track_status_count": 3,
        "total_count": 133,
        "sources_present": ["race_control", "track_status"],
        "available": True,
    }

    season_response = client.get(
        "/api/replay/races/coverage", params={"season": 2021}
    ).json()
    assert all(race["season"] == 2021 for race in season_response["data"])
    assert season_response["best_supported_race"]["season"] == 2021


def test_replay_regression_for_three_recorded_bahrain_races() -> None:
    client = TestClient(create_app())
    integrated = Path(__file__).resolve().parents[1] / "data" / "processed" / "integrated"
    source_results = pd.read_csv(
        integrated / "results.csv",
        usecols=[
            "season",
            "round",
            "session_type",
            "driver_number",
            "driver_code",
            "finish_position",
            "ClassifiedPosition",
            "starting_grid_position",
            "status",
            "Laps",
        ],
    )
    source_laps = pd.read_csv(
        integrated / "laps.csv",
        usecols=[
            "season",
            "round",
            "session_type",
            "driver_number",
            "driver_code",
            "lap_number",
            "Position",
            "PitInTime_s",
            "PitOutTime_s",
        ],
    )

    def normalized(value: object) -> object:
        if pd.isna(value):
            return None
        try:
            numeric = float(value)
        except (TypeError, ValueError):
            return value
        return int(numeric) if numeric.is_integer() else numeric

    expectations = [
        {
            "season": 2021,
            "final_lap": 56,
            "grid_driver": "HAM",
            "grid": 2,
            "lap_one_driver": "HAM",
            "lap_one_position": 2,
            "winner": "HAM",
            "winner_position": 1,
            "status_driver": "MAZ",
            "status": "Accident",
            "retired": True,
        },
        {
            "season": 2022,
            "final_lap": 57,
            "grid_driver": "VER",
            "grid": 2,
            "lap_one_driver": "VER",
            "lap_one_position": 2,
            "winner": "LEC",
            "winner_position": 1,
            "status_driver": "GAS",
            "status": "Power Unit",
            "retired": True,
        },
        {
            "season": 2023,
            "final_lap": 57,
            "grid_driver": "LEC",
            "grid": 3,
            "lap_one_driver": "LEC",
            "lap_one_position": 2,
            "winner": "VER",
            "winner_position": 1,
            "status_driver": "LEC",
            "status": "Retired",
            "retired": True,
        },
    ]

    seasons = client.get("/api/replay/seasons").json()["data"]
    assert {2021, 2022, 2023} <= set(seasons)
    for expected in expectations:
        season = expected["season"]
        races = client.get(
            "/api/replay/races",
            params={"season": season, "circuit": "Sakhir"},
        ).json()
        assert any(
            race["round"] == 1 and race["event_name"] == "Bahrain Grand Prix"
            for race in races["data"]
        )
        circuits = client.get(
            "/api/replay/circuits", params={"season": season}
        ).json()
        assert any(circuit["circuit_name"] == "Sakhir" for circuit in circuits["data"])

        base = f"/api/replay/races/{season}/1"
        metadata = client.get(f"{base}/metadata").json()
        assert metadata["session_type"] == "Race"
        assert metadata["total_laps"] == expected["final_lap"]
        assert metadata["availability"]["starting_grid"] is True
        assert metadata["availability"]["lap_positions"] is True
        assert metadata["availability"]["final_statuses"] is True
        assert metadata["availability"]["pit_stop_durations"] is False

        source_race_results = source_results[
            (source_results["season"] == season)
            & (source_results["round"] == 1)
            & (source_results["session_type"].str.casefold() == "race")
        ]
        result_by_number = {
            str(row["driver_number"]): row
            for _, row in source_race_results.iterrows()
        }
        assert len(metadata["final_classification"]) == len(source_race_results)
        for result in metadata["final_classification"]:
            source = result_by_number[str(result["driver_number"])]
            assert result["driver_code"] == source["driver_code"]
            assert result["position"] == normalized(source["finish_position"])
            classified_position = source["ClassifiedPosition"]
            assert result["classified_position"] == (
                None if pd.isna(classified_position) else str(classified_position)
            )
            assert result["starting_grid_position"] == normalized(
                source["starting_grid_position"]
            )
            assert result["final_status"] == source["status"]
            assert result["laps_completed"] == normalized(source["Laps"])

        grid_record = next(
            item
            for item in metadata["final_classification"]
            if item["driver_code"] == expected["grid_driver"]
        )
        assert grid_record["starting_grid_position"] == expected["grid"]

        lap_one = client.get(f"{base}/leaderboard?lap=1").json()
        source_race_laps = source_laps[
            (source_laps["season"] == season)
            & (source_laps["round"] == 1)
            & (source_laps["session_type"].str.casefold() == "race")
        ]
        source_lap_one = source_race_laps[source_race_laps["lap_number"] == 1]
        lap_one_by_number = {
            str(row["driver_number"]): row
            for _, row in source_lap_one.iterrows()
        }
        assert len(lap_one["data"]) == len(source_lap_one)
        for lap_record in lap_one["data"]:
            source = lap_one_by_number[str(lap_record["driver_number"])]
            assert lap_record["position"] == normalized(source["Position"])
            assert lap_record["starting_grid_position"] == normalized(
                result_by_number[str(lap_record["driver_number"])][
                    "starting_grid_position"
                ]
            )
        lap_record = next(
            item
            for item in lap_one["data"]
            if item["driver_code"] == expected["lap_one_driver"]
        )
        assert lap_record["position"] == expected["lap_one_position"]
        assert lap_record["starting_grid_position"] == expected["grid"]
        assert lap_record["gap_to_leader_seconds"] >= 0
        assert lap_record["gap_to_ahead_seconds"] >= 0

        winner = next(
            item
            for item in metadata["final_classification"]
            if item["driver_code"] == expected["winner"]
        )
        assert winner["position"] == expected["winner_position"]
        assert str(winner["classified_position"]) == str(expected["winner_position"])

        final_lap = client.get(
            f"{base}/leaderboard?lap={expected['final_lap']}"
        ).json()
        source_final_lap = source_race_laps[
            source_race_laps["lap_number"] == expected["final_lap"]
        ]
        final_lap_by_number = {
            str(row["driver_number"]): row
            for _, row in source_final_lap.iterrows()
        }
        assert len(final_lap["data"]) == len(source_final_lap)
        for result in final_lap["data"]:
            source = final_lap_by_number[str(result["driver_number"])]
            assert result["position"] == normalized(source["Position"])
        final_lap_winner = next(
            item
            for item in final_lap["data"]
            if item["driver_code"] == expected["winner"]
        )
        assert final_lap_winner["position"] == expected["winner_position"]

        recorded_status = next(
            item
            for item in metadata["final_classification"]
            if item["driver_code"] == expected["status_driver"]
        )
        assert recorded_status["final_status"] == expected["status"]
        assert recorded_status["retired"] is expected["retired"]

        driver_laps = client.get(
            f"{base}/drivers/{lap_record['driver_number']}/laps"
        ).json()
        assert driver_laps["available"] is True
        assert driver_laps["data"][0]["Position"] == expected["lap_one_position"]

        pit_markers = client.get(f"{base}/pit-stops").json()
        assert pit_markers["available"] is True
        assert pit_markers["duration_available"] is False
        assert {item["marker_type"] for item in pit_markers["data"]} & {
            "pit_in",
            "pit_out",
        }
        expected_markers = []
        for _, row in source_race_laps.iterrows():
            for marker_type, column in (
                ("pit_in", "PitInTime_s"),
                ("pit_out", "PitOutTime_s"),
            ):
                if pd.notna(row[column]):
                    expected_markers.append(
                        (
                            str(row["driver_number"]),
                            normalized(row["lap_number"]),
                            marker_type,
                            round(float(row[column]), 6),
                        )
                    )
        actual_markers = [
            (
                str(marker["driver_number"]),
                normalized(marker["lap"]),
                marker["marker_type"],
                round(float(marker["time_seconds"]), 6),
            )
            for marker in pit_markers["data"]
        ]
        assert sorted(actual_markers) == sorted(expected_markers)

        events = client.get(f"{base}/events").json()
        assert events["available"] is True
        assert {"race_control", "track_status"} <= {
            item["source_dataset"] for item in events["data"]
        }


def test_replay_2023_abu_dhabi_matches_recorded_laps_results_and_events() -> None:
    client = TestClient(create_app())
    integrated = Path(__file__).resolve().parents[1] / "data" / "processed" / "integrated"
    source_laps = pd.read_csv(integrated / "laps.csv")
    source_results = pd.read_csv(integrated / "results.csv")
    source_race_control = pd.read_csv(integrated / "race_control.csv")

    def normalized(value: object) -> object:
        if pd.isna(value):
            return None
        try:
            numeric = float(value)
        except (TypeError, ValueError):
            return value
        return int(numeric) if numeric.is_integer() else numeric

    race_laps = source_laps[
        (source_laps["season"] == 2023)
        & (source_laps["round"] == 22)
        & (source_laps["session_type"].str.casefold() == "race")
    ]
    race_results = source_results[
        (source_results["season"] == 2023)
        & (source_results["round"] == 22)
        & (source_results["session_type"].str.casefold() == "race")
    ]
    base = "/api/replay/races/2023/22"
    metadata = client.get(f"{base}/metadata").json()
    assert metadata["event_name"] == "Abu Dhabi Grand Prix"
    assert metadata["total_laps"] == 58
    assert metadata["availability"]["lap_positions"] is True
    assert len(metadata["final_classification"]) == len(race_results) == 20

    source_results_by_driver = {
        str(row["driver_number"]): row for _, row in race_results.iterrows()
    }
    classification = {
        str(item["driver_number"]): item
        for item in metadata["final_classification"]
    }
    for driver_number, result in classification.items():
        source = source_results_by_driver[driver_number]
        assert result["position"] == normalized(source["finish_position"])
        assert result["starting_grid_position"] == normalized(
            source["starting_grid_position"]
        )
        assert result["laps_completed"] == normalized(source["Laps"])

    for lap_number, source_lap in race_laps.groupby("lap_number", sort=True):
        response = client.get(
            f"{base}/leaderboard", params={"lap": int(lap_number)}
        ).json()
        source_by_driver = {
            str(row["driver_number"]): row for _, row in source_lap.iterrows()
        }
        assert len(response["data"]) == len(source_lap)
        for record in response["data"]:
            source = source_by_driver[str(record["driver_number"])]
            assert record["position"] == normalized(source["Position"])
            assert record["lap_time_seconds"] == normalized(
                source["lap_time_seconds"]
            )
            assert record["elapsed_seconds"] == normalized(source["elapsed_seconds"])

    for driver_number, source_driver_laps in race_laps.groupby("driver_number"):
        history = client.get(
            f"{base}/drivers/{driver_number}/laps"
        ).json()["data"]
        source_by_lap = {
            normalized(row["lap_number"]): row
            for _, row in source_driver_laps.iterrows()
        }
        assert len(history) == len(source_driver_laps)
        for record in history:
            source = source_by_lap[normalized(record["lap_number"])]
            assert record["tyre_compound"] == normalized(source["tyre_compound"])
            assert record["tyre_age_laps"] == normalized(source["tyre_age_laps"])

    pit_markers = client.get(f"{base}/pit-stops").json()["data"]
    expected_markers = []
    for _, row in race_laps.iterrows():
        for marker_type, column in (
            ("pit_in", "pit_in_time_seconds"),
            ("pit_out", "pit_out_time_seconds"),
        ):
            if pd.notna(row[column]):
                expected_markers.append(
                    (
                        str(row["driver_number"]),
                        normalized(row["lap_number"]),
                        marker_type,
                        round(float(row[column]), 6),
                    )
                )
    actual_markers = [
        (
            str(item["driver_number"]),
            normalized(item["lap"]),
            item["marker_type"],
            round(float(item["time_seconds"]), 6),
        )
        for item in pit_markers
    ]
    assert sorted(actual_markers) == sorted(expected_markers)

    lap_58 = client.get(f"{base}/leaderboard", params={"lap": 58}).json()["data"]
    perez_lap = next(item for item in lap_58 if item["driver_code"] == "PER")
    assert perez_lap["position"] == 2
    assert classification[str(perez_lap["driver_number"])]["position"] == 4
    assert not any(item["driver_code"] == "SAI" for item in lap_58)
    sainz_result = next(
        item for item in metadata["final_classification"] if item["driver_code"] == "SAI"
    )
    assert sainz_result["position"] == 18

    source_control = source_race_control[
        (source_race_control["season"] == 2023)
        & (source_race_control["round"] == 22)
        & (source_race_control["session_type"].str.casefold() == "race")
    ]
    chequered = source_control[
        source_control["message"].str.contains("CHEQUERED FLAG", case=False, na=False)
    ].iloc[0]
    chequered_time = pd.Timestamp(chequered["event_timestamp"])
    post_race_source = source_control[
        pd.to_datetime(source_control["event_timestamp"]) > chequered_time
    ]
    events = client.get(f"{base}/events").json()["data"]
    post_race_events = [
        item for item in events if item["event_phase"] == "post_race"
    ]
    assert len(post_race_events) == len(post_race_source) == 2
    assert {
        (pd.Timestamp(item["event_timestamp"]), normalized(item["lap_number"]))
        for item in post_race_events
    } == {
        (pd.Timestamp(row["event_timestamp"]), normalized(row["lap_number"]))
        for _, row in post_race_source.iterrows()
    }
    chequered_event = next(
        item
        for item in events
        if "CHEQUERED FLAG" in item["message"].upper()
    )
    assert chequered_event["event_phase"] == "race"
    assert normalized(chequered_event["lap_number"]) == normalized(
        chequered["lap_number"]
    )
    investigation_events = [
        item
        for item in events
        if "WILL BE INVESTIGATED AFTER THE RACE" in item["message"].upper()
    ]
    assert len(investigation_events) == 4
    assert sum(item["event_phase"] == "race" for item in investigation_events) == 3
    assert sum(item["event_phase"] == "post_race" for item in investigation_events) == 1


def test_replay_preserves_missing_tyre_age_as_unavailable() -> None:
    client = TestClient(create_app())

    laps = client.get(
        "/api/replay/races/2022/7/drivers/1/laps"
    ).json()["data"]
    lap = next(item for item in laps if item["lap_number"] == 19)

    assert lap["tyre_compound"] == "INTERMEDIATE"
    assert lap["tyre_age_laps"] is None


def test_replay_places_race_track_status_events_on_their_lap() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))

    response = client.get("/api/replay/races/2021/1/events")
    assert response.status_code == 200
    events = response.json()["data"]
    track_status = [item for item in events if item["source_dataset"] == "track_status"]

    # Race-phase statuses get a lap derived from the leader's lap-end times.
    by_message = {item["message"]: item for item in track_status if item["event_phase"] == "race"}
    assert by_message["SCDeployed"]["lap_number"] == 1
    assert by_message["VSCDeployed"]["lap_number"] == 4
    assert by_message["VSCEnding"]["lap_number"] == 5
    assert by_message["SCDeployed"]["lap_number_source"] == "derived_from_leader_lap_times"

    # The derived laps agree with the laps race control recorded for the same events.
    race_control_laps = {
        item["message"]: item["lap_number"]
        for item in events
        if item["source_dataset"] == "race_control"
    }
    assert race_control_laps["SAFETY CAR DEPLOYED"] == 1
    assert race_control_laps["VIRTUAL SAFETY CAR DEPLOYED"] == 4

    # Statuses before the race start keep no lap.
    assert all(
        item.get("lap_number") is None
        for item in track_status
        if item["event_phase"] == "pre_race"
    )
