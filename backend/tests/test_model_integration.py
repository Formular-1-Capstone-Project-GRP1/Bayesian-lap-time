from pathlib import Path
from typing import Mapping

import pytest
from fastapi.testclient import TestClient

from backend.app.main import create_app
from backend.app.models.registry import (
    FeatureValue,
    ModelCard,
    ModelInputError,
    ModelRegistry,
    PredictionValue,
)


class _DoublePredictor:
    @property
    def feature_names(self) -> tuple[str, ...]:
        return ("value",)

    def predict(
        self, features: Mapping[str, FeatureValue]
    ) -> Mapping[str, PredictionValue]:
        value = features["value"]
        if not isinstance(value, (int, float)):
            raise TypeError("value must be numeric")
        return {"value_doubled": float(value) * 2}


def _test_card() -> ModelCard:
    return ModelCard(
        model_id="test_model",
        name="Test model",
        model_type="test",
        prediction_target="value",
        input_features=("value",),
        expected_output="value_doubled",
        training_data="test data",
        evaluation_protocol="test protocol",
        source_file="test",
        source_member="test",
        artifact_path=None,
        model_version=None,
        integration_status="test",
        blockers=(),
    )


def test_model_catalog_and_prediction_routes_report_unavailable_models(
    tmp_path: Path,
) -> None:
    client = TestClient(create_app(tmp_path, tmp_path / "registry.sqlite3"))

    catalog = client.get("/api/models")
    assert catalog.status_code == 200
    assert catalog.json()["available"] is False
    assert catalog.json()["available_count"] == 0
    assert catalog.json()["count"] == 6
    assert all(not model["available"] for model in catalog.json()["data"])

    unavailable = client.post(
        "/api/models/lap_time/predict",
        json={"features": {"LapNumber": 10}},
    )
    assert unavailable.status_code == 503
    assert "no compatible registered artifact" in unavailable.json()["detail"]

    unknown = client.post(
        "/api/models/not-a-model/predict",
        json={"features": {}},
    )
    assert unknown.status_code == 404


def test_registered_predictor_uses_a_common_validated_contract(
    tmp_path: Path,
) -> None:
    registry = ModelRegistry(
        cards=(_test_card(),),
        predictors={"test_model": _DoublePredictor()},
    )
    client = TestClient(
        create_app(tmp_path, tmp_path / "registry.sqlite3", registry)
    )

    prediction = client.post(
        "/api/models/test_model/predict",
        json={"features": {"value": 2.5, "unused": "ignored"}},
    )
    assert prediction.status_code == 200
    assert prediction.json() == {
        "model_id": "test_model",
        "model_version": None,
        "prediction": {"value_doubled": 5.0},
    }

    missing = client.post(
        "/api/models/test_model/predict",
        json={"features": {}},
    )
    assert missing.status_code == 422


def test_model_registry_rejects_non_finite_feature_values() -> None:
    registry = ModelRegistry(
        cards=(_test_card(),),
        predictors={"test_model": _DoublePredictor()},
    )

    with pytest.raises(ModelInputError, match="must be finite"):
        registry.predict("test_model", {"value": float("inf")})


def test_saved_model_artifacts_load_and_match_the_model_cards() -> None:
    project_root = Path(__file__).resolve().parents[2]
    artifact_dir = project_root / "backend" / "models" / "artifacts"
    client = TestClient(create_app(project_root / "backend" / "data"))

    catalog = client.get("/api/models")
    assert catalog.status_code == 200
    assert catalog.json()["available"] is True
    assert catalog.json()["available_count"] == 6
    assert catalog.json()["count"] == 6
    assert all(model["available"] for model in catalog.json()["data"])
    assert all("input_schema" in model for model in catalog.json()["data"])
    assert all(model["input_features"] for model in catalog.json()["data"])
    models = {model["model_id"]: model for model in catalog.json()["data"]}
    assert "Mercedes" in models["lap_time"]["input_schema"]["Team"]["enum"]
    assert "Monaco" in models["lap_time"]["input_schema"]["circuit"]["enum"]
    assert set(models["tyre_degradation"]["input_schema"]["Compound"]["enum"]) == {
        "HARD", "MEDIUM", "SOFT",
    }
    assert len(models["pit_lane_elapsed"]["input_schema"]["TrackStatus"]["enum"]) > 1
    assert artifact_dir.is_dir()
    assert len(list(artifact_dir.glob("*.joblib"))) == 6


def test_analytics_summary_uses_registered_integrated_data() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))

    response = client.get("/api/analytics/summary", params={"season": 2021})
    assert response.status_code == 200
    body = response.json()
    assert body["available"] is True
    assert body["race_count"] > 0
    assert body["lap_row_count"] > 0
    assert body["median_lap_time_seconds"] is not None
    assert isinstance(body["compounds"], list)


