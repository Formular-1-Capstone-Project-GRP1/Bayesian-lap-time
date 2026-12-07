import { useEffect, useMemo, useReducer, useState } from "react";
import {
  initialReplayControls,
  replayControlsReducer,
} from "./replayControls.js";
import {
  AnalyticsDashboard,
  EmptyState,
  PredictionCentre,
  Skeleton,
  StrategyLab,
} from "./moduleViews.jsx";
import Simulator from "./simulatorView.jsx";
import "./styles.css";

const API = "/api/replay";
const driverColors = [
  "#e10600", "#3671c6", "#ff8000", "#00a19c", "#b6babd",
  "#6692ff", "#64c4ff", "#c92d4b", "#37bbed", "#218b59",
  "#ed7d3a", "#8b68c8", "#ccb444", "#be5c89", "#81985a",
  "#58a4a7", "#d05b4f", "#93a5b8", "#bd8b55", "#8386d6",
];
const tireColors = {
  SOFT: "#e65350",
  S: "#e65350",
  MEDIUM: "#e7c24a",
  M: "#e7c24a",
  HARD: "#dedede",
  H: "#dedede",
  INTERMEDIATE: "#42b77b",
  I: "#42b77b",
  WET: "#4b9bed",
  "FULL WET": "#4b9bed",
  W: "#4b9bed",
};

