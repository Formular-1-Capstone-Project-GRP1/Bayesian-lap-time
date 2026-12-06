import { useEffect, useMemo, useState } from "react";

const MODEL_EXPLANATIONS = {
  lap_time: "Estimates lap pace as a ratio to the supplied reference lap; the API also returns a lap-time estimate and prediction interval.",
  tyre_degradation: "Estimates lap time in seconds from tyre age, compound and driver/team context. It does not predict a tyre-wear percentage.",
  safety_car: "Estimates the Safety Car deployment outcome for a race lap from the supplied lap and previous-lap conditions.",
  vsc: "Estimates the Virtual Safety Car deployment outcome for a race lap from the supplied lap and previous-lap conditions.",
  pit_lane_elapsed: "Estimates elapsed time for the model's pit-lane target; this is not a stationary pit-stop duration.",
  retirement_risk: "Estimates a binary retirement outcome from early-race inputs; it is not a full-race guarantee.",
};
const MODEL_POSITIVE_OUTCOMES = {
  safety_car: "a Safety Car deployment",
  vsc: "a Virtual Safety Car deployment",
  retirement_risk: "a retirement",
};

function fasterBarWidth(value, values) {
  const validValues = values.filter((item) => Number.isFinite(item));
  if (!Number.isFinite(value) || !validValues.length) return 0;
  const fastest = Math.min(...validValues);
  const slowest = Math.max(...validValues);
  return slowest === fastest
    ? 100
    : 20 + 80 * ((slowest - value) / (slowest - fastest));
}

function driverRecordKey(record) {
  return [
    record.season,
    record.driver_code,
    record.constructor_id || record.constructor_name,
  ].join("|");
}

async function apiJson(url, options) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    ...options,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof body.detail === "string"
        ? body.detail
        : body.detail?.message || body.message || `Request failed (${response.status})`,
    );
  }
  return body;
}

