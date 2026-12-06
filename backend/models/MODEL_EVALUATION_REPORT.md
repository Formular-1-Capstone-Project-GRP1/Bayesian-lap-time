# Model evaluation and leakage report

## What was verified

All six candidate bundles were retrained from the current integrated CSV data
by `scripts/train_model_artifacts.py`, saved as versioned `.joblib` artifacts,
checksum-registered with `.sha256` sidecars, and loaded by the FastAPI model
registry. Each artifact passed a real API one-row prediction smoke test.

The training script reports holdout metrics, but notebook-displayed metrics
from the original notebooks should not be treated as independently equivalent
to these rebuilt artifacts. Scientific approval remains limited by the leakage
and interpretation findings below.

## Evaluation readiness by candidate

| Candidate | Notebook validation design | Independent prediction/metric check | Finding |
| --- | --- | --- | --- |
| Lap-time pace | Chronological training/validation/test years and race-group folds are present in code. | Rebuilt artifact passed loading and API smoke prediction. Rebuild metrics are recorded in `training_report.json`. | The target/reference construction and future-derived features need correction before production approval. |
| Tyre-degradation experiment | Race-group and absolute-lap-time code are present in the notebook. | Rebuilt pipeline passed loading and API smoke prediction. | The rebuilt target is absolute lap time, not a direct `LapTimeDelta`; chronological production approval remains limited. |
| Safety Car / VSC | Chronological season split and probability checks are present in code. | Rebuilt candidate pipelines passed loading and API smoke prediction. | Deployment labels are sparse and probability calibration needs independent race-level review. |
| Pit-lane elapsed time | A 2021–2024 to 2025 split and regression code are present. | Rebuilt pipeline passed loading and API smoke prediction. | The label is pit-in to next-lap pit-out elapsed time, not stationary service time or pit loss. |
| Retirement risk | A 2021–2024 to 2025 split and classification code are present. | Rebuilt pipeline passed loading and API smoke prediction. | The prediction is explicitly after lap 3. Missing early-lap aggregates are imputed by the saved pipeline. |

## Leakage and methodology review

### Lap-time pace

- The notebook calculates `ref_s` from dry lap times across the entire race.
  Using that race-specific reference for a held-out race lets test-race
  observations influence its target scaling and the corresponding
  true-reference comparison. The notebook also contains a prior-season
  reference comparison, but this does not remove the race-reference dependency
  from the training target or the race-group cross-validation path.
- `rain_risk_pct` is the maximum rain-risk announcement over the whole race.
  Later announcements can therefore affect earlier-lap features.
- The final scenario code uses a variable named `CQR_ADJ`; the earlier
  calibration cell computes `cqr_adjustment`. The saved notebook output shows
  the prediction cell raising `NameError`, so that interface is not currently
  executable as written.
- No score is accepted from the notebook until features and target are
  rebuilt without future information and the validation is rerun against that
  corrected protocol.

### Tyre-degradation experiment

- The models are fitted against `LapTimeSeconds`; `LapTimeDelta` is calculated
  for analysis but is not the model target.
- The group split holds out races, but mixes seasons between train and test.
  It does not establish forward-in-time generalization.
- The notebook's encoder is fitted only in the active kernel and was not
  serialized with any estimator.

### Safety Car and VSC

- The improved feature set is shifted from the prior lap, but its timing must
  be checked against the exact race-control message timestamp and lap semantics
  before using it as a live deployment probability.
- The labels are derived from deployment messages and the notebook fills
  non-deployment race-laps as negative examples. Event sparsity makes
  threshold-based accuracy insufficient; calibration and per-race validation
  must be reproduced with a persisted model.

### Pit lane

- The proposed target pairs a lap's `PitInTime_s` with `NextPitOutTime_s` on
  the next consecutive driver lap. This is a pit-lane elapsed-time target and
  cannot be substituted for stationary pit-stop duration.
- The notebook-generated metric table has not been independently reproduced;
  no values are published as verified performance.

### Retirement risk

- Predictors use lap aggregates from the first three race laps, so predictions
  are only valid after those laps are available.
- The notebook excludes DNS and disqualified rows and uses imputation for
  missing early-race inputs. The API contract must preserve those label and
  missing-data decisions if a model is later supplied.

## Required before model approval

1. Submit immutable, versioned artifacts with source, algorithm, dependency
   lock, training-data hash, feature order/types, preprocessing, target
   definition, and prediction horizon.
2. Resolve the lap-time target/reference leakage and the undefined calibration
   variable; distinguish the tyre model's absolute-time target from
   degradation.
3. Confirm race-control event-to-lap timing and pit-lane target semantics.
4. Re-run chronological, race-grouped validation on a clean environment and
   independently reproduce all reported metrics before approving any model.
5. Test the final serialized model and preprocessor on the exact API feature
   schema before enabling its prediction route.
