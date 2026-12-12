from __future__ import annotations

import hashlib
import math
from pathlib import Path
from dataclasses import asdict, dataclass, field
from typing import Mapping, Protocol, Sequence

import joblib
import pandas as pd


FeatureValue = str | int | float | bool | None
PredictionValue = str | int | float | bool | None


@dataclass(frozen=True)
class ModelCard:
    model_id: str
    name: str
    model_type: str
    prediction_target: str
    input_features: tuple[str, ...]
    expected_output: str
    training_data: str
    evaluation_protocol: str
    source_file: str
    source_member: str
    artifact_path: str | None
    model_version: str | None
    integration_status: str
    blockers: tuple[str, ...]
    input_schema: dict[str, dict[str, object]] = field(default_factory=dict)


class Predictor(Protocol):
    @property
    def feature_names(self) -> tuple[str, ...]: ...

    def predict(
        self, features: Mapping[str, FeatureValue]
    ) -> Mapping[str, PredictionValue]: ...


MODEL_CARDS = (
    ModelCard(
        model_id="lap_time",
        name="Lap-time pace prediction",
        model_type="LightGBM regression and quantile regression",
        prediction_target="pace_ratio = LapTime_s / reference_lap_s",
        input_features=(
            "Driver",
            "Team",
            "circuit",
            "Compound",
            "year",
            "LapNumber",
            "laps_remaining",
            "race_progress",
            "TyreLife",
            "FreshTyre",
            "AirTemp",
            "TrackTemp",
            "Humidity",
            "Pressure",
            "WindSpeed",
            "WindDirection",
            "Rainfall",
            "gap_ahead_s",
            "min_since_neutral",
            "grid_pos",
            "team_grid_mean",
            "drs_enabled",
            "slippery_recent",
            "rain_risk_pct",
            "reference_lap_s",
        ),
        expected_output="Predicted next-lap time and P10/P90 interval in seconds.",
        training_data=(
            "Integrated laps joined with analysis weather, track status, results, "
            "and race-control data; 2021-2023 training, 2024 validation, 2025 test."
        ),
        evaluation_protocol=(
            "Chronological split. MAE/RMSE in seconds, pace-ratio R2 and P10-P90 "
            "interval coverage on the 2025 test season, compared with a baseline "
            "that predicts the field's recent pace for every driver."
        ),
        source_file="notebooks/models/lap_time_prediction_model.ipynb",
        source_member="Not documented",
        artifact_path="backend/models/artifacts/lap_time.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "This is a next-lap model: reference_lap_s is the field's median clean lap over the previous 3 green-flag laps, as seen on live timing. The app fills it in for recorded races.",
            "It cannot predict the pace level of a race before it starts; that needs laps already run.",
            "Weather, track status and rain risk are only taken from information available before or during the predicted lap.",
        ),
    ),
    ModelCard(
        model_id="tyre_degradation",
        name="Tyre degradation experiment",
        model_type=(
            "Three scikit-learn LinearRegression variants: baseline, "
            "compound-specific linear age, and compound-specific quadratic age."
        ),
        prediction_target="LapTimeSeconds",
        input_features=(
            "TyreLife",
            "TyreLifeSquared",
            "LapNumber",
            "LapNumberSquared",
            "Compound",
            "FreshTyre",
            "location",
            "driver_code",
            "team_name",
        ),
        expected_output="Predicted absolute lap time in seconds.",
        training_data=(
            "Integrated laps filtered to dry compounds, accurate non-deleted "
            "laps, and green-flag status; race-group 80/20 split across seasons."
        ),
        evaluation_protocol="MAE, RMSE, and R2 on the held-out race groups.",
        source_file="notebooks/models/tyre_degradation_model.ipynb",
        source_member="Not documented",
        artifact_path="backend/models/artifacts/tyre_degradation.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "The target remains absolute lap time; it is not a direct LapTimeDelta degradation quantity.",
        ),
    ),
    ModelCard(
        model_id="safety_car",
        name="Safety Car deployment",
        model_type=(
            "Notebook baselines and improved variants using LogisticRegression, "
            "RandomForestClassifier, and GradientBoostingClassifier."
        ),
        prediction_target="SC_Deployment for a race lap",
        input_features=(
            "LapNumber",
            "PrevLap_Avg_TyreLife",
            "Prev_Yellow_Flag",
            "Prev_Safety_Car",
            "Prev_Red_Flag",
            "Prev_VSC",
            "Prev_VSC_Ending",
            "Prev_VSC_Cooldown",
        ),
        expected_output="Binary deployment prediction and probability.",
        training_data=(
            "Integrated race-control and lap data; 2021-2024 training and "
            "2025 chronological test."
        ),
        evaluation_protocol=(
            "Log loss, Brier score, accuracy, precision, recall, F1, "
            "calibration curves, and probability checks."
        ),
        source_file=(
            "notebooks/models/F1_Race_Event_Modelling_SC_VSC_PitLoss_Retirement.ipynb"
        ),
        source_member="Not documented",
        artifact_path="backend/models/artifacts/safety_car.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "The deployment target is sparse and probabilities require independent race-level calibration.",
            "Previous-lap features must be supplied from information available before the predicted lap.",
        ),
    ),
    ModelCard(
        model_id="vsc",
        name="Virtual Safety Car deployment",
        model_type=(
            "Notebook baselines and improved variants using LogisticRegression, "
            "RandomForestClassifier, and GradientBoostingClassifier."
        ),
        prediction_target="VSC_Deployment for a race lap",
        input_features=(
            "LapNumber",
            "PrevLap_Avg_TyreLife",
            "Prev_Yellow_Flag",
            "Prev_Safety_Car",
            "Prev_Red_Flag",
            "Prev_VSC",
            "Prev_VSC_Ending",
            "Prev_VSC_Cooldown",
        ),
        expected_output="Binary deployment prediction and probability.",
        training_data=(
            "Integrated race-control and lap data; 2021-2024 training and "
            "2025 chronological test."
        ),
        evaluation_protocol=(
            "Log loss, Brier score, accuracy, precision, recall, F1, "
            "calibration curves, and probability checks."
        ),
        source_file=(
            "notebooks/models/F1_Race_Event_Modelling_SC_VSC_PitLoss_Retirement.ipynb"
        ),
        source_member="Not documented",
        artifact_path="backend/models/artifacts/vsc.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "The deployment target is sparse and probabilities require independent race-level calibration.",
            "Previous-lap features must be supplied from information available before the predicted lap.",
        ),
    ),
    ModelCard(
        model_id="pit_lane_elapsed",
        name="Pit-lane elapsed-time experiment",
        model_type=(
            "Notebook regressors: LinearRegression, RandomForestRegressor, "
            "and GradientBoostingRegressor."
        ),
        prediction_target="PitLane_Elapsed_s",
        input_features=(
            "LapNumber",
            "TyreLife",
            "Position",
            "TrackStatus",
            "Compound",
            "Team",
        ),
        expected_output="Elapsed pit-lane time in seconds.",
        training_data=(
            "Pit-in marker paired with next consecutive lap's pit-out marker; "
            "2021-2024 training and 2025 chronological test."
        ),
        evaluation_protocol="MAE, RMSE, and R2 on the 2025 test split.",
        source_file=(
            "notebooks/models/F1_Race_Event_Modelling_SC_VSC_PitLoss_Retirement.ipynb"
        ),
        source_member="Not documented",
        artifact_path="backend/models/artifacts/pit_lane_elapsed.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "The target is pit-lane transit time, not stationary pit-stop duration or strategy loss.",
        ),
    ),
    ModelCard(
        model_id="retirement_risk",
        name="Early-race retirement risk",
        model_type=(
            "Notebook classifiers: LogisticRegression, RandomForestClassifier, "
            "and GradientBoostingClassifier."
        ),
        prediction_target="Retired (binary driver-race outcome)",
        input_features=(
            "grid_position",
            "EarlyRaceTimedLaps",
            "EarlyRaceAvgLapTime",
            "EarlyRaceAvgTyreLife",
            "EarlyRaceAvgPosition",
            "Team",
        ),
        expected_output="Binary retirement prediction and probability after lap 3.",
        training_data=(
            "Integrated results and the first three Race laps; DNS and "
            "disqualified records excluded; 2021-2024 training and 2025 test."
        ),
        evaluation_protocol=(
            "Accuracy, precision, recall, F1, ROC-AUC, PR-AUC, classification "
            "report, confusion matrix, and probability checks."
        ),
        source_file=(
            "notebooks/models/F1_Race_Event_Modelling_SC_VSC_PitLoss_Retirement.ipynb"
        ),
        source_member="Not documented",
        artifact_path="backend/models/artifacts/retirement_risk.joblib",
        model_version="1.0.0",
        integration_status="saved_inference_verified",
        blockers=(
            "This is an after-lap-3 risk estimate, not a pre-race prediction.",
            "Missing early-lap features are median-imputed by the saved pipeline.",
        ),
    ),
)


