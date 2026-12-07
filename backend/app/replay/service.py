import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query

from backend.app.data_ingestion.ingestion import DatasetLoadError, load_dataset
from backend.app.db.registry import list_current_datasets


REPLAY_DATASETS = {
    "laps": "processed/integrated/laps.csv",
    "results": "processed/integrated/results.csv",
    "race_control": "processed/integrated/race_control.csv",
    "track_status": "processed/integrated/track_status.csv",
    "session_status": "processed/integrated/session_status.csv",
}


def _column(frame: pd.DataFrame, *names: str) -> str | None:
    normalized = {str(name).casefold(): name for name in frame.columns}
    for name in names:
        found = normalized.get(name.casefold())
        if found is not None:
            return found
    return None


def _number(value: Any) -> Any:
    if pd.isna(value):
        return None
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    return json.loads(frame.to_json(orient="records", date_format="iso"))


class ReplayService:
    """Read only the currently registered, hash-matching integrated exports."""

    def __init__(self, data_root: Path, registry_db: Path):
        self.data_root = Path(data_root).resolve()
        self.registry_db = Path(registry_db)
        self._frames: dict[str, pd.DataFrame | None] = {}
        self._race_frames: dict[tuple[str, int, int], pd.DataFrame] = {}
        self._unavailable: dict[str, str] = {}
        self._registered = {
            entry["relative_path"].replace("\\", "/"): entry
            for entry in list_current_datasets(self.registry_db)
        }

    def table(self, dataset_type: str) -> pd.DataFrame | None:
        if dataset_type in self._frames:
            return self._frames[dataset_type]
        relative_path = REPLAY_DATASETS.get(dataset_type)
        if relative_path is None:
            self._unavailable[dataset_type] = "unsupported replay dataset"
            self._frames[dataset_type] = None
            return None
        entry = self._registered.get(relative_path)
        if entry is None or entry.get("dataset_type") != dataset_type:
            self._unavailable[dataset_type] = "integrated dataset is not registered"
            self._frames[dataset_type] = None
            return None
        path = (self.data_root / relative_path).resolve()
        if not path.is_relative_to(self.data_root) or not path.is_file():
            self._unavailable[dataset_type] = "registered integrated file is missing"
            self._frames[dataset_type] = None
            return None
        hasher = hashlib.sha256()
        with path.open("rb") as file:
            for chunk in iter(lambda: file.read(1024 * 1024), b""):
                hasher.update(chunk)
        digest = hasher.hexdigest()
        if digest != entry.get("sha256"):
            self._unavailable[dataset_type] = (
                "integrated file does not match its registered content hash"
            )
            self._frames[dataset_type] = None
            return None
        try:
            frame = load_dataset(path)
        except DatasetLoadError as exc:
            self._unavailable[dataset_type] = f"registered file could not be loaded: {exc}"
            self._frames[dataset_type] = None
            return None
        self._frames[dataset_type] = frame
        return frame

    def availability(self, dataset_type: str, race: pd.DataFrame | None = None) -> bool:
        frame = self.table(dataset_type)
        return frame is not None and (race is None or not race.empty)

    def race_frame(self, dataset_type: str, season: int, round_number: int) -> pd.DataFrame:
        cache_key = (dataset_type, season, round_number)
        if cache_key in self._race_frames:
            return self._race_frames[cache_key]
        frame = self.table(dataset_type)
        if frame is None:
            selected = pd.DataFrame()
            self._race_frames[cache_key] = selected
            return selected
        season_col = _column(frame, "season", "year")
        round_col = _column(frame, "round")
        session_col = _column(frame, "session_type", "session")
        if season_col is None or round_col is None or session_col is None:
            selected = frame.iloc[0:0]
            self._race_frames[cache_key] = selected
            return selected
        mask = (
            pd.to_numeric(frame[season_col], errors="coerce").eq(season)
            & pd.to_numeric(frame[round_col], errors="coerce").eq(round_number)
            & frame[session_col].astype("string").str.casefold().eq("race")
        )
        selected = frame.loc[mask].copy()
        self._race_frames[cache_key] = selected
        return selected

    @staticmethod
    def _value(row: pd.Series | dict[str, Any] | None, *names: str) -> Any:
        if row is None:
            return None
        keys = {str(key).casefold(): key for key in row.keys()}
        for name in names:
            key = keys.get(name.casefold())
            if key is not None:
                return _number(row[key])
        return None

    def _race_summary(self, season: int, round_number: int) -> dict[str, Any] | None:
        results = self.race_frame("results", season, round_number)
        laps = self.race_frame("laps", season, round_number)
        if results.empty or laps.empty:
            return None
        lap_number_col = _column(laps, "lap_number", "LapNumber")
        position_col = _column(laps, "Position")
        if (
            lap_number_col is None
            or position_col is None
            or not pd.to_numeric(laps[lap_number_col], errors="coerce").notna().any()
            or not pd.to_numeric(laps[position_col], errors="coerce").notna().any()
        ):
            return None
        row = results.iloc[0]
        return {
            "season": season,
            "round": round_number,
            "session_type": self._value(row, "session_type", "session"),
            "event_name": self._value(row, "event_name", "event"),
            "circuit_name": self._value(row, "circuit_name", "location"),
            "country": self._value(row, "country"),
            "location": self._value(row, "location"),
            "event_date": self._value(row, "event_date"),
        }

    def seasons(self) -> list[int]:
        values: set[int] = set()
        for dataset_type in REPLAY_DATASETS:
            frame = self.table(dataset_type)
            column = _column(frame, "season", "year") if frame is not None else None
            session_col = _column(frame, "session_type", "session") if frame is not None else None
            if column is not None and session_col is not None:
                race_rows = frame[
                    frame[session_col].astype("string").str.casefold().eq("race")
                ]
                values.update(
                    int(value)
                    for value in pd.to_numeric(
                        race_rows[column], errors="coerce"
                    ).dropna().unique()
                )
        return sorted(values)

    def circuits(self, season: int | None = None) -> list[dict[str, Any]]:
        races = self.races(season=season)
        circuits: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
        for race in races:
            key = (race.get("season"), race.get("circuit_name"), race.get("country"))
            if race.get("circuit_name"):
                circuits[key] = {
                    "season": race.get("season"),
                    "circuit_name": race.get("circuit_name"),
                    "country": race.get("country"),
                    "location": race.get("location"),
                }
        return sorted(
            circuits.values(),
            key=lambda row: (
                row["season"] or 0,
                str(row["circuit_name"]),
                str(row["country"]),
            ),
        )

    def races(
        self, season: int | None = None, circuit: str | None = None
    ) -> list[dict[str, Any]]:
        keys: set[tuple[int, int]] = set()
        for dataset_type in ("results", "laps"):
            frame = self.table(dataset_type)
            if frame is None:
                continue
            season_col, round_col = _column(frame, "season", "year"), _column(frame, "round")
            if season_col is None or round_col is None:
                continue
            session_col = _column(frame, "session_type", "session")
            if session_col is None:
                continue
            selected = frame[
                frame[session_col].astype("string").str.casefold().eq("race")
            ]
            if season is not None:
                selected = selected[
                    pd.to_numeric(selected[season_col], errors="coerce").eq(season)
                ]
            for year, round_value in zip(selected[season_col], selected[round_col]):
                if pd.isna(year) or pd.isna(round_value):
                    continue
                keys.add((int(year), int(round_value)))
        records = [
            summary
            for year, round_value in sorted(keys)
            if (summary := self._race_summary(year, round_value)) is not None
        ]
        if circuit is not None:
            records = [
                race
                for race in records
                if str(race.get("circuit_name", "")).casefold() == circuit.casefold()
            ]
        return records

    @staticmethod
    def _driver_keys(frame: pd.DataFrame) -> set[str]:
        driver_col = _column(frame, "driver_number", "DriverNumber", "RacingNumber")
        if driver_col is None:
            return set()
        return {
            str(_number(value)).strip()
            for value in frame[driver_col].dropna()
            if str(_number(value)).strip()
        }

    def race_coverage(self, season: int | None = None) -> list[dict[str, Any]]:
        coverage = []
        for race in self.races(season=season):
            year = int(race["season"])
            round_number = int(race["round"])
            laps = self.race_frame("laps", year, round_number)
            results = self.race_frame("results", year, round_number)
            race_control = self.race_frame("race_control", year, round_number)
            track_status = self.race_frame("track_status", year, round_number)

            lap_number_col = _column(laps, "lap_number", "LapNumber")
            position_col = _column(laps, "Position")
            lap_numbers = (
                pd.to_numeric(laps[lap_number_col], errors="coerce").dropna()
                if lap_number_col is not None
                else pd.Series(dtype="float64")
            )
            position_rows = (
                int(pd.to_numeric(laps[position_col], errors="coerce").notna().sum())
                if position_col is not None
                else 0
            )
            lap_driver_keys = self._driver_keys(laps)
            result_driver_keys = self._driver_keys(results)
            matched_driver_keys = lap_driver_keys & result_driver_keys
            lap_driver_count = len(lap_driver_keys)
            result_coverage_percent = (
                round(100 * len(matched_driver_keys) / lap_driver_count, 2)
                if lap_driver_count
                else None
            )
            lap_row_count = len(laps)
            position_coverage_percent = (
                round(100 * position_rows / lap_row_count, 2)
                if lap_row_count
                else None
            )
            max_lap = int(lap_numbers.max()) if not lap_numbers.empty else None
            lap_sequence_complete = bool(
                not lap_numbers.empty
                and int(lap_numbers.min()) == 1
                and int(lap_numbers.nunique()) == max_lap
            )
            race_control_count = len(race_control)
            track_status_count = len(track_status)
            event_count = race_control_count + track_status_count
            result_complete = (
                lap_driver_count > 0
                and len(matched_driver_keys) == lap_driver_count
            )
            positions_complete = (
                lap_row_count > 0 and position_rows == lap_row_count
            )
            coverage.append(
                {
                    **race,
                    "lap_count": int(lap_numbers.nunique()),
                    "max_lap": max_lap,
                    "driver_count": lap_driver_count,
                    "lap_row_count": lap_row_count,
                    "lap_number_coverage": {
                        "distinct_lap_count": int(lap_numbers.nunique()),
                        "max_lap": max_lap,
                        "complete_from_lap_1": lap_sequence_complete,
                    },
                    "position_coverage": {
                        "rows_with_positions": position_rows,
                        "total_lap_rows": lap_row_count,
                        "percentage": position_coverage_percent,
                        "complete": positions_complete,
                    },
                    "result_coverage": {
                        "matched_driver_count": len(matched_driver_keys),
                        "lap_driver_count": lap_driver_count,
                        "result_driver_count": len(result_driver_keys),
                        "percentage": result_coverage_percent,
                        "complete": result_complete,
                        "lap_drivers_without_results": sorted(
                            lap_driver_keys - result_driver_keys
                        ),
                        "results_without_lap_rows": sorted(
                            result_driver_keys - lap_driver_keys
                        ),
                    },
                    "event_coverage": {
                        "race_control_count": race_control_count,
                        "track_status_count": track_status_count,
                        "total_count": event_count,
                        "sources_present": [
                            source
                            for source, count in (
                                ("race_control", race_control_count),
                                ("track_status", track_status_count),
                            )
                            if count
                        ],
                        "available": event_count > 0,
                    },
                    "fully_supported": (
                        lap_sequence_complete
                        and positions_complete
                        and result_complete
                        and event_count > 0
                    ),
                }
            )
        return coverage

    def metadata(self, season: int, round_number: int) -> dict[str, Any]:
        summary = self._race_summary(season, round_number)
        if summary is None:
            raise HTTPException(status_code=404, detail="Race replay data is not available.")
        results = self.race_frame("results", season, round_number)
        laps = self.race_frame("laps", season, round_number)
        race_control = self.race_frame("race_control", season, round_number)
        track_status = self.race_frame("track_status", season, round_number)
        session_status = self.race_frame("session_status", season, round_number)
        final_classification = self._classification(results)
        pit_markers_available = self._pit_markers(laps)
        lap_position_col = _column(laps, "Position")
        classified_position_col = _column(results, "ClassifiedPosition")
        lap_number_col = _column(laps, "lap_number", "LapNumber")
        total_laps = (
            int(pd.to_numeric(laps[lap_number_col], errors="coerce").max())
            if lap_number_col is not None
            and pd.to_numeric(laps[lap_number_col], errors="coerce").notna().any()
            else None
        )
        grid_available = any(
            item.get("starting_grid_position") is not None
            for item in final_classification
        )
        return {
            **summary,
            "available": True,
            "total_laps": total_laps,
            "availability": {
                "race_metadata": True,
                "results": not results.empty,
                "lap_history": not laps.empty,
                "lap_positions": bool(
                    lap_position_col is not None
                    and pd.to_numeric(laps[lap_position_col], errors="coerce").notna().any()
                ),
                "starting_grid": grid_available,
                "final_statuses": any(
                    item.get("final_status") is not None for item in final_classification
                ),
                "retirement_markers": bool(
                    classified_position_col is not None
                    and any(item.get("retired") is True for item in final_classification)
                ),
                "pit_markers": bool(pit_markers_available),
                "pit_stop_durations": False,
                "race_control_events": not race_control.empty,
                "track_status_events": not track_status.empty,
                "session_lifecycle": not session_status.empty,
                "circuit_catalog": False,
                "safety_car_vsc_intervals": False,
            },
            "data_notes": {
                "lap_positions": "Position values are the recorded lap-row Position values; no positions are interpolated.",
                "starting_grid": "GridPosition values are the recorded results values; missing values remain null.",
                "retirement_markers": "retired is true only where the recorded ClassifiedPosition is exactly 'R'.",
                "pit_markers": "Pit-in/out timestamps are lap-row markers, not standalone stop durations.",
                "track_status": "Status codes and messages are returned as recorded; no code meanings are inferred.",
                "finish_positions": "At the end of replay, positions use the recorded results classification; per-lap positions remain the recorded lap-row Position values.",
                "event_phases": "Race-control events are marked post_race only when their actual timestamp is later than an explicit chequered-flag event. Track-status phases use recorded Started and Finished session-status elapsed times.",
            },
            "final_classification": final_classification,
        }

    def _classification(self, frame: pd.DataFrame) -> list[dict[str, Any]]:
        if frame.empty:
            return []
        position_col = _column(frame, "Position", "finish_position")
        grid_col = _column(frame, "GridPosition", "starting_grid_position")
        classified_col = _column(frame, "ClassifiedPosition")
        records = []
        for _, row in frame.iterrows():
            classified = self._value(row, "ClassifiedPosition")
            status = self._value(row, "Status", "status")
            records.append(
                {
                    "driver_number": self._value(row, "driver_number", "DriverNumber"),
                    "driver_code": self._value(row, "driver_code", "Abbreviation"),
                    "driver_name": self._value(row, "driver_name", "FullName"),
                    "constructor_name": self._value(row, "constructor_name", "TeamName"),
                    "position": self._value(row, position_col) if position_col else None,
                    "classified_position": (
                        self._value(row, classified_col) if classified_col else None
                    ),
                    "starting_grid_position": self._value(row, grid_col) if grid_col else None,
                    "final_status": status,
                    "result_time_seconds": self._value(
                        row, "race_time_seconds", "Time_s"
                    ),
                    "retired": (
                        str(classified).strip().upper() == "R"
                        if classified is not None
                        else None
                    ),
                    "laps_completed": self._value(row, "Laps"),
                    "points": self._value(row, "Points"),
                }
            )
        records.sort(
            key=lambda item: (
                item["position"] is None,
                item["position"] if item["position"] is not None else float("inf"),
                str(item["driver_number"]),
            )
        )
        return records

    def leaderboard(self, season: int, round_number: int, lap: int) -> list[dict[str, Any]]:
        if lap < 1:
            raise HTTPException(status_code=422, detail="lap must be at least 1.")
        frame = self.race_frame("laps", season, round_number)
        lap_col = _column(frame, "lap_number", "LapNumber")
        if lap_col is None:
            return []
        selected = frame[pd.to_numeric(frame[lap_col], errors="coerce").eq(lap)].copy()
        position_col = _column(selected, "Position")
        results = self.race_frame("results", season, round_number)
        classification = self._classification(results)
        grid_by_driver = {
            str(item["driver_number"]): item["starting_grid_position"]
            for item in classification
            if item.get("driver_number") is not None
        }
        records = []
        for _, row in selected.iterrows():
            driver_number = self._value(row, "driver_number", "DriverNumber")
            records.append(
                {
                    "driver_number": driver_number,
                    "driver_code": self._value(row, "driver_code", "Driver"),
                    "team_name": self._value(row, "team_name", "Team"),
                    "lap": self._value(row, lap_col),
                    "position": self._value(row, position_col) if position_col else None,
                    "starting_grid_position": grid_by_driver.get(str(driver_number)),
                    "lap_time_seconds": self._value(row, "lap_time_seconds", "LapTime_s"),
                    "elapsed_seconds": self._value(row, "elapsed_seconds", "Time_s"),
                }
            )
        positioned = sorted(
            (
                item
                for item in records
                if item.get("position") is not None
                and item.get("elapsed_seconds") is not None
            ),
            key=lambda item: item["position"],
        )
        leader_time = (
            positioned[0]["elapsed_seconds"]
            if positioned and positioned[0]["position"] == 1
            else None
        )
        for item in records:
            elapsed = item.get("elapsed_seconds")
            item["gap_to_leader_seconds"] = (
                elapsed - leader_time
                if elapsed is not None
                and leader_time is not None
                and elapsed >= leader_time
                else None
            )
            item["gap_to_ahead_seconds"] = None
        for ahead, following in zip(positioned, positioned[1:]):
            if following["position"] != ahead["position"] + 1:
                continue
            gap = following["elapsed_seconds"] - ahead["elapsed_seconds"]
            if gap >= 0:
                following["gap_to_ahead_seconds"] = gap
        records.sort(
            key=lambda item: (
                item["position"] is None,
                item["position"] if item["position"] is not None else float("inf"),
                str(item["driver_number"]),
            )
        )
        return records

    def driver_laps(
        self, season: int, round_number: int, driver_number: str
    ) -> list[dict[str, Any]]:
        frame = self.race_frame("laps", season, round_number)
        driver_col = _column(frame, "driver_number", "DriverNumber")
        if driver_col is None:
            return []
        selected = frame[frame[driver_col].astype("string").eq(str(driver_number))].copy()
        lap_col = _column(selected, "lap_number", "LapNumber")
        if lap_col is not None:
            selected = selected.sort_values(lap_col, kind="stable")
        return _records(selected)

    def _pit_markers(self, frame: pd.DataFrame) -> list[dict[str, Any]]:
        if frame.empty:
            return []
        in_col = _column(frame, "pit_in_time_seconds", "PitInTime_s", "PitInTime")
        out_col = _column(frame, "pit_out_time_seconds", "PitOutTime_s", "PitOutTime")
        lap_col = _column(frame, "lap_number", "LapNumber")
        records: list[dict[str, Any]] = []
        for _, row in frame.iterrows():
            for marker_type, column in (("pit_in", in_col), ("pit_out", out_col)):
                if column is None or pd.isna(row[column]):
                    continue
                records.append(
                    {
                        "driver_number": self._value(row, "driver_number", "DriverNumber"),
                        "driver_code": self._value(row, "driver_code", "Driver"),
                        "lap": self._value(row, lap_col) if lap_col else None,
                        "marker_type": marker_type,
                        "time_seconds": self._value(row, column),
                    }
                )
        records.sort(
            key=lambda item: (
                item["lap"] if item["lap"] is not None else float("inf"),
                item["time_seconds"] if item["time_seconds"] is not None else float("inf"),
                str(item["driver_number"]),
                item["marker_type"],
            )
        )
        return records

    def events(self, season: int, round_number: int) -> list[dict[str, Any]]:
        records: list[dict[str, Any]] = []
        race_control = self.race_frame("race_control", season, round_number)
        message_col = _column(race_control, "message", "Message")
        timestamp_col = _column(race_control, "event_timestamp", "Time")
        chequered_time = None
        if message_col is not None and timestamp_col is not None:
            chequered_rows = race_control[
                race_control[message_col]
                .astype("string")
                .str.contains("CHEQUERED FLAG", case=False, na=False)
            ]
            chequered_times = pd.to_datetime(
                chequered_rows[timestamp_col], errors="coerce"
            ).dropna()
            if not chequered_times.empty:
                chequered_time = chequered_times.min()

        session_status = self.race_frame("session_status", season, round_number)
        session_status_col = _column(session_status, "status", "Status")
        session_elapsed_col = _column(
            session_status, "elapsed_seconds", "Time_s", "Time"
        )
        started_elapsed = None
        finished_elapsed = None
        if session_status_col is not None and session_elapsed_col is not None:
            started_rows = session_status[
                session_status[session_status_col]
                .astype("string")
                .str.casefold()
                .eq("started")
            ]
            started_times = pd.to_numeric(
                started_rows[session_elapsed_col], errors="coerce"
            ).dropna()
            if not started_times.empty:
                started_elapsed = float(started_times.min())

            finished_rows = session_status[
                session_status[session_status_col]
                .astype("string")
                .str.casefold()
                .eq("finished")
            ]
            finished_times = pd.to_numeric(
                finished_rows[session_elapsed_col], errors="coerce"
            ).dropna()
            if not finished_times.empty:
                finished_elapsed = float(finished_times.min())

        # Track-status rows have a session time but no lap. The leader's lap-end
        # session times let each race-phase status be placed on the lap it happened.
        leader_lap_ends: list[float] = []
        laps = self.race_frame("laps", season, round_number)
        lap_col = _column(laps, "lap_number", "LapNumber")
        lap_elapsed_col = _column(laps, "elapsed_seconds", "Time_s")
        if lap_col is not None and lap_elapsed_col is not None:
            lap_times = pd.DataFrame({
                "lap": pd.to_numeric(laps[lap_col], errors="coerce"),
                "end": pd.to_numeric(laps[lap_elapsed_col], errors="coerce"),
            }).dropna()
            if not lap_times.empty:
                leader_lap_ends = (
                    lap_times.groupby("lap")["end"].min().sort_index().cummax().tolist()
                )

        def lap_at(elapsed: float) -> int | None:
            if not leader_lap_ends:
                return None
            completed = int(np.searchsorted(leader_lap_ends, elapsed, side="left"))
            return min(completed + 1, len(leader_lap_ends))

        for dataset_type in ("race_control", "track_status"):
            frame = self.race_frame(dataset_type, season, round_number)
            for record in _records(frame):
                record["source_dataset"] = dataset_type
                if dataset_type == "race_control":
                    event_time = pd.to_datetime(
                        record.get("event_timestamp"), errors="coerce"
                    )
                    if chequered_time is None or pd.isna(event_time):
                        record["event_phase"] = "unknown"
                    else:
                        record["event_phase"] = (
                            "post_race" if event_time > chequered_time else "race"
                        )
                else:
                    elapsed = pd.to_numeric(
                        record.get("elapsed_seconds"), errors="coerce"
                    )
                    if pd.isna(elapsed):
                        record["event_phase"] = "unknown"
                    elif started_elapsed is not None and elapsed < started_elapsed:
                        record["event_phase"] = "pre_race"
                    elif finished_elapsed is not None and elapsed > finished_elapsed:
                        record["event_phase"] = "post_race"
                    elif started_elapsed is not None and finished_elapsed is not None:
                        record["event_phase"] = "race"
                    else:
                        record["event_phase"] = "unknown"
                    if (
                        record["event_phase"] == "race"
                        and record.get("lap_number") is None
                        and not pd.isna(elapsed)
                    ):
                        derived_lap = lap_at(float(elapsed))
                        if derived_lap is not None:
                            record["lap_number"] = derived_lap
                            record["lap_number_source"] = "derived_from_leader_lap_times"
                records.append(record)
        records.sort(
            key=lambda item: (
                str(item.get("event_timestamp") or ""),
                item.get("elapsed_seconds")
                if isinstance(item.get("elapsed_seconds"), (int, float))
                else float("inf"),
                item["source_dataset"],
            )
        )
        return records