// Printed on tyre bars so compounds can be told apart without relying on colour.
function compoundLetter(compound) {
  const value = String(compound || "").toUpperCase();
  if (value === "FULL WET") return "W";
  if (value === "UNKNOWN" || value === "NAN" || !value) return "?";
  return value.charAt(0);
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  let body = {};
  try {
    body = await response.json();
  } catch {
    if (response.ok) throw new Error("The replay API returned invalid JSON.");
  }
  if (!response.ok) {
    const detail = body.detail || body.message || `Request failed (${response.status})`;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  if (!Array.isArray(body.data)) {
    throw new Error("The replay API returned an unexpected data response.");
  }
  return body.data;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function driverNumber(driver) {
  return driver.driver_number ?? driver.DriverNumber ?? driver.RacingNumber ?? "";
}

function driverName(driver) {
  return driver.driver_name || driver.FullName || driver.name || "Unknown driver";
}

function driverCode(driver) {
  return driver.driver_code || driver.Abbreviation || driver.code || "—";
}

function driverColor(driver, index) {
  const value = String(
    driver.team_color || driver.TeamColor || driver.constructor_color || "",
  ).replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(value)
    ? `#${value}`
    : driverColors[index % driverColors.length];
}

function raceKey(race) {
  return `${race.season}-${race.round}`;
}

function raceLabel(race) {
  const event = race.event_name || race.event || race.race_name || `Round ${race.round}`;
  const session = race.session_type || race.session || "Race";
  return `${String(race.round).padStart(2, "0")} · ${event} · ${session}`;
}

function latestLapFor(history, lap) {
  if (!history || lap < 1) return null;
  const observed = history.laps.filter(
    (item) => Number(item.lap_number ?? item.LapNumber) <= lap,
  );
  return observed.length ? observed[observed.length - 1] : null;
}

function exactLapFor(history, lap) {
  if (!history || lap < 1) return null;
  return history.laps.find(
    (item) => Number(item.lap_number ?? item.LapNumber) === lap,
  ) || null;
}

function historyFor(histories, number) {
  return histories.find(
    (item) => String(item.driver_number) === String(number),
  ) || null;
}

function formatTime(value) {
  const time = numberOrNull(value);
  if (time === null || time <= 0) return "—";
  const minutes = Math.floor(time / 60);
  const seconds = time - minutes * 60;
  // Always min:s so it matches the "LAP TIME (min:s)" column heading.
  return `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`;
}

function formatGap(value) {
  const gap = numberOrNull(value);
  if (gap === null) return "—";
  if (gap <= 0.0005) return "LEADER";
  return `+${gap.toFixed(3)}`;
}

function positionFor(driver, histories, lap, maxLap) {
  if (lap === 0) {
    const grid = numberOrNull(
      driver.starting_grid_position ?? driver.GridPosition ?? driver.grid_position,
    );
    return grid !== null && grid > 0 ? grid : null;
  }
  if (lap >= maxLap) {
    const finish = numberOrNull(driver.position ?? driver.finish_position);
    return finish !== null && finish > 0 ? finish : null;
  }
  const row = exactLapFor(historyFor(histories, driverNumber(driver)), lap);
  const position = numberOrNull(row?.position ?? row?.Position);
  return position !== null && position > 0 ? position : null;
}

function buildGapMaps(drivers, histories, lap, maxLap) {
  const gaps = new Map();
  const gapsAhead = new Map();
  if (lap >= maxLap) {
    const classified = drivers
      .filter((driver) =>
        numberOrNull(driver.laps_completed ?? driver.Laps) === maxLap
        && positionFor(driver, histories, lap, maxLap) !== null,
      )
      .sort((a, b) =>
        positionFor(a, histories, lap, maxLap)
        - positionFor(b, histories, lap, maxLap),
      );
    classified.forEach((driver) => {
      const position = positionFor(driver, histories, lap, maxLap);
      const resultTime = numberOrNull(driver.result_time_seconds);
      if (position === 1) gaps.set(String(driverNumber(driver)), 0);
      else if (resultTime !== null && resultTime >= 0) {
        gaps.set(String(driverNumber(driver)), resultTime);
      }
    });
    classified.forEach((driver, index) => {
      if (index === 0) return;
      const ahead = classified[index - 1];
      const position = positionFor(driver, histories, lap, maxLap);
      const aheadPosition = positionFor(ahead, histories, lap, maxLap);
      if (position !== aheadPosition + 1) return;
      const gap = gaps.get(String(driverNumber(driver)));
      const aheadGap = gaps.get(String(driverNumber(ahead)));
      if (gap !== undefined && aheadGap !== undefined && gap >= aheadGap) {
        gapsAhead.set(String(driverNumber(driver)), gap - aheadGap);
      }
    });
    return { gaps, gapsAhead };
  }

  const observed = drivers.map((driver) => ({
    driver,
    row: exactLapFor(historyFor(histories, driverNumber(driver)), lap),
  })).filter(({ row }) =>
    row
    && numberOrNull(row.elapsed_seconds ?? row.Time_s) !== null
    && numberOrNull(row.position ?? row.Position) !== null,
  );
  const leader = observed.find(
    ({ row }) => numberOrNull(row.position ?? row.Position) === 1,
  );
  if (!leader) return { gaps, gapsAhead };
  const leaderElapsed = numberOrNull(leader.row.elapsed_seconds ?? leader.row.Time_s);
  observed.forEach(({ driver, row }) => {
    const elapsed = numberOrNull(row.elapsed_seconds ?? row.Time_s);
    if (elapsed !== null && leaderElapsed !== null && elapsed >= leaderElapsed) {
      gaps.set(String(driverNumber(driver)), elapsed - leaderElapsed);
    }
  });
  observed.sort((a, b) =>
    numberOrNull(a.row.position ?? a.row.Position)
    - numberOrNull(b.row.position ?? b.row.Position),
  );
  observed.forEach((current, index) => {
    if (index === 0) return;
    const ahead = observed[index - 1];
    const position = numberOrNull(current.row.position ?? current.row.Position);
    const aheadPosition = numberOrNull(ahead.row.position ?? ahead.row.Position);
    const elapsed = numberOrNull(current.row.elapsed_seconds ?? current.row.Time_s);
    const aheadElapsed = numberOrNull(ahead.row.elapsed_seconds ?? ahead.row.Time_s);
    if (position !== aheadPosition + 1 || elapsed === null || aheadElapsed === null) return;
    if (elapsed >= aheadElapsed) {
      gapsAhead.set(String(driverNumber(current.driver)), elapsed - aheadElapsed);
    }
  });
  return { gaps, gapsAhead };
}

function eventLap(event) {
  const lap = numberOrNull(event.lap_number ?? event.Lap ?? event.lap);
  return lap !== null && lap > 0 ? lap : null;
}

function eventText(event) {
  if (event.source_dataset === "pit_markers") {
    return `${event.driver_code || `#${event.driver_number}`} · ${String(event.marker_type).replaceAll("_", " ")} marker`;
  }
  if (event.source_dataset === "final_classification") {
    return `${event.driver_code} · ${event.message}`;
  }
  return event.message || event.Message || event.description
    || event.status || event.Status || event.category || event.Category
    || "Race event recorded";
}

function eventKind(event) {
  if (event.source_dataset === "pit_markers") return "PIT STOP MARKER";
  const text = `${eventText(event)} ${event.category || event.Category || ""} ${event.flag || event.Flag || ""}`.toLowerCase();
  if (/virtual safety|vsc/.test(text)) return "VIRTUAL SAFETY CAR";
  if (/safety car|safetycar/.test(text)) return "SAFETY CAR";
  if (/red flag|redflag/.test(text)) return "RED FLAG";
  if (/retir|out of race/.test(text) && event.source_dataset !== "race_control") {
    return "RETIREMENT";
  }
  if (event.source_dataset === "race_control") return "RACE CONTROL";
  return (event.category || event.Category || event.source_dataset || "RACE CONTROL")
    .toString().toUpperCase();
}

function eventTime(event) {
  const timestamp = event.event_timestamp || event.Time;
  if (timestamp) return String(timestamp).replace("T", " ");
  const elapsed = numberOrNull(event.elapsed_seconds ?? event.Time_s);
  return elapsed === null ? "" : `T+${elapsed.toFixed(3)}s`;
}

function buildVisibleEvents(data, lap, maxLap) {
  if (!data) return { raceEvents: [], postRaceEvents: [] };
  const pitEvents = data.pits
    .filter((pit) => {
      const number = eventLap(pit);
      return number !== null && number <= lap;
    })
    .map((pit) => ({
      ...pit,
      lap_number: pit.lap ?? pit.lap_number,
      source_dataset: "pit_markers",
    }));
  const retirementEvents = lap >= maxLap
    ? data.metadata.final_classification
      .filter((driver) => driver.retired === true)
      .map((driver) => ({
        ...driver,
        source_dataset: "final_classification",
        message: `Retired in the final classification${driver.laps_completed === null ? "" : ` after ${driver.laps_completed} laps`}.`,
      }))
    : [];
  const visible = [...data.events, ...pitEvents, ...retirementEvents]
    .filter((event) => {
      const number = eventLap(event);
      if (event.event_phase === "post_race") {
        return lap >= maxLap && (number === null || number <= lap);
      }
      if (event.event_phase === "pre_race") return lap === 0;
      return (number !== null && number <= lap)
        || (number === null && lap >= maxLap);
    })
    .sort((a, b) => (eventLap(b) || 0) - (eventLap(a) || 0));
  const relevant = visible.filter((event) =>
    event.source_dataset === "race_control"
    || event.source_dataset === "track_status"
    || event.source_dataset === "pit_markers"
    || event.source_dataset === "final_classification",
  );
  return {
    raceEvents: relevant.filter((event) => event.event_phase !== "post_race"),
    postRaceEvents: lap >= maxLap
      ? relevant.filter((event) => event.event_phase === "post_race")
      : [],
  };
}

// Each page has its own address (#/analytics, #/replay, ...) so a refresh or a
// shared link opens the same page.
const MODULE_PATHS = {
  analytics: "analytics",
  replay: "replay",
  strategy: "strategy",
  prediction: "predictions",
  simulator: "simulator",
};

function moduleFromHash() {
  const path = window.location.hash.replace(/^#\/?/, "").toLowerCase();
  const match = Object.entries(MODULE_PATHS).find(([, value]) => value === path);
  return match ? match[0] : "analytics";
}

// One lap axis for every replay chart, so lap N sits at the same horizontal position
// in the lap-time, gap, tyre and pit charts. Each lap owns an equal slot.
const CHART_WIDTH = 900;
const AXIS_LEFT = 76;
const AXIS_RIGHT = 58; // room for driver tags at the end of each line

function lapAxis(maxLap) {
  const laps = Math.max(1, maxLap);
  const slot = (CHART_WIDTH - AXIS_LEFT - AXIS_RIGHT) / laps;
  const tens = [];
  for (let value = 10; value < laps - 3; value += 10) tens.push(value);
  return {
    left: AXIS_LEFT,
    right: CHART_WIDTH - AXIS_RIGHT,
    center: (lapNumber) => AXIS_LEFT + (lapNumber - 0.5) * slot,
    start: (lapNumber) => AXIS_LEFT + (lapNumber - 1) * slot,
    end: (lapNumber) => AXIS_LEFT + lapNumber * slot,
    lapAt: (position) => Math.max(1, Math.min(laps, Math.floor((position - AXIS_LEFT) / slot) + 1)),
    ticks: [...new Set([1, ...tens, laps])],
  };
}

function LapTicks({ axis, y }) {
  return axis.ticks.map((tick) => (
    <text key={`lap-${tick}`} className="chart-axis" x={axis.center(tick)} y={y} textAnchor="middle">
      {tick}
    </text>
  ));
}

function formatLapTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}

// Broadcast-style marker for the replay's current lap.
function LapFlag({ x, top, bottom, lap }) {
  return (
    <g className="lap-flag" aria-hidden="true">
      <line className="lap-flag-glow" x1={x} x2={x} y1={top} y2={bottom} />
      <line className="lap-flag-line" x1={x} x2={x} y1={top} y2={bottom} />
      <g transform={`translate(${x}, ${top - 4})`}>
        <path className="lap-flag-tag" d="M-30,-20 H34 L28,0 H-36 Z" />
        <text className="lap-flag-text" x="-1" y="-5" textAnchor="middle">LAP {lap}</text>
      </g>
    </g>
  );
}

function LineChart({
  histories,
  lap,
  maxLap,
  selectedDriver,
  onSelectDriver,
  onLapChange,
  field,
  label,
  format,
  unit = "",
  invert = false,
}) {
  const [hoverLap, setHoverLap] = useState(null);
  const width = CHART_WIDTH;
  const height = 208;
  const axis = lapAxis(maxLap);
  const margin = { top: 30, right: AXIS_RIGHT, bottom: 26, left: AXIS_LEFT };
  const series = histories.map((driver, index) => {
    const points = driver.laps
      .filter((item) => Number(item.lap_number ?? item.LapNumber) <= lap)
      .map((item) => {
        const lapNumber = Number(item.lap_number ?? item.LapNumber);
        let value = numberOrNull(
          item[field] ?? (field === "position" ? item.Position : undefined),
        );
        if (field === "gap") {
          const leader = histories
            .flatMap((candidate) => candidate.laps)
            .find((candidate) =>
              Number(candidate.lap_number ?? candidate.LapNumber) === lapNumber
              && numberOrNull(candidate.position ?? candidate.Position) === 1,
            );
          const elapsed = numberOrNull(item.elapsed_seconds ?? item.Time_s);
          const leaderElapsed = numberOrNull(
            leader?.elapsed_seconds ?? leader?.Time_s,
          );
          value = elapsed !== null && leaderElapsed !== null
            ? elapsed - leaderElapsed
            : null;
        }
        return { lap: lapNumber, value };
      })
      .filter((point) => point.lap > 0);
    return {
      driver,
      index,
      color: driverColor(driver, index),
      points,
    };
  }).filter((item) => item.points.some((point) => point.value !== null));
  if (!series.length) {
    return <div className="chart-empty">Recorded data for this view is not available.</div>;
  }
  const values = series.flatMap((item) =>
    item.points.map((point) => point.value).filter((value) => value !== null),
  );
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const plotHeight = height - margin.top - margin.bottom;
  const x = axis.center;
  const lapFromPointer = (event) => {
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const svgPoint = point.matrixTransform(matrix.inverse());
    return axis.lapAt(svgPoint.x);
  };
  const updateHoverLap = (event) => {
    const nextLap = lapFromPointer(event);
    if (nextLap !== null) setHoverLap(nextLap);
  };
  const handleChartKeyDown = (event) => {
    let nextLap = hoverLap ?? Math.max(1, lap);
    if (event.key === "ArrowLeft") nextLap -= 1;
    else if (event.key === "ArrowRight") nextLap += 1;
    else if (event.key === "Home") nextLap = 1;
    else if (event.key === "End") nextLap = maxLap;
    else return;
    event.preventDefault();
    nextLap = Math.max(1, Math.min(maxLap, nextLap));
    setHoverLap(nextLap);
    onLapChange(nextLap);
  };
  const y = (value) => invert
    ? margin.top + ((value - min) / (max - min)) * plotHeight
    : margin.top + (1 - (value - min) / (max - min)) * plotHeight;
  const grid = Array.from({ length: 5 }, (_, index) => {
    const value = invert
      ? min + (index / 4) * (max - min)
      : max - (index / 4) * (max - min);
    const yy = margin.top + (index / 4) * plotHeight;
    return (
      <g key={`grid-${index}`}>
        <line className="chart-gridline" x1={margin.left} x2={width - margin.right} y1={yy} y2={yy} />
        <text className="chart-axis" x={margin.left - 8} y={yy + 5} textAnchor="end">
          {format(value)}
        </text>
      </g>
    );
  });
  const hoverValues = hoverLap === null
    ? []
    : series
      .map((item) => ({
        ...item,
        point: item.points.find((point) => point.lap === hoverLap),
      }))
      .filter((item) =>
        item.point?.value !== null
        && item.point
        && (!selectedDriver
          || String(item.driver.driver_number) === selectedDriver),
      )
      .sort((a, b) => a.point.value - b.point.value);
  // Lower is better for every replay line chart: position, lap time and gap.
  const lastPoints = series.map((item) => {
    const valid = item.points.filter((point) => point.value !== null);
    return { ...item, point: valid[valid.length - 1] };
  }).filter((item) => item.point);
  const latestLap = Math.max(0, ...lastPoints.map((item) => item.point.lap));
  const ranked = lastPoints
    .filter((item) => item.point.lap === latestLap)
    .sort((a, b) => a.point.value - b.point.value);
  const tagged = selectedDriver
    ? ranked.filter((item) => String(item.driver.driver_number) === selectedDriver)
    : ranked.slice(0, 3);
  const endTags = tagged
    .map((item) => ({ ...item, x: x(item.point.lap), y: y(item.point.value) }))
    .sort((a, b) => a.y - b.y);
  endTags.forEach((tag, index) => {
    const previous = endTags[index - 1];
    tag.labelY = previous ? Math.max(tag.y, previous.labelY + 22) : Math.max(tag.y, margin.top + 10);
  });
  const fastest = field === "lap_time_seconds"
    ? series
      .flatMap((item) => item.points
        .filter((point) => point.value !== null)
        .map((point) => ({ driver: item.driver, point })))
      .reduce((best, candidate) => (!best || candidate.point.value < best.point.value ? candidate : best), null)
    : null;
  const tooltipX = hoverLap === null
    ? 0
    : Math.max(100, Math.min(width - 100, x(hoverLap)));
  return (
    <>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="slider"
        aria-label={`${label} by lap. Use arrow keys to inspect laps and set the replay lap.`}
        aria-valuemin="1"
        aria-valuemax={maxLap}
        aria-valuenow={hoverLap ?? Math.max(1, lap)}
        aria-valuetext={`Lap ${hoverLap ?? Math.max(1, lap)} of ${maxLap}`}
        tabIndex="0"
        onKeyDown={handleChartKeyDown}
        onPointerMove={updateHoverLap}
        onPointerLeave={() => setHoverLap(null)}
        onClick={(event) => {
          const nextLap = lapFromPointer(event);
          if (nextLap !== null) {
            setHoverLap(nextLap);
            onLapChange(nextLap);
          }
        }}
      >
        {grid}
        <LapTicks axis={axis} y={height - 6} />
        {lap > 0 && <LapFlag x={x(lap)} top={margin.top} bottom={height - margin.bottom} lap={lap} />}
        {hoverLap !== null && (
          <line
            x1={x(hoverLap)}
            x2={x(hoverLap)}
            y1={margin.top}
            y2={height - margin.bottom}
            stroke="#f4f4f4"
            strokeDasharray="2 3"
            opacity=".7"
          />
        )}
        {series.map((item) => {
          const contiguousSegments = [];
          let segment = [];
          item.points.forEach((point) => {
            if (point.value === null) {
              if (segment.length) contiguousSegments.push(segment);
              segment = [];
              return;
            }
            if (
              segment.length
              && point.lap !== segment[segment.length - 1].lap + 1
            ) {
              contiguousSegments.push(segment);
              segment = [];
            }
            segment.push(point);
          });
          if (segment.length) contiguousSegments.push(segment);
          const dim = selectedDriver
            && String(item.driver.driver_number) !== selectedDriver;
          return (
            <g key={String(item.driver.driver_number)} opacity={dim ? 0.13 : 0.88}>
              {contiguousSegments.map((points, index) => (
                <path
                  key={`segment-${index}`}
                  className={`chart-line${String(item.driver.driver_number) === selectedDriver ? " is-selected" : ""}`}
                  d={points.map((point, pointIndex) =>
                    `${pointIndex ? "L" : "M"}${x(point.lap).toFixed(1)},${y(point.value).toFixed(1)}`,
                  ).join(" ")}
                  stroke={item.color}
                  style={{ color: item.color }}
                >
                  <title>{item.driver.driver_code} {label}</title>
                </path>
              ))}
              {item.points.filter((point) => point.value !== null).map((point) => (
                <circle
                  key={`${point.lap}-${point.value}`}
                  className="chart-point"
                  cx={x(point.lap)}
                  cy={y(point.value)}
                  r="3"
                  fill={item.color}
                >
                  <title>
                    {item.driver.driver_code} · Lap {point.lap} · {format(point.value)}
                  </title>
                </circle>
              ))}
            </g>
          );
        })}
        {fastest && (
          <g className="fastest-lap-marker">
            <circle cx={x(fastest.point.lap)} cy={y(fastest.point.value)} r="9" className="fastest-lap-halo" />
            <circle cx={x(fastest.point.lap)} cy={y(fastest.point.value)} r="5" className="fastest-lap-dot" />
            <g transform={`translate(${width - margin.right - 300}, ${margin.top + 4})`}>
              <rect width="300" height="24" rx="2" className="fastest-lap-chip" />
              <rect width="5" height="24" className="fastest-lap-chip-edge" />
              <text className="fastest-lap-label" x="14" y="17">
                FASTEST LAP · {fastest.driver.driver_code} · {formatLapTime(fastest.point.value)} (min:s)
              </text>
            </g>
          </g>
        )}
        {endTags.map((tag) => (
          <g key={`tag-${tag.driver.driver_number}`} className="line-end">
            <circle cx={tag.x} cy={tag.y} r="4.5" fill={tag.color} className="line-end-dot" />
            <line x1={tag.x + 5} x2={tag.x + 12} y1={tag.y} y2={tag.labelY} stroke={tag.color} strokeWidth="1.5" />
            <g transform={`translate(${tag.x + 12}, ${tag.labelY - 10})`}>
              <rect width="44" height="20" rx="2" className="line-end-chip" />
              <rect width="4" height="20" fill={tag.color} />
              <text x="25" y="15" textAnchor="middle" className="line-end-text">{tag.driver.driver_code}</text>
            </g>
          </g>
        ))}
      </svg>
      {hoverLap !== null && (
        <div
          className="chart-tooltip"
          style={{ left: `${(tooltipX / width) * 100}%`, top: 8 }}
          aria-hidden="true"
        >
          <strong>LAP {hoverLap}{unit && <span className="tooltip-unit">({unit})</span>}</strong>
          {hoverValues.slice(0, 8).map((item, rank) => (
            <span
              className={`chart-tooltip-row${rank === 0 && field === "lap_time_seconds" ? " is-fastest" : ""}`}
              key={String(item.driver.driver_number)}
            >
              <b className="tooltip-rank">{rank + 1}</b>
              <i className="tooltip-stripe" style={{ background: item.color }} />
              <span className="tooltip-code">{item.driver.driver_code}</span>
              <span className="tooltip-value">
                {field === "lap_time_seconds"
                  ? rank > 0 ? `+${(item.point.value - hoverValues[0].point.value).toFixed(3)}` : item.point.value.toFixed(3)
                  : format(item.point.value)}
              </span>
            </span>
          ))}
          {hoverValues.length > 8 && (
            <span className="chart-tooltip-row chart-tooltip-more">+{hoverValues.length - 8} more</span>
          )}
          {!hoverValues.length && <span className="chart-tooltip-row">No recorded value</span>}
        </div>
      )}
      <div className="legend">
        {series.map((item) => (
          <button
            type="button"
            className={`legend-item legend-button${String(item.driver.driver_number) === selectedDriver ? " is-selected" : ""}`}
            key={String(item.driver.driver_number)}
            aria-pressed={String(item.driver.driver_number) === selectedDriver}
            onClick={() => onSelectDriver(
              String(item.driver.driver_number) === selectedDriver
                ? ""
                : String(item.driver.driver_number),
            )}
          >
            <i className="legend-swatch" style={{ background: item.color }} />
            {item.driver.driver_code}
          </button>
        ))}
      </div>
    </>
  );
}

function TyreChart({ histories, lap, maxLap, selectedDriver, onLapChange }) {
  const visible = selectedDriver
    ? histories.filter((item) => String(item.driver_number) === selectedDriver)
    : histories;
  const rowHeight = 17;
  const barHeight = 13;
  const top = 7;
  const width = CHART_WIDTH;
  const axis = lapAxis(maxLap);
  const left = axis.left;
  const totalHeight = Math.max(78, visible.length * rowHeight + 14);
  const compounds = [...new Set(visible.flatMap((driver) =>
    driver.laps.map((item) =>
      String(item.tyre_compound ?? item.Compound ?? "UNKNOWN").toUpperCase(),
    ),
  ))].sort();
  if (!visible.length) {
    return <div className="chart-empty">Tire observations are not available.</div>;
  }
  return (
    <>
      <svg
        viewBox={`0 0 ${width} ${totalHeight + 10}`}
        role="img"
        aria-label="Tyre compound by driver and lap"
        className="chart-fit"
      >
        {visible.map((driver, index) => {
          const groups = [];
          driver.laps.forEach((item) => {
            const lapNumber = Number(item.lap_number ?? item.LapNumber);
            const compound = String(
              item.tyre_compound ?? item.Compound ?? "UNKNOWN",
            ).toUpperCase();
            if (lapNumber < 1 || lapNumber > lap) return;
            const previous = groups[groups.length - 1];
            if (
              previous
              && previous.compound === compound
              && lapNumber === previous.end + 1
            ) previous.end = lapNumber;
            else groups.push({ start: lapNumber, end: lapNumber, compound });
          });
          const y = top + index * rowHeight;
          return (
            <g key={String(driver.driver_number)}>
              <text
                className="timeline-driver"
                x={left - 8}
                y={y + barHeight - 2}
                textAnchor="end"
                fill={driverColor(driver, index)}
              >
                {driver.driver_code}
              </text>
              {groups.map((group) => {
                const barX = axis.start(group.start);
                // 2-unit gap between stints so each tyre change reads as a break.
                const barWidth = Math.max(2, axis.end(group.end) - barX - 2);
                const stintLaps = group.end - group.start + 1;
                return (
                  <g
                    key={`${group.start}-${group.compound}`}
                    className="tire-bar"
                    role="button"
                    tabIndex="0"
                    aria-label={`${driver.driver_code}, ${group.compound}, laps ${group.start} through ${group.end}; jump replay to lap ${group.start}`}
                    onClick={() => onLapChange(group.start)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onLapChange(group.start);
                      }
                    }}
                  >
                    <title>
                      {driver.driver_code} · {group.compound} · Laps {group.start}–{group.end}
                    </title>
                    <rect
                      x={barX}
                      y={y}
                      width={barWidth}
                      height={barHeight}
                      fill={tireColors[group.compound] || "#858a92"}
                      opacity=".9"
                    />
                    {barWidth >= 16 && (
                      <text
                        className="tire-letter"
                        x={barX + barWidth / 2}
                        y={y + barHeight - 3}
                        textAnchor="middle"
                      >
                        {barWidth >= 70 ? `${compoundLetter(group.compound)} · ${stintLaps} LAPS` : compoundLetter(group.compound)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}
        <line className="chart-gridline" x1={left} x2={axis.right} y1={totalHeight - 9} y2={totalHeight - 9} />
        <line
          x1={axis.center(Math.max(lap, 1))}
          x2={axis.center(Math.max(lap, 1))}
          y1="0"
          y2={totalHeight - 6}
          className="lap-cursor"
        />
        <LapTicks axis={axis} y={totalHeight + 6} />
      </svg>
      <div className="legend">
        {compounds.map((compound) => (
          <span className="legend-item" key={compound}>
            <i className="legend-swatch legend-swatch-letter" style={{ background: tireColors[compound] || "#858a92" }}>
              {compoundLetter(compound)}
            </i>
            {compound}
          </span>
        ))}
      </div>
    </>
  );
}

function PitChart({ histories, pits, lap, maxLap, selectedDriver, onLapChange }) {
  const visible = selectedDriver
    ? histories.filter((item) => String(item.driver_number) === selectedDriver)
    : histories;
  const width = CHART_WIDTH;
  const axis = lapAxis(maxLap);
  const left = axis.left;
  const top = 6;
  const rowHeight = 17;
  const height = Math.max(80, visible.length * rowHeight + 18);
  const x = axis.center;
  if (!visible.length || !pits.length) {
    return <div className="chart-empty">Pit-in/out lap markers are not available.</div>;
  }
  return (
    <svg
      viewBox={`0 0 ${width} ${height + 14}`}
      role="img"
      aria-label="Pit stop markers by driver and lap"
      className="chart-fit"
    >
      {visible.map((driver, index) => {
        const y = top + index * rowHeight + 4;
        const markers = pits.filter((pit) =>
          String(pit.driver_number ?? pit.DriverNumber) === String(driver.driver_number)
          && numberOrNull(pit.lap ?? pit.lap_number ?? pit.Lap) <= lap,
        );
        return (
          <g key={String(driver.driver_number)}>
            <text className="timeline-driver" x={left - 8} y={y + 5} textAnchor="end">
              {driver.driver_code}
            </text>
            {markers.map((pit, markerIndex) => {
              const lapNumber = numberOrNull(pit.lap ?? pit.lap_number ?? pit.LapNumber ?? pit.Lap);
              if (lapNumber === null || lapNumber < 1) return null;
              return (
                <circle
                  key={`${pit.marker_type}-${lapNumber}-${markerIndex}`}
                  cx={x(lapNumber)}
                  cy={y}
                  r="3.5"
                  fill="#e10600"
                  stroke="#ffd4d2"
                  strokeWidth=".8"
                  role="button"
                  tabIndex="0"
                  aria-label={`${driver.driver_code}, ${String(pit.marker_type).replaceAll("_", " ")}, lap ${lapNumber}; jump replay to this lap`}
                  onClick={() => onLapChange(lapNumber)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onLapChange(lapNumber);
                    }
                  }}
                >
                  <title>
                    {driver.driver_code} · {String(pit.marker_type).replaceAll("_", " ")} · Lap {lapNumber}
                  </title>
                </circle>
              );
            })}
          </g>
        );
      })}
      <line className="chart-gridline" x1={left} x2={axis.right} y1={height - 5} y2={height - 5} />
      <line
        x1={x(Math.max(lap, 1))}
        x2={x(Math.max(lap, 1))}
        y1="0"
        y2={height - 5}
        className="lap-cursor"
      />
      <LapTicks axis={axis} y={height + 10} />
    </svg>
  );
}

// Stadium-shaped schematic loop: two straights joined by two half circles.
const TRACK = { cx: 330, cy: 160, half: 175, r: 92 };
const TRACK_LENGTH = 4 * TRACK.half + 2 * Math.PI * TRACK.r;

// Point and outward normal at fraction t (0 = start/finish at top centre, clockwise).
function trackPoint(t) {
  const { cx, cy, half, r } = TRACK;
  let d = (((t % 1) + 1) % 1) * TRACK_LENGTH;
  if (d <= half) return { x: cx + d, y: cy - r, nx: 0, ny: -1 };
  d -= half;
  const arc = Math.PI * r;
  if (d <= arc) {
    const a = -Math.PI / 2 + d / r;
    return { x: cx + half + r * Math.cos(a), y: cy + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) };
  }
  d -= arc;
  if (d <= 2 * half) return { x: cx + half - d, y: cy + r, nx: 0, ny: 1 };
  d -= 2 * half;
  if (d <= arc) {
    const a = Math.PI / 2 + d / r;
    return { x: cx - half + r * Math.cos(a), y: cy + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) };
  }
  d -= arc;
  return { x: cx - half + d, y: cy - r, nx: 0, ny: -1 };
}

function stadiumPath(offset = 0) {
  const { cx, cy, half } = TRACK;
  const r = TRACK.r + offset;
  return `M${cx - half},${cy - r} H${cx + half} A${r},${r} 0 0 1 ${cx + half},${cy + r} H${cx - half} A${r},${r} 0 0 1 ${cx - half},${cy - r} Z`;
}

function cornerPaths(offset) {
  const { cx, cy, half } = TRACK;
  const r = TRACK.r + offset;
  return [
    `M${cx + half},${cy - r} A${r},${r} 0 0 1 ${cx + half},${cy + r}`,
    `M${cx - half},${cy + r} A${r},${r} 0 0 1 ${cx - half},${cy - r}`,
  ];
}

function RaceOrderDiagram({ rows, histories, lap, maxLap, selectedDriver, onSelectDriver }) {
  const cars = rows
    .map((driver, index) => {
      const number = driverNumber(driver);
      const position = positionFor(driver, histories, lap, maxLap);
      const previous = lap > 0 ? positionFor(driver, histories, lap - 1, maxLap) : null;
      return {
        number: String(number),
        code: driverCode(driver),
        position,
        change: previous !== null && position !== null ? previous - position : null,
        color: driverColor(driver, index),
      };
    })
    .filter((car) => car.position !== null)
    .sort((a, b) => a.position - b.position);

  if (!cars.length) {
    return (
      <section className="panel race-order-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">TRACK POSITION</p><h2>Where are the cars in the race?</h2></div>
        </div>
        <div className="chart-empty">Recorded positions are not available for this lap.</div>
      </section>
    );
  }

  const toggle = (car) => onSelectDriver(selectedDriver === car.number ? "" : car.number);
  const progress = maxLap ? Math.min(1, lap / maxLap) : 0;
  const leader = cars[0];
  const sectorMarks = [1 / 3, 2 / 3].map((t, index) => ({ ...trackPoint(t), label: `S${index + 2}` }));
  const finish = trackPoint(0);

  return (
    <section className="panel race-order-panel">
      <div className="panel-heading race-order-heading">
        <div>
          <p className="eyebrow">TRACK POSITION · LAP {lap} OF {maxLap}</p>
          <h2>Where are the cars in the race?</h2>
          <p className="chart-explanation">
            Cars are spaced evenly around a schematic loop in recorded position order for this lap. It is not a map, GPS trace, or measure of distance between cars.
            Select a driver to highlight their recorded charts.
          </p>
        </div>
        <span className="assumption-badge">POSITION ORDER · NOT GPS</span>
      </div>
      <div className="race-order-body">
        <ol className="position-tower" aria-label={`Recorded order on lap ${lap}`}>
          {cars.map((car) => (
            <li key={car.number}>
              <button
                type="button"
                className={`tower-row${selectedDriver === car.number ? " is-selected" : ""}${car.position === 1 ? " is-leader" : ""}`}
                aria-pressed={selectedDriver === car.number}
                onClick={() => toggle(car)}
              >
                <b className="tower-pos">{car.position}</b>
                <i className="tower-stripe" style={{ background: car.color }} />
                <span className="tower-code">{car.code}</span>
                <span className={`tower-change${car.change > 0 ? " up" : car.change < 0 ? " down" : ""}`}>
                  {car.change > 0 ? `▲${car.change}` : car.change < 0 ? `▼${-car.change}` : "–"}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="race-order-visual">
          <svg viewBox="0 0 660 320" role="group" aria-label={`Schematic position order for lap ${lap} of ${maxLap}`}>
            <defs>
              <pattern id="chequer" width="6" height="6" patternUnits="userSpaceOnUse">
                <rect width="6" height="6" fill="#f2f2f2" />
                <rect width="3" height="3" fill="#0b0c0e" />
                <rect x="3" y="3" width="3" height="3" fill="#0b0c0e" />
              </pattern>
              <radialGradient id="infield" cx="50%" cy="50%" r="60%">
                <stop offset="0%" stopColor="#1b1d21" />
                <stop offset="100%" stopColor="#0f1012" />
              </radialGradient>
            </defs>
            <path className="track-runoff" d={stadiumPath(0)} />
            <path className="track-asphalt" d={stadiumPath(0)} />
            <path className="track-infield" d={stadiumPath(-17)} fill="url(#infield)" />
            {cornerPaths(19).map((d) => <path key={`kw-${d}`} className="track-kerb-base" d={d} />)}
            {cornerPaths(19).map((d) => <path key={`kr-${d}`} className="track-kerb" d={d} />)}
            {cornerPaths(-19).map((d) => <path key={`ikw-${d}`} className="track-kerb-base" d={d} />)}
            {cornerPaths(-19).map((d) => <path key={`ikr-${d}`} className="track-kerb" d={d} />)}
            <path className="track-edge" d={stadiumPath(16)} />
            <path className="track-edge" d={stadiumPath(-16)} />
            <path className="track-racing-line" d={stadiumPath(0)} />
            <rect x={finish.x - 4} y={finish.y - 16} width="8" height="32" fill="url(#chequer)" />
            <text className="track-label" x={finish.x} y={finish.y + 32} textAnchor="middle">START / FINISH</text>
            {sectorMarks.map((mark) => (
              <g key={mark.label}>
                <line className="track-sector" x1={mark.x - mark.nx * 16} y1={mark.y - mark.ny * 16} x2={mark.x + mark.nx * 16} y2={mark.y + mark.ny * 16} />
                <text className="track-sector-label" x={mark.x - mark.nx * 30} y={mark.y - mark.ny * 30 + 4} textAnchor="middle">{mark.label}</text>
              </g>
            ))}

            <g className="track-centre">
              <text className="track-centre-eyebrow" x={TRACK.cx} y={TRACK.cy - 30} textAnchor="middle">
                {lap === 0 ? "STARTING GRID" : lap >= maxLap ? "CHEQUERED FLAG" : "LAP"}
              </text>
              <text className="track-centre-lap" x={TRACK.cx} y={TRACK.cy + 14} textAnchor="middle">
                {lap}<tspan className="track-centre-total" dx="6">/ {maxLap}</tspan>
              </text>
              <rect className="track-progress-bg" x={TRACK.cx - 90} y={TRACK.cy + 28} width="180" height="5" />
              <rect className="track-progress" x={TRACK.cx - 90} y={TRACK.cy + 28} width={180 * progress} height="5" />
              <text className="track-centre-note" x={TRACK.cx} y={TRACK.cy + 52} textAnchor="middle">
                {lap === 0 ? "POLE" : "LEADER"} · {leader.code} · {cars.length} CARS
              </text>
            </g>

            {cars.map((car, index) => {
              const point = trackPoint(index / cars.length);
              const isSelected = selectedDriver === car.number;
              const labelX = point.x + point.nx * 34;
              const labelY = point.y + point.ny * 34;
              return (
                <g
                  key={car.number}
                  className={`race-car-marker${isSelected ? " is-selected" : ""}${car.position === 1 ? " is-leader" : ""}`}
                  style={{ transform: `translate(${point.x.toFixed(2)}px, ${point.y.toFixed(2)}px)` }}
                  role="button"
                  tabIndex="0"
                  aria-pressed={isSelected}
                  aria-label={`${car.code}, recorded position ${car.position}, lap ${lap}`}
                  onClick={() => toggle(car)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggle(car);
                    }
                  }}
                >
                  <title>{`${car.code} · position ${car.position} · lap ${lap}; select to highlight this driver`}</title>
                  {car.position === 1 && <circle className="leader-halo" r="17" />}
                  <circle className="race-car-body" r="11" fill={car.color} />
                  <text className="race-car-position" y="4.5" textAnchor="middle">{car.position}</text>
                  <g transform={`translate(${(labelX - point.x).toFixed(2)} ${(labelY - point.y).toFixed(2)})`}>
                    <rect className="race-car-chip" x="-19" y="-9" width="38" height="18" rx="2" />
                    <rect x="-19" y="-9" width="3" height="18" fill={car.color} />
                    <text className="race-car-code" x="2" y="4.5" textAnchor="middle">{car.code}</text>
                  </g>
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      <div className="race-order-legend">
        <span><i className="race-order-dot is-leader" /> {lap === 0 ? "P1 is pole position on the starting grid" : "P1 is the recorded lap leader"}</span>
        <span><span className="tower-change up">▲</span>/<span className="tower-change down">▼</span> places gained or lost since the previous lap</span>
        <span><i className="race-order-dot" /> Markers are arranged by recorded position only</span>
      </div>
    </section>
  );
}

function ChartCard({
  eyebrow,
  title,
  unit,
  description,
  wide = false,
  children,
  short = false,
  height,
}) {
  return (
    <article className={`panel chart-card${wide ? " chart-wide" : ""}`}>
      <div className="chart-title">
        <div><p className="eyebrow">{eyebrow}</p><h3>{title}</h3></div>
        <span className="chart-unit">{unit}</span>
      </div>
      {description && <p className="chart-explanation">{description}</p>}
      <div
        className={`chart-container${short ? " chart-container-short" : ""}`}
        style={height ? { height } : undefined}
      >
        {children}
      </div>
    </article>
  );
}

function EventItems({ events, emptyMessage }) {
  if (!events.length) return <div className="event-empty">{emptyMessage}</div>;
  return events.slice(0, 100).map((event, index) => {
    const lap = eventLap(event);
    const time = eventTime(event);
    return (
      <article
        className="event-item"
        key={`${event.source_dataset}-${lap ?? "time"}-${event.event_timestamp || event.Time || index}-${index}`}
      >
        <div className="event-lap">{lap ? `L${lap}` : "TIME ONLY"}</div>
        <div className="event-copy">
          <span className="event-tag">{eventKind(event)}</span>
          {time && <small className="event-timestamp">{time}</small>}
          {eventText(event)}
        </div>
      </article>
    );
  });
}

export default function App() {
  const [activeModule, setActiveModuleState] = useState(moduleFromHash);
  useEffect(() => {
    const syncFromHash = () => setActiveModuleState(moduleFromHash());
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);
  const setActiveModule = (id) => {
    const hash = `#/${MODULE_PATHS[id]}`;
    if (window.location.hash !== hash) window.location.hash = hash;
    setActiveModuleState(id);
  };
  const [seasons, setSeasons] = useState([]);
  const [circuits, setCircuits] = useState([]);
  const [races, setRaces] = useState([]);
  const [season, setSeason] = useState("");
  const [circuit, setCircuit] = useState("");
  const [selectedRaceKey, setSelectedRaceKey] = useState("");
  const [raceData, setRaceData] = useState(null);
  const [status, setStatus] = useState("Connecting to the integrated race archive…");
  const [statusKind, setStatusKind] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedDriver, setSelectedDriver] = useState("");
  const [controls, dispatch] = useReducer(
    replayControlsReducer,
    initialReplayControls,
  );
  const selectedRace = races.find((race) => raceKey(race) === selectedRaceKey);

  useEffect(() => {
    let active = true;
    getJson(`${API}/seasons`)
      .then((values) => {
        if (!active) return;
        setSeasons(values.map((value) =>
          typeof value === "object" ? value.season : value,
        ).filter((value) => value !== null && value !== undefined));
        setStatus(`${values.length} seasons with replay data are available.`);
        setStatusKind("success");
      })
      .catch((error) => {
        if (!active) return;
        setStatus(error.message || "The replay API is unavailable.");
        setStatusKind("error");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!controls.playing) return undefined;
    const timer = window.setTimeout(
      () => dispatch({ type: "tick" }),
      1500 / controls.speed,
    );
    return () => window.clearTimeout(timer);
  }, [controls.playing, controls.speed, controls.lap]);

  async function handleSeasonChange(value) {
    setSeason(value);
    setCircuit("");
    setCircuits([]);
    setRaces([]);
    setSelectedRaceKey("");
    setRaceData(null);
    dispatch({ type: "load", maxLap: 0 });
    if (!value) return;
    setStatus("Loading circuits…");
    setStatusKind("");
    try {
      const values = await getJson(
        `${API}/circuits?season=${encodeURIComponent(value)}`,
      );
      setCircuits(values);
      setStatus("Choose a circuit to see races with integrated lap and results data.");
    } catch (error) {
      setStatus(error.message);
      setStatusKind("error");
    }
  }

  async function handleCircuitChange(value) {
    setCircuit(value);
    setRaces([]);
    setSelectedRaceKey("");
    setRaceData(null);
    dispatch({ type: "load", maxLap: 0 });
    if (!value) return;
    setStatus("Loading available races…");
    setStatusKind("");
    try {
      const query = new URLSearchParams({ season, circuit: value });
      const values = await getJson(`${API}/races?${query}`);
      setRaces(values);
      setStatus(
        values.length
          ? `${values.length} replay-ready race sessions found.`
          : "No races with sufficient replay data are available for this selection.",
      );
      setStatusKind(values.length ? "success" : "");
    } catch (error) {
      setStatus(error.message);
      setStatusKind("error");
    }
  }

  async function loadRace() {
    if (!selectedRace) return;
    setLoading(true);
    setRaceData(null);
    dispatch({ type: "load", maxLap: 0 });
    setStatus("Loading the recorded race data…");
    setStatusKind("");
    try {
      const base = `${API}/races/${encodeURIComponent(selectedRace.season)}/${encodeURIComponent(selectedRace.round)}`;
      const [metadataResponse, pits, events] = await Promise.all([
        fetch(`${base}/metadata`).then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw new Error(body.detail || `Request failed (${response.status})`);
          return body.data || body;
        }),
        getJson(`${base}/pit-stops`),
        getJson(`${base}/events`),
      ]);
      const classification = metadataResponse.final_classification || [];
      if (!classification.length) {
        throw new Error("This race has no recorded classification or starting grid.");
      }
      const histories = await Promise.all(
        classification
          .map(driverNumber)
          .filter((value, index, list) =>
            value !== "" && list.findIndex((item) => String(item) === String(value)) === index,
          )
          .map(async (number) => {
            const laps = await getJson(
              `${base}/drivers/${encodeURIComponent(number)}/laps`,
            );
            const driver = classification.find(
              (item) => String(driverNumber(item)) === String(number),
            ) || {};
            return {
              driver_number: number,
              driver_code: driverCode(driver),
              driver_name: driverName(driver),
              team_name: driver.constructor_name || driver.team_name || "",
              team_color: driver.team_color || driver.TeamColor || "",
              laps,
            };
          }),
      );
      const maxLap = numberOrNull(metadataResponse.total_laps)
        ?? Math.max(
          0,
          ...histories.flatMap((driver) =>
            driver.laps.map((item) =>
              Number(item.lap_number ?? item.LapNumber ?? 0),
            ),
          ),
        );
      if (maxLap < 1) {
        throw new Error("This race has no usable lap progression data.");
      }
      setRaceData({
        race: selectedRace,
        metadata: metadataResponse,
        classification,
        histories,
        pits,
        events,
      });
      setSelectedDriver("");
      dispatch({ type: "load", maxLap });
      setStatus("Race loaded from the integrated historical records.");
      setStatusKind("success");
    } catch (error) {
      setStatus(error.message || "The selected race could not be loaded.");
      setStatusKind("error");
    } finally {
      setLoading(false);
    }
  }

  const { gaps, gapsAhead } = useMemo(() => buildGapMaps(
    raceData?.classification || [],
    raceData?.histories || [],
    controls.lap,
    controls.maxLap,
  ), [raceData, controls.lap, controls.maxLap]);

  const rows = useMemo(() => {
    if (!raceData) return [];
    return [...raceData.classification].sort((a, b) => {
      const aPosition = positionFor(
        a, raceData.histories, controls.lap, controls.maxLap,
      );
      const bPosition = positionFor(
        b, raceData.histories, controls.lap, controls.maxLap,
      );
      if (aPosition === null) return bPosition === null ? 0 : 1;
      if (bPosition === null) return -1;
      return aPosition - bPosition;
    });
  }, [raceData, controls.lap, controls.maxLap]);

  const visibleEvents = useMemo(
    () => buildVisibleEvents(raceData, controls.lap, controls.maxLap),
    [raceData, controls.lap, controls.maxLap],
  );

  const histories = raceData?.histories || [];
  const metadata = raceData?.metadata || {};
  const race = raceData?.race || {};
  const unavailable = Object.entries(metadata.availability || {})
    .filter(([, available]) => available === false)
    .map(([name]) => name.replaceAll("_", " "));

  return (
    <div className="app-shell">
      <div className="kerb-stripe" aria-hidden="true" />
      <header className="topbar">
        <a className="brand" href="/" aria-label="F1 Race Intelligence home">
          <span className="brand-mark" aria-hidden="true">F1</span>
          <span className="brand-text">RACE <b>INTELLIGENCE</b></span>
        </a>
        <div className="topbar-right">
          <span className="live-dot" />
          <span>{activeModule === "replay" ? "HISTORICAL REPLAY" : "RACE INTELLIGENCE"}</span>
          <span className="topbar-divider" />
          <span className="season-tag">{race.season || "—"}</span>
        </div>
      </header>
      <nav className="module-nav" aria-label="Primary modules">
        {[
          ["analytics", "01", "Analytics"],
          ["replay", "02", "Race Replay"],
          ["strategy", "03", "Strategy Lab"],
          ["prediction", "04", "AI Predictions"],
          ["simulator", "05", "Simulator"],
        ].map(([id, number, label]) => (
          <button
            key={id}
            type="button"
            className={activeModule === id ? "is-active" : ""}
            aria-current={activeModule === id ? "page" : undefined}
            onClick={() => setActiveModule(id)}
          >
            <span>{number}</span>{label}
          </button>
        ))}
      </nav>

      <main>
        {activeModule === "simulator" ? (
          <Simulator />
        ) : activeModule === "prediction" ? (
          <PredictionCentre />
        ) : activeModule === "strategy" ? (
          <StrategyLab />
        ) : activeModule === "analytics" ? (
          <AnalyticsDashboard />
        ) : (
          <>
        <section className="page-heading">
          <div>
            <p className="eyebrow"><span className="eyebrow-line" />THE ARCHIVE · EVERY LAP, REPLAYED</p>
            <h1>Race <span>Replay</span></h1>
            <p className="page-subtitle">Step back into the race. Follow every position, pit stop and lap from the data.</p>
          </div>
          <div className="heading-mark" aria-hidden="true">02 / 05</div>
        </section>

        <section className="race-picker panel">
          <div className="picker-title">
            <span className="section-number">01</span>
            <div>
              <h2>Select a race</h2>
              <p>Only sessions with integrated lap and result data are shown.</p>
            </div>
          </div>
          <div className="picker-controls">
            <label className="select-field">
              <span>SEASON</span>
              <select aria-label="Select season" value={season} onChange={(event) => void handleSeasonChange(event.target.value)}>
                <option value="">Select a season</option>
                {seasons.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="select-field">
              <span>CIRCUIT</span>
              <select aria-label="Select circuit" value={circuit} disabled={!season || !circuits.length} onChange={(event) => void handleCircuitChange(event.target.value)}>
                <option value="">Choose a circuit</option>
                {circuits.map((value) => {
                  const name = typeof value === "string"
                    ? value
                    : value.circuit_name || value.name || value.location;
                  return <option key={name} value={name}>{name}</option>;
                })}
              </select>
            </label>
            <label className="select-field race-field">
              <span>GRAND PRIX · RACE SESSION</span>
              <select aria-label="Select Grand Prix" value={selectedRaceKey} disabled={!races.length} onChange={(event) => setSelectedRaceKey(event.target.value)}>
                <option value="">Select a Grand Prix</option>
                {races.map((item) => <option key={raceKey(item)} value={raceKey(item)}>{raceLabel(item)}</option>)}
              </select>
            </label>
            <label className="select-field session-field">
              <span>SESSION</span>
              <select aria-label="Select race session" value="Race" disabled>
                <option value="Race">Race</option>
              </select>
            </label>
            <button className="button button-primary" type="button" disabled={!selectedRace || loading} onClick={() => void loadRace()}>
              {loading ? "Loading…" : "Load race"} <span aria-hidden="true">↗</span>
            </button>
          </div>
          <div className={`status-message${statusKind ? ` is-${statusKind}` : ""}`} role="status" aria-live="polite">
            {status}
          </div>
        </section>

        {loading ? (
          <>
            <Skeleton variant="chart" label="Loading the recorded race data…" />
            <Skeleton variant="cards" label="Loading the leaderboard and events…" />
          </>
        ) : !raceData ? (
          <EmptyState
            tone={statusKind === "error" ? "error" : "info"}
            title={statusKind === "error" ? "This race could not be loaded" : "No race loaded yet"}
            message={statusKind === "error"
              ? `${status} Choose another race or try again.`
              : "Choose a season, a circuit and a Grand Prix above, then press Load race to replay it lap by lap."}
            actionLabel={statusKind === "error" && selectedRace ? "Try again" : undefined}
            onAction={statusKind === "error" && selectedRace ? () => void loadRace() : undefined}
          />
        ) : (
          <section className="replay-view">
            <div className="race-title-row">
              <div>
                <p className="eyebrow">{race.season} SEASON · ROUND {race.round}</p>
                <h2>{race.event_name || race.event || metadata.event_name || "Grand Prix"}</h2>
                <p className="race-subtitle">
                  {[race.circuit_name || metadata.circuit_name, race.country || metadata.country, "Race session"]
                    .filter(Boolean).join(" · ")}
                </p>
              </div>
              <div className="race-facts">
                <div><span>SESSION</span><strong>RACE</strong></div>
                <div><span>STARTING GRID</span><strong>{raceData.classification.filter((item) => item.starting_grid_position != null).length}</strong></div>
                <div><span>CLASSIFIED</span><strong>{raceData.classification.filter((item) => item.classified_position != null).length}</strong></div>
              </div>
            </div>

            <section className="playback panel" aria-label="Replay controls">
              <div className="playback-top">
                <div className="lap-indicator">
                  <span className="eyebrow">LAP</span>
                  <strong>{controls.lap}<small> / {controls.maxLap}</small></strong>
                </div>
                <div className="control-buttons">
                  <button className="icon-button" type="button" aria-label="Restart replay" title="Restart" onClick={() => dispatch({ type: "restart" })}>↺</button>
                  <button className="icon-button" type="button" aria-label="Previous lap" title="Previous lap" onClick={() => dispatch({ type: "previous" })}>‹</button>
                  <button className="play-button" type="button" aria-label={controls.playing ? "Pause replay" : "Play replay"} onClick={() => dispatch({ type: "toggle" })}>
                    <span aria-hidden="true">{controls.playing ? "Ⅱ" : "▶"}</span>
                  </button>
                  <button className="icon-button" type="button" aria-label="Next lap" title="Next lap" onClick={() => dispatch({ type: "next" })}>›</button>
                </div>
                <label className="speed-select">
                  <span>SPEED</span>
                  <select aria-label="Playback speed" value={controls.speed} onChange={(event) => dispatch({ type: "speed", speed: event.target.value })}>
                    <option value="0.5">0.5×</option>
                    <option value="1">1×</option>
                    <option value="2">2×</option>
                    <option value="4">4×</option>
                  </select>
                </label>
                <div className={`replay-state${controls.playing ? " is-playing" : ""}${!controls.playing && controls.lap >= controls.maxLap ? " is-finished" : ""}`}>
                  <span className="state-dot" />
                  <span>{controls.playing ? "PLAYING" : controls.lap >= controls.maxLap ? "FINISHED" : "PAUSED"}</span>
                </div>
              </div>
              <input
                className="lap-slider"
                type="range"
                min="0"
                max={controls.maxLap}
                value={controls.lap}
                style={{ "--progress": `${controls.maxLap ? (controls.lap / controls.maxLap) * 100 : 0}%` }}
                aria-label="Race lap progress"
                onChange={(event) => dispatch({ type: "set-lap", lap: event.target.value })}
              />
              <div className="slider-labels"><span>GRID</span><span>LAP {controls.maxLap}</span></div>
            </section>

            <RaceOrderDiagram
              rows={rows}
              histories={histories}
              lap={controls.lap}
              maxLap={controls.maxLap}
              selectedDriver={selectedDriver}
              onSelectDriver={setSelectedDriver}
            />

            <div className="replay-grid">
              <section className="panel leaderboard-panel">
                <div className="panel-heading">
                  <div>
                    <p className="eyebrow">LIVE CLASSIFICATION</p>
                    <h2>Leaderboard <span className="count-badge">{rows.length}</span></h2>
                  </div>
                  <span className="updated-label"><span className="state-dot" /> LAP {controls.lap}</span>
                </div>
                <div className="table-wrap">
                  <table className="leaderboard">
                    <thead>
                      <tr>
                        <th>POS</th><th>DRIVER</th><th>TEAM</th><th>LAP</th><th>LAP TIME (min:s)</th>
                        <th>GAP LEADER (s)</th><th>GAP AHEAD (s)</th><th>TYRE</th><th>AGE</th><th>STOPS</th><th>STATUS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((driver, index) => {
                        const number = driverNumber(driver);
                        const history = historyFor(histories, number);
                        const current = exactLapFor(history, controls.lap);
                        const latest = latestLapFor(history, controls.lap);
                        const position = positionFor(
                          driver, histories, controls.lap, controls.maxLap,
                        );
                        const grid = numberOrNull(
                          driver.starting_grid_position ?? driver.GridPosition,
                        );
                        const change = controls.lap > 0 && grid !== null && position !== null
                          ? grid - position
                          : 0;
                        const changeLabel = change > 0
                          ? <span className="position-change up">▲{change}</span>
                          : change < 0
                            ? <span className="position-change down">▼{Math.abs(change)}</span>
                            : null;
                        const atFinish = controls.lap >= controls.maxLap;
                        const hasCurrent = Boolean(current);
                        const lapNumber = atFinish
                          ? numberOrNull(driver.laps_completed ?? driver.Laps)
                          : numberOrNull(latest?.lap_number ?? latest?.LapNumber);
                        const statusValue = atFinish
                          ? hasCurrent
                            ? driver.final_status || "—"
                            : `No lap ${controls.maxLap} record · ${driver.final_status || "—"}`
                          : controls.lap === 0
                            ? "GRID"
                            : hasCurrent
                              ? "Recorded"
                              : "No observation";
                        const compound = current?.tyre_compound ?? current?.Compound ?? "";
                        const tyreAge = current?.tyre_age_laps ?? current?.TyreLife;
                        const lapTime = current?.lap_time_seconds ?? current?.LapTime_s;
                        const stops = raceData.pits.filter((pit) =>
                          String(pit.driver_number) === String(number)
                          && pit.marker_type === "pit_in"
                          && numberOrNull(pit.lap) <= controls.lap,
                        ).length;
                        const team = driver.constructor_name || driver.team_name || driver.TeamName || "—";
                        const teamColor = driverColor(driver, index);
                        const gap = controls.lap === 0
                          ? null
                          : atFinish
                            ? gaps.get(String(number))
                            : hasCurrent
                              ? gaps.get(String(number))
                              : null;
                        const gapAhead = hasCurrent || atFinish
                          ? gapsAhead.get(String(number))
                          : null;
                        return (
                          <tr key={String(number)}>
                            <td className="position-cell">
                              {position ?? "—"}{changeLabel}
                            </td>
                            <td>
                              <div className="driver-cell">
                                <span className="team-stripe" style={{ background: teamColor }} />
                                <span className="driver-code">{driverCode(driver)}</span>
                                <span className="driver-name">{driverName(driver)}</span>
                              </div>
                            </td>
                            <td className="team-cell">{team}</td>
                            <td className="mono-cell">{lapNumber || "—"}</td>
                            <td className="mono-cell">{formatTime(lapTime)}</td>
                            <td className="mono-cell">{formatGap(gap)}</td>
                            <td className="mono-cell">{gapAhead == null ? "—" : `+${gapAhead.toFixed(3)}`}</td>
                            <td>
                              <span className="tyre-cell">
                                <span className={`tyre-dot tyre-${String(compound || "UNKNOWN").toUpperCase().replaceAll(" ", "-")}`} />
                                {compound || "—"}
                              </span>
                            </td>
                            <td className="mono-cell">{tyreAge ?? "—"}</td>
                            <td className="mono-cell">{stops}</td>
                            <td>
                              <span className={`status-pill${String(statusValue).toLowerCase().includes("retir") ? " status-retired" : String(statusValue).toLowerCase().includes("finish") ? " status-finished" : ""}`}>
                                {statusValue}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="table-note">
                  Positions use recorded lap rows; final positions use the results classification.
                  Gaps and lap details remain unavailable when the source has no matching observation.
                </p>
              </section>

              <aside className="panel event-panel">
                <div className="panel-heading">
                  <div><p className="eyebrow">FROM THE RACE CONTROL LOG</p><h2>Race events</h2></div>
                  <span className="count-badge">{raceData.events.length}</span>
                </div>
                <div className="event-feed">
                  <EventItems
                    events={visibleEvents.raceEvents}
                    emptyMessage="No recorded race-control events are available up to this lap. Events are never inferred from missing data."
                  />
                </div>
                {visibleEvents.postRaceEvents.length > 0 && (
                  <section className="post-race-section" aria-label="Post-race messages">
                    <div className="post-race-heading">
                      <p className="eyebrow">AFTER THE CHEQUERED FLAG</p>
                      <span className="count-badge">{visibleEvents.postRaceEvents.length}</span>
                    </div>
                    <div className="event-feed post-race-feed">
                      <EventItems
                        events={visibleEvents.postRaceEvents}
                        emptyMessage="No post-race messages were recorded."
                      />
                    </div>
                  </section>
                )}
              </aside>
            </div>

            <section className="charts-section">
              <div className="charts-heading">
                <div><p className="eyebrow">THE STORY OF THE RACE</p><h2>What changed as the race unfolded?</h2></div>
                <p className="chart-interaction-hint">
                  Hover to inspect · click a chart to seek · select a driver to highlight
                </p>
                <label className="driver-filter">
                  <span>HIGHLIGHT DRIVER</span>
                  <select aria-label="Highlight driver" value={selectedDriver} onChange={(event) => setSelectedDriver(event.target.value)}>
                    <option value="">All drivers</option>
                    {histories.map((driver) => (
                      <option key={String(driver.driver_number)} value={String(driver.driver_number)}>
                        {driver.driver_code} · {driver.driver_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="chart-grid">
                <ChartCard
                  eyebrow="POSITION CHANGE"
                  title="How did recorded positions change?"
                  unit="POSITION"
                  description="Each line uses the recorded position for that lap; gaps in the source are not filled in."
                  wide
                >
                  <LineChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onSelectDriver={setSelectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} field="position" label="Recorded position" format={(value) => `P${Math.round(value)}`} invert />
                </ChartCard>
                <ChartCard
                  eyebrow="PACE"
                  title="How did recorded lap times change?"
                  unit="LAP TIME (s)"
                  description="A lower time means a quicker lap in this race. Only recorded lap times are shown."
                >
                  <LineChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onSelectDriver={setSelectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} field="lap_time_seconds" unit="s" label="Lap time" format={(value) => value.toFixed(1)} />
                </ChartCard>
                <ChartCard
                  eyebrow="RACE PACE"
                  title="How far behind the leader were they?"
                  unit="GAP (s)"
                  description="Gap values use recorded elapsed times; missing timing rows are left unavailable."
                >
                  <LineChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onSelectDriver={setSelectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} field="gap" unit="s" label="Gap to leader" format={(value) => value.toFixed(1)} />
                </ChartCard>
                <ChartCard
                  eyebrow="STRATEGY"
                  title="Which tyre compound was each driver using?"
                  unit="COMPOUND BY LAP"
                  description="Recorded compounds by lap. Click a segment to jump playback to that lap; unknown compounds remain labeled."
                  wide
                >
                  <TyreChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} />
                </ChartCard>
                <ChartCard
                  eyebrow="STRATEGY"
                  title="When were pit markers recorded?"
                  unit="LAP"
                  description="Markers come from recorded pit-in/out events. They do not measure stationary service duration."
                  wide
                >
                  <PitChart histories={histories} pits={raceData.pits} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} />
                </ChartCard>
              </div>
            </section>

            <footer className="data-footnote">
              {unavailable.length
                ? `Historical replay uses recorded lap and results data. Unavailable for this race: ${unavailable.join(", ")}. No missing positions, events, or intervals are inferred.`
                : "Historical replay uses recorded lap and results data. Missing historical fields are shown as unavailable; no positions or events are inferred."}
            </footer>
          </section>
        )}
          </>
        )}
      </main>
      <div className="chequer-strip" aria-hidden="true" />
      <footer className="site-footer">
        <span>F1 RACE INTELLIGENCE</span>
        <span>HISTORICAL DATA · NOT A SIMULATION</span>
      </footer>
    </div>
  );
}
