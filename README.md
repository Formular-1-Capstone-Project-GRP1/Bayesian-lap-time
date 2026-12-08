# F1 Race Intelligence

F1 Race Intelligence is an academic Formula 1 data and race-insight application
for seasons 2021–2025. It combines an audited historical dataset, a FastAPI
backend, a React/Vite frontend, historical race replay, registered machine-
learning inference artifacts, a simplified strategy comparison and actual-data
analytics.

The application is not a physics-based race simulator. Historical values are
preserved where recorded; missing values are not invented.

**Live app: https://bayesian-lap-time.onrender.com**

The live app runs on Render's free plan. It sleeps after 15 minutes without
visitors, so the first visit after a quiet period takes about a minute to load.
The first race replay after start-up takes up to about 40 seconds while the race
data is read; later races load in about a second.

## System status

- Deployed at https://bayesian-lap-time.onrender.com (see [Deployment](#deployment)).
  Locally the app is served at `http://127.0.0.1:8000/`.
- The five application modules, in navigation order, are Analytics Dashboard,
  Race Replay, Race Strategy Lab, AI Prediction Centre and Car Simulator.
- Six model artifacts are loaded through the model registry.
- Backend tests pass.
- Frontend control tests pass.
- The React production build passes.

## Installation

### Requirements

- Windows 10 or 11
- Python 3.12
- Node.js 20 or later
- npm
- Java and PySpark are only needed for the optional PySpark session-status
  cleaning script

### 1. Create or activate the Python environment

The workspace already contains `.venv/`. On a new installation:

```powershell
cd "C:\Users\admin\Desktop\Fomular 1"
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r backend\requirements.txt
```

If PowerShell execution is blocked:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

### 2. Install frontend dependencies

```powershell
cd frontend
npm ci
cd ..
```

### 3. Build the frontend

```powershell
cd frontend
npm run build
cd ..
```

Vite writes the application to `frontend/dist/`. FastAPI serves this directory
at `/`.

### 4. Start the application

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

Open:

- Application: `http://127.0.0.1:8000/`
- Interactive API documentation: `http://127.0.0.1:8000/docs`
- OpenAPI schema: `http://127.0.0.1:8000/openapi.json`

For frontend development with API proxying:

```powershell
cd frontend
npm run dev
```

The Vite server uses `http://127.0.0.1:5173` and proxies `/api` and `/health`
to `http://127.0.0.1:8000`.

## Project layout

```text
backend/
  app/
    core/paths.py                 Project and data paths
    core/hashing.py               Line-ending-insensitive dataset hashes
    core/frame_cache.py           Shared in-memory copy of each data file
    data_ingestion/               Discovery, audit and canonicalization
    db/registry.py                Versioned SQLite dataset registry
    models/registry.py            Model cards and artifact loader
    models/router.py              /api/models endpoints
    replay/service.py             Hash-validated historical replay
    main.py                       FastAPI application and general APIs
  data/
    raw/csv/                      2021–2025 source CSV files
    raw/parquet/                  2021–2025 source Parquet files
    processed/integrated/         Registered replay/API tables
    processed/analysis/           Analysis exports
    DATA_INVENTORY.md
    DATA_QUALITY_REPORT.json
    dataset_registry.json
    dataset_registry.sqlite3
  models/
    artifacts/                    Six saved .joblib bundles and checksums
    MODEL_INVENTORY.md
    MODEL_COMPATIBILITY_REPORT.md
    MODEL_EVALUATION_REPORT.md
  tests/
    test_data_pipeline.py
    test_model_integration.py
frontend/
  src/App.jsx                     Replay and top-level module navigation
  src/moduleViews.jsx             Prediction, strategy and analytics modules
  src/simulatorView.jsx           Car Simulator (F1 car anatomy diagram)
  src/replayControls.js           Replay state reducer
  src/replayControls.test.js      Replay reducer tests
  src/styles.css
  dist/                           Built React application
notebooks/                        Cleaning, EDA and model experiments
scripts/
  train_model_artifacts.py        Reproducible model artifact training
  clean_session_status.py         Optional PySpark session cleaner
Dockerfile                        Builds the frontend and serves it with the API
render.yaml                       Render free web service definition
docs/
  ARCHITECTURE.md
  API.md
  TEST_REPORT.md
  SCREENSHOT_CHECKLIST.md
  DEMONSTRATION.md
```

