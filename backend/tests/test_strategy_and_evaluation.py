import importlib.util
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.app.main import create_app

PROJECT_ROOT = Path(__file__).resolve().parents[2]

PLANS = [
    {"name": "One-stop", "compounds": ["MEDIUM", "HARD"], "pit_stop_laps": [20]},
    {"name": "Two-stop", "compounds": ["SOFT", "HARD", "MEDIUM"], "pit_stop_laps": [15, 38]},
]


@pytest.fixture(scope="module")
def client() -> TestClient:
    return TestClient(create_app(PROJECT_ROOT / "backend" / "data"))


def _training_script():
    path = PROJECT_ROOT / "scripts" / "train_model_artifacts.py"
    spec = importlib.util.spec_from_file_location("train_model_artifacts", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_field_pace_reference_only_uses_earlier_laps() -> None:
    script = _training_script()
    laps = pd.DataFrame({
        "year": 2024, "round": 1,
        "LapNumber": [1, 2, 3, 4, 5, 6] * 2,
        "LapTime_s": [100.0, 99.0, 98.0, 97.0, 96.0, 95.0] * 2,
    })
    reference = script.field_pace_reference(laps).set_index("LapNumber")["ref_s"]
    assert reference.loc[1:3].isna().all()          # fewer than 3 earlier laps
    assert reference.loc[4] == 99.0                 # median of laps 1-3
    assert reference.loc[6] == 97.0                 # median of laps 3-5

    # Changing a later lap must not change the reference of any earlier lap.
    changed = laps.copy()
    changed.loc[changed["LapNumber"] == 6, "LapTime_s"] = 500.0
    after = script.field_pace_reference(changed).set_index("LapNumber")["ref_s"]
    pd.testing.assert_series_equal(reference, after)


def test_every_model_reports_test_scores_against_a_baseline(client: TestClient) -> None:
    models = {model["model_id"]: model for model in client.get("/api/models").json()["data"]}
    for model_id, model in models.items():
        evaluation = model["evaluation"]
        assert evaluation and evaluation["baseline"]["name"], model_id
    lap = models["lap_time"]["evaluation"]
    assert lap["test_mae_seconds"] < lap["baseline"]["test_mae_seconds"]
    assert 0.7 <= lap["test_interval_coverage"] <= 0.9


def test_lap_time_reference_lookup(client: TestClient) -> None:
    found = client.get("/api/models/lap_time/reference", params={"season": 2024, "circuit": "Sakhir", "lap": 30})
    assert found.status_code == 200
    assert 80 < found.json()["reference_lap_s"] < 120
    missing = client.get("/api/models/lap_time/reference", params={"season": 2024, "circuit": "Nowhere", "lap": 30})
    assert missing.status_code == 404


def test_strategy_context_lists_drivers_winner_first(client: TestClient) -> None:
    response = client.get("/api/strategy/context", params={"season": 2024, "round": 1})
    assert response.status_code == 200
    body = response.json()
    assert body["total_laps"] == 57
    assert body["drivers"][0]["final_position"] == 1


def test_strategy_simulation_is_model_based_and_repeatable(client: TestClient) -> None:
    request = {"season": 2024, "round": 1, "pit_loss_seconds": 22, "simulations": 200, "scenarios": PLANS}
    first = client.post("/api/strategy/simulate", json=request)
    assert first.status_code == 200
    body = first.json()
    assert body["type"] == "model_based_monte_carlo"
    assert sum(plan["win_probability"] for plan in body["data"]) == pytest.approx(1.0)
    for plan in body["data"]:
        assert len(plan["lap_times_seconds"]) == 57
        assert plan["p10_total_seconds"] <= plan["median_total_seconds"] <= plan["p90_total_seconds"]
    # Same seed and inputs give the same answer.
    assert client.post("/api/strategy/simulate", json=request).json()["data"] == body["data"]


def test_strategy_simulation_rejects_bad_plans_and_flags_rule_breaks(client: TestClient) -> None:
    bad = {"season": 2024, "round": 1, "scenarios": [{"name": "X", "compounds": ["SOFT", "HARD"], "pit_stop_laps": [80]}]}
    assert client.post("/api/strategy/simulate", json=bad).status_code == 422
    single = {"season": 2024, "round": 1, "simulations": 50,
              "scenarios": [{"name": "Hard only", "compounds": ["HARD", "HARD"], "pit_stop_laps": [28]}]}
    plan = client.post("/api/strategy/simulate", json=single).json()["data"][0]
    assert plan["warnings"]