class ModelNotFoundError(LookupError):
    pass


class ModelUnavailableError(RuntimeError):
    pass


class ModelInputError(ValueError):
    pass


class ModelOutputError(ValueError):
    pass


class ModelCompatibilityError(ValueError):
    pass


COMPOUNDS = ("SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET")
TRACK_STATUSES = (1, 2, 4, 5, 6, 7, 8)


def input_schema_for(model_id: str, feature_names: tuple[str, ...]) -> dict[str, dict[str, object]]:
    integer_names = {
        "LapNumber", "laps_remaining", "year", "Position", "TrackStatus",
        "grid_pos", "grid_position", "EarlyRaceTimedLaps",
        "LapNumberSquared",
    }
    boolean_names = {
        "FreshTyre", "Rainfall", "drs_enabled", "slippery_recent",
        "Prev_Yellow_Flag", "Prev_Safety_Car", "Prev_Red_Flag",
        "Prev_VSC", "Prev_VSC_Ending", "Prev_VSC_Cooldown",
    }
    schema: dict[str, dict[str, object]] = {}
    for name in feature_names:
        if name == "value":
            schema[name] = {"type": "number"}
            continue
        if name in boolean_names:
            schema[name] = {"type": "boolean", "description": "0 or 1"}
        elif name in integer_names:
            minimum = 1 if name in {"LapNumber", "Position", "grid_position", "grid_pos", "EarlyRaceTimedLaps"} else None
            if name in {"TrackStatus"}:
                schema[name] = {"type": "integer", "enum": list(TRACK_STATUSES)}
            else:
                item = {"type": "integer"}
                if minimum is not None:
                    item["minimum"] = minimum
                if name == "year":
                    item["minimum"] = 2021
                    item["maximum"] = 2030
                if name == "LapNumberSquared":
                    item["minimum"] = 1
                schema[name] = item
        elif name in {"Compound"}:
            schema[name] = {"type": "string", "enum": list(COMPOUNDS)}
        elif name in {
            "race_progress", "TyreLife", "TyreLifeSquared", "AirTemp",
            "TrackTemp", "Humidity", "Pressure", "WindSpeed", "WindDirection",
            "gap_ahead_s", "min_since_neutral", "team_grid_mean",
            "rain_risk_pct", "reference_lap_s", "PrevLap_Avg_TyreLife",
            "EarlyRaceAvgLapTime", "EarlyRaceAvgTyreLife",
            "EarlyRaceAvgPosition",
        }:
            item = {"type": "number"}
            if name in {"reference_lap_s"}:
                item["minimum"] = 0.001
            if name in {"race_progress"}:
                item["minimum"] = 0
                item["maximum"] = 1
            if name in {"rain_risk_pct"}:
                item["minimum"] = 0
                item["maximum"] = 100
            if name in {"TyreLife", "TyreLifeSquared", "PrevLap_Avg_TyreLife",
                       "EarlyRaceAvgTyreLife"}:
                item["minimum"] = 0
            schema[name] = item
        else:
            schema[name] = {"type": "string"}
    return schema