def create_replay_router(data_root: Path, registry_db: Path) -> APIRouter:
    service = ReplayService(data_root, registry_db)
    router = APIRouter(prefix="/api/replay", tags=["historical replay"])

    @router.get("/seasons")
    def seasons() -> dict[str, Any]:
        values = service.seasons()
        return {"available": bool(values), "count": len(values), "data": values}

    @router.get("/circuits")
    def circuits(season: int | None = Query(default=None)) -> dict[str, Any]:
        values = service.circuits(season)
        return {"available": bool(values), "count": len(values), "data": values}

    @router.get("/races")
    def races(
        season: int | None = Query(default=None),
        circuit: str | None = Query(default=None),
    ) -> dict[str, Any]:
        values = service.races(season, circuit)
        return {"available": bool(values), "count": len(values), "data": values}

    @router.get("/races/coverage")
    def race_coverage(
        season: int | None = Query(default=None),
    ) -> dict[str, Any]:
        values = service.race_coverage(season)
        supported = [race for race in values if race["fully_supported"]]
        ranking = sorted(
            supported,
            key=lambda race: (
                race["result_coverage"]["percentage"] or 0,
                race["position_coverage"]["percentage"] or 0,
                race["driver_count"],
                race["lap_count"],
                race["event_coverage"]["total_count"],
            ),
            reverse=True,
        )
        return {
            "available": bool(values),
            "count": len(values),
            "fully_supported_count": len(supported),
            "best_supported_race": ranking[0] if ranking else None,
            "coverage_criteria": (
                "A fully supported race has lap numbers from 1 through max_lap, "
                "a recorded Position on every lap row, a result row for every "
                "timing driver, and at least one recorded race-control or "
                "track-status event."
            ),
            "event_coverage_note": (
                "Event counts are source-row counts; no expected event total is "
                "available for calculating event completeness."
            ),
            "data": values,
        }

    @router.get("/races/{season}/{round_number}/metadata")
    def metadata(season: int, round_number: int) -> dict[str, Any]:
        return service.metadata(season, round_number)

    @router.get("/races/{season}/{round_number}/leaderboard")
    def leaderboard(
        season: int, round_number: int, lap: int = Query(ge=1)
    ) -> dict[str, Any]:
        values = service.leaderboard(season, round_number, lap)
        return {"available": bool(values), "count": len(values), "lap": lap, "data": values}

    @router.get("/races/{season}/{round_number}/drivers/{driver_number}/laps")
    def driver_laps(season: int, round_number: int, driver_number: str) -> dict[str, Any]:
        values = service.driver_laps(season, round_number, driver_number)
        return {
            "available": bool(values),
            "count": len(values),
            "driver_number": driver_number,
            "data": values,
        }

    @router.get("/races/{season}/{round_number}/pit-stops")
    def pit_stops(season: int, round_number: int) -> dict[str, Any]:
        values = service._pit_markers(service.race_frame("laps", season, round_number))
        return {
            "available": bool(values),
            "count": len(values),
            "duration_available": False,
            "data": values,
        }

    @router.get("/races/{season}/{round_number}/events")
    def events(season: int, round_number: int) -> dict[str, Any]:
        values = service.events(season, round_number)
        return {"available": bool(values), "count": len(values), "data": values}

    return router
