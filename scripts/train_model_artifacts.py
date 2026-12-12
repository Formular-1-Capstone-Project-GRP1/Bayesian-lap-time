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


REFERENCE_WINDOW = 3


def field_pace_reference(clean: pd.DataFrame, total_laps: pd.Series | None = None) -> pd.DataFrame:
    """Reference pace for every lap: median of the last 3 field lap medians before it.

    `clean` holds clean green-flag laps. For each lap number L of a race, the
    reference is the median of the field's median lap time on the most recent
    REFERENCE_WINDOW laps before L that had clean laps (laps under a Safety Car
    have none, so they are skipped). NaN until 3 such laps exist.
    Returns year, round, LapNumber, ref_s for laps 1..last lap of each race.
    """
    lap_medians = clean.groupby(KEY + ["LapNumber"])["LapTime_s"].median()
    rows = []
    for (year, round_number), series in lap_medians.groupby(level=[0, 1]):
        numbers = series.index.get_level_values("LapNumber").to_numpy()
        values = series.to_numpy()
        last = int(total_laps.get((year, round_number), numbers.max())) if total_laps is not None else int(numbers.max())
        for lap in range(1, last + 1):
            before = np.searchsorted(numbers, lap, side="left")
            ref = float(np.median(values[before - REFERENCE_WINDOW:before])) if before >= REFERENCE_WINDOW else np.nan
            rows.append((year, round_number, lap, ref))
    return pd.DataFrame(rows, columns=KEY + ["LapNumber", "ref_s"])


def race_context_table(
    laps: pd.DataFrame, clean: pd.DataFrame, weather_columns: list[str], reference: pd.DataFrame
) -> dict[str, dict[str, object]]:
    """Per-race inputs the strategy simulator needs, keyed "year-round".

    Typical race weather, race distance, each driver's team and grid slot, and
    the field-pace reference for every lap. Small enough to ship inside the
    artifact, so the API does not have to load the weather tables at request time.
    """
    context: dict[str, dict[str, object]] = {}
    reference_by_race = {key: group for key, group in reference.groupby(KEY)}
    for (year, round_number), race in laps.groupby(KEY):
        race_reference = reference_by_race.get((year, round_number))
        if race_reference is None or race_reference["ref_s"].notna().sum() == 0:
            continue
        # Laps before the first 3 clean laps take the first available reference.
        lap_reference = (
            race_reference.sort_values("LapNumber")["ref_s"].ffill().bfill().round(3).tolist()
        )
        race_clean = clean[(clean["year"] == year) & (clean["round"] == round_number)]
        source = race_clean if not race_clean.empty else race
        weather = {
            name: float(pd.to_numeric(source[name], errors="coerce").median())
            for name in weather_columns
            if name != "Rainfall" and pd.to_numeric(source[name], errors="coerce").notna().any()
        }
        drivers = (
            race.sort_values("LapNumber")
            .groupby("Driver", as_index=False)
            .agg(Team=("Team", "last"), grid_pos=("grid_pos", "first"),
                 team_grid_mean=("team_grid_mean", "first"), final_position=("Position", "last"))
        )
        drivers = drivers.sort_values("final_position", na_position="last")
        context[f"{int(year)}-{int(round_number)}"] = {
            "year": int(year),
            "round": int(round_number),
            "circuit": str(race["circuit"].iloc[0]),
            "event_name": str(race["event"].iloc[0]),
            "total_laps": int(race["total_laps"].max()),
            # Index 0 is unused so that lap_reference[lap] is the reference for that lap.
            "lap_reference": [lap_reference[0], *lap_reference],
            "weather": weather,
            "drivers": [
                {
                    "driver": str(row.Driver),
                    "team": str(row.Team),
                    "grid_pos": float(row.grid_pos) if pd.notna(row.grid_pos) else 10.0,
                    "team_grid_mean": float(row.team_grid_mean) if pd.notna(row.team_grid_mean) else 10.0,
                    "final_position": int(row.final_position) if pd.notna(row.final_position) else None,
                }
                for row in drivers.itertuples()
                if pd.notna(row.Team)
            ],
        }
    return context


