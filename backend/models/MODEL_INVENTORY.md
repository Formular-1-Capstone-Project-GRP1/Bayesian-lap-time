# Machine-learning model inventory

## Discovery result

The project now contains six reproducible, checksum-verified `.joblib`
inference bundles under `backend/models/artifacts/`. A training script at
`scripts/train_model_artifacts.py` rebuilds all bundles from the integrated
datasets. The FastAPI model registry automatically loads and validates every
bundle at application startup; none of the six model cards remains unavailable.

Artifact verification means the saved feature contract and a one-row API
prediction were validated. It does not remove the methodological limitations
listed in `MODEL_EVALUATION_REPORT.md`, especially lap-time reference leakage,
tyre absolute-time semantics, sparse event calibration, and pit-lane versus
pit-stop interpretation.

## Notebook model candidates

| Model | Type / algorithm | Prediction target and expected output | Input features | Training data and evaluation | Source / artifact | Integration status |
| --- | --- | --- | --- | --- | --- | --- |
| Lap-time pace | LightGBM median plus P10/P90 quantile regressors | Pace ratio with predicted lap time and interval; requires `reference_lap_s` | 23 model/context features plus reference lap | Chronological 2021–2023 training, 2024 validation, 2025 test | `backend/models/artifacts/lap_time.joblib` | **Saved inference verified.** Reference-leakage review remains open. |
| Tyre-degradation experiment | Gradient boosted tree regression with preprocessing | Absolute `LapTimeSeconds` | Tyre life and squared age, lap and squared lap, compound, fresh tyre, location, driver, team | Chronological 2021–2024 training and 2025 test | `backend/models/artifacts/tyre_degradation.joblib` | **Saved inference verified.** Target remains absolute lap time, not direct tyre degradation. |
| Safety Car deployment | Best of logistic regression, random forest, and gradient boosting | `SC_Deployment` probability | Lap, previous-lap tyre life, and prior track-state flags | Chronological 2021–2024 training and 2025 test | `backend/models/artifacts/safety_car.joblib` | **Saved inference verified.** Sparse-event calibration review remains open. |
| Virtual Safety Car deployment | Best of logistic regression, random forest, and gradient boosting | `VSC_Deployment` probability | Lap, previous-lap tyre life, and prior track-state flags | Chronological 2021–2024 training and 2025 test | `backend/models/artifacts/vsc.joblib` | **Saved inference verified.** Sparse-event calibration review remains open. |
| Pit-lane elapsed time | Best of linear, random forest, and gradient boosting regression | Pit-lane elapsed seconds | Lap, tyre life, position, track status, compound, team | Chronological 2021–2024 training and 2025 test | `backend/models/artifacts/pit_lane_elapsed.joblib` | **Saved inference verified.** This is not stationary pit-service time. |
| Early-race retirement risk | Best of logistic, random forest, and gradient boosting classification | Retirement probability after lap 3 | Grid position, early-lap aggregates, team | Chronological 2021–2024 training and 2025 test | `backend/models/artifacts/retirement_risk.joblib` | **Saved inference verified.** This is not a pre-race model. |

`MODEL_COMPATIBILITY_REPORT.md` records feature and runtime gaps.
`MODEL_EVALUATION_REPORT.md` records validation limitations and leakage
findings. Notebook-displayed performance numbers are not reproduced here
because they have not been independently verified.

## Model roles not found

- No standalone driver-performance or team-performance prediction model was
  found.
- All six model artifacts are registered by the API model-registry loader.
- The notebook candidates are not connected to the race simulator.