## Application modules

### 1. Historical Race Replay

Users select a season, circuit and Race. The replay uses registered integrated
lap, result, pit-marker, race-control and track-status records.

- Lap 0 is the starting grid.
- In-race positions use recorded lap-row `Position` values.
- Final positions use the recorded results classification.
- Missing lap observations remain unavailable.
- Pit-in/out rows are markers, not pit-stop durations.
- Race-control events are not synthesized.
- The track-position graphic is a schematic loop with a timing tower. Cars are
  spaced evenly in recorded position order; they do not represent circuit
  geometry, GPS locations or physical gaps between cars.
- Race charts use question-style titles, plain-language explanations and
  hover/focus details. The lap slider and driver highlight filter update the
  replay views together.

The 2021 Dutch Grand Prix is the documented initial demonstration race: 72
laps, 20 timing drivers and 1,361 lap/position rows.

### 2. AI Prediction Centre

The frontend obtains model cards and feature schemas from `GET /api/models`.
It generates typed inputs for each model and sends:

```json
{"features": {"FeatureName": "value"}}
```

The API validates required fields, numeric fields, integers, ranges, booleans
and supported categorical values.
For models with a driver feature, the driver-season selector uses the
registered results roster. Selecting an entry fills its recorded driver code,
team and year where those are model inputs. Weather, lap state and other
race-specific values remain explicit because they cannot be inferred safely
from driver identity alone.
Prediction output is labeled as an estimate; probability and lap-time interval
visuals appear only when those values are returned by the selected model. The
tyre model predicts lap time in seconds, not a tyre-wear percentage.

### 3. Race Strategy Lab

The strategy tool is a simplified comparison using:

- Recorded median lap time by compound in the selected race.
- Stint boundaries from user-entered pit laps.
- A user-entered pit-loss assumption per stop.

It is not a fuel, degradation, traffic, tyre-cliff or Safety-Car simulator.

### 4. Analytics Dashboard

The dashboard reports actual integrated-data values:

- Lap counts.
- Median and fastest lap times.
- Tyre-compound observations.
- Driver median lap times.
- Pit-marker counts.
- Race-control and track-status counts.

Season and circuit filters call `GET /api/analytics/summary`.
Chart bars are explicitly explained as relative comparisons, while recorded
medians and sample counts remain visible. Hover/focus details expose the
underlying values for each displayed row or season.

### 5. Car Simulator