def test_races_report_recorded_lap_counts() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))

    response = client.get("/api/races", params={"season": 2021})
    assert response.status_code == 200
    races = {race["circuit_name"]: race for race in response.json()["data"]}
    assert races["Sakhir"]["lap_count"] == 56
    assert races["Monte Carlo"]["lap_count"] == 78
    assert all(
        isinstance(race["lap_count"], int) and race["lap_count"] > 0
        for race in response.json()["data"]
    )


def test_strategy_compare_is_explicitly_assumption_based() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))

    response = client.post(
        "/api/strategy/compare",
        json={
            "season": 2021,
            "round": 13,
            "pit_loss_seconds": 22,
            "scenarios": [
                {
                    "name": "Medium to Hard",
                    "compounds": ["MEDIUM", "HARD"],
                    "pit_stop_laps": [25],
                },
            ],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["type"] == "simplified_historical_assumption"
    assert body["race_lap_count"] > 1
    assert len(body["data"]) == 1
    assert body["data"][0]["pit_stop_count"] == 1


def test_all_saved_model_prediction_contracts() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))
    samples = {
        "lap_time": {
            "LapNumber": 10, "laps_remaining": 40, "race_progress": 0.2,
            "TyreLife": 10, "FreshTyre": 0, "AirTemp": 20,
            "TrackTemp": 30, "Humidity": 50, "Pressure": 1010,
            "WindSpeed": 2, "WindDirection": 180, "Rainfall": 0,
            "gap_ahead_s": 1, "min_since_neutral": 45, "grid_pos": 5,
            "team_grid_mean": 5, "drs_enabled": 1, "slippery_recent": 0,
            "rain_risk_pct": 0, "year": 2025, "Driver": "HAM",
            "Team": "Mercedes", "circuit": "Sakhir", "Compound": "MEDIUM",
            "reference_lap_s": 95,
        },
        "tyre_degradation": {
            "TyreLife": 10, "TyreLifeSquared": 100, "LapNumber": 10,
            "LapNumberSquared": 100, "Compound": "MEDIUM", "FreshTyre": 0,
            "location": "Sakhir", "driver_code": "HAM", "team_name": "Mercedes",
        },
        "safety_car": {
            "LapNumber": 20, "PrevLap_Avg_TyreLife": 10,
            "Prev_Yellow_Flag": 0, "Prev_Safety_Car": 0,
            "Prev_Red_Flag": 0, "Prev_VSC": 0, "Prev_VSC_Ending": 0,
            "Prev_VSC_Cooldown": 0,
        },
        "vsc": {
            "LapNumber": 20, "PrevLap_Avg_TyreLife": 10,
            "Prev_Yellow_Flag": 0, "Prev_Safety_Car": 0,
            "Prev_Red_Flag": 0, "Prev_VSC": 0, "Prev_VSC_Ending": 0,
            "Prev_VSC_Cooldown": 0,
        },
        "pit_lane_elapsed": {
            "LapNumber": 20, "TyreLife": 15, "Position": 5,
            "TrackStatus": 1, "Compound": "MEDIUM", "Team": "Mercedes",
        },
        "retirement_risk": {
            "grid_position": 5, "EarlyRaceTimedLaps": 3,
            "EarlyRaceAvgLapTime": 95, "EarlyRaceAvgTyreLife": 5,
            "EarlyRaceAvgPosition": 5, "Team": "Mercedes",
        },
    }
    for model_id, features in samples.items():
        response = client.post(
            f"/api/models/{model_id}/predict",
            json={"features": features},
        )
        assert response.status_code == 200, (model_id, response.json())
        assert response.json()["prediction"]

    invalid_compound = client.post(
        "/api/models/pit_lane_elapsed/predict",
        json={
            "features": {
                **samples["pit_lane_elapsed"],
                "Compound": "PURPLE",
            }
        },
    )
    assert invalid_compound.status_code == 422


def test_model_category_options_match_prediction_validation() -> None:
    project_root = Path(__file__).resolve().parents[2]
    client = TestClient(create_app(project_root / "backend" / "data"))
    catalog = client.get("/api/models").json()
    models = {model["model_id"]: model for model in catalog["data"]}
    track_statuses = models["pit_lane_elapsed"]["input_schema"]["TrackStatus"]["enum"]
    assert set(track_statuses).issubset({1, 2, 4, 5, 6, 7, 8})

    features = {
        "LapNumber": 20,
        "TyreLife": 15,
        "Position": 5,
        "Compound": "MEDIUM",
        "Team": "Mercedes",
    }
    valid = client.post(
        "/api/models/pit_lane_elapsed/predict",
        json={"features": {**features, "TrackStatus": track_statuses[-1]}},
    )
    assert valid.status_code == 200

    invalid = client.post(
        "/api/models/pit_lane_elapsed/predict",
        json={"features": {**features, "TrackStatus": max(track_statuses) + 1}},
    )
    assert invalid.status_code == 422
