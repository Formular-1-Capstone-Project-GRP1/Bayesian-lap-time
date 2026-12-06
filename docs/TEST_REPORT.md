# Test Report

## Environment

Tests were run from the project root on Windows using the workspace Python
environment and the frontend npm environment.

## Backend tests

Command:

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -q
```

Verified result:

```text
22 passed
```

Coverage includes:

- Supported tabular format loading.
- Invalid workbook handling.
- Row-preserving cleaning.
- Audit and lap validation.
- Timestamp parsing.
- Dataset versioning.
- Idempotent pipeline execution.
- Combined exact-duplicate handling.
- Model catalog availability.
- Unknown and unavailable model behavior.
- Registered predictor validation.
- Non-finite feature rejection.
- Saved artifact loading.
- Analytics actual-data summaries.
- Strategy request and response behavior.
- All six live model prediction contracts.
- Invalid compound enum validation.

## Frontend tests

Command:

```powershell
cd frontend
npm test
```

Verified result:

```text
1 test file passed
4 tests passed
```

Covered:

- Lap boundaries.
- Previous/next lap behavior.
- Restart behavior.
- Pause behavior.
- Playback ticks.
- Finish and restart behavior.
- Playback speed whitelist.

## Frontend build

Command:

```powershell
cd frontend
npm run build
```

Verified result:

- Vite production build succeeded.
- `frontend/dist/index.html` is created.
- JavaScript and CSS bundles are emitted.
- FastAPI serves the rebuilt React build.

## Runtime smoke tests

Verified with FastAPI and browser automation:

| Check | Result |
|---|---|
| Application health | HTTP 200 |
| Frontend page | HTTP 200 |
| Replay coverage | 114 race rows; 36 fully supported |
| 2021 Dutch replay | 72 laps, 20 lap-1 drivers |
| Model catalog | Six models available |
| Six model prediction endpoints | All returned HTTP 200 |
| Invalid compound | HTTP 422 |
| Strategy with two scenarios | HTTP 200 |
| Invalid strategy request | HTTP 422 |
| Analytics 2021 | 23,756 lap rows |
| Analytics 2021 Zandvoort | 1,361 lap rows |
| Replay navigation | All replay controls and module navigation loaded |

## Browser acceptance checks

Using the live application:

- Replay, AI Predictions, Strategy Lab and Analytics all rendered.
- Active navigation updated.
- The Prediction Centre showed all six registry models.
- Browser forms submitted successful predictions for all six model IDs.
- Missing lap-time fields displayed a visible required-field error.
- 2021 and Zandvoort analytics filters changed the displayed lap count.
- The existing replay remains responsive and does not blank when modules change.