class ModelRegistry:
    """Expose explicitly registered predictors through one validated contract."""

    def __init__(
        self,
        cards: Sequence[ModelCard] = MODEL_CARDS,
        predictors: Mapping[str, Predictor] | None = None,
    ) -> None:
        self._cards = {card.model_id: card for card in cards}
        if len(self._cards) != len(cards):
            raise ModelCompatibilityError("Model IDs must be unique.")
        self._predictors = dict(predictors or {})
        unknown_models = self._predictors.keys() - self._cards.keys()
        if unknown_models:
            raise ModelCompatibilityError(
                f"Predictors have no model card: {sorted(unknown_models)}"
            )
        for model_id, predictor in self._predictors.items():
            if tuple(predictor.feature_names) != self._cards[model_id].input_features:
                raise ModelCompatibilityError(
                    f"Predictor features do not match model card '{model_id}'."
                )

    @property
    def available_count(self) -> int:
        return len(self._predictors)

    def get_predictor(self, model_id: str) -> Predictor | None:
        return self._predictors.get(model_id)

    def _input_schema(
        self, model_id: str, card: ModelCard
    ) -> dict[str, dict[str, object]]:
        schema = (
            {name: dict(fields) for name, fields in card.input_schema.items()}
            if card.input_schema
            else input_schema_for(model_id, card.input_features)
        )
        predictor = self._predictors.get(model_id)
        for name, categories in getattr(predictor, "input_categories", {}).items():
            if name in schema:
                allowed_values = schema[name].get("enum")
                schema[name]["enum"] = (
                    [value for value in categories if value in allowed_values]
                    if allowed_values is not None
                    else list(categories)
                )
        return schema

    def list_models(self) -> list[dict[str, object]]:
        models = []
        for model_id, card in self._cards.items():
            model = asdict(card)
            model["input_features"] = list(card.input_features)
            model["blockers"] = list(card.blockers)
            model["input_schema"] = self._input_schema(model_id, card)
            model["available"] = model_id in self._predictors
            if model["available"]:
                model["integration_status"] = "loaded"
            predictor = self._predictors.get(model_id)
            model["evaluation"] = _json_metrics(getattr(predictor, "metrics", None))
            models.append(model)
        return models

    def predict(
        self, model_id: str, features: Mapping[str, FeatureValue]
    ) -> dict[str, object]:
        card = self._cards.get(model_id)
        if card is None:
            raise ModelNotFoundError(f"Unknown model '{model_id}'.")
        predictor = self._predictors.get(model_id)
        if predictor is None:
            raise ModelUnavailableError(
                f"Model '{model_id}' has no compatible registered artifact."
            )

        missing = [name for name in predictor.feature_names if name not in features]
        if missing:
            raise ModelInputError(
                f"Missing required model features: {', '.join(missing)}."
            )
        selected_features = {
            name: features[name] for name in predictor.feature_names
        }
        schema_by_feature = self._input_schema(model_id, card)
        for name, value in selected_features.items():
            schema = schema_by_feature.get(name, {})
            kind = schema.get("type")
            if kind == "integer":
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ModelInputError(f"Feature '{name}' must be an integer.")
                if not float(value).is_integer():
                    raise ModelInputError(f"Feature '{name}' must be an integer.")
                selected_features[name] = int(value)
            elif kind == "number":
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ModelInputError(f"Feature '{name}' must be numeric.")
            elif kind == "boolean":
                if isinstance(value, bool):
                    selected_features[name] = int(value)
                elif isinstance(value, (int, float)) and value in (0, 1):
                    selected_features[name] = int(value)
                else:
                    raise ModelInputError(f"Feature '{name}' must be 0 or 1.")
            elif kind == "string":
                if not isinstance(value, str) or not value.strip():
                    raise ModelInputError(f"Feature '{name}' must be a non-empty string.")
                selected_features[name] = value.strip()
            if isinstance(value, float) and not math.isfinite(value):
                raise ModelInputError(f"Feature '{name}' must be finite.")
            minimum = schema.get("minimum")
            maximum = schema.get("maximum")
            if minimum is not None and isinstance(selected_features[name], (int, float)):
                if selected_features[name] < minimum:
                    raise ModelInputError(f"Feature '{name}' must be at least {minimum}.")
            if maximum is not None and isinstance(selected_features[name], (int, float)):
                if selected_features[name] > maximum:
                    raise ModelInputError(f"Feature '{name}' must be at most {maximum}.")
            enum = schema.get("enum")
            if enum is not None and selected_features[name] not in enum:
                raise ModelInputError(
                    f"Feature '{name}' must be one of: {', '.join(map(str, enum))}."
                )

        raw_prediction = predictor.predict(selected_features)
        if not isinstance(raw_prediction, Mapping) or not raw_prediction:
            raise ModelOutputError("Predictor must return a non-empty output mapping.")
        prediction: dict[str, PredictionValue] = {}
        for name, value in raw_prediction.items():
            if not isinstance(name, str) or not isinstance(
                value, (str, int, float, bool, type(None))
            ):
                raise ModelOutputError(
                    "Prediction output must contain only named scalar values."
                )
            if isinstance(value, float) and not math.isfinite(value):
                raise ModelOutputError(
                    f"Prediction output '{name}' must be finite."
                )
            prediction[name] = value
        return {
            "model_id": model_id,
            "model_version": card.model_version,
            "prediction": prediction,
        }


