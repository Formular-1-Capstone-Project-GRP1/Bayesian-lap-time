# Model compatibility report

## Result

**All six candidates have saved, loaded, and API-smoke-verified inference
bundles.** They are available through the model registry, but the project does
not yet designate every candidate as production-approved. The compatibility
decisions below distinguish inference readiness from scientific/operational
approval.

## Feature and preprocessing review

| Candidate | Cleaned-data compatibility | Preprocessing / output compatibility | Decision |
| --- | --- | --- | --- |
| Lap-time pace | Rebuilt with the integrated laps, weather, track-status, results, and race-control sources. | Saved median/quantile LightGBM bundle and CQR adjustment. | Saved and API-smoke-verified; strict pre-race reference validation remains required. |
| Tyre-degradation experiment | Rebuilt as a chronological lap-time regression with preprocessing. | Saved GradientBoosting pipeline. | Saved and API-smoke-verified; production role remains absolute-lap-time inference, not direct degradation. |
| Safety Car / VSC | Rebuilt from unique race-lap deployment labels and previous-lap features. | Saved best-probability pipeline for each target. | Saved and API-smoke-verified; sparse-event calibration remains required. |
| Pit-lane elapsed time | Rebuilt from pit-in and next-lap pit-out markers. | Saved best regression pipeline. | Saved and API-smoke-verified; expose only as elapsed lane time, not stationary pit loss. |
| Early-race retirement risk | Rebuilt from results and first-three-lap aggregates. | Saved best classifier pipeline with missing-value imputation. | Saved and API-smoke-verified; prediction horizon is after lap 3. |
| Driver/team performance | No separate model or prediction target was found. Driver and team fields appear as features in other experiments only. | No artifact or preprocessing found. | Not available; no model will be created or inferred. |

## Runtime and model-format compatibility

- The notebooks record Python 3.12.10. The current workspace environment has
  LightGBM 4.7.0, scikit-learn 1.9.1, PySpark 4.0.1, and joblib 1.6.0.
- ONNX Runtime and `skops` are not required for the current inference path.
- Six versioned `.joblib` artifacts include feature order, target, environment,
  training-data paths, metrics and model type. SHA-256 sidecar files protect
  artifact integrity.
- The FastAPI startup loader validates feature contracts and checksums before
  registering predictors.
- The bundled artifacts should be recreated when dependencies or training data
  change.

## Integration decision

The common API now lists all six candidates as available when their artifacts
load successfully. Unknown IDs return 404 and missing required features return
422. Artifact checksum or feature-contract failures prevent startup from
silently registering an incompatible model.