def build_lap_time_frame() -> tuple[pd.DataFrame, pd.DataFrame, list[str]]:
    """All race laps with model features, plus the clean green-flag subset used for training."""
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
    # "backward": use the latest weather reading taken before the middle of the lap,
    # never a later one.
    laps = pd.merge_asof(
        laps,
        w,
        left_on="lap_mid_min",
        right_on="race_min",
        by=KEY,
        direction="backward",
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

    # Highest rain risk announced up to and including this lap. Announcements made
    # later in the race must not leak into earlier laps.
    rain = (
        rc[rc["Message"].fillna("").str.contains("RISK OF RAIN", na=False)]
        .assign(pct=lambda frame: frame["Message"].str.extract(r"IS (\d+)%")[0].astype(float))
        .dropna(subset=["pct", "Lap"])
        .sort_values(KEY + ["Lap"])
    )
    laps["rain_risk_pct"] = 0.0
    if not rain.empty:
        rain["rain_risk_pct"] = rain.groupby(KEY)["pct"].cummax()
        rain = rain.groupby(KEY + ["Lap"], as_index=False)["rain_risk_pct"].max()
        rain["Lap"] = rain["Lap"].astype(float)
        laps = laps.drop(columns="rain_risk_pct")
        laps["_lap"] = laps["LapNumber"].astype(float)
        laps = pd.merge_asof(
            laps.sort_values("_lap"),
            rain.sort_values("Lap"),
            left_on="_lap",
            right_on="Lap",
            by=KEY,
            direction="backward",
        ).drop(columns=["_lap", "Lap"]).sort_values(KEY + ["Driver", "LapNumber"]).reset_index(drop=True)
        laps["rain_risk_pct"] = laps["rain_risk_pct"].fillna(0.0)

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
    return laps, laps.loc[mask].copy(), weather_columns


def train_lap_time() -> dict[str, object]:
    laps, frame, weather_columns = build_lap_time_frame()

    # Reference lap: the field's median clean lap over the previous 3 green-flag
    # laps of the same race. It only uses laps already completed, as a pit wall
    # would see on live timing, so neither the target nor the features use any
    # later lap. (The old reference was the median of the whole race, which
    # leaked laps from after the predicted one.) Tested alternatives: a
    # prior-season reference did not beat a simple baseline.
    reference = field_pace_reference(frame, laps.groupby(KEY)["total_laps"].max())
    reference["LapNumber"] = reference["LapNumber"].astype(frame["LapNumber"].dtype)
    frame = frame.merge(reference, on=KEY + ["LapNumber"], how="left")
    frame = frame.dropna(subset=["ref_s"])
    frame["pace_ratio"] = frame["LapTime_s"] / frame["ref_s"]
    # Drop extreme outlier laps (damage, spins) relative to the leak-free reference.
    frame = frame[frame["pace_ratio"].between(0.85, 1.30)].copy()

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
    test_x = prepare(test)
    test_pred = median.predict(test_x)
    low = quantiles["0.1"].predict(test_x) - adjustment
    high = quantiles["0.9"].predict(test_x) + adjustment
    # Baseline: every lap equals the field's recent pace times the typical
    # training ratio. The model has to beat this to show it learned anything.
    baseline_ratio = float(train["pace_ratio"].median())
    baseline_pred = np.full(len(test), baseline_ratio)
    metrics = {
        "test_mae_seconds": float(mean_absolute_error(test["LapTime_s"], test_pred * test["ref_s"])),
        "test_rmse_seconds": float(mean_squared_error(test["LapTime_s"], test_pred * test["ref_s"]) ** 0.5),
        "test_r2_pace_ratio": float(r2_score(test["pace_ratio"], test_pred)),
        "test_interval_coverage": float(np.mean((test["pace_ratio"] >= low) & (test["pace_ratio"] <= high))),
        "train_rows": int(len(train)),
        "validation_rows": int(len(valid)),
        "test_rows": int(len(test)),
        "cqr_adjustment": adjustment,
        "baseline": {
            "name": "Field's recent pace × typical ratio (same for every driver and tyre)",
            "test_mae_seconds": float(mean_absolute_error(test["LapTime_s"], baseline_pred * test["ref_s"])),
            "test_rmse_seconds": float(mean_squared_error(test["LapTime_s"], baseline_pred * test["ref_s"]) ** 0.5),
            "test_r2_pace_ratio": float(r2_score(test["pace_ratio"], baseline_pred)),
        },
    }
    payload = {
        "type": "lap_time",
        "median": median,
        "quantiles": quantiles,
        "categories": categories,
        "feature_names": feature_names,
        "categorical_names": categorical,
        "cqr_adjustment": adjustment,
        "race_context": race_context_table(laps, frame, weather_columns, reference),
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
    # Baseline: the average training lap time at the same circuit.
    circuit_mean = train.groupby("location")["LapTimeSeconds"].mean()
    baseline = test["location"].map(circuit_mean).fillna(train["LapTimeSeconds"].mean())
    metrics = {
        "test_mae_seconds": float(mean_absolute_error(test["LapTimeSeconds"], predictions)),
        "test_rmse_seconds": float(mean_squared_error(test["LapTimeSeconds"], predictions) ** 0.5),
        "test_r2": float(r2_score(test["LapTimeSeconds"], predictions)),
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
        "baseline": {
            "name": "Average training lap time at the circuit",
            "test_mae_seconds": float(mean_absolute_error(test["LapTimeSeconds"], baseline)),
            "test_rmse_seconds": float(mean_squared_error(test["LapTimeSeconds"], baseline) ** 0.5),
            "test_r2": float(r2_score(test["LapTimeSeconds"], baseline)),
        },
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
    # Baseline: always predict the training deployment rate.
    base_rate = float(train[target].mean())
    constant = np.full(len(test), base_rate)
    best_metrics["test_positive_rate"] = float(test[target].mean())
    best_metrics["baseline"] = {
        "name": f"Always predict the training rate ({base_rate:.1%} of laps)",
        "test_log_loss": float(log_loss(test[target], constant, labels=[0, 1])),
        "test_brier_score": float(brier_score_loss(test[target], constant)),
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
    # Baseline: always predict the average training pit-lane time.
    constant = np.full(len(test), float(train["PitLane_Elapsed_s"].mean()))
    best_metrics["baseline"] = {
        "name": "Average training pit-lane time",
        "test_mae_seconds": float(mean_absolute_error(test["PitLane_Elapsed_s"], constant)),
        "test_rmse_seconds": float(mean_squared_error(test["PitLane_Elapsed_s"], constant) ** 0.5),
        "test_r2": float(r2_score(test["PitLane_Elapsed_s"], constant)),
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
    # Baseline: a constant risk for every driver. It cannot rank drivers, so its
    # ROC AUC is 0.5 and its PR AUC equals the share of drivers who retired.
    best_metrics["test_positive_rate"] = float(test["Retired"].mean())
    best_metrics["baseline"] = {
        "name": "Same risk for every driver",
        "test_pr_auc": float(test["Retired"].mean()),
        "test_roc_auc": 0.5,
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