class SklearnArtifactPredictor:
    def __init__(self, payload: Mapping[str, object], card: ModelCard) -> None:
        pipeline = payload.get("pipeline")
        if pipeline is None:
            raise ModelCompatibilityError(
                f"Artifact for '{card.model_id}' has no pipeline."
            )
        self._pipeline = pipeline
        self.feature_names = tuple(card.input_features)
        self.input_categories = _pipeline_input_categories(
            pipeline, self.feature_names
        )
        self.metrics = payload.get("metrics")

    def predict_proba_frame(self, frame: pd.DataFrame):
        """Positive-class probabilities for many rows at once."""
        return self._pipeline.predict_proba(frame[list(self.feature_names)])[:, 1]

    def predict(self, features: Mapping[str, FeatureValue]) -> Mapping[str, PredictionValue]:
        frame = pd.DataFrame([{name: features[name] for name in self.feature_names}])
        prediction = self._pipeline.predict(frame)
        value = prediction[0].item() if hasattr(prediction[0], "item") else prediction[0]
        output: dict[str, PredictionValue] = {"prediction": value}
        if hasattr(self._pipeline, "predict_proba"):
            probability = float(self._pipeline.predict_proba(frame)[0, 1])
            output["probability"] = probability
            output["label"] = 1 if probability >= 0.5 else 0
        return output


