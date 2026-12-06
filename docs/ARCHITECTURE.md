# F1 Race Intelligence System Architecture

## Architecture diagram

```mermaid
flowchart LR
    Browser["Browser"]

    subgraph Frontend["React 19 / Vite frontend"]
        ReplayUI["Historical Replay"]
        PredictionUI["AI Prediction Centre"]
        StrategyUI["Race Strategy Lab"]
        AnalyticsUI["Analytics Dashboard"]
    end

    subgraph Backend["FastAPI backend"]
        ReplayService["Replay service"]
        ModelRouter["Model router"]
        StrategyAPI["Strategy calculation"]
        AnalyticsAPI["Analytics aggregation"]
        GeneralAPI["General data APIs"]
        ModelRegistry["Validated model registry"]
    end

    subgraph Data["Registered data"]
        Raw["Raw CSV / Parquet"]
        Integrated["Integrated CSV tables"]
        DatasetDB["SQLite dataset registry"]
        Quality["JSON / Markdown audit reports"]
    end

    subgraph Models["Machine-learning inference"]
        Lap["Lap-time artifact"]
        Tyre["Tyre artifact"]
        SC["Safety-Car artifact"]
        VSC["VSC artifact"]
        Pit["Pit-lane artifact"]
        Retirement["Retirement artifact"]
    end

    Browser --> ReplayUI
    Browser --> PredictionUI
    Browser --> StrategyUI
    Browser --> AnalyticsUI

    ReplayUI --> ReplayService
    PredictionUI --> ModelRouter
    StrategyUI --> StrategyAPI
    AnalyticsUI --> AnalyticsAPI

    ReplayService --> DatasetDB
    ReplayService --> Integrated
    GeneralAPI --> Integrated
    AnalyticsAPI --> Integrated
    StrategyAPI --> Integrated

    ModelRouter --> ModelRegistry
    ModelRegistry --> Lap
    ModelRegistry --> Tyre
    ModelRegistry --> SC
    ModelRegistry --> VSC
    ModelRegistry --> Pit
    ModelRegistry --> Retirement

    Raw --> Integrated
    Integrated --> DatasetDB
    Integrated --> Quality
```

## Component responsibilities

### React/Vite frontend

`frontend/src/App.jsx` preserves replay state and navigation. `moduleViews.jsx`
contains Prediction Centre, Strategy Lab and Analytics Dashboard components.
The replay reducer is isolated in `replayControls.js`.

### FastAPI backend

`backend/app/main.py` creates the application and general, analytics and
strategy routes. Replay routes are implemented in `replay/service.py`. Model
catalog and prediction routes are implemented in `models/router.py` and
`models/registry.py`.

### Dataset registry

The ingestion pipeline discovers source files, canonicalizes supported data,
creates integrated CSV copies and records content hashes. Replay rejects a file
if it is missing or does not match the current registered SHA-256 value.

### Machine-learning registry

The model registry exposes model cards and explicitly loaded predictors. It
validates feature names and artifact SHA-256 sidecars before allowing
predictions. It does not discover or deserialize arbitrary files.

## Request flow

### Replay

1. Frontend requests replay seasons/circuits/races.
2. Replay service validates registered integrated files.
3. Race metadata and lap history are returned.
4. Frontend advances lap state locally.
5. Charts and leaderboard preserve source observations.

### Prediction

1. Frontend requests `/api/models`.
2. Backend returns model names, descriptions, availability and input schemas.
3. Frontend creates validated controls.
4. Frontend posts `{features: ...}`.
5. Backend validates types and values.
6. Registered predictor returns an actual scalar or named output mapping.

### Strategy

1. Frontend submits season, round, pit-loss assumption and two scenarios.
2. Backend verifies the race and compound observations.
3. Backend uses recorded compound medians and the supplied pit-loss assumption.
4. Backend returns stints and estimated totals.

### Analytics

1. Frontend submits optional season/circuit filters.
2. Backend aggregates integrated laps and related registered rows.
3. Actual counts and medians are returned.
4. No chart values are generated or interpolated in the frontend.
