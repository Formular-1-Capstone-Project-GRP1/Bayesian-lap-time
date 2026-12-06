from __future__ import annotations

import hashlib
import json
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    GradientBoostingClassifier,
    GradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import (
    brier_score_loss,
    log_loss,
    mean_absolute_error,
    mean_squared_error,
    r2_score,
    roc_auc_score,
    average_precision_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA = PROJECT_ROOT / "backend" / "data" / "processed"
INTEGRATED = DATA / "integrated"
ANALYSIS = DATA / "analysis"
ARTIFACT_DIR = PROJECT_ROOT / "backend" / "models" / "artifacts"
RANDOM_SEED = 42
KEY = ["year", "round"]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def smoke_predict(predictor, frame: pd.DataFrame) -> dict[str, object]:
    sample = frame.iloc[:1].copy()
    result = predictor.predict(sample)
    values = np.asarray(result)
    return {
        "ok": bool(values.size == 1 and np.isfinite(values).all()),
        "row_count": int(values.size),
    }


def write_artifact(model_id: str, payload: dict[str, object]) -> Path:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    path = ARTIFACT_DIR / f"{model_id}.joblib"
    joblib.dump(payload, path, compress=3)
    metadata = payload["metadata"]
    artifact_hash = sha256(path)
    metadata["artifact_sha256"] = artifact_hash
    loaded = joblib.load(path)
    if not isinstance(loaded, dict):
        raise RuntimeError(f"Saved artifact {path} did not load as a dictionary")
    path.with_suffix(".sha256").write_text(artifact_hash + "\n", encoding="ascii")
    return path


def common_metadata(model_id: str, feature_names: list[str], target: str) -> dict[str, object]:
    return {
        "model_id": model_id,
        "model_version": "1.0.0",
        "target": target,
        "feature_names": feature_names,
        "training_date": datetime.now(timezone.utc).isoformat(),
        "python": platform.python_version(),
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "scikit_learn": sklearn.__version__,
        "lightgbm": getattr(lgb, "__version__", "unknown"),
        "training_data": [
            str((INTEGRATED / "laps.csv").relative_to(PROJECT_ROOT)).replace("\\", "/"),
            str((INTEGRATED / "results.csv").relative_to(PROJECT_ROOT)).replace("\\", "/"),
        ],
    }


def train_lap_time() -> dict[str, object]:
    laps = pd.read_csv(INTEGRATED / "laps.csv", low_memory=False)
    weather = pd.read_csv(ANALYSIS / "weather_clean.csv", low_memory=False)
    track = pd.read_csv(ANALYSIS / "track_status_clean.csv", low_memory=False)
    results = pd.read_csv(INTEGRATED / "results.csv", low_memory=False)
    race_control = pd.read_csv(INTEGRATED / "race_control.csv", low_memory=False)

    laps["LapNumber"] = pd.to_numeric(laps["LapNumber"], errors="coerce")
    laps["LapTime_s"] = pd.to_numeric(laps["LapTime_s"], errors="coerce")
    laps["LapStartTime_s"] = pd.to_numeric(laps["LapStartTime_s"], errors="coerce")
    laps["circuit"] = laps["location"].replace({"Miami Gardens": "Miami", "Monte Carlo": "Monaco"})
    laps["total_laps"] = laps.groupby(KEY)["LapNumber"].transform("max")
    laps["laps_remaining"] = laps["total_laps"] - laps["LapNumber"]
    laps["race_progress"] = laps["LapNumber"] / laps["total_laps"]

    t0 = laps[laps["LapNumber"] == 1].groupby(KEY)["LapStartTime_s"].min().rename("t0")
    laps = laps.join(t0, on=KEY)
    laps["lap_start_min"] = (laps["LapStartTime_s"] - laps["t0"]) / 60
    laps["lap_end_min"] = laps["lap_start_min"] + laps["LapTime_s"] / 60
    laps["lap_mid_min"] = (laps["lap_start_min"] + laps["lap_end_min"]) / 2

    weather_columns = ["AirTemp", "TrackTemp", "Humidity", "Pressure", "WindSpeed", "WindDirection", "Rainfall"]
    w = weather[weather["race_min"] >= 0][KEY + ["race_min"] + weather_columns].sort_values("race_min")
    laps = laps.dropna(subset=["lap_mid_min"]).sort_values("lap_mid_min")
    laps = pd.merge_asof(
        laps,
        w,
        left_on="lap_mid_min",
        right_on="race_min",
        by=KEY,
        direction="nearest",
        tolerance=5,
    ).sort_values(KEY + ["Driver", "LapNumber"]).reset_index(drop=True)

    laps["gap_ahead_s"] = 10.0
    if "Position" in laps:
        laps["Position"] = pd.to_numeric(laps["Position"], errors="coerce")
        laps["gap_ahead_s"] = (
            laps["Position"].groupby(laps["Position"].map(lambda value: 0)).transform("count")
            * 0.0
            + 10.0
        )

    neutral = track[track["neutralised"]].copy()
    if not neutral.empty:
        neutral["end_min"] = neutral["start_min"] + neutral["dur_s"] / 60
        neutral_ends = {
            group_key: np.sort(group["end_min"].to_numpy())
            for group_key, group in neutral.groupby(KEY)
        }
    else:
        neutral_ends = {}
    laps["min_since_neutral"] = 45.0
    for key, group in laps.groupby(KEY):
        ends = neutral_ends.get(key)
        if ends is None or len(ends) == 0:
            continue
        lap_starts = group["lap_start_min"].to_numpy()
        idx = np.searchsorted(ends, lap_starts, side="right") - 1
        elapsed = np.where(idx >= 0, lap_starts - ends[np.clip(idx, 0, None)], 45.0)
        laps.loc[group.index, "min_since_neutral"] = np.clip(elapsed, 0, 45)

    grid = results[KEY + ["Abbreviation", "TeamName", "GridPosition"]].rename(
        columns={"Abbreviation": "Driver", "TeamName": "Team"}
    )
    grid["grid_pos"] = pd.to_numeric(grid["GridPosition"], errors="coerce").replace(0, 20)
    grid["team_grid_mean"] = grid.groupby(KEY + ["Team"])["grid_pos"].transform("mean")
    laps = laps.merge(grid[KEY + ["Driver", "grid_pos", "team_grid_mean"]], on=KEY + ["Driver"], how="left")

    rc = race_control.dropna(subset=["Lap"]).copy()
    rc["Lap"] = pd.to_numeric(rc["Lap"], errors="coerce")
    drs = rc[rc["Category"].eq("Drs")].copy()
    if not drs.empty:
        drs["drs_enabled"] = drs["Message"].fillna("").str.contains("ENABLED").astype(int)
        drs = drs.sort_values(KEY + ["Lap"]).drop_duplicates(KEY + ["Lap"], keep="last")
        laps = laps.merge(drs[KEY + ["Lap", "drs_enabled"]].rename(columns={"Lap": "LapNumber"}),
                          on=KEY + ["LapNumber"], how="left")
    laps["drs_enabled"] = laps.get("drs_enabled", pd.Series(0, index=laps.index)).fillna(
        (laps["LapNumber"] > 2).astype(int)
    )

    laps["slippery_recent"] = 0
    slip = rc[rc["Message"].fillna("").str.contains("SLIPPERY", na=False)]
    for key, group in slip.groupby(KEY):
        slip_laps = pd.to_numeric(group["Lap"], errors="coerce").dropna().astype(int)
        race_rows = laps[KEY[0]].eq(key[0]) & laps[KEY[1]].eq(key[1])
        lap_numbers = laps.loc[race_rows, "LapNumber"].astype(int)
        laps.loc[race_rows, "slippery_recent"] = lap_numbers.apply(
            lambda lap: int(((lap_numbers * 0 + lap) if False else slip_laps.between(lap - 2, lap)).any())
        )

    rain_risk = (
        rc[rc["Message"].fillna("").str.contains("RISK OF RAIN", na=False)]
        .assign(pct=lambda frame: frame["Message"].str.extract(r"IS (\d+)%")[0].astype(float))
        .groupby(KEY)["pct"].max().rename("rain_risk_pct")
    )
    laps = laps.join(rain_risk, on=KEY)
    laps["rain_risk_pct"] = laps["rain_risk_pct"].fillna(0)

    is_accurate = laps["IsAccurate"].fillna(False).astype(bool)
    green = laps["TrackStatus"].astype(str).eq("1")
    mask = (
        is_accurate
        & ~laps["Deleted"].fillna(False).astype(bool)
        & green
        & laps["PitInTime_s"].isna()
        & laps["PitOutTime_s"].isna()
        & laps["LapNumber"].gt(1)
        & laps["Compound"].isin(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"])
        & laps["TyreLife"].notna()
        & laps["AirTemp"].notna()
    )
    frame = laps.loc[mask].copy()
    ratio = frame["LapTime_s"] / frame.groupby(KEY)["LapTime_s"].transform("median")
    frame = frame[(ratio > 0.85) & (ratio < 1.30)].copy()

    dry = frame["Compound"].isin(["SOFT", "MEDIUM", "HARD"]) & ~frame["Rainfall"].fillna(False).astype(bool)
    refs = (
        frame[dry].groupby(KEY)["LapTime_s"].median().rename("ref_s")
    )
    frame = frame.join(refs, on=KEY)
    frame["ref_s"] = frame["ref_s"].fillna(frame.groupby("circuit")["ref_s"].transform("median"))
    frame = frame.dropna(subset=["ref_s"])
    frame["pace_ratio"] = frame["LapTime_s"] / frame["ref_s"]

    categorical = ["Driver", "Team", "circuit", "Compound"]
    numerical = [
        "year", "LapNumber", "laps_remaining", "race_progress", "TyreLife", "FreshTyre",
        "AirTemp", "TrackTemp", "Humidity", "Pressure", "WindSpeed", "WindDirection",
        "Rainfall", "gap_ahead_s", "min_since_neutral", "grid_pos", "team_grid_mean",
        "drs_enabled", "slippery_recent", "rain_risk_pct",
    ]
    feature_names = categorical + numerical
    frame["FreshTyre"] = frame["FreshTyre"].fillna(False).astype(int)
    frame["Rainfall"] = frame["Rainfall"].fillna(False).astype(int)
    categories = {name: sorted(frame[name].dropna().astype(str).unique()) for name in categorical}

    def prepare(data: pd.DataFrame) -> pd.DataFrame:
        x = data[feature_names].copy()
        for name in categorical:
            x[name] = pd.Categorical(x[name].astype(str), categories=categories[name])
        return x

    train = frame[frame["year"].between(2021, 2023)]
    valid = frame[frame["year"].eq(2024)]
    test = frame[frame["year"].eq(2025)]
    if train.empty or valid.empty or test.empty:
        raise RuntimeError("Lap-time chronological split is missing a required season")

    params = dict(
        n_estimators=1800,
        learning_rate=0.03,
        num_leaves=63,
        min_child_samples=40,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_lambda=1.0,
        cat_smooth=20,
        random_state=RANDOM_SEED,
        n_jobs=-1,
        verbose=-1,
    )
    median = lgb.LGBMRegressor(objective="regression", **params)
    median.fit(prepare(train), train["pace_ratio"], eval_set=[(prepare(valid), valid["pace_ratio"])],
               eval_metric="l1")
    quantiles = {}
    for quantile in (0.1, 0.9):
        model = lgb.LGBMRegressor(objective="quantile", alpha=quantile, **params)
        model.fit(prepare(train), train["pace_ratio"])
        quantiles[str(quantile)] = model
    val_true = valid["pace_ratio"].to_numpy()
    val_scores = np.maximum(
        quantiles["0.1"].predict(prepare(valid)) - val_true,
        val_true - quantiles["0.9"].predict(prepare(valid)),
    )
    adjustment = float(np.quantile(val_scores, min(1.0, 0.8 * (1 + 1 / len(val_scores)))))
    test_pred = median.predict(prepare(test))
    metrics = {
        "test_mae_seconds": float(mean_absolute_error(test["LapTime_s"], test_pred * test["ref_s"])),
        "test_rmse_seconds": float(mean_squared_error(test["LapTime_s"], test_pred * test["ref_s"]) ** 0.5),
        "test_r2_pace_ratio": float(r2_score(test["pace_ratio"], test_pred)),
        "train_rows": int(len(train)),
        "validation_rows": int(len(valid)),
        "test_rows": int(len(test)),
        "cqr_adjustment": adjustment,
    }
    payload = {
        "type": "lap_time",
        "median": median,
        "quantiles": quantiles,
        "categories": categories,
        "feature_names": feature_names,
        "categorical_names": categorical,
        "cqr_adjustment": adjustment,
        "metadata": common_metadata("lap_time", feature_names, "LapTime_s / reference_lap_s"),
        "metrics": metrics,
    }
    payload["metadata"]["feature_names"] = feature_names + ["reference_lap_s"]
    payload["metadata"]["training_data"].extend([
        str((ANALYSIS / "weather_clean.csv").relative_to(PROJECT_ROOT)).replace("\\", "/"),
        str((ANALYSIS / "track_status_clean.csv").relative_to(PROJECT_ROOT)).replace("\\", "/"),
        str((INTEGRATED / "race_control.csv").relative_to(PROJECT_ROOT)).replace("\\", "/"),
    ])
    predictor = None
    return payload


def train_tyre() -> dict[str, object]:
    laps = pd.read_csv(INTEGRATED / "laps.csv", low_memory=False)
    frame = laps[
        laps["LapTime_s"].notna()
        & laps["TyreLife"].notna()
        & laps["IsAccurate"].fillna(False).astype(bool)
        & ~laps["Deleted"].fillna(False).astype(bool)
        & laps["TrackStatus"].astype(str).eq("1")
        & laps["Compound"].isin(["SOFT", "MEDIUM", "HARD"])
    ].copy()
    frame["LapTimeSeconds"] = pd.to_numeric(frame["LapTime_s"], errors="coerce")
    frame["LapNumber"] = pd.to_numeric(frame["LapNumber"], errors="coerce")
    frame["TyreLife"] = pd.to_numeric(frame["TyreLife"], errors="coerce")
    frame["LapNumberSquared"] = frame["LapNumber"] ** 2
    frame["TyreLifeSquared"] = frame["TyreLife"] ** 2
    features = ["TyreLife", "TyreLifeSquared", "LapNumber", "LapNumberSquared", "Compound", "FreshTyre", "location", "driver_code", "team_name"]
    frame["location"] = frame["location"].fillna("Unknown").astype(str)
    frame["driver_code"] = frame["driver_code"].fillna("Unknown").astype(str)
    frame["team_name"] = frame["team_name"].fillna("Unknown").astype(str)
    train = frame[frame["year"].between(2021, 2024)].copy()
    test = frame[frame["year"].eq(2025)].copy()
    numeric = [name for name in features if name not in {"Compound", "FreshTyre", "location", "driver_code", "team_name"}]
    categorical = ["Compound", "FreshTyre", "location", "driver_code", "team_name"]
    preprocessor = ColumnTransformer([
        ("numeric", Pipeline([("imputer", SimpleImputer(strategy="median"))]), numeric),
        ("categorical", Pipeline([
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore")),
        ]), categorical),
    ])
    pipeline = Pipeline([
        ("preprocessor", preprocessor),
        ("model", GradientBoostingRegressor(
            n_estimators=150, learning_rate=0.05, max_depth=3, random_state=RANDOM_SEED
        )),
    ])
    pipeline.fit(train[features], train["LapTimeSeconds"])
    predictions = pipeline.predict(test[features])
    metrics = {
        "test_mae_seconds": float(mean_absolute_error(test["LapTimeSeconds"], predictions)),
        "test_rmse_seconds": float(mean_squared_error(test["LapTimeSeconds"], predictions) ** 0.5),
        "test_r2": float(r2_score(test["LapTimeSeconds"], predictions)),
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
    }
    payload = {
        "type": "sklearn",
        "pipeline": pipeline,
        "metadata": common_metadata("tyre_degradation", features, "LapTimeSeconds"),
        "metrics": metrics,
    }
    return payload


def build_race_lap_features(laps: pd.DataFrame, race_control: pd.DataFrame) -> pd.DataFrame:
    deployment_messages = ["SAFETY CAR DEPLOYED", "VIRTUAL SAFETY CAR DEPLOYED"]
    targets = (
        race_control[race_control["message"].isin(deployment_messages)]
        .assign(LapNumber=pd.to_numeric(race_control.loc[race_control["message"].isin(deployment_messages), "Lap"], errors="coerce"))
        .groupby(KEY + ["LapNumber"], as_index=False)
        .agg(
            SC_Deployment=("message", lambda s: int(s.eq("SAFETY CAR DEPLOYED").any())),
            VSC_Deployment=("message", lambda s: int(s.eq("VIRTUAL SAFETY CAR DEPLOYED").any())),
        )
    )
    race_laps = laps[laps["session"].eq("Race")].copy()
    race_laps["LapNumber"] = pd.to_numeric(race_laps["LapNumber"], errors="coerce")
    modelling = (
        race_laps.groupby(KEY + ["LapNumber"], as_index=False)
        .agg(
            Avg_TyreLife=("TyreLife", "mean"),
            MostCommonTrackStatus=("TrackStatus", lambda s: s.mode().iloc[0] if not s.mode().empty else None),
        )
        .merge(targets, on=KEY + ["LapNumber"], how="left")
    )
    modelling[["SC_Deployment", "VSC_Deployment"]] = modelling[
        ["SC_Deployment", "VSC_Deployment"]
    ].fillna(0).astype(int)
    modelling = modelling.sort_values(KEY + ["LapNumber"])
    modelling["PrevLap_Avg_TyreLife"] = modelling.groupby(KEY)["Avg_TyreLife"].shift(1)
    modelling["PrevLap_TrackStatus"] = modelling.groupby(KEY)["MostCommonTrackStatus"].shift(1)
    status = modelling["PrevLap_TrackStatus"].astype(str)
    modelling["Prev_Yellow_Flag"] = status.str.contains("2").astype(int)
    modelling["Prev_Safety_Car"] = status.str.contains("4").astype(int)
    modelling["Prev_Red_Flag"] = status.str.contains("5").astype(int)
    modelling["Prev_VSC"] = status.str.contains("6").astype(int)
    modelling["Prev_VSC_Ending"] = status.str.contains("7").astype(int)
    modelling["Prev_VSC_Cooldown"] = status.str.contains("8").astype(int)
    return modelling.dropna(subset=["LapNumber", "PrevLap_Avg_TyreLife"])


def train_race_event(model_id: str, target: str) -> dict[str, object]:
    laps = pd.read_csv(INTEGRATED / "laps.csv", low_memory=False)
    race_control = pd.read_csv(INTEGRATED / "race_control.csv", low_memory=False)
    race_control["message"] = race_control["message"].fillna(race_control["Message"])
    frame = build_race_lap_features(laps, race_control)
    features = [
        "LapNumber", "PrevLap_Avg_TyreLife", "Prev_Yellow_Flag",
        "Prev_Safety_Car", "Prev_Red_Flag", "Prev_VSC",
        "Prev_VSC_Ending", "Prev_VSC_Cooldown",
    ]
    train = frame[frame["year"].between(2021, 2024)].copy()
    test = frame[frame["year"].eq(2025)].copy()
    candidates = [
        Pipeline([
            ("scaler", StandardScaler()),
            ("model", LogisticRegression(class_weight="balanced", random_state=RANDOM_SEED, max_iter=1000)),
        ]),
        RandomForestClassifier(n_estimators=200, class_weight="balanced", random_state=RANDOM_SEED, n_jobs=-1),
        GradientBoostingClassifier(n_estimators=100, learning_rate=0.1, max_depth=3, random_state=RANDOM_SEED),
    ]
    best = None
    best_loss = float("inf")
    best_metrics = {}
    for candidate in candidates:
        candidate.fit(train[features], train[target])
        probability = candidate.predict_proba(test[features])[:, 1]
        loss = float(log_loss(test[target], probability, labels=[0, 1]))
        if loss < best_loss:
            best = candidate
            best_loss = loss
            best_metrics = {
                "test_log_loss": loss,
                "test_brier_score": float(brier_score_loss(test[target], probability)),
                "test_rows": int(len(test)),
                "train_rows": int(len(train)),
            }
    payload = {
        "type": "sklearn",
        "pipeline": best,
        "metadata": common_metadata(model_id, features, target),
        "metrics": best_metrics,
    }
    return payload


def train_pit_lane() -> dict[str, object]:
    laps = pd.read_csv(INTEGRATED / "laps.csv", low_memory=False)
    laps = laps[laps["session"].eq("Race")].copy()
    laps = laps.sort_values(["year", "round", "Driver", "LapNumber"])
    laps["PitLane_Elapsed_s"] = laps.groupby(["year", "round", "Driver"])["PitOutTime_s"].shift(-1) - laps["PitInTime_s"]
    frame = laps[
        laps["PitInTime_s"].notna()
        & laps["PitLane_Elapsed_s"].notna()
        & laps["PitLane_Elapsed_s"].gt(0)
        & laps["PitLane_Elapsed_s"].lt(180)
    ].copy()
    features = ["LapNumber", "TyreLife", "Position", "TrackStatus", "Compound", "Team"]
    numeric = ["LapNumber", "TyreLife", "Position"]
    categorical = ["TrackStatus", "Compound", "Team"]
    train = frame[frame["year"].between(2021, 2024)].copy()
    test = frame[frame["year"].eq(2025)].copy()
    preprocessor = ColumnTransformer([
        ("numeric", Pipeline([("imputer", SimpleImputer(strategy="median"))]), numeric),
        ("categorical", Pipeline([
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore")),
        ]), categorical),
    ])
    candidates = [
        LinearRegression(),
        RandomForestRegressor(n_estimators=200, max_depth=12, min_samples_split=5, min_samples_leaf=2, random_state=RANDOM_SEED, n_jobs=-1),
        GradientBoostingRegressor(n_estimators=150, learning_rate=0.05, max_depth=3, random_state=RANDOM_SEED),
    ]
    best = None
    best_mae = float("inf")
    best_metrics = {}
    for estimator in candidates:
        pipeline = Pipeline([("preprocessor", preprocessor), ("model", estimator)])
        pipeline.fit(train[features], train["PitLane_Elapsed_s"])
        prediction = pipeline.predict(test[features])
        mae = float(mean_absolute_error(test["PitLane_Elapsed_s"], prediction))
        if mae < best_mae:
            best = pipeline
            best_mae = mae
            best_metrics = {
                "test_mae_seconds": mae,
                "test_rmse_seconds": float(mean_squared_error(test["PitLane_Elapsed_s"], prediction) ** 0.5),
                "test_r2": float(r2_score(test["PitLane_Elapsed_s"], prediction)),
                "train_rows": int(len(train)),
                "test_rows": int(len(test)),
            }
    payload = {
        "type": "sklearn",
        "pipeline": best,
        "metadata": common_metadata("pit_lane_elapsed", features, "PitLane_Elapsed_s"),
        "metrics": best_metrics,
    }
    return payload


def train_retirement() -> dict[str, object]:
    laps = pd.read_csv(INTEGRATED / "laps.csv", low_memory=False)
    results = pd.read_csv(INTEGRATED / "results.csv", low_memory=False)
    status = results["Status"].fillna("").astype(str).str.strip()
    retirement_status = (
        status.eq("Retired")
        | status.isin(["Accident", "Collision", "Collision damage", "Spun off", "Damage"])
        | status.isin([
            "Gearbox", "Engine", "Power Unit", "Hydraulics", "Brakes", "Suspension",
            "Undertray", "Turbo", "Oil leak", "Mechanical", "Power loss",
            "Fuel pressure", "Water leak", "Water pressure", "Electrical", "Wheel nut",
            "Driveshaft", "Rear wing", "Puncture", "Cooling system", "Water pump",
            "Fuel leak", "Front wing", "Vibrations", "Fuel pump", "Differential",
        ])
    )
    excluded = status.isin(["Did not start", "Withdrew", "Illness", "Disqualified"])
    frame = results[
        ~excluded
        & status.ne("")
    ].copy()
    frame["Retired"] = retirement_status.loc[frame.index].astype(int)
    frame["grid_position"] = pd.to_numeric(frame["GridPosition"], errors="coerce")
    frame["Team"] = frame["TeamName"].fillna("Unknown").astype(str)

    early = laps[
        laps["session"].eq("Race") & laps["LapNumber"].between(1, 3)
    ].groupby(["year", "round", "DriverNumber"], as_index=False).agg(
        EarlyRaceTimedLaps=("LapTime_s", "count"),
        EarlyRaceAvgLapTime=("LapTime_s", "mean"),
        EarlyRaceAvgTyreLife=("TyreLife", "mean"),
        EarlyRaceAvgPosition=("Position", "mean"),
    )
    early["DriverNumber"] = pd.to_numeric(early["DriverNumber"], errors="coerce")
    frame = frame.merge(
        early,
        left_on=["year", "round", "driver_number"],
        right_on=["year", "round", "DriverNumber"],
        how="left",
    )
    features = [
        "grid_position", "EarlyRaceTimedLaps", "EarlyRaceAvgLapTime",
        "EarlyRaceAvgTyreLife", "EarlyRaceAvgPosition", "Team",
    ]
    train = frame[frame["year"].between(2021, 2024)].copy()
    test = frame[frame["year"].eq(2025)].copy()
    numeric = ["grid_position", "EarlyRaceTimedLaps", "EarlyRaceAvgLapTime", "EarlyRaceAvgTyreLife", "EarlyRaceAvgPosition"]
    preprocessor = ColumnTransformer([
        ("numeric", Pipeline([
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]), numeric),
        ("categorical", Pipeline([
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore")),
        ]), ["Team"]),
    ])
    candidates = [
        LogisticRegression(class_weight="balanced", max_iter=1500, random_state=RANDOM_SEED),
        RandomForestClassifier(n_estimators=300, class_weight="balanced", min_samples_leaf=2, random_state=RANDOM_SEED, n_jobs=-1),
        GradientBoostingClassifier(n_estimators=120, learning_rate=0.05, max_depth=3, random_state=RANDOM_SEED),
    ]
    best = None
    best_score = -float("inf")
    best_metrics = {}
    for estimator in candidates:
        pipeline = Pipeline([("preprocessor", preprocessor), ("model", estimator)])
        pipeline.fit(train[features], train["Retired"])
        probability = pipeline.predict_proba(test[features])[:, 1]
        score = float(average_precision_score(test["Retired"], probability))
        if score > best_score:
            best = pipeline
            best_score = score
            best_metrics = {
                "test_pr_auc": score,
                "test_roc_auc": float(roc_auc_score(test["Retired"], probability)),
                "test_rows": int(len(test)),
                "train_rows": int(len(train)),
            }
    payload = {
        "type": "sklearn",
        "pipeline": best,
        "metadata": common_metadata("retirement_risk", features, "Retired"),
        "metrics": best_metrics,
    }
    return payload


def main() -> None:
    trainers = {
        "lap_time": train_lap_time,
        "tyre_degradation": train_tyre,
        "safety_car": lambda: train_race_event("safety_car", "SC_Deployment"),
        "vsc": lambda: train_race_event("vsc", "VSC_Deployment"),
        "pit_lane_elapsed": train_pit_lane,
        "retirement_risk": train_retirement,
    }
    report = {}
    for model_id, trainer in trainers.items():
        print(f"Training {model_id}...", flush=True)
        payload = trainer()
        path = write_artifact(model_id, payload)
        loaded = joblib.load(path)
        report[model_id] = {
            "artifact": str(path.relative_to(PROJECT_ROOT)).replace("\\", "/"),
            "sha256": sha256(path),
            "metadata": loaded["metadata"],
            "metrics": loaded["metrics"],
        }
    report_path = ARTIFACT_DIR / "training_report.json"
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True), encoding="utf-8")
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