class LapTimeArtifactPredictor:
    def __init__(self, payload: Mapping[str, object], card: ModelCard) -> None:
        median = payload.get("median")
        quantiles = payload.get("quantiles")
        categories = payload.get("categories")
        if median is None or quantiles is None or categories is None:
            raise ModelCompatibilityError("Lap-time artifact is incomplete.")
        self._median = median
        self._quantiles = quantiles
        self._categories = categories
        self._cqr_adjustment = float(payload.get("cqr_adjustment", 0.0))
        self.feature_names = tuple(card.input_features)
        self._model_feature_names = tuple(payload.get("feature_names", ()))
        categorical_names = tuple(payload.get("categorical_names", ("Driver", "Team", "circuit", "Compound")))
        self._categorical_names = categorical_names
        self.input_categories = {
            name: tuple(_category_value(value) for value in values)
            for name, values in categories.items()
            if name in categorical_names
        }
        self.metrics = payload.get("metrics")
        # {"year-round": {...}}: race distance, weather, drivers and the
        # field-pace reference for every lap of each recorded race.
        self.race_context = payload.get("race_context") or {}

    def race_for(self, season: int, round_number: int) -> dict | None:
        return self.race_context.get(f"{int(season)}-{int(round_number)}")

    def reference_for(self, season: int, circuit: str, lap: int) -> dict | None:
        """Recorded field-pace reference for a lap of the season's race at a circuit."""
        races = [
            race for race in self.race_context.values()
            if race["year"] == int(season) and str(race["circuit"]).casefold() == str(circuit).casefold()
        ]
        if not races:
            return None
        race = max(races, key=lambda item: item["round"])
        if not 1 <= int(lap) <= race["total_laps"]:
            return None
        return {
            "reference_lap_s": float(race["lap_reference"][int(lap)]),
            "season": race["year"],
            "round": race["round"],
            "event_name": race.get("event_name"),
            "total_laps": race["total_laps"],
        }

    def _model_frame(self, rows: pd.DataFrame) -> pd.DataFrame:
        frame = rows[list(self._model_feature_names)].copy()
        for name in self._categorical_names:
            frame[name] = pd.Categorical(
                frame[name].astype(str),
                categories=self._categories[name],
            )
        return frame

    def predict_ratio_frame(self, rows: pd.DataFrame):
        """Median pace ratios for many rows at once (used by the strategy simulator)."""
        return self._median.predict(self._model_frame(rows))

    def predict(self, features: Mapping[str, FeatureValue]) -> Mapping[str, PredictionValue]:
        frame = self._model_frame(
            pd.DataFrame([{name: features[name] for name in self._model_feature_names}])
        )
        ratio = float(self._median.predict(frame)[0])
        p10 = float(self._quantiles["0.1"].predict(frame)[0])
        p90 = float(self._quantiles["0.9"].predict(frame)[0])
        reference_lap = features.get("reference_lap_s")
        if reference_lap is None:
            raise ModelInputError(
                "Lap-time prediction requires reference_lap_s."
            )
        if not isinstance(reference_lap, (int, float)) or not math.isfinite(float(reference_lap)):
            raise ModelInputError("Feature 'reference_lap_s' must be finite.")
        reference = float(reference_lap)
        if reference <= 0:
            raise ModelInputError("Feature 'reference_lap_s' must be positive.")
        return {
            "predicted_lap_time_s": ratio * reference,
            "p10_lap_time_s": max(0.0, (p10 - self._cqr_adjustment) * reference),
            "p90_lap_time_s": (p90 + self._cqr_adjustment) * reference,
            "predicted_pace_ratio": ratio,
        }


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _json_metrics(metrics: object) -> dict[str, object] | None:
    """Test scores and baseline, rounded, with only JSON-safe finite values."""
    if not isinstance(metrics, Mapping):
        return None
    clean: dict[str, object] = {}
    for name, value in metrics.items():
        if isinstance(value, Mapping):
            nested = _json_metrics(value)
            if nested:
                clean[str(name)] = nested
        elif isinstance(value, str):
            clean[str(name)] = value
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            if math.isfinite(float(value)):
                clean[str(name)] = round(float(value), 6) if isinstance(value, float) else int(value)
    return clean or None


