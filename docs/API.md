# API Documentation

FastAPI provides interactive Swagger documentation at
`http://127.0.0.1:8000/docs`.

## Health

| Method | Route | Purpose |
|---|---|---|
| GET | `/health` | Application liveness |

## General data API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/seasons` | Available season values |
| GET | `/api/circuits` | Available circuit values |
| GET | `/api/races` | Available Race sessions |
| GET | `/api/results` | Race classification results |
| GET | `/api/drivers` | Distinct recorded drivers |
| GET | `/api/laps` | Recorded lap rows |
| GET | `/api/pit-stops` | Recorded pit-in/out markers |
| GET | `/api/tyres` | Recorded tyre observations |
| GET | `/api/events` | Race-control and track-status records |
| GET | `/api/datasets` | Current registered datasets |
| GET | `/api/datasets/{dataset_id}/versions` | Dataset version history |
| GET | `/api/datasets/report` | Generated quality report |

Common filters include `season`, `round`, `driver_number`, `limit` and `offset`.

## Replay API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/replay/seasons` | Replay-ready seasons |
| GET | `/api/replay/circuits` | Replay-ready circuits |
| GET | `/api/replay/races` | Replay-ready Race sessions |
| GET | `/api/replay/races/coverage` | Race lap, result and event coverage |
| GET | `/api/replay/races/{season}/{round}/metadata` | Race metadata and availability |
| GET | `/api/replay/races/{season}/{round}/leaderboard?lap=1` | Recorded lap leaderboard |
| GET | `/api/replay/races/{season}/{round}/drivers/{driver_number}/laps` | Driver lap history |
| GET | `/api/replay/races/{season}/{round}/pit-stops` | Recorded pit markers |
| GET | `/api/replay/races/{season}/{round}/events` | Race events |

Replay sources must match registered SHA-256 hashes.

## Model API

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/models` | Model cards, availability and input schemas |
| POST | `/api/models/{model_id}/predict` | Registered model prediction |

Prediction request:

```json
{
  "features": {
    "LapNumber": 20,
    "Compound": "MEDIUM"
  }
}
```

Required features vary by model. Submit all fields listed by
`/api/models/{model_id}` card `input_features`.
The model-card `input_schema` exposes fitted categorical choices as `enum`
values. These choices come from each registered artifact's learned categories;
the frontend further limits driver, team and circuit choices to matching
recorded season data where applicable.

The six model IDs are:

- `lap_time`
- `tyre_degradation`
- `safety_car`
- `vsc`
- `pit_lane_elapsed`
- `retirement_risk`

Model HTTP behavior:

- Unknown model: 404.
- Missing required feature: 422.
- Invalid numeric/boolean/enum/range value: 422.
- Registered prediction: 200.
- Incompatible startup artifact: not registered; startup can raise a compatibility error.

## Strategy API

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/strategy/compare` | Compare two or more simple race scenarios |

Request schema:

```json
{
  "season": 2021,
  "round": 13,
  "pit_loss_seconds": 22,
  "scenarios": [
    {
      "name": "Medium to Hard",
      "compounds": ["MEDIUM", "HARD"],
      "pit_stop_laps": [25]
    }
  ]
}
```

Rules:

- Season: 2021–2030.
- Round: 1–99.
- Pit loss: 0–120 seconds.
- 1–4 scenarios.
- One compound per stint.
- One or two pit-lap entries per scenario.
- Pit laps must be unique and inside the race lap range.
- Every compound must have a recorded observation in the selected race.

The response identifies itself as
`simplified_historical_assumption` and includes `stints`,
`historical_stint_time_seconds`, `pit_time_assumption_seconds`,
`estimated_total_time_seconds` and differences from the fastest modeled
scenario.

## Analytics API

| Method | Route | Query parameters | Purpose |
|---|---|---|---|
| GET | `/api/analytics/summary` | `season`, `circuit` | Registered lap and race-event summary |

The response includes:

- `race_count`
- `lap_row_count`
- `lap_time_count`
- `median_lap_time_seconds`
- `fastest_lap_time_seconds`
- `pit_marker_count`
- `race_event_row_count`
- `compounds`
- `by_season`
- `driver_comparison`