An interactive anatomy diagram of a generic 2022–2025 ground-effect car (not
any team's design), in side and top views. 24 numbered parts across
aerodynamics, chassis and safety, power unit, tyres/brakes/suspension and
cooling open a description with key regulation figures. Switches show an X-ray
of the power unit, airflow and the DRS flap opening. It is an educational
diagram; nothing is physically simulated.

## Deployment

The app is deployed as one Docker web service on Render:
https://bayesian-lap-time.onrender.com

- `Dockerfile` builds the React frontend, installs the backend and runs
  `uvicorn` on the port Render provides (`$PORT`).
- `render.yaml` describes the free web service, with a `/health` check.
- Render redeploys automatically on every merge into `main`.
- `backend/data/dataset_registry.sqlite3` is committed because the API needs it
  at runtime.

Free-plan limits: 512 MB of memory and 0.1 CPU. The app uses about 410–420 MB
after browsing every page, and sleeps after 15 minutes of inactivity.

To run the same container locally:

```powershell
docker build -t f1-race-intelligence .
docker run -p 8000:7860 f1-race-intelligence
```

Then open `http://127.0.0.1:8000/`.

## Dataset coverage

The audit covers 2021–2025 and 114 race keys.

Integrated data:

| Dataset | Rows |
|---|---:|
| Laps | 125,046 |
| Race control | 10,191 |
| Results | 2,278 |
| Session status | 606 |
| Track status | 1,338 |
| Weather | 18,432 |

The raw and processed areas retain CSV and Parquet variants. Exact duplicate
combined session-status submissions are audited but are not copied twice.

The data pipeline:

- Discovers supported tabular formats.
- Infers dataset type.
- Applies canonical aliases.
- Preserves original source columns.
- Creates canonical integrated CSV exports.
- Reports missing and suspicious values.
- Retains raw values and does not delete source rows.
- Generates a JSON quality report and Markdown inventory.
- Tracks immutable content versions in SQLite.

Known source issues include missing tyre compounds/ages, missing lap values,
duplicate race-control or track-status rows and no independent driver,
constructor or circuit catalog.

## Machine-learning models

All artifact metrics below come from `backend/models/artifacts/training_report.json`
and are rebuild holdout metrics, not verified notebook metrics.

| Model | Target | Evaluation/result |
|---|---|---|
| Lap-time pace | `LapTime_s / reference_lap_s` | 2025 MAE 1.00098 s; RMSE 1.64096 s; pace-ratio R² 0.56658 |
| Tyre degradation | Absolute `LapTimeSeconds` | 2025 MAE 3.00154 s; RMSE 3.67252 s; R² 0.86777 |
| Safety-Car deployment | `SC_Deployment` probability | 2025 log loss 0.04653; Brier score 0.00912 |
| VSC deployment | `VSC_Deployment` probability | 2025 log loss 0.04490; Brier score 0.00926 |
| Pit-lane elapsed time | Next pit-out time minus pit-in time | MAE 3.72298 s; RMSE 5.14892 s; R² -0.18182 |
| Retirement risk | Binary retirement after lap 3 | PR-AUC 0.40145; ROC-AUC 0.69938 |

Detailed features and limitations:

- [MODEL_INVENTORY.md](backend/models/MODEL_INVENTORY.md)
- [MODEL_COMPATIBILITY_REPORT.md](backend/models/MODEL_COMPATIBILITY_REPORT.md)
- [MODEL_EVALUATION_REPORT.md](backend/models/MODEL_EVALUATION_REPORT.md)

Important limitations:

- Lap-time reference and rain-risk features may use future-race information.
- Tyre output is absolute lap time, not a direct degradation delta.
- SC/VSC targets are sparse and require calibration review.
- Pit-lane elapsed time is not stationary pit-stop duration or pit loss.
- Retirement prediction occurs after lap 3.

## Testing

Backend:

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -q
```

Frontend:

```powershell
cd frontend
npm test
```

Production frontend build:

```powershell
cd frontend
npm run build
```

Actual verified results:

- Backend: 22 tests passed.
- Frontend: 1 test file and 4 tests passed.
- Vite build: succeeded.
- All six model prediction endpoints returned HTTP 200.
- Invalid model compound returned HTTP 422.
- Invalid strategy inputs returned HTTP 422.
- 2021 Dutch replay: 72 laps and 20 lap-1 leaderboard rows.

See [TEST_REPORT.md](docs/TEST_REPORT.md).

## Documentation

- [System architecture](docs/ARCHITECTURE.md)
- [API documentation](docs/API.md)
- [Testing report](docs/TEST_REPORT.md)
- [Academic screenshot checklist](docs/SCREENSHOT_CHECKLIST.md)
- [Five-minute demonstration](docs/DEMONSTRATION.md)

## Final limitations

- No complete race simulation engine.
- No complete strategy optimization engine.
- No independent source verification of every historical export.
- No standalone pit-stop-duration dataset.
- No explicit precomputed Safety-Car/VSC interval table.
- No standalone verified driver/constructor/circuit catalog.
- Model artifacts are technically loadable but not scientifically approved for
  all intended production interpretations.

