import json
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.app.core.frame_cache import load_dataset_shared, release_free_memory
from backend.app.core.paths import DATA_ROOT, REGISTRY_DB_PATH
from backend.app.data_ingestion.ingestion import (
    DatasetLoadError,
    canonicalize_frame,
    discover_datasets,
    infer_dataset_type,
    load_dataset,
    missing_dataset_message,
)
from backend.app.db.registry import list_current_datasets, list_dataset_versions
from backend.app.models.registry import (
    MODEL_CARDS,
    ModelRegistry,
    load_registered_predictors,
)
from backend.app.models.router import create_model_router
from backend.app.replay.service import create_replay_router
from backend.app.strategy.simulator import Plan, StrategyInputError, simulate


DISPLAY_NAMES = {
    "laps": "Lap time",
    "results": "Race result",
    "race_control": "Race-control event",
    "session_status": "Session status",
    "track_status": "Track status",
    "weather": "Weather",
}


class StrategyScenario(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    compounds: list[str] = Field(min_length=1, max_length=3)
    pit_stop_laps: list[int] = Field(default_factory=list, max_length=2)


class StrategyRequest(BaseModel):
    season: int = Field(ge=2021, le=2030)
    round: int = Field(ge=1, le=99)
    pit_loss_seconds: float = Field(default=22.0, ge=0.0, le=120.0)
    scenarios: list[StrategyScenario] = Field(min_length=1, max_length=4)


class SimulationPlan(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    compounds: list[str] = Field(min_length=1, max_length=4)
    pit_stop_laps: list[int] = Field(default_factory=list, max_length=3)


class SimulationRequest(BaseModel):
    season: int = Field(ge=2021, le=2030)
    round: int = Field(ge=1, le=99)
    driver: str | None = Field(default=None, max_length=8)
    pit_loss_seconds: float = Field(default=22.0, ge=0.0, le=120.0)
    scenarios: list[SimulationPlan] = Field(min_length=1, max_length=4)
    simulations: int = Field(default=500, ge=50, le=2000)
    react_to_neutralisations: bool = True


def _records(frame: pd.DataFrame) -> list[dict[str, Any]]:
    return json.loads(frame.to_json(orient="records", date_format="iso"))


def _filter_frame(
    frame: pd.DataFrame,
    season: int | None,
    round_number: int | None,
    driver_number: str | None,
) -> pd.DataFrame:
    result = frame
    for column, value in (
        ("season", season),
        ("round", round_number),
    ):
        if value is not None:
            if column not in result.columns:
                return result.iloc[0:0]
            result = result[pd.to_numeric(result[column], errors="coerce") == value]
    if driver_number is not None:
        if "driver_number" in result.columns:
            result = result[
                result["driver_number"].astype("string") == str(driver_number)
            ]
        elif "DriverNumber" in result.columns:
            result = result[
                result["DriverNumber"].astype("string") == str(driver_number)
            ]
        elif "RacingNumber" in result.columns:
            result = result[
                result["RacingNumber"].astype("string") == str(driver_number)
            ]
        else:
            return result.iloc[0:0]
    return result


def _page(
    frame: pd.DataFrame, limit: int, offset: int
) -> dict[str, Any]:
    page = frame.iloc[offset : offset + limit]
    return {
        "available": True,
        "count": len(frame),
        "limit": limit,
        "offset": offset,
        "data": _records(page),
    }


def create_app(
    data_root: Path = DATA_ROOT,
    registry_db: Path = REGISTRY_DB_PATH,
    model_registry: ModelRegistry | None = None,
) -> FastAPI:
    data_root = Path(data_root).resolve()
    registry_db = Path(registry_db)
    cache: dict[str, pd.DataFrame | None] = {}

    def load_table(dataset_type: str) -> pd.DataFrame | None:
        if dataset_type in cache:
            return cache[dataset_type]

        integrated_path = (
            data_root / "processed" / "integrated" / f"{dataset_type}.csv"
        )
        if integrated_path.is_file():
            try:
                frame = load_dataset_shared(integrated_path)
            except DatasetLoadError as exc:
                raise HTTPException(
                    status_code=503,
                    detail=f"Integrated {dataset_type} data could not be loaded: {exc}",
                ) from exc
            cache[dataset_type] = frame
            return frame

        frames = []
        candidates = [
            item
            for item in discover_datasets(data_root)
            if item.stage == "raw" and item.file_format == "csv"
        ]
        for item in candidates:
            try:
                frame = load_dataset(item.path)
            except DatasetLoadError as exc:
                raise HTTPException(
                    status_code=503,
                    detail=f"Dataset '{item.relative_path}' could not be loaded: {exc}",
                ) from exc
            if infer_dataset_type(frame) != dataset_type:
                continue
            normalized = canonicalize_frame(frame, dataset_type)
            normalized["source_file"] = item.relative_path
            frames.append(normalized)
        if not frames:
            cache[dataset_type] = None
            return None

        result = pd.concat(frames, ignore_index=True, sort=False)
        cache[dataset_type] = result
        return result

    def require_table(dataset_type: str) -> pd.DataFrame:
        frame = load_table(dataset_type)
        if frame is None or frame.empty:
            detail = missing_dataset_message(
                DISPLAY_NAMES.get(dataset_type, dataset_type)
            )
            raise HTTPException(status_code=404, detail=detail["message"])
        return frame

    app = FastAPI(
        title="F1 Race Intelligence API",
        description="Read-only API for audited and available Formula 1 datasets.",
        version="0.1.0",
    )

    @app.middleware("http")
    async def trim_memory_after_api_requests(request, call_next):
        response = await call_next(request)
        # Data endpoints build large temporary frames; return that memory to the
        # OS so the process stays within small hosting plans.
        if request.url.path.startswith("/api/"):
            release_free_memory()
        return response

    app.include_router(create_replay_router(data_root, registry_db))
    if model_registry is None:
        artifact_dir = data_root.parents[1] / "backend" / "models" / "artifacts"
        predictors = load_registered_predictors(MODEL_CARDS, artifact_dir)
        model_registry = ModelRegistry(predictors=predictors)
    app.include_router(create_model_router(model_registry))

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/seasons")
    def seasons() -> dict[str, Any]:
        values: set[int] = set()
        for dataset_type in DISPLAY_NAMES:
            frame = load_table(dataset_type)
            if frame is not None and "season" in frame.columns:
                values.update(
                    int(value)
                    for value in pd.to_numeric(
                        frame["season"], errors="coerce"
                    ).dropna().unique()
                )
        if not values:
            detail = missing_dataset_message("Season")
            raise HTTPException(status_code=404, detail=detail["message"])
        ordered = sorted(values)
        return {"available": True, "count": len(ordered), "data": ordered}

    @app.get("/api/circuits")
    def circuits(season: int | None = None) -> dict[str, Any]:
        frames = [
            load_table(dataset_type)
            for dataset_type in ("results", "laps")
        ]
        frames = [frame for frame in frames if frame is not None]
        if not frames:
            detail = missing_dataset_message("Circuit")
            raise HTTPException(status_code=404, detail=detail["message"])
        values: set[str] = set()
        for frame in frames:
            filtered = _filter_frame(frame, season, None, None)
            if "circuit_name" in filtered.columns:
                values.update(
                    str(value)
                    for value in filtered["circuit_name"].dropna().unique()
                    if str(value).strip()
                )
        ordered = sorted(values)
        if not ordered:
            detail = missing_dataset_message("Circuit")
            raise HTTPException(status_code=404, detail=detail["message"])
        return {"available": True, "count": len(ordered), "data": ordered}

    @app.get("/api/races")
    def races(season: int | None = None) -> dict[str, Any]:
        frames = [
            frame
            for frame in (load_table("results"), load_table("laps"))
            if frame is not None
        ]
        if not frames:
            detail = missing_dataset_message("Race")
            raise HTTPException(status_code=404, detail=detail["message"])
        records: dict[tuple[Any, Any, Any], dict[str, Any]] = {}
        for frame in frames:
            filtered = _filter_frame(frame, season, None, None)
            columns = [
                column
                for column in ("season", "round", "event_name", "circuit_name")
                if column in filtered.columns
            ]
            if not {"season", "round"} <= set(columns):
                continue
            for row in _records(filtered[columns].drop_duplicates()):
                key = (row.get("season"), row.get("round"), row.get("event_name"))
                records.setdefault(key, row)
        lap_counts: dict[tuple[int, int], int] = {}
        laps_frame = load_table("laps")
        if laps_frame is not None and {"season", "round", "lap_number"} <= set(laps_frame.columns):
            filtered_laps = _filter_frame(laps_frame, season, None, None)
            numbers = filtered_laps[["season", "round"]].assign(
                lap_number=pd.to_numeric(filtered_laps["lap_number"], errors="coerce")
            ).dropna()
            for (lap_season, lap_round), value in numbers.groupby(["season", "round"])["lap_number"].max().items():
                lap_counts[(int(lap_season), int(lap_round))] = int(value)
        for row in records.values():
            try:
                key = (int(row.get("season")), int(row.get("round")))
            except (TypeError, ValueError):
                key = None
            row["lap_count"] = lap_counts.get(key) if key else None
        ordered = sorted(
            records.values(),
            key=lambda row: (
                row.get("season") or 0,
                row.get("round") or 0,
            ),
        )
        if not ordered:
            detail = missing_dataset_message("Race schedule")
            raise HTTPException(status_code=404, detail=detail["message"])
        return {"available": True, "count": len(ordered), "data": ordered}

    @app.get("/api/results")
    def results(
        season: int | None = None,
        round_number: int | None = Query(default=None, alias="round"),
        driver_number: str | None = None,
        limit: int = Query(default=500, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frame = _filter_frame(
            require_table("results"), season, round_number, driver_number
        )
        return _page(frame, limit, offset)

    @app.get("/api/drivers")
    def drivers(
        season: int | None = None,
        limit: int = Query(default=500, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frame = _filter_frame(require_table("results"), season, None, None)
        columns = [
            column
            for column in (
                "driver_id",
                "driver_number",
                "driver_code",
                "driver_name",
                "constructor_id",
                "constructor_name",
                "season",
            )
            if column in frame.columns
        ]
        if not columns:
            detail = missing_dataset_message("Driver identity")
            raise HTTPException(status_code=404, detail=detail["message"])
        frame = frame[columns].drop_duplicates()
        return _page(frame, limit, offset)

    @app.get("/api/laps")
    def laps(
        season: int | None = None,
        round_number: int | None = Query(default=None, alias="round"),
        driver_number: str | None = None,
        limit: int = Query(default=1000, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frame = _filter_frame(
            require_table("laps"), season, round_number, driver_number
        )
        return _page(frame, limit, offset)

    @app.get("/api/pit-stops")
    def pit_stops(
        season: int | None = None,
        round_number: int | None = Query(default=None, alias="round"),
        driver_number: str | None = None,
        limit: int = Query(default=500, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frame = _filter_frame(
            require_table("laps"), season, round_number, driver_number
        )
        marker_columns = [
            column
            for column in (
                "pit_in_time_seconds",
                "pit_out_time_seconds",
                "PitInTime",
                "PitOutTime",
            )
            if column in frame.columns
        ]
        if not marker_columns:
            detail = missing_dataset_message("Pit-stop event")
            raise HTTPException(status_code=404, detail=detail["message"])
        pit_mask = frame[marker_columns].notna().any(axis=1)
        pit_frame = frame[pit_mask]
        if pit_frame.empty:
            detail = missing_dataset_message("Pit-stop event")
            raise HTTPException(status_code=404, detail=detail["message"])
        response = _page(pit_frame, limit, offset)
        response["duration_available"] = "pit_duration_seconds" in pit_frame.columns
        response["note"] = (
            "Pit-in/out lap markers are available; a standalone stop duration "
            "dataset is not present."
        )
        return response

    @app.get("/api/tyres")
    def tyres(
        season: int | None = None,
        round_number: int | None = Query(default=None, alias="round"),
        driver_number: str | None = None,
        limit: int = Query(default=1000, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frame = _filter_frame(
            require_table("laps"), season, round_number, driver_number
        )
        if "tyre_compound" not in frame.columns:
            detail = missing_dataset_message("Tyre")
            raise HTTPException(status_code=404, detail=detail["message"])
        frame = frame[frame["tyre_compound"].notna()]
        if frame.empty:
            detail = missing_dataset_message("Tyre")
            raise HTTPException(status_code=404, detail=detail["message"])
        return _page(frame, limit, offset)

    @app.get("/api/events")
    def events(
        season: int | None = None,
        round_number: int | None = Query(default=None, alias="round"),
        limit: int = Query(default=1000, ge=1, le=5000),
        offset: int = Query(default=0, ge=0),
    ) -> dict[str, Any]:
        frames = []
        for dataset_type in ("race_control", "track_status"):
            frame = load_table(dataset_type)
            if frame is None:
                continue
            filtered = _filter_frame(frame, season, round_number, None).copy()
            filtered["source_dataset"] = dataset_type
            frames.append(filtered)
        if not frames:
            detail = missing_dataset_message("Race event")
            raise HTTPException(status_code=404, detail=detail["message"])
        return _page(pd.concat(frames, ignore_index=True, sort=False), limit, offset)

    @app.get("/api/datasets")
    def datasets() -> dict[str, Any]:
        registered = list_current_datasets(registry_db)
        return {
            "available": True,
            "count": len(registered),
            "data": registered,
        }

    @app.get("/api/datasets/{dataset_id:path}/versions")
    def dataset_versions(dataset_id: str) -> dict[str, Any]:
        versions = list_dataset_versions(registry_db, dataset_id)
        if not versions:
            raise HTTPException(
                status_code=404,
                detail=f"No registered versions found for dataset '{dataset_id}'.",
            )
        return {"available": True, "count": len(versions), "data": versions}

    @app.get("/api/datasets/report")
    def dataset_report() -> JSONResponse:
        path = data_root / "DATA_QUALITY_REPORT.json"
        if not path.is_file():
            detail = missing_dataset_message("Dataset validation report")
            raise HTTPException(status_code=404, detail=detail["message"])
        try:
            report = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(
                status_code=503,
                detail=f"Dataset validation report could not be loaded: {exc}",
            ) from exc
        return JSONResponse(content=report)

    @app.get("/api/analytics/summary")
    def analytics_summary(
        season: int | None = None,
        circuit: str | None = None,
    ) -> dict[str, Any]:
        laps = require_table("laps")
        results = require_table("results")
        race_control = load_table("race_control")
        track_status = load_table("track_status")

        filtered_laps = _filter_frame(laps, season, None, None)
        if circuit:
            if "circuit_name" in filtered_laps.columns:
                filtered_laps = filtered_laps[
                    filtered_laps["circuit_name"].astype("string").str.casefold()
                    == circuit.casefold()
                ]

        lap_time_col = (
            "lap_time_seconds" if "lap_time_seconds" in filtered_laps.columns
            else "LapTime_s"
        )
        compound_col = (
            "tyre_compound" if "tyre_compound" in filtered_laps.columns
            else "Compound"
        )
        lap_number_col = (
            "lap_number" if "lap_number" in filtered_laps.columns
            else "LapNumber"
        )

        lap_times = pd.to_numeric(filtered_laps.get(lap_time_col), errors="coerce").dropna()
        compounds: list[dict[str, Any]] = []
        if compound_col in filtered_laps.columns:
            for compound, group in filtered_laps.groupby(compound_col, dropna=True):
                values = pd.to_numeric(group.get(lap_time_col), errors="coerce").dropna()
                if len(values) == 0:
                    continue
                compounds.append({
                    "compound": str(compound),
                    "observation_count": int(len(values)),
                    "median_lap_time_seconds": round(float(values.median()), 3),
                    "mean_lap_time_seconds": round(float(values.mean()), 3),
                    "fastest_lap_time_seconds": round(float(values.min()), 3),
                })
        compounds.sort(
            key=lambda item: item["median_lap_time_seconds"]
        )

        filtered_results = _filter_frame(results, season, None, None)
        if circuit and "circuit_name" in filtered_results.columns:
            filtered_results = filtered_results[
                filtered_results["circuit_name"].astype("string").str.casefold()
                == circuit.casefold()
            ]
        race_keys = (
            filtered_laps.groupby(["year", "round"], dropna=True).size().index.tolist()
            if {"year", "round"} <= set(filtered_laps.columns)
            else []
        )

        pit_markers = 0
        in_col = "pit_in_time_seconds" if "pit_in_time_seconds" in filtered_laps.columns else "PitInTime_s"
        out_col = "pit_out_time_seconds" if "pit_out_time_seconds" in filtered_laps.columns else "PitOutTime_s"
        for column in (in_col, out_col):
            if column in filtered_laps.columns:
                pit_markers += int(filtered_laps[column].notna().sum())

        event_count = 0
        for frame in (race_control, track_status):
            if frame is not None:
                selected = _filter_frame(frame, season, None, None)
                event_count += len(selected)

        by_season: list[dict[str, Any]] = []
        if "year" in filtered_laps.columns:
            for year, group in filtered_laps.groupby("year", dropna=True):
                values = pd.to_numeric(group.get(lap_time_col), errors="coerce").dropna()
                by_season.append({
                    "season": int(year),
                    "lap_count": int(len(values)),
                    "median_lap_time_seconds": (
                        round(float(values.median()), 3) if len(values) else None
                    ),
                })
        by_season.sort(key=lambda item: item["season"])

        driver_comparison: list[dict[str, Any]] = []
        if "driver_code" in filtered_laps.columns:
            for driver, group in filtered_laps.groupby("driver_code", dropna=True):
                values = pd.to_numeric(group.get(lap_time_col), errors="coerce").dropna()
                if len(values) == 0:
                    continue
                driver_comparison.append({
                    "driver": str(driver),
                    "lap_count": int(len(values)),
                    "median_lap_time_seconds": round(float(values.median()), 3),
                })
        driver_comparison.sort(
            key=lambda item: item["median_lap_time_seconds"]
        )

        return {
            "available": True,
            "filters": {"season": season, "circuit": circuit},
            "race_count": len(race_keys),
            "lap_row_count": int(len(filtered_laps)),
            "lap_time_count": int(len(lap_times)),
            "median_lap_time_seconds": (
                round(float(lap_times.median()), 3) if len(lap_times) else None
            ),
            "fastest_lap_time_seconds": (
                round(float(lap_times.min()), 3) if len(lap_times) else None
            ),
            "pit_marker_count": pit_markers,
            "race_event_row_count": event_count,
            "compounds": compounds,
            "by_season": by_season,
            "driver_comparison": driver_comparison[:20],
        }

    @app.post("/api/strategy/compare")
    def compare_strategy(request: StrategyRequest) -> dict[str, Any]:
        laps = require_table("laps")
        race_laps = laps[
            (pd.to_numeric(laps["season"], errors="coerce") == request.season)
            & (pd.to_numeric(laps["round"], errors="coerce") == request.round)
            & (laps["session"].astype("string").str.casefold() == "race")
        ].copy()
        if race_laps.empty:
            raise HTTPException(
                status_code=404,
                detail=f"No registered Race laps found for {request.season} round {request.round}.",
            )

        lap_number_col = "lap_number" if "lap_number" in race_laps.columns else "LapNumber"
        lap_time_col = "lap_time_seconds" if "lap_time_seconds" in race_laps.columns else "LapTime_s"
        compound_col = "tyre_compound" if "tyre_compound" in race_laps.columns else "Compound"
        race_lap_numbers = pd.to_numeric(race_laps[lap_number_col], errors="coerce").dropna()
        race_lap_count = int(race_lap_numbers.max()) if not race_lap_numbers.empty else 0
        if race_lap_count < 1:
            raise HTTPException(status_code=422, detail="The selected race has no usable lap count.")

        race_medians: dict[str, float] = {}
        for compound in sorted(race_laps[compound_col].dropna().astype(str).unique()):
            values = pd.to_numeric(
                race_laps.loc[
                    race_laps[compound_col].astype("string").str.casefold()
                    == compound.casefold(),
                    lap_time_col,
                ],
                errors="coerce",
            ).dropna()
            if len(values):
                race_medians[compound.upper()] = float(values.median())

        if not race_medians:
            raise HTTPException(
                status_code=422,
                detail="The selected race has no recorded lap-time/compound observations.",
            )

        comparisons: list[dict[str, Any]] = []
        for scenario in request.scenarios:
            compounds = [compound.strip().upper() for compound in scenario.compounds]
            for compound in compounds:
                if compound not in race_medians:
                    raise HTTPException(
                        status_code=422,
                        detail=(
                            f"Compound '{compound}' has no recorded lap-time observations "
                            f"in {request.season} round {request.round}. "
                            "No fallback was fabricated."
                        ),
                    )

            invalid_laps = [
                lap for lap in scenario.pit_stop_laps
                if lap < 1 or lap >= race_lap_count
            ]
            if invalid_laps:
                raise HTTPException(
                    status_code=422,
                    detail=f"Pit-stop laps must be between 1 and {race_lap_count - 1}.",
                )
            if len(set(scenario.pit_stop_laps)) != len(scenario.pit_stop_laps):
                raise HTTPException(status_code=422, detail="Pit-stop laps must be unique.")

            stop_count = len(scenario.pit_stop_laps)
            stint_count = max(1, stop_count + 1)
            if len(compounds) != stint_count:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        f"Scenario '{scenario.name}' has {len(compounds)} compounds "
                        f"but requires {stint_count} for {stop_count} pit stop(s)."
                    ),
                )

            stop_laps = sorted(scenario.pit_stop_laps)
            boundaries = [0] + stop_laps + [race_lap_count]
            historical_stint_time = 0.0
            stints = []
            for index, compound in enumerate(compounds):
                start_lap = boundaries[index] + 1
                end_lap = boundaries[index + 1]
                lap_count = max(0, end_lap - start_lap + 1)
                median = race_medians[compound]
                stint_time = median * lap_count
                historical_stint_time += stint_time
                stints.append({
                    "compound": compound,
                    "start_lap": start_lap,
                    "end_lap": end_lap,
                    "lap_count": lap_count,
                    "median_lap_time_seconds": round(median, 3),
                    "stint_time_seconds": round(stint_time, 3),
                })

            pit_time = request.pit_loss_seconds * stop_count
            estimated_total = historical_stint_time + pit_time
            comparisons.append({
                "name": scenario.name,
                "race_laps": race_lap_count,
                "pit_stop_count": stop_count,
                "pit_stop_laps": stop_laps,
                "pit_loss_assumption_seconds": request.pit_loss_seconds,
                "historical_stint_time_seconds": round(historical_stint_time, 3),
                "pit_time_assumption_seconds": round(pit_time, 3),
                "estimated_total_time_seconds": round(estimated_total, 3),
                "stints": stints,
            })

        comparisons.sort(
            key=lambda item: item["estimated_total_time_seconds"]
        )
        fastest = comparisons[0]["estimated_total_time_seconds"]
        for comparison in comparisons:
            comparison["difference_from_fastest_seconds"] = round(
                comparison["estimated_total_time_seconds"] - fastest,
                3,
            )

        return {
            "available": True,
            "type": "simplified_historical_assumption",
            "season": request.season,
            "round": request.round,
            "race_lap_count": race_lap_count,
            "assumptions": (
                "Estimated stint time uses the selected race's median recorded lap time "
                "for each compound. Each user-entered pit stop adds the supplied pit-loss "
                "assumption. This is not a physics-based strategy simulation."
            ),
            "data_warning": (
                "Actual pit-stop durations, fuel, degradation, traffic, tyre cliff, "
                "weather changes and Safety Cars are not modeled."
            ),
            "data": comparisons,
        }

    def strategy_models():
        models = {
            model_id: model_registry.get_predictor(model_id)
            for model_id in ("lap_time", "safety_car", "vsc")
        }
        missing = [model_id for model_id, model in models.items() if model is None]
        if missing or not hasattr(models["lap_time"], "race_for"):
            raise HTTPException(
                status_code=503,
                detail=f"The strategy simulator needs these models: {', '.join(missing) or 'lap_time'}.",
            )
        return models

    @app.get("/api/strategy/context")
    def strategy_context(season: int, round: int) -> dict[str, Any]:
        race = strategy_models()["lap_time"].race_for(season, round)
        if race is None:
            raise HTTPException(
                status_code=404,
                detail=f"No recorded race with model inputs for {season} round {round}.",
            )
        compounds = strategy_models()["lap_time"].input_categories.get("Compound", ())
        return {
            "available": True,
            "season": race["year"],
            "round": race["round"],
            "circuit": race["circuit"],
            "event_name": race.get("event_name"),
            "total_laps": race["total_laps"],
            "compounds": [c for c in ("SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET") if c in compounds],
            "drivers": [
                {"driver": item["driver"], "team": item["team"], "final_position": item.get("final_position")}
                for item in race["drivers"]
            ],
        }

    @app.post("/api/strategy/simulate")
    def simulate_strategy(request: SimulationRequest) -> dict[str, Any]:
        models = strategy_models()
        race = models["lap_time"].race_for(request.season, request.round)
        if race is None:
            raise HTTPException(
                status_code=404,
                detail=f"No recorded race with model inputs for {request.season} round {request.round}.",
            )
        plans = [
            Plan(
                name=item.name.strip(),
                compounds=tuple(compound.strip().upper() for compound in item.compounds),
                stops=tuple(item.pit_stop_laps),
            )
            for item in request.scenarios
        ]
        if len({plan.name for plan in plans}) != len(plans):
            raise HTTPException(status_code=422, detail="Each plan needs a different name.")
        try:
            return simulate(
                lap_model=models["lap_time"],
                safety_car_model=models["safety_car"],
                vsc_model=models["vsc"],
                context=race,
                driver_code=request.driver,
                plans=plans,
                pit_loss_seconds=request.pit_loss_seconds,
                simulations=request.simulations,
                react_to_neutralisations=request.react_to_neutralisations,
            )
        except StrategyInputError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    frontend_dir = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if (frontend_dir / "index.html").is_file():
        app.mount(
            "/",
            StaticFiles(directory=frontend_dir, html=True),
            name="frontend",
        )
    else:
        @app.get("/")
        def frontend_not_built() -> dict[str, str]:
            raise HTTPException(
                status_code=503,
                detail="React frontend is not built. Run 'npm run build' in the frontend directory.",
            )
    return app


app = create_app()
