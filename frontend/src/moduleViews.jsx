import { useEffect, useMemo, useRef, useState } from "react";

const MODEL_EXPLANATIONS = {
  lap_time: "Estimates lap pace as a ratio to the supplied reference lap; the API also returns a lap-time estimate and prediction interval.",
  tyre_degradation: "Estimates lap time (s) from tyre age, compound and driver/team context. It does not predict a tyre-wear percentage.",
  safety_car: "Estimates the Safety Car deployment outcome for a race lap from the supplied lap and previous-lap conditions.",
  vsc: "Estimates the Virtual Safety Car deployment outcome for a race lap from the supplied lap and previous-lap conditions.",
  pit_lane_elapsed: "Estimates elapsed time for the model's pit-lane target; this is not a stationary pit-stop duration.",
  retirement_risk: "Estimates a binary retirement outcome from early-race inputs; it is not a full-race guarantee.",
};
// Units shown in brackets after model feature names. Counts (laps, positions) and
// ratios have no unit. Pressure from the timing feed is in millibar, i.e. hPa.
const FEATURE_UNITS = {
  AirTemp: "°C",
  TrackTemp: "°C",
  Humidity: "%",
  Pressure: "hPa",
  WindSpeed: "m/s",
  WindDirection: "°",
  gap_ahead_s: "s",
  reference_lap_s: "s",
  EarlyRaceAvgLapTime: "s",
  min_since_neutral: "min",
  rain_risk_pct: "%",
};
const OUTPUT_UNITS = { predicted_lap_time_s: "s", p10_lap_time_s: "s", p90_lap_time_s: "s" };
const withUnit = (label, unit) => (unit ? `${label} (${unit})` : label);

const MODEL_POSITIVE_OUTCOMES = {
  safety_car: "a Safety Car deployment",
  vsc: "a Virtual Safety Car deployment",
  retirement_risk: "a retirement",
};

// Timing-screen style gap: 0 for the fastest entry, otherwise seconds behind it.
function gapToFastest(value, values) {
  const validValues = values.filter((item) => Number.isFinite(item));
  if (!Number.isFinite(value) || !validValues.length) return null;
  return value - Math.min(...validValues);
}

function formatGap(gap) {
  if (gap === null) return "—";
  return gap === 0 ? "FASTEST" : `+${gap.toFixed(3)} (s)`;
}

function fasterBarWidth(value, values) {
  const validValues = values.filter((item) => Number.isFinite(item));
  if (!Number.isFinite(value) || !validValues.length) return 0;
  const fastest = Math.min(...validValues);
  const slowest = Math.max(...validValues);
  return slowest === fastest
    ? 100
    : 20 + 80 * ((slowest - value) / (slowest - fastest));
}

// The race data and the trained models sometimes name the same venue differently.
const CIRCUIT_ALIASES = {
  "monte carlo": "Monaco",
  monaco: "Monte Carlo",
  "miami gardens": "Miami",
  miami: "Miami Gardens",
};

function sameName(a, b) {
  return String(a ?? "").toLocaleLowerCase() === String(b ?? "").toLocaleLowerCase();
}

// One entry per driver and team pairing; the season does not take part.
function driverRecordKey(record) {
  return [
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

// Grey blocks shaped like the content that is loading, so the layout does not jump.
function Skeleton({ variant = "chart", label = "Loading…" }) {
  const block = (className, key) => <span className={`skeleton-block ${className}`} key={key} />;
  let content;
  if (variant === "kpis") {
    content = (
      <div className="analytics-kpis">
        {[0, 1, 2, 3, 4].map((index) => (
          <div className="panel kpi-card skeleton-card" key={index}>
            {block("skeleton-line skeleton-short")}
            {block("skeleton-number")}
            {block("skeleton-line")}
          </div>
        ))}
      </div>
    );
  } else if (variant === "cards") {
    content = (
      <div className="skeleton-grid">
        {[0, 1].map((index) => (
          <div className="panel skeleton-card" key={index}>
            {block("skeleton-line skeleton-short")}
            {block("skeleton-title")}
            {[0, 1, 2, 3, 4].map((row) => block("skeleton-bar", row))}
          </div>
        ))}
      </div>
    );
  } else if (variant === "form") {
    content = (
      <div className="skeleton-split">
        <div className="panel skeleton-card">
          {block("skeleton-title")}
          {[0, 1, 2, 3, 4, 5].map((row) => block("skeleton-row", row))}
        </div>
        <div className="panel skeleton-card">
          {block("skeleton-title")}
          <div className="skeleton-fields">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => block("skeleton-field", row))}
          </div>
        </div>
      </div>
    );
  } else {
    content = (
      <div className="panel skeleton-card">
        {block("skeleton-line skeleton-short")}
        {block("skeleton-title")}
        {block("skeleton-chart")}
      </div>
    );
  }
  return (
    <div className="skeleton" role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      {content}
    </div>
  );
}