function ModuleHeading({ eyebrow, title, subtitle, index }) {
  return (
    <section className="page-heading">
      <div>
        <p className="eyebrow"><span className="eyebrow-line" />{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      <div className="heading-mark" aria-hidden="true">{index} / 04</div>
    </section>
  );
}

function PredictionCentre() {
  const [models, setModels] = useState([]);
  const [modelId, setModelId] = useState("");
  const [values, setValues] = useState({});
  const [driverRecords, setDriverRecords] = useState([]);
  const [driverRecordsLoading, setDriverRecordsLoading] = useState(true);
  const [driverRecordsError, setDriverRecordsError] = useState("");
  const [selectedDriverRecordKey, setSelectedDriverRecordKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  useEffect(() => {
    let active = true;
    apiJson("/api/models")
      .then((body) => {
        if (!active) return;
        setModels(body.data || []);
        const first = (body.data || []).find((item) => item.available);
        if (first) setModelId(first.model_id);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    apiJson("/api/drivers?limit=5000")
      .then((body) => {
        if (active) setDriverRecords(body.data || []);
      })
      .catch((requestError) => {
        if (active) setDriverRecordsError(requestError.message);
      })
      .finally(() => {
        if (active) setDriverRecordsLoading(false);
      });
    return () => { active = false; };
  }, []);

  const selected = useMemo(
    () => models.find((item) => item.model_id === modelId) || null,
    [models, modelId],
  );
  const driverFeature = selected?.input_features.find(
    (feature) => feature === "Driver" || feature === "driver_code" || feature === "driver",
  ) || "";
  const driverOptions = useMemo(
    () => {
      const uniqueRecords = new Map();
      driverRecords
        .filter((record) => record.driver_code && record.season != null)
        .forEach((record) => {
          const key = driverRecordKey(record);
          const current = uniqueRecords.get(key);
          if (!current || String(record.driver_name || "").length > String(current.driver_name || "").length) {
            uniqueRecords.set(key, record);
          }
        });
      return [...uniqueRecords.values()].sort((a, b) => Number(b.season) - Number(a.season)
        || String(a.driver_name || a.driver_code).localeCompare(String(b.driver_name || b.driver_code)));
    },
    [driverRecords],
  );
  const selectedDriverRecord = driverOptions.find(
    (record) => driverRecordKey(record) === selectedDriverRecordKey,
  ) || null;

  useEffect(() => {
    if (!selected) return;
    const initial = {};
    selected.input_features.forEach((feature) => {
      initial[feature] = "";
    });
    setValues(initial);
    setSelectedDriverRecordKey("");
    setResult(null);
    setError("");
  }, [selected]);

  function updateValue(feature, value) {
    setValues((current) => ({ ...current, [feature]: value }));
    if (feature === "TyreLife" && value !== "") {
      setValues((current) => ({
        ...current,
        [feature]: value,
        TyreLifeSquared: String(Number(value) ** 2),
      }));
    } else if (feature === "LapNumber" && value !== "" && selected?.model_id === "tyre_degradation") {
      setValues((current) => ({
        ...current,
        [feature]: value,
        LapNumberSquared: String(Number(value) ** 2),
      }));
    }
  }

  function selectDriverRecord(recordKey) {
    const record = driverOptions.find((item) => driverRecordKey(item) === recordKey);
    setSelectedDriverRecordKey(record ? recordKey : "");
    setResult(null);
    setError("");
    setValues((current) => {
      const next = { ...current };
      if (!record) {
        if (driverFeature) next[driverFeature] = "";
        if (selectedDriverRecord) {
          ["Team", "team_name", "year"].forEach((feature) => {
            if (selected?.input_features.includes(feature)) next[feature] = "";
          });
        }
        return next;
      }

      const driverValues = {
        Driver: record.driver_code,
        driver: record.driver_code,
        driver_code: record.driver_code,
        driver_id: record.driver_id,
        Team: record.constructor_name,
        team_name: record.constructor_name,
        year: record.season,
      };
      selected?.input_features.forEach((feature) => {
        const relatedValue = driverValues[feature];
        if (relatedValue !== undefined && relatedValue !== null && relatedValue !== "") {
          next[feature] = String(relatedValue);
        }
      });
      return next;
    });
  }

  async function runPrediction(event) {
    event.preventDefault();
    if (!selected) return;
    setRunning(true);
    setError("");
    setResult(null);
    const features = {};
    for (const feature of selected.input_features) {
      const raw = values[feature];
      if (raw === "" || raw === null || raw === undefined) {
        setError(`Required input missing: ${feature}`);
        setRunning(false);
        return;
      }
      const schema = selected.input_schema?.[feature] || {};
      if (schema.type === "boolean") {
        if (!["0", "1", 0, 1].includes(raw)) {
          setError(`Invalid boolean input: ${feature}`);
          setRunning(false);
          return;
        }
        features[feature] = Number(raw);
      } else if (schema.type === "integer") {
        const number = Number(raw);
        if (!Number.isInteger(number)) {
          setError(`Invalid integer input: ${feature}`);
          setRunning(false);
          return;
        }
        if (schema.minimum !== undefined && number < schema.minimum) {
          setError(`${feature} must be at least ${schema.minimum}`);
          setRunning(false);
          return;
        }
        if (schema.maximum !== undefined && number > schema.maximum) {
          setError(`${feature} must be at most ${schema.maximum}`);
          setRunning(false);
          return;
        }
        if (schema.enum && !schema.enum.includes(number)) {
          setError(`${feature} must be one of: ${schema.enum.join(", ")}`);
          setRunning(false);
          return;
        }
        features[feature] = number;
      } else if (schema.type === "number") {
        const number = Number(raw);
        if (!Number.isFinite(number)) {
          setError(`Invalid numeric input: ${feature}`);
          setRunning(false);
          return;
        }
        if (schema.minimum !== undefined && number < schema.minimum) {
          setError(`${feature} must be at least ${schema.minimum}`);
          setRunning(false);
          return;
        }
        if (schema.maximum !== undefined && number > schema.maximum) {
          setError(`${feature} must be at most ${schema.maximum}`);
          setRunning(false);
          return;
        }
        features[feature] = number;
      } else {
        const text = String(raw).trim();
        if (!text) {
          setError(`Required field missing: ${feature}`);
          setRunning(false);
          return;
        }
        if (schema.enum && !schema.enum.includes(text)) {
          setError(`${feature} must be one of: ${schema.enum.join(", ")}`);
          setRunning(false);
          return;
        }
        features[feature] = text;
      }
    }
    try {
      const body = await apiJson(`/api/models/${encodeURIComponent(modelId)}/predict`, {
        method: "POST",
        body: JSON.stringify({ features }),
      });
      setResult(body);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setRunning(false);
    }
  }

  const prediction = result?.prediction;
  const hasLapTimeInterval = [
    prediction?.p10_lap_time_s,
    prediction?.predicted_lap_time_s,
    prediction?.p90_lap_time_s,
  ].every((value) => typeof value === "number" && Number.isFinite(value));
  const intervalPosition = hasLapTimeInterval
    ? prediction.p90_lap_time_s === prediction.p10_lap_time_s
      ? 50
      : Math.max(0, Math.min(
        100,
        ((prediction.predicted_lap_time_s - prediction.p10_lap_time_s)
          / (prediction.p90_lap_time_s - prediction.p10_lap_time_s)) * 100,
      ))
    : null;

  return (
    <>
      <ModuleHeading
        eyebrow="MODEL INFERENCE · SAVED ARTIFACTS"
        title={<>AI Prediction <span>Centre</span></>}
        subtitle="Run registered model artifacts with explicit, validated inputs."
        index="02"
      />
      {loading ? (
        <div className="panel module-state">Loading registered models…</div>
      ) : !models.length ? (
        <div className="panel module-state">
          {error || "No registered models are currently available."}
        </div>
      ) : (
        <div className="prediction-layout">
          <section className="panel model-catalog">
            <div className="panel-heading">
              <div><p className="eyebrow">REGISTERED MODELS</p><h2>Model selection</h2></div>
              <span className="count-badge">{models.filter((item) => item.available).length}</span>
            </div>
            <div className="model-list">
              {models.map((item) => (
                <button
                  key={item.model_id}
                  type="button"
                  className={`model-option${modelId === item.model_id ? " is-selected" : ""}`}
                  disabled={!item.available}
                  onClick={() => setModelId(item.model_id)}
                >
                  <span className="model-status" />
                  <span>
                    <strong>{item.name}</strong>
                    <small>{item.available ? "Artifact available" : "Unavailable"}</small>
                    <small className="model-summary">
                      {MODEL_EXPLANATIONS[item.model_id] || `Target: ${item.prediction_target}`}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <section className="panel prediction-form-panel">
              <div className="panel-heading">
                <div><p className="eyebrow">FEATURE CONTRACT</p><h2>{selected.name}</h2></div>
                <span className="version-tag">v{selected.model_version || "—"}</span>
              </div>
              <div className="model-description">
                <div><span>TARGET</span><strong>{selected.prediction_target}</strong></div>
                <div><span>TYPE</span><strong>{selected.model_type}</strong></div>
                <div className="model-explainer">
                  <span>IN PLAIN LANGUAGE</span>
                  <strong>{MODEL_EXPLANATIONS[selected.model_id] || `This model predicts ${selected.prediction_target}.`}</strong>
                </div>
              </div>
              <form onSubmit={runPrediction} className="prediction-form">
                {driverFeature && driverRecordsError && (
                  <div className="module-error" role="alert">
                    Recorded driver lookup failed: {driverRecordsError}. Enter driver and related values manually.
                  </div>
                )}
                <div className="feature-grid">
                  {selected.input_features.map((feature) => {
                    const schema = selected.input_schema?.[feature] || {};
                    const booleanField = schema.type === "boolean";
                    const enumValues = Array.isArray(schema.enum) ? schema.enum : null;
                    const isDriverSelector = feature === driverFeature
                      && (driverRecordsLoading || driverOptions.length > 0);
                    const isDriverLinked = Boolean(selectedDriverRecord)
                      && ["Team", "team_name", "year"].includes(feature)
                      && values[feature] !== "";
                    const fieldHint = isDriverSelector
                      ? "Choose a registered driver-season entry to fill its matching team and year."
                      : isDriverLinked
                        ? `Auto-filled from ${selectedDriverRecord.season} recorded driver results.`
                        : "";
                    const fieldHintId = fieldHint ? `${selected.model_id}-${feature}-hint` : undefined;
                    return (
                      <label className="feature-field" key={feature}>
                        <span>{feature}</span>
                        {isDriverSelector ? (
                          <select
                            aria-label={feature}
                            aria-describedby={fieldHintId}
                            value={selectedDriverRecordKey}
                            disabled={driverRecordsLoading}
                            onChange={(event) => selectDriverRecord(event.target.value)}
                          >
                            <option value="">
                              {driverRecordsLoading ? "Loading recorded drivers…" : "Select driver and season"}
                            </option>
                            {driverOptions.map((record) => (
                              <option key={driverRecordKey(record)} value={driverRecordKey(record)}>
                                {record.season} · {record.driver_code} · {record.driver_name || record.driver_code}
                                {record.constructor_name ? ` · ${record.constructor_name}` : " · team not recorded"}
                              </option>
                            ))}
                          </select>
                        ) : booleanField ? (
                          <select
                            aria-label={feature}
                            value={values[feature] ?? ""}
                            onChange={(event) => updateValue(feature, event.target.value)}
                          >
                            <option value="">Select 0 or 1</option>
                            <option value="0">0 · False / No</option>
                            <option value="1">1 · True / Yes</option>
                          </select>
                        ) : enumValues ? (
                          <select
                            aria-label={feature}
                            value={values[feature] ?? ""}
                            onChange={(event) => updateValue(feature, event.target.value)}
                          >
                            <option value="">Select a value</option>
                            {enumValues.map((value) => (
                              <option key={String(value)} value={String(value)}>{String(value)}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            aria-label={feature}
                            aria-describedby={fieldHintId}
                            type={schema.type === "string" ? "text" : "number"}
                            step={schema.type === "integer" ? "1" : "any"}
                            min={schema.minimum ?? undefined}
                            max={schema.maximum ?? undefined}
                            value={values[feature] ?? ""}
                            readOnly={isDriverLinked}
                            onChange={(event) => updateValue(feature, event.target.value)}
                          />
                        )}
                        {fieldHint && <small className="feature-hint" id={fieldHintId}>{fieldHint}</small>}
                      </label>
                    );
                  })}
                </div>
                <button className="button button-primary predict-button" type="submit" disabled={running || !selected.available}>
                  {running ? "Running model…" : "Run prediction"} <span aria-hidden="true">↗</span>
                </button>
              </form>

              {error && <div className="module-error" role="alert">{error}</div>}
              {result && (
                <div className="prediction-output">
                  <div className="prediction-output-heading">
                    <div>
                      <p className="eyebrow">MODEL OUTPUT</p>
                      <h3>What did this model estimate?</h3>
                      <p className="chart-explanation">
                        Values below are the API response for your supplied inputs. They are estimates, not observed race results.
                      </p>
                    </div>
                  </div>
                  <div className="prediction-values">
                    {Object.entries(result.prediction).map(([key, value]) => (
                      <div
                        className="prediction-value"
                        key={key}
                        tabIndex="0"
                        title={`${key}: ${String(value)}`}
                      >
                        <span>{key.replaceAll("_", " ")}</span>
                        <strong>
                          {typeof value === "number"
                            ? Number.isInteger(value) ? value : value.toFixed(4)
                            : String(value)}
                        </strong>
                        <small title={`${key}: ${String(value)}`}>
                          {key === "predicted_lap_time_s" || key === "p10_lap_time_s" || key === "p90_lap_time_s"
                            ? "model estimate · seconds"
                            : key === "probability"
                              ? "model probability"
                              : "returned model value"}
                        </small>
                      </div>
                    ))}
                  </div>
                  {hasLapTimeInterval && (
                    <div className="prediction-interval-visual">
                      <strong>What lap-time interval did the model return?</strong>
                      <p className="chart-explanation">
                        The band spans the model's p10 to p90 estimates; the marker shows its point estimate. These are predicted values, not recorded lap times.
                      </p>
                      <div
                        className="prediction-interval"
                        role="img"
                        aria-label={`Predicted lap-time interval from ${prediction.p10_lap_time_s.toFixed(3)} to ${prediction.p90_lap_time_s.toFixed(3)} seconds; point estimate ${prediction.predicted_lap_time_s.toFixed(3)} seconds`}
                      >
                        <span
                          className="prediction-interval-band"
                          title={`Model interval: ${prediction.p10_lap_time_s.toFixed(3)}–${prediction.p90_lap_time_s.toFixed(3)} seconds`}
                        />
                        <span
                          className="prediction-interval-point"
                          style={{ left: `${intervalPosition}%` }}
                          title={`Point estimate: ${prediction.predicted_lap_time_s.toFixed(3)} seconds`}
                        />
                      </div>
                      <div className="interval-scale">
                        <span>p10 · {prediction.p10_lap_time_s.toFixed(3)} s</span>
                        <span>p90 · {prediction.p90_lap_time_s.toFixed(3)} s</span>
                      </div>
                    </div>
                  )}
                  {typeof result.prediction.probability === "number" && (
                    <div className="probability-visual">
                      <div className="probability-label">
                        <strong>
                          How likely is {MODEL_POSITIVE_OUTCOMES[selected.model_id] || "the model's positive class"}?
                        </strong>
                        <span>{(result.prediction.probability * 100).toFixed(1)}%</span>
                      </div>
                      <div
                        className="probability-bar"
                        role="meter"
                        aria-label={`Model probability ${(result.prediction.probability * 100).toFixed(1)} percent`}
                        aria-valuemin="0"
                        aria-valuemax="100"
                        aria-valuenow={Math.max(0, Math.min(100, result.prediction.probability * 100))}
                        title="Probability returned by the selected model; it is not a certainty."
                      >
                        <span style={{ width: `${Math.max(0, Math.min(100, result.prediction.probability * 100))}%` }} />
                      </div>
                      <div className="probability-scale"><span>0%</span><span>50%</span><span>100%</span></div>
                    </div>
                  )}
                </div>
              )}
              {selected.blockers?.length > 0 && (
                <div className="limitation-box">
                  <strong>Model limitations</strong>
                  <ul>{selected.blockers.map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}

function StrategyLab() {
  const [season, setSeason] = useState("2021");
  const [round, setRound] = useState("13");
  const [pitLoss, setPitLoss] = useState("22");
  const [scenarioA, setScenarioA] = useState({ name: "Medium → Hard", compounds: "MEDIUM,HARD", pits: "25" });
  const [scenarioB, setScenarioB] = useState({ name: "Soft → Hard", compounds: "SOFT,HARD", pits: "18" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  async function compare(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setResult(null);
    if (!season || !round || !pitLoss
      || !Number.isFinite(Number(season))
      || !Number.isFinite(Number(round))
      || !Number.isFinite(Number(pitLoss))
      || Number(pitLoss) < 0
      || Number(pitLoss) > 120) {
      setError("Season, round and pit-loss values must be valid.");
      setLoading(false);
      return;
    }
    const parseScenario = (scenario) => ({
      name: scenario.name.trim(),
      compounds: scenario.compounds
        .split(",")
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
      pit_stop_laps: scenario.pits
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => Number(item)),
    });
    const scenarios = [parseScenario(scenarioA), parseScenario(scenarioB)];
    if (scenarios.some((item) => !item.name || item.compounds.length !== item.pit_stop_laps.length + 1
      || item.pit_stop_laps.some((lap) => !Number.isInteger(lap)))) {
      setError("Each strategy needs valid lap integers and one compound per stint.");
      setLoading(false);
      return;
    }
    try {
      const body = await apiJson("/api/strategy/compare", {
        method: "POST",
        body: JSON.stringify({
          season: Number(season),
          round: Number(round),
          pit_loss_seconds: Number(pitLoss),
          scenarios,
        }),
      });
      setResult(body);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  const fastest = result?.data?.[0];

  return (
    <>
      <ModuleHeading
        eyebrow="ASSUMPTION-BASED COMPARISON"
        title={<>Race Strategy <span>Lab</span></>}
        subtitle="How could different tyre and pit-stop plans compare under the same historical assumptions?"
        index="03"
      />
      <form className="panel strategy-form" onSubmit={compare}>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">SELECTED RACE</p>
            <h2>Configure two race plans</h2>
            <p className="chart-explanation">
              Choose a season, round, compounds and pit laps. The estimate uses recorded stint medians plus your pit-loss assumption.
            </p>
          </div>
          <span className="assumption-badge">NOT A PHYSICS SIMULATION</span>
        </div>
        <div className="strategy-controls">
          <label><span>SEASON</span><input type="number" min="2021" max="2030" value={season} onChange={(e) => setSeason(e.target.value)} /></label>
          <label><span>ROUND</span><input type="number" min="1" max="99" value={round} onChange={(e) => setRound(e.target.value)} /></label>
          <label><span>PIT LOSS / STOP (SECONDS)</span><input type="number" min="0" max="120" step="0.1" value={pitLoss} onChange={(e) => setPitLoss(e.target.value)} /></label>
        </div>
        <div className="scenario-grid">
          {[scenarioA, scenarioB].map((scenario, index) => {
            const setter = index === 0 ? setScenarioA : setScenarioB;
            return (
              <div className="scenario-card" key={index}>
                <p className="eyebrow">SCENARIO {index === 0 ? "A" : "B"}</p>
                <label><span>NAME</span><input value={scenario.name} onChange={(e) => setter({ ...scenario, name: e.target.value })} /></label>
                <label><span>COMPOUNDS · IN STINT ORDER</span><input value={scenario.compounds} onChange={(e) => setter({ ...scenario, compounds: e.target.value.toUpperCase() })} /></label>
                <label><span>PIT STOP LAP(S) · COMMA SEPARATED</span><input value={scenario.pits} onChange={(e) => setter({ ...scenario, pits: e.target.value })} /></label>
              </div>
            );
          })}
        </div>
        <button className="button button-primary compare-button" type="submit" disabled={loading}>
          {loading ? "Calculating…" : "Compare strategies"} <span aria-hidden="true">↗</span>
        </button>
      </form>
      {error && <div className="module-error" role="alert">{error}</div>}
      {result && (
        <section className="strategy-results">
          <div className="strategy-comparison-heading">
            <p className="eyebrow">MODELLED SCENARIOS</p>
            <h2>Which plan has the lower estimated total time?</h2>
            <p className="chart-explanation">
              Bar length compares the returned estimates; hover or focus a bar for its exact total. This comparison is not a prediction of the race result.
            </p>
          </div>
          <div className="assumption-notice">
            <strong>Simplified historical assumption</strong>
            <p>{result.assumptions}</p>
            <p>{result.data_warning}</p>
          </div>
          <div className="strategy-result-grid">
            {result.data.map((scenario) => {
              const total = scenario.estimated_total_time_seconds;
              const fastestTime = fastest.estimated_total_time_seconds;
              const width = fastestTime > 0
                ? Math.max(18, 100 - ((total - fastestTime) / fastestTime) * 100)
                : 100;
              return (
                <article className="panel strategy-result" key={scenario.name}>
                  <div className="strategy-result-heading">
                    <div><p className="eyebrow">ESTIMATE</p><h2>{scenario.name}</h2></div>
                    {scenario.difference_from_fastest_seconds === 0
                      ? <span className="best-badge">FASTEST MODELLED</span>
                      : <span className="difference-badge">+{scenario.difference_from_fastest_seconds.toFixed(1)} s</span>}
                  </div>
                  <div className="strategy-time">{total.toFixed(1)} s</div>
                  <div
                    className="strategy-bar"
                    role="img"
                    tabIndex="0"
                    title={`${scenario.name}: ${total.toFixed(1)} seconds estimated total time`}
                    aria-label={`${scenario.name}, estimated total ${total.toFixed(1)} seconds`}
                  >
                    <span style={{ width: `${width}%` }} />
                  </div>
                  <dl className="strategy-stats">
                    <div><dt>Pit stops</dt><dd>{scenario.pit_stop_count}</dd></div>
                    <div><dt>Pit laps</dt><dd>{scenario.pit_stop_laps.join(", ") || "—"}</dd></div>
                    <div><dt>Historical stint time</dt><dd>{scenario.historical_stint_time_seconds.toFixed(1)} s</dd></div>
                    <div><dt>Pit-loss assumption</dt><dd>{scenario.pit_time_assumption_seconds.toFixed(1)} s</dd></div>
                  </dl>
                  <div className="stint-list">
                    {scenario.stints.map((stint, index) => (
                      <div
                        key={index}
                        title={`${stint.compound} compound, laps ${stint.start_lap} to ${stint.end_lap}; ${stint.median_lap_time_seconds.toFixed(3)} seconds recorded median per lap`}
                      >
                        <span className={`tyre-dot tyre-${stint.compound}`} />
                        <strong>{stint.compound}</strong>
                        <span>L{stint.start_lap}–{stint.end_lap} · {stint.lap_count} laps</span>
                        <span>{stint.median_lap_time_seconds.toFixed(3)} s median</span>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

function AnalyticsDashboard() {
  const [season, setSeason] = useState("");
  const [circuit, setCircuit] = useState("");
  const [circuits, setCircuits] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load(nextSeason = season, nextCircuit = circuit) {
    setLoading(true);
    setError("");
    const query = new URLSearchParams();
    if (nextSeason) query.set("season", nextSeason);
    if (nextCircuit) query.set("circuit", nextCircuit);
    try {
      const body = await apiJson(`/api/analytics/summary${query.size ? `?${query}` : ""}`);
      setSummary(body);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    apiJson("/api/circuits")
      .then((body) => setCircuits(body.data || []))
      .catch(() => setCircuits([]));
    load("", "");
  }, []);

  async function changeSeason(value) {
    setSeason(value);
    setCircuit("");
    try {
      const query = value ? `?season=${encodeURIComponent(value)}` : "";
      const body = await apiJson(`/api/circuits${query}`);
      setCircuits(body.data || []);
    } catch {
      setCircuits([]);
    }
    await load(value, "");
  }

  async function changeCircuit(value) {
    setCircuit(value);
    await load(season, value);
  }

  const compoundTimes = (summary?.compounds || []).map((item) => item.median_lap_time_seconds);
  const driverTimes = (summary?.driver_comparison || []).map((item) => item.median_lap_time_seconds);

  return (
    <>
      <ModuleHeading
        eyebrow="ACTUAL REGISTERED DATA"
        title={<>Race Analytics <span>Dashboard</span></>}
        subtitle="What do the integrated race records show about pace, tyres, drivers and event coverage?"
        index="04"
      />
      <section className="panel analytics-filter">
        <label><span>SEASON</span>
          <select value={season} onChange={(event) => void changeSeason(event.target.value)}>
            <option value="">All seasons</option>
            {[2021, 2022, 2023, 2024, 2025].map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
        <label><span>CIRCUIT</span>
          <select value={circuit} onChange={(event) => void changeCircuit(event.target.value)}>
            <option value="">All circuits</option>
            {circuits.map((item) => (
              <option key={item.circuit_name || item} value={item.circuit_name || item}>
                {item.circuit_name || item}
              </option>
            ))}
          </select>
        </label>
      </section>
      {loading && <div className="panel module-state">Loading registered race data…</div>}
      {error && <div className="module-error" role="alert">{error}</div>}
      {!loading && summary && (
        <>
          <div className="analytics-kpis">
            <article className="panel kpi-card"><span>RACES</span><strong>{summary.race_count}</strong><small>Registered race keys</small></article>
            <article className="panel kpi-card"><span>LAP ROWS</span><strong>{summary.lap_row_count.toLocaleString()}</strong><small>Historical observations</small></article>
            <article className="panel kpi-card"><span>MEDIAN LAP</span><strong>{summary.median_lap_time_seconds?.toFixed(3) ?? "—"} <small>s</small></strong><small>Recorded median</small></article>
            <article className="panel kpi-card"><span>PIT MARKERS</span><strong>{summary.pit_marker_count.toLocaleString()}</strong><small>Pit-in/out rows</small></article>
            <article className="panel kpi-card"><span>RACE EVENTS</span><strong>{summary.race_event_row_count.toLocaleString()}</strong><small>Control and track rows</small></article>
          </div>
          <div className="analytics-grid">
            <section className="panel analytics-card">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">TYRE COMPOUNDS</p>
                  <h2>How did median lap times differ by compound?</h2>
                  <p className="chart-explanation">
                    Longer bars mean a faster median within the displayed compounds. Counts are recorded lap observations; conditions are not controlled.
                  </p>
                </div>
              </div>
              <div className="compound-chart">
                {summary.compounds.map((item) => {
                  const median = Number.isFinite(item.median_lap_time_seconds)
                    ? item.median_lap_time_seconds.toFixed(3)
                    : "—";
                  return (
                      <div
                        className="compound-row"
                        key={item.compound}
                        tabIndex="0"
                        title={`${item.compound}: median ${median} seconds, ${item.observation_count.toLocaleString()} recorded laps`}
                      >
                        <span className={`tyre-dot tyre-${item.compound}`} />
                        <strong>{item.compound}</strong>
                        <div><span style={{ width: `${fasterBarWidth(item.median_lap_time_seconds, compoundTimes)}%` }} /></div>
                        <span>{item.observation_count.toLocaleString()} laps · {median} s</span>
                      </div>
                  );
                })}
                {!summary.compounds.length && <div className="chart-empty">No recorded tyre observations match these filters.</div>}
              </div>
            </section>
            <section className="panel analytics-card">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">DRIVER COMPARISON</p>
                  <h2>Which drivers recorded the quickest median laps?</h2>
                  <p className="chart-explanation">
                    Longer bars mean a faster median within this filtered driver set. The exact median and sample count are shown.
                  </p>
                </div>
              </div>
              <div className="driver-chart">
                {summary.driver_comparison.map((item) => {
                  const median = Number.isFinite(item.median_lap_time_seconds)
                    ? item.median_lap_time_seconds.toFixed(3)
                    : "—";
                  return (
                  <div
                    className="driver-row"
                    key={item.driver}
                    tabIndex="0"
                    title={`${item.driver}: median ${median} seconds across ${item.lap_count.toLocaleString()} recorded laps`}
                  >
                    <strong>{item.driver}</strong>
                    <div><span style={{ width: `${fasterBarWidth(item.median_lap_time_seconds, driverTimes)}%` }} /></div>
                    <span>{median} s · {item.lap_count.toLocaleString()} laps</span>
                  </div>
                  );
                })}
                {!summary.driver_comparison.length && <div className="chart-empty">No driver lap observations match these filters.</div>}
              </div>
            </section>
            <section className="panel analytics-card analytics-wide">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">SEASON TREND</p>
                  <h2>How did recorded median lap time vary by season?</h2>
                  <p className="chart-explanation">
                    Columns show registered medians and lap counts for the selected filters. A season filter may leave only one column.
                  </p>
                </div>
              </div>
              <div className="season-chart">
                {summary.by_season.map((item) => {
                  const values = summary.by_season
                    .map((entry) => entry.median_lap_time_seconds)
                    .filter((value) => Number.isFinite(value));
                  const hasMedian = Number.isFinite(item.median_lap_time_seconds);
                  const minTime = values.length ? Math.min(...values) : 0;
                  const maxTime = values.length ? Math.max(...values) : 0;
                  const relativeHeight = !hasMedian
                    ? 0
                    : maxTime === minTime
                      ? 100
                      : 20 + 80 * ((item.median_lap_time_seconds - minTime) / (maxTime - minTime));
                  const median = hasMedian
                    ? item.median_lap_time_seconds.toFixed(3)
                    : "unavailable";
                  return (
                  <div
                    className="season-column"
                    key={item.season}
                    tabIndex="0"
                    title={`${item.season}: median ${median} seconds across ${item.lap_count.toLocaleString()} recorded laps`}
                  >
                    <strong>{hasMedian ? `${median} s` : "—"}</strong>
                    <div className="season-bar"><span style={{ height: `${relativeHeight}%` }} /></div>
                    <span>{item.season}</span>
                  </div>
                  );
                })}
                {!summary.by_season.length && <div className="chart-empty">No seasonal observations match these filters.</div>}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}

export { PredictionCentre, StrategyLab, AnalyticsDashboard };
