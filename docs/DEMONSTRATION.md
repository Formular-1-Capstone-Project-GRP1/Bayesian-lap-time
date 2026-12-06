# Five-Minute Academic Demonstration

## Before the demonstration

1. Start FastAPI:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

2. Open `http://127.0.0.1:8000/`.

## 0:00–0:45 — Introduction

Explain the application as a 2021–2025 Formula 1 replay, model and data
analytics system. State that replay uses recorded values and that the strategy
tool is not a full physics simulator.

## 0:45–1:45 — Historical Replay

1. Select 2021.
2. Select Zandvoort.
3. Select Dutch Grand Prix.
4. Load the race.
5. Advance to lap 20 or lap 25 and point out the position-order schematic.
   Explain that its oval is not circuit geometry or GPS: markers show only
   recorded order at the selected lap.
6. Click a driver marker to highlight that driver's charts; show the leaderboard,
   tyre, pit and event panels.

## 1:45–2:45 — AI Prediction Centre

1. Open AI Predictions.
2. Show all six registered model cards.
3. Open lap-time pace prediction.
4. Select a recorded driver-season entry and show the linked team and year
   filling from the results roster. These values depend on season; for example,
   Lewis Hamilton is listed with Mercedes in 2021 and Ferrari in 2025.
5. Explain that remaining required fields come from the backend feature
   contract and stay explicit because they cannot be inferred from driver
   identity.
6. Enter or confirm valid inputs and run one prediction.
7. For lap-time pace, explain the returned point estimate and p10–p90 interval.
8. Briefly show model limitations.

## 2:45–3:30 — Strategy Lab

1. Open Strategy Lab.
2. Use Medium → Hard at lap 25.
3. Compare with Soft → Hard at lap 18.
4. Explain that the estimate uses selected-race compound medians and 22 seconds
   per stop as an assumption.
5. Point out that the comparison bars visualize estimates, not measured race
   outcomes, and show the per-stint recorded medians.

## 3:30–4:20 — Analytics

1. Open Analytics.
2. Show the all-season dashboard.
3. Select 2021.
4. Select Zandvoort.
5. Explain the change from 23,756 2021 lap rows to 1,361 Zandvoort rows.
6. Hover or focus a chart row to show its actual median and recorded sample count.

## 4:20–5:00 — Architecture and limitations

Summarize:

- React/Vite frontend.
- FastAPI backend.
- Dataset registry and SHA-validated replay.
- Model registry and six `.joblib` artifacts.
- Strategy and analytics services.

Conclude with the documented limitations:

- No full physics simulator.
- Lap-time reference leakage remains under review.
- Tyre target is absolute lap time.
- SC/VSC require calibration work.
- Pit-lane model is not pit-stop duration.
- Retirement model is after lap 3.