// Explains why nothing is shown and offers the next step.
function EmptyState({ title, message, actionLabel, onAction, tone = "info" }) {
  return (
    <div className={`panel empty-state empty-state-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <strong>{title}</strong>
      {message && <p>{message}</p>}
      {actionLabel && onAction && (
        <button className="button empty-state-action" type="button" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

function ModuleHeading({ eyebrow, title, subtitle, index }) {
  return (
    <section className="page-heading">
      <div>
        <p className="eyebrow"><span className="eyebrow-line" />{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      <div className="heading-mark" aria-hidden="true">{index} / 05</div>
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
  const [circuits, setCircuits] = useState([]);
  const [circuitsLoading, setCircuitsLoading] = useState(false);
  const [circuitsError, setCircuitsError] = useState("");
  const [races, setRaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [modelsAttempt, setModelsAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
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
  }, [modelsAttempt]);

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
  const circuitFeature = selected?.input_features.find(
    (feature) => feature === "circuit" || feature === "location",
  ) || "";
  const selectedDriverSchema = selected?.input_schema?.[driverFeature] || {};
  const selectedTeamFeature = selected?.input_features.find(
    (feature) => feature === "Team" || feature === "team_name",
  ) || "";
  const selectedTeamSchema = selected?.input_schema?.[selectedTeamFeature] || {};
  const driverOptions = useMemo(
    () => {
      const uniqueRecords = new Map();
      driverRecords
        .filter((record) => record.driver_code)
        .forEach((record) => {
          const key = driverRecordKey(record);
          const current = uniqueRecords.get(key);
          const seasons = new Set(current?.seasons || []);
          if (record.season != null) seasons.add(Number(record.season));
          const longerName = !current
            || String(record.driver_name || "").length > String(current.driver_name || "").length;
          uniqueRecords.set(key, {
            ...(longerName ? record : current),
            seasons: [...seasons].filter(Number.isFinite).sort((a, b) => a - b),
          });
        });
      return [...uniqueRecords.values()].sort((a, b) => (
        String(a.driver_name || a.driver_code).localeCompare(String(b.driver_name || b.driver_code))
        || String(a.constructor_name || "").localeCompare(String(b.constructor_name || ""))
      ));
    },
    [driverRecords],
  );
  const driverOptionsForModel = useMemo(() => {
    const driverCategories = Array.isArray(selectedDriverSchema.enum)
      ? new Set(selectedDriverSchema.enum.map(String))
      : null;
    const teamCategories = Array.isArray(selectedTeamSchema.enum)
      ? new Set(selectedTeamSchema.enum.map(String))
      : null;
    // A team picked before any driver narrows the driver list to that team's drivers.
    const chosenTeam = selectedTeamFeature && !selectedDriverRecordKey
      ? values[selectedTeamFeature]
      : "";
    return driverOptions.filter((record) => (
      (!driverFeature || !driverCategories || driverCategories.has(String(record.driver_code)))
      && (!selectedTeamFeature || !teamCategories
        || teamCategories.has(String(record.constructor_name || "")))
      && (!chosenTeam || String(record.constructor_name || "") === String(chosenTeam))
    ));
  }, [
    driverOptions,
    driverFeature,
    selectedDriverSchema.enum,
    selectedDriverRecordKey,
    selectedTeamFeature,
    selectedTeamSchema.enum,
    values,
  ]);
  const selectedDriverRecord = driverOptions.find(
    (record) => driverRecordKey(record) === selectedDriverRecordKey,
  ) || null;
  // Only the chosen year decides which circuits (and race distances) are offered.
  const circuitSeason = values.year === "" || values.year == null ? null : values.year;

  useEffect(() => {
    if (!circuitFeature) {
      setCircuits([]);
      setCircuitsError("");
      setCircuitsLoading(false);
      return undefined;
    }
    let active = true;
    setCircuitsLoading(true);
    setCircuitsError("");
    const query = circuitSeason == null
      ? ""
      : `?season=${encodeURIComponent(circuitSeason)}`;
    apiJson(`/api/circuits${query}`)
      .then((body) => {
        if (active) setCircuits(body.data || []);
      })
      .catch((requestError) => {
        if (active) setCircuitsError(requestError.message);
      })
      .finally(() => {
        if (active) setCircuitsLoading(false);
      });
    return () => { active = false; };
  }, [circuitFeature, circuitSeason]);

  const hasLapNumber = Boolean(selected?.input_features.includes("LapNumber"));
  useEffect(() => {
    if (!circuitFeature || !hasLapNumber) {
      setRaces([]);
      return undefined;
    }
    let active = true;
    const query = circuitSeason == null ? "" : `?season=${encodeURIComponent(circuitSeason)}`;
    apiJson(`/api/races${query}`)
      .then((body) => {
        if (active) setRaces(body.data || []);
      })
      .catch(() => {
        if (active) setRaces([]);
      });
    return () => { active = false; };
  }, [circuitFeature, circuitSeason, hasLapNumber]);

  const circuitSchema = selected?.input_schema?.[circuitFeature] || {};
  // Maps each circuit name the model accepts to the name used in the race data.
  const circuitDataNames = useMemo(() => {
    const trained = Array.isArray(circuitSchema.enum) ? circuitSchema.enum.map(String) : null;
    const names = new Map();
    circuits.map(String).forEach((dataName) => {
      const alias = CIRCUIT_ALIASES[dataName.toLocaleLowerCase()];
      const modelName = !trained
        ? dataName
        : trained.find((value) => sameName(value, dataName))
          || (alias && trained.find((value) => sameName(value, alias)));
      if (modelName && !names.has(modelName)) names.set(modelName, dataName);
    });
    return names;
  }, [circuits, circuitSchema.enum]);
  const circuitOptions = useMemo(
    () => [...circuitDataNames.keys()].sort((a, b) => a.localeCompare(b)),
    [circuitDataNames],
  );
  const selectedCircuit = circuitFeature ? values[circuitFeature] : "";
  const raceInfo = useMemo(() => {
    if (!selectedCircuit) return null;
    const names = [
      selectedCircuit,
      circuitDataNames.get(String(selectedCircuit)),
      CIRCUIT_ALIASES[String(selectedCircuit).toLocaleLowerCase()],
    ].filter(Boolean);
    const matches = races.filter((race) => (
      Number.isInteger(race.lap_count) && race.lap_count > 0
      && names.some((name) => sameName(race.circuit_name, name))
    ));
    if (!matches.length) return null;
    // Without a chosen season, use the most recent season raced at this circuit.
    const season = Math.max(...matches.map((race) => Number(race.season)));
    const seasonRaces = matches.filter((race) => Number(race.season) === season);
    return {
      season,
      lapCount: Math.max(...seasonRaces.map((race) => race.lap_count)),
      events: seasonRaces.map((race) => race.event_name).filter(Boolean),
      seasonChosen: circuitSeason != null,
    };
  }, [circuitDataNames, circuitSeason, races, selectedCircuit]);
  const raceLapCount = raceInfo?.lapCount ?? null;
  const derivedLapFeatures = circuitFeature && hasLapNumber
    ? ["laps_remaining", "race_progress"].filter((feature) => selected?.input_features.includes(feature))
    : [];

  useEffect(() => {
    if (!derivedLapFeatures.length) return;
    const lap = Number(values.LapNumber);
    const valid = raceLapCount != null && values.LapNumber !== "" && values.LapNumber != null
      && Number.isInteger(lap) && lap >= 1 && lap <= raceLapCount;
    const derived = {
      laps_remaining: valid ? String(raceLapCount - lap) : "",
      race_progress: valid ? String(Number((lap / raceLapCount).toFixed(4))) : "",
    };
    setValues((current) => {
      if (derivedLapFeatures.every((feature) => current[feature] === derived[feature])) return current;
      const next = { ...current };
      derivedLapFeatures.forEach((feature) => { next[feature] = derived[feature]; });
      return next;
    });
  }, [derivedLapFeatures.join("|"), raceLapCount, values.LapNumber]); // eslint-disable-line react-hooks/exhaustive-deps
  const availableSeasons = useMemo(
    () => [...new Set(driverRecords
      .map((record) => Number(record.season))
      .filter(Number.isInteger))].sort((a, b) => a - b),
    [driverRecords],
  );
  const availableTeams = useMemo(() => {
    const categories = Array.isArray(selectedTeamSchema.enum)
      ? selectedTeamSchema.enum.map(String)
      : [];
    const recorded = new Set(driverOptions.map((record) => String(record.constructor_name || "")));
    return categories
      .filter((team) => team && recorded.has(team))
      .sort((a, b) => a.localeCompare(b));
  }, [driverOptions, selectedTeamSchema.enum]);

  useEffect(() => {
    if (!circuitFeature || circuitsLoading || circuitsError) return;
    const currentCircuit = values[circuitFeature];
    if (currentCircuit && !circuitOptions.includes(String(currentCircuit))) {
      setValues((current) => ({ ...current, [circuitFeature]: "" }));
      setResult(null);
    }
  }, [circuitFeature, circuitOptions, circuitsError, circuitsLoading, values]);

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
    if (feature === "year") {
      // The year only changes the circuits and race distance on offer; the driver stays.
      setValues((current) => ({ ...current, year: value }));
      setResult(null);
      setError("");
      return;
    }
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
    const record = driverOptionsForModel.find((item) => driverRecordKey(item) === recordKey);
    setSelectedDriverRecordKey(record ? recordKey : "");
    setResult(null);
    setError("");
    setValues((current) => {
      const next = { ...current };
      if (!record) {
        if (driverFeature) next[driverFeature] = "";
        if (selectedDriverRecord) {
          ["Team", "team_name"].forEach((feature) => {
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
    if (raceLapCount != null && values.LapNumber !== "" && Number(values.LapNumber) > raceLapCount) {
      setError(`LapNumber must be at most ${raceLapCount} (laps recorded at ${selectedCircuit} in ${raceInfo.season})`);
      setRunning(false);
      return;
    }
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
        index="04"
      />
      {loading ? (
        <Skeleton variant="form" label="Loading registered models…" />
      ) : !models.length ? (
        <EmptyState
          tone={error ? "error" : "info"}
          title={error ? "The model list could not be loaded" : "No models are registered yet"}
          message={error || "Train the model artifacts (scripts/train_model_artifacts.py) and reload this page."}
          actionLabel="Try again"
          onAction={() => setModelsAttempt((value) => value + 1)}
        />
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
                    Recorded driver lookup failed: {driverRecordsError}. Model-supported category options remain available.
                  </div>
                )}
                {circuitFeature && circuitsError && (
                  <div className="module-error" role="alert">
                    Recorded circuit lookup failed: {circuitsError}
                  </div>
                )}
                {raceInfo && hasLapNumber && (
                  <div className="race-distance" role="status">
                    <span>RACE DISTANCE</span>
                    <strong>{raceLapCount} laps</strong>
                    <small>
                      {selectedCircuit} · {raceInfo.season}
                      {raceInfo.events.length ? ` · ${raceInfo.events.join(" / ")}` : ""}
                    </small>
                  </div>
                )}
                <div className="feature-grid">
                  {selected.input_features.map((feature) => {
                    const schema = selected.input_schema?.[feature] || {};
                    const booleanField = schema.type === "boolean";
                    const enumValues = Array.isArray(schema.enum) ? schema.enum : null;
                    const isDriverSelector = feature === driverFeature
                      && (driverRecordsLoading || driverOptions.length > 0);
                    const isYearSelector = feature === "year";
                    const isCircuitSelector = feature === circuitFeature;
                    const isTeamSelector = feature === "Team" || feature === "team_name";
                    const isDriverLinked = Boolean(selectedDriverRecord)
                      && ["Team", "team_name"].includes(feature)
                      && values[feature] !== "";
                    const isLapNumberField = feature === "LapNumber" && circuitFeature !== "";
                    const isDerivedLapField = derivedLapFeatures.includes(feature);
                    const lapLimit = isLapNumberField && raceLapCount != null ? raceLapCount : undefined;
                    const raceLabel = raceInfo
                      ? `${selectedCircuit} ${raceInfo.season}${raceInfo.events.length > 1 ? ` (${raceInfo.events.length} races, longest used)` : ""}`
                      : "";
                    const choiceValues = isYearSelector
                      ? availableSeasons.map(String)
                      : isCircuitSelector
                        ? circuitOptions
                        : isTeamSelector
                          ? availableTeams
                          : enumValues;
                    const fieldHint = isDriverSelector
                      ? selectedTeamFeature && values[selectedTeamFeature] && !selectedDriverRecord
                        ? `Showing drivers recorded for ${values[selectedTeamFeature]}.`
                        : "Choose a driver; their team is filled automatically."
                      : isDriverLinked
                        ? "Linked to the selected driver. Clear the driver to change it."
                        : isLapNumberField
                          ? raceInfo
                            ? `${raceLabel}: ${raceLapCount} laps recorded. Enter 1–${raceLapCount}.${raceInfo.seasonChosen ? "" : " Choose a year to use that season's race."}`
                            : "Select a circuit to load its race distance."
                        : isDerivedLapField
                          ? raceInfo
                            ? feature === "laps_remaining"
                              ? `Calculated: ${raceLapCount} race laps − lap number.`
                              : `Calculated: lap number ÷ ${raceLapCount} race laps.`
                            : "Calculated from the circuit's race distance and the lap number."
                        : isCircuitSelector && circuitSeason != null
                          ? `Circuits with recorded data in ${circuitSeason}; limited to this model's trained categories.`
                          : isCircuitSelector
                            ? "Choose a circuit recorded in the historical data and supported by this model."
                            : isYearSelector
                              ? "Sets which circuits are available and their race distance."
                              : isTeamSelector
                                ? "Choose a recorded team supported by this model; it narrows the driver list."
                        : "";
                    const fieldHintId = fieldHint ? `${selected.model_id}-${feature}-hint` : undefined;
                    return (
                      <label className="feature-field" key={feature}>
                        <span>{withUnit(feature, FEATURE_UNITS[feature])}</span>
                        {isDriverSelector ? (
                          <select
                            aria-label={feature}
                            aria-describedby={fieldHintId}
                            value={selectedDriverRecordKey}
                            disabled={driverRecordsLoading}
                            onChange={(event) => selectDriverRecord(event.target.value)}
                          >
                            <option value="">
                              {driverRecordsLoading ? "Loading recorded drivers…" : "Select a driver"}
                            </option>
                            {driverOptionsForModel.map((record) => {
                              const seasons = record.seasons || [];
                              const span = !seasons.length
                                ? ""
                                : seasons.length === 1 || seasons[0] === seasons[seasons.length - 1]
                                  ? ` (${seasons[0]})`
                                  : ` (${seasons[0]}–${seasons[seasons.length - 1]})`;
                              return (
                                <option key={driverRecordKey(record)} value={driverRecordKey(record)}>
                                  {record.driver_code} · {record.driver_name || record.driver_code}
                                  {record.constructor_name ? ` · ${record.constructor_name}${span}` : " · team not recorded"}
                                </option>
                              );
                            })}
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
                        ) : choiceValues ? (
                          <select
                            aria-label={feature}
                            aria-describedby={fieldHintId}
                            disabled={
                              isDriverLinked
                              || (isCircuitSelector && (circuitsLoading || Boolean(circuitsError)
                                || choiceValues.length === 0))
                              || (isTeamSelector && (driverRecordsLoading || choiceValues.length === 0))
                            }
                            value={values[feature] ?? ""}
                            onChange={(event) => updateValue(feature, event.target.value)}
                          >
                            <option value="">
                              {isYearSelector
                                ? "Select a season"
                                : isCircuitSelector
                                  ? circuitsLoading ? "Loading circuits…" : "Select a circuit"
                                  : isTeamSelector
                                    ? driverRecordsLoading ? "Loading teams…" : "Select a team"
                                    : "Select a value"}
                            </option>
                            {choiceValues.map((value) => (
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
                            max={lapLimit ?? schema.maximum ?? undefined}
                            value={values[feature] ?? ""}
                            readOnly={isDriverLinked || isDerivedLapField}
                            placeholder={isDerivedLapField ? "Calculated automatically" : undefined}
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
                        <span>{withUnit(key.replaceAll("_", " "), OUTPUT_UNITS[key])}</span>
                        <strong>
                          {typeof value === "number"
                            ? Number.isInteger(value) ? value : value.toFixed(4)
                            : String(value)}
                        </strong>
                        <small title={`${key}: ${String(value)}`}>
                          {key === "predicted_lap_time_s" || key === "p10_lap_time_s" || key === "p90_lap_time_s"
                            ? "model estimate"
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
                        <span>p10 · {prediction.p10_lap_time_s.toFixed(3)} (s)</span>
                        <span>p90 · {prediction.p90_lap_time_s.toFixed(3)} (s)</span>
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

// --- Strategy graphics -------------------------------------------------------
const TYRE_COLOURS = {
  SOFT: "#ea4f4d", MEDIUM: "#e8c34f", HARD: "#dedede",
  INTERMEDIATE: "#43b980", WET: "#4997ed",
};
const tyreColour = (compound) => TYRE_COLOURS[String(compound).toUpperCase()] || "#858a92";
const tyreLetter = (compound) => {
  const value = String(compound || "").toUpperCase();
  return TYRE_COLOURS[value] ? value[0] : "?";
};

function formatRaceTime(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${hours}:${String(minutes).padStart(2, "0")}:${rest}`;
}

// Tyre icon in the broadcast style: coloured ring, letter in the middle.
function TyreBadge({ compound, size = 26 }) {
  return (
    <span
      className="tyre-badge"
      style={{ "--tyre": tyreColour(compound), width: size, height: size }}
      title={String(compound)}
      aria-label={`${compound} tyre`}
    >
      {tyreLetter(compound)}
    </span>
  );
}

// Turns form text into stints, or null if it does not describe a full race.
function stintsFromInputs(compoundsText, pitsText, laps) {
  if (!laps) return null;
  const compounds = compoundsText.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean);
  const pits = pitsText.split(",").map((item) => item.trim()).filter(Boolean).map(Number);
  if (!compounds.length || compounds.length !== pits.length + 1) return null;
  if (pits.some((lap, index) => !Number.isInteger(lap) || lap < 1 || lap >= laps || (index && lap <= pits[index - 1]))) return null;
  return compounds.map((compound, index) => ({
    compound,
    start_lap: index ? pits[index - 1] + 1 : 1,
    end_lap: index < pits.length ? pits[index] : laps,
  }));
}

// Race-length tyre strategy strip with pit-stop notches, like a TV strategy graphic.
function StrategyStrip({ stints, laps }) {
  const ticks = [1, ...Array.from({ length: Math.floor((laps - 1) / 10) }, (_, index) => (index + 1) * 10).filter((tick) => tick < laps - 3), laps];
  return (
    <div className="strategy-strip" role="img" aria-label={stints.map((stint) => `${stint.compound} laps ${stint.start_lap} to ${stint.end_lap}`).join(", ")}>
      <div className="strategy-strip-track">
        {stints.map((stint, index) => {
          const lapsInStint = stint.end_lap - stint.start_lap + 1;
          return (
            <div
              key={`${stint.compound}-${stint.start_lap}`}
              className="strategy-stint"
              style={{ "--tyre": tyreColour(stint.compound), left: `${((stint.start_lap - 1) / laps) * 100}%`, width: `${(lapsInStint / laps) * 100}%` }}
            >
              <span>{tyreLetter(stint.compound)}{lapsInStint / laps > 0.12 ? ` · ${lapsInStint} LAPS` : ""}</span>
              {index > 0 && <i className="strategy-pit" data-lap={`PIT L${stint.start_lap - 1}`} />}
            </div>
          );
        })}
      </div>
      <div className="strategy-strip-scale">
        {ticks.map((tick) => <span key={tick} style={{ left: `${((tick - 0.5) / laps) * 100}%` }}>{tick}</span>)}
      </div>
    </div>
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
  const [seasonRaces, setSeasonRaces] = useState([]);

  useEffect(() => {
    if (!/^\d{4}$/.test(season)) { setSeasonRaces([]); return undefined; }
    let active = true;
    apiJson(`/api/races?season=${season}`)
      .then((body) => { if (active) setSeasonRaces(body.data || []); })
      .catch(() => { if (active) setSeasonRaces([]); });
    return () => { active = false; };
  }, [season]);
  const race = seasonRaces.find((item) => String(item.round) === String(round));
  const raceLaps = race?.lap_count || 0;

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
          <label><span>PIT LOSS / STOP (s)</span><input type="number" min="0" max="120" step="0.1" value={pitLoss} onChange={(e) => setPitLoss(e.target.value)} /></label>
        </div>
        <div className={`strategy-race-banner${race ? "" : " is-missing"}`}>
          {race ? (
            <>
              <span className="banner-round">R{String(race.round).padStart(2, "0")}</span>
              <div>
                <strong>{race.event_name}</strong>
                <small>{race.circuit_name} · {race.season}</small>
              </div>
              <span className="banner-laps"><b>{race.lap_count}</b> LAPS</span>
            </>
          ) : (
            <small>No recorded race found for season {season || "—"}, round {round || "—"}.</small>
          )}
        </div>
        <div className="scenario-grid">
          {[scenarioA, scenarioB].map((scenario, index) => {
            const setter = index === 0 ? setScenarioA : setScenarioB;
            const preview = stintsFromInputs(scenario.compounds, scenario.pits, raceLaps);
            return (
              <div className={`scenario-card scenario-${index === 0 ? "a" : "b"}`} key={index}>
                <div className="scenario-card-head">
                  <span className="scenario-letter">{index === 0 ? "A" : "B"}</span>
                  <p className="eyebrow">STRATEGY {index === 0 ? "A" : "B"}</p>
                  <span className="scenario-stops">{preview ? `${preview.length - 1}-STOP` : ""}</span>
                </div>
                <label><span>NAME</span><input value={scenario.name} onChange={(e) => setter({ ...scenario, name: e.target.value })} /></label>
                <label><span>COMPOUNDS · IN STINT ORDER</span><input value={scenario.compounds} onChange={(e) => setter({ ...scenario, compounds: e.target.value.toUpperCase() })} /></label>
                <label><span>PIT STOP LAP(S) · COMMA SEPARATED</span><input value={scenario.pits} onChange={(e) => setter({ ...scenario, pits: e.target.value })} /></label>
                {preview
                  ? <StrategyStrip stints={preview} laps={raceLaps} />
                  : <p className="strategy-preview-hint">{raceLaps ? `Preview appears when there is one compound per stint and pit laps between 1 and ${raceLaps - 1}.` : "Pick a recorded race to preview this plan."}</p>}
              </div>
            );
          })}
        </div>
        <button className="button button-primary compare-button" type="submit" disabled={loading}>
          {loading ? "Calculating…" : "Compare strategies"} <span aria-hidden="true">↗</span>
        </button>
      </form>
      {error && <div className="module-error" role="alert">{error}</div>}
      {loading && <Skeleton variant="chart" label="Calculating the strategy comparison…" />}
      {!loading && !result && !error && (
        <EmptyState
          title="No comparison yet"
          message="Set the race, the pit loss and two plans above, then press Compare strategies to see their estimated total times."
        />
      )}
      {!loading && result && (
        <section className="strategy-results">
          <div className="strategy-comparison-heading">
            <p className="eyebrow">MODELLED SCENARIOS</p>
            <h2>Which plan has the lower estimated total time?</h2>
            <p className="chart-explanation">
              Each strip shows the plan across the race distance, with pit stops marked. Times are estimates from recorded stint medians plus your pit-loss assumption, not a prediction of the race result.
            </p>
          </div>
          <div className="assumption-notice">
            <strong>Simplified historical assumption</strong>
            <p>{result.assumptions}</p>
            <p>{result.data_warning}</p>
          </div>
          <div className="strategy-verdict">
            <span className="verdict-flag" aria-hidden="true" />
            <div>
              <p className="eyebrow">FASTEST MODELLED PLAN</p>
              <strong>{fastest.name}</strong>
            </div>
            <div className="verdict-time">
              <span>EST. RACE TIME (h:min:s)</span>
              <b>{formatRaceTime(fastest.estimated_total_time_seconds)}</b>
            </div>
            {result.data[1] && (
              <div className="verdict-delta">
                <span>MARGIN (s)</span>
                <b>{result.data[1].difference_from_fastest_seconds.toFixed(1)}</b>
              </div>
            )}
          </div>
          <div className="strategy-result-grid">
            {result.data.map((scenario, rank) => {
              const isFastest = scenario.difference_from_fastest_seconds === 0;
              return (
                <article className={`panel strategy-result${isFastest ? " is-fastest" : ""}`} key={scenario.name}>
                  <div className="strategy-result-heading">
                    <div className="strategy-result-title">
                      <b className="strategy-rank">P{rank + 1}</b>
                      <div><p className="eyebrow">{scenario.pit_stop_count}-STOP STRATEGY</p><h2>{scenario.name}</h2></div>
                    </div>
                    {isFastest
                      ? <span className="best-badge">FASTEST MODELLED</span>
                      : <span className="difference-badge">+{scenario.difference_from_fastest_seconds.toFixed(1)} (s)</span>}
                  </div>
                  <div
                    className="strategy-time"
                    tabIndex="0"
                    title={`${scenario.name}: ${scenario.estimated_total_time_seconds.toFixed(1)} seconds estimated total time`}
                  >
                    {formatRaceTime(scenario.estimated_total_time_seconds)}
                    <small>(h:min:s) · {scenario.estimated_total_time_seconds.toFixed(1)} (s)</small>
                  </div>
                  <StrategyStrip stints={scenario.stints} laps={scenario.race_laps} />
                  <dl className="strategy-stats">
                    <div><dt>PIT STOPS</dt><dd>{scenario.pit_stop_count}</dd></div>
                    <div><dt>PIT LAPS</dt><dd>{scenario.pit_stop_laps.join(", ") || "—"}</dd></div>
                    <div><dt>STINT TIME (s)</dt><dd>{scenario.historical_stint_time_seconds.toFixed(1)}</dd></div>
                    <div><dt>PIT LOSS (s)</dt><dd>{scenario.pit_time_assumption_seconds.toFixed(1)}</dd></div>
                  </dl>
                  <div className="stint-list">
                    {scenario.stints.map((stint, index) => (
                      <div
                        key={index}
                        title={`${stint.compound} compound, laps ${stint.start_lap} to ${stint.end_lap}; ${stint.median_lap_time_seconds.toFixed(3)} seconds recorded median per lap`}
                      >
                        <TyreBadge compound={stint.compound} size={22} />
                        <strong>{stint.compound}</strong>
                        <span>L{stint.start_lap}–{stint.end_lap} · {stint.lap_count} laps</span>
                        <span>median {stint.median_lap_time_seconds.toFixed(3)} (s)</span>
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
  const [seasons, setSeasons] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latestRequest = useRef(0);

  async function load(nextSeason = season, nextCircuit = circuit) {
    // Only the most recent request may update the page; slower older ones are ignored.
    const requestId = latestRequest.current + 1;
    latestRequest.current = requestId;
    setLoading(true);
    setError("");
    const query = new URLSearchParams();
    if (nextSeason) query.set("season", nextSeason);
    if (nextCircuit) query.set("circuit", nextCircuit);
    try {
      const body = await apiJson(`/api/analytics/summary${query.size ? `?${query}` : ""}`);
      if (latestRequest.current === requestId) setSummary(body);
    } catch (requestError) {
      if (latestRequest.current === requestId) setError(requestError.message);
    } finally {
      if (latestRequest.current === requestId) setLoading(false);
    }
  }

  useEffect(() => {
    apiJson("/api/seasons")
      .then((body) => setSeasons(body.data || []))
      .catch(() => setSeasons([]));
    apiJson("/api/circuits")
      .then((body) => setCircuits(body.data || []))
      .catch(() => setCircuits([]));
    load("", "");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function resetFilters() {
    setSeason("");
    setCircuit("");
    apiJson("/api/circuits")
      .then((body) => setCircuits(body.data || []))
      .catch(() => setCircuits([]));
    await load("", "");
  }

  const hasData = Boolean(summary) && (summary.race_count > 0 || summary.lap_row_count > 0);
  const filtered = Boolean(season || circuit);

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
        index="01"
      />
      <section className="panel analytics-filter">
        <label><span>SEASON</span>
          <select value={season} onChange={(event) => void changeSeason(event.target.value)}>
            <option value="">All seasons</option>
            {seasons.map((year) => <option key={year} value={year}>{year}</option>)}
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
      {loading && (
        <>
          <Skeleton variant="kpis" label="Loading registered race data…" />
          <Skeleton variant="cards" label="Loading charts…" />
        </>
      )}
      {!loading && error && (
        <EmptyState
          tone="error"
          title="The race data could not be loaded"
          message={error}
          actionLabel="Try again"
          onAction={() => void load()}
        />
      )}
      {!loading && !error && summary && !hasData && (
        <EmptyState
          title={filtered ? "No races match these filters" : "No race data is registered yet"}
          message={filtered
            ? `There are no recorded races for ${[season, circuit].filter(Boolean).join(" · ")}. Try another season or circuit, or clear the filters.`
            : "Integrate a dataset and reload the page to see analytics."}
          actionLabel={filtered ? "Reset filters" : undefined}
          onAction={filtered ? () => void resetFilters() : undefined}
        />
      )}
      {!loading && !error && summary && hasData && (
        <>
          <div className="analytics-kpis">
            <article className="panel kpi-card"><span>RACES</span><strong>{summary.race_count}</strong><small>Registered race keys</small></article>
            <article className="panel kpi-card"><span>LAP ROWS</span><strong>{summary.lap_row_count.toLocaleString()}</strong><small>Historical observations</small></article>
            <article className="panel kpi-card"><span>MEDIAN LAP (s)</span><strong>{summary.median_lap_time_seconds?.toFixed(3) ?? "—"}</strong><small>Recorded median</small></article>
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
                  const gap = gapToFastest(item.median_lap_time_seconds, compoundTimes);
                  return (
                      <div
                        className="compound-row"
                        key={item.compound}
                        tabIndex="0"
                        title={`${item.compound}: median ${median} seconds, ${item.observation_count.toLocaleString()} recorded laps`}
                      >
                        <span className={`tyre-dot tyre-${item.compound}`} />
                        <strong>{item.compound}</strong>
                        <div><span className={`tyre-${item.compound}`} style={{ width: `${fasterBarWidth(item.median_lap_time_seconds, compoundTimes)}%` }} /></div>
                        <span><b className={`timing-gap${gap === 0 ? " is-fastest" : ""}`}>{formatGap(gap)}</b>{item.observation_count.toLocaleString()} laps · {median} (s)</span>
                      </div>
                  );
                })}
                {!summary.compounds.length && (
                  <div className="chart-empty">
                    No recorded tyre observations match these filters.
                    {filtered && <button className="link-button" type="button" onClick={() => void resetFilters()}>Reset filters</button>}
                  </div>
                )}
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
                {summary.driver_comparison.map((item, rank) => {
                  const median = Number.isFinite(item.median_lap_time_seconds)
                    ? item.median_lap_time_seconds.toFixed(3)
                    : "—";
                  const gap = gapToFastest(item.median_lap_time_seconds, driverTimes);
                  return (
                  <div
                    className={`driver-row${gap === 0 ? " is-fastest" : ""}`}
                    key={item.driver}
                    tabIndex="0"
                    title={`${item.driver}: median ${median} seconds across ${item.lap_count.toLocaleString()} recorded laps`}
                  >
                    <b className="timing-rank">P{rank + 1}</b>
                    <strong>{item.driver}</strong>
                    <div><span style={{ width: `${fasterBarWidth(item.median_lap_time_seconds, driverTimes)}%` }} /></div>
                    <b className={`timing-gap${gap === 0 ? " is-fastest" : ""}`}>{formatGap(gap)}</b>
                    <span>{median} (s) · {item.lap_count.toLocaleString()} laps</span>
                  </div>
                  );
                })}
                {!summary.driver_comparison.length && (
                  <div className="chart-empty">
                    No driver lap observations match these filters.
                    {filtered && <button className="link-button" type="button" onClick={() => void resetFilters()}>Reset filters</button>}
                  </div>
                )}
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
                    className={`season-column${hasMedian && item.median_lap_time_seconds === minTime && values.length > 1 ? " is-fastest" : ""}`}
                    key={item.season}
                    tabIndex="0"
                    title={`${item.season}: median ${median} seconds across ${item.lap_count.toLocaleString()} recorded laps`}
                  >
                    <strong>{hasMedian ? `${median} (s)` : "—"}</strong>
                    <div className="season-bar"><span style={{ height: `${relativeHeight}%` }} /></div>
                    <span>{item.season}</span>
                  </div>
                  );
                })}
                {!summary.by_season.length && (
                  <div className="chart-empty">
                    No seasonal observations match these filters.
                    {filtered && <button className="link-button" type="button" onClick={() => void resetFilters()}>Reset filters</button>}
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}

export { PredictionCentre, StrategyLab, AnalyticsDashboard, Skeleton, EmptyState, ModuleHeading };