def _category_value(value: object) -> FeatureValue:
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _pipeline_input_categories(
    pipeline: object, feature_names: tuple[str, ...]
) -> dict[str, tuple[FeatureValue, ...]]:
    named_steps = getattr(pipeline, "named_steps", {})
    preprocessor = named_steps.get("preprocessor")
    categories: dict[str, tuple[FeatureValue, ...]] = {}
    for _, transformer, columns in getattr(preprocessor, "transformers_", ()):
        if transformer == "drop":
            continue
        steps = getattr(transformer, "named_steps", {})
        encoders = [
            step for step in steps.values() if hasattr(step, "categories_")
        ]
        if not encoders and hasattr(transformer, "categories_"):
            encoders = [transformer]
        if not encoders:
            continue
        for feature, values in zip(columns, encoders[-1].categories_):
            if feature in feature_names:
                categories[feature] = tuple(
                    _category_value(value)
                    for value in values
                    if _category_value(value) is not None
                )
    return categories


def load_registered_predictors(
    cards: Sequence[ModelCard],
    artifact_dir: Path,
) -> dict[str, Predictor]:
    predictors: dict[str, Predictor] = {}
    card_by_id = {card.model_id: card for card in cards}
    if not artifact_dir.is_dir():
        return predictors
    for model_id, card in card_by_id.items():
        path = artifact_dir / f"{model_id}.joblib"
        if not path.is_file():
            continue
        payload = joblib.load(path)
        if not isinstance(payload, Mapping):
            continue
        metadata = payload.get("metadata")
        if not isinstance(metadata, Mapping):
            continue
        checksum_path = path.with_suffix(".sha256")
        if not checksum_path.is_file():
            raise ModelCompatibilityError(
                f"Artifact checksum file missing for model '{model_id}'."
            )
        expected_sha256 = checksum_path.read_text(encoding="ascii").strip()
        if expected_sha256 != _sha256(path):
            raise ModelCompatibilityError(
                f"Artifact checksum mismatch for model '{model_id}'."
            )
        saved_features = tuple(metadata.get("feature_names", ()))
        if saved_features != card.input_features:
            raise ModelCompatibilityError(
                f"Artifact features do not match model card '{model_id}'."
            )
        if payload.get("type") == "lap_time":
            predictors[model_id] = LapTimeArtifactPredictor(payload, card)
        elif payload.get("type") == "sklearn":
            predictors[model_id] = SklearnArtifactPredictor(payload, card)
    return predictors
