import { useEffect, useMemo, useReducer, useState } from "react";
import {
  initialReplayControls,
  replayControlsReducer,
} from "./replayControls.js";
import {
  AnalyticsDashboard,
  PredictionCentre,
  StrategyLab,
} from "./moduleViews.jsx";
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
  return minutes
    ? `${minutes}:${seconds.toFixed(3).padStart(6, "0")}`
    : `${seconds.toFixed(3)}s`;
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
  invert = false,
}) {
  const [hoverLap, setHoverLap] = useState(null);
  const width = 900;
  const height = 208;
  const margin = { top: 10, right: 12, bottom: 23, left: 40 };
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
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const x = (lapNumber) =>
    margin.left + ((lapNumber - 1) / Math.max(1, maxLap - 1)) * plotWidth;
  const lapFromPointer = (event) => {
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const svgPoint = point.matrixTransform(matrix.inverse());
    return Math.max(
      1,
      Math.min(
        maxLap,
        Math.round(1 + ((svgPoint.x - margin.left) / plotWidth) * (maxLap - 1)),
      ),
    );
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
        <text className="chart-axis" x={margin.left - 7} y={yy + 3} textAnchor="end">
          {format(value)}
        </text>
      </g>
    );
  });
  const markers = [...new Set([1, Math.max(1, Math.round(maxLap / 2)), maxLap])];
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
      );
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
        {markers.map((marker) => (
          <text key={`lap-${marker}`} className="chart-axis" x={x(marker)} y={height - 5} textAnchor="middle">
            {marker}
          </text>
        ))}
        {lap > 0 && (
          <line
            x1={x(lap)}
            x2={x(lap)}
            y1={margin.top}
            y2={height - margin.bottom}
            stroke="#e10600"
            strokeDasharray="3 4"
          />
        )}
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
                  className="chart-line"
                  d={points.map((point, pointIndex) =>
                    `${pointIndex ? "L" : "M"}${x(point.lap).toFixed(1)},${y(point.value).toFixed(1)}`,
                  ).join(" ")}
                  stroke={item.color}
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
      </svg>
      {hoverLap !== null && (
        <div
          className="chart-tooltip"
          style={{ left: `${(tooltipX / width) * 100}%`, top: 8 }}
          aria-hidden="true"
        >
          <strong>Lap {hoverLap}</strong>
          {hoverValues.slice(0, 6).map((item) => (
            <span className="chart-tooltip-row" key={String(item.driver.driver_number)}>
              <i className="legend-swatch" style={{ background: item.color }} />
              {item.driver.driver_code} · {format(item.point.value)}
            </span>
          ))}
          {hoverValues.length > 6 && (
            <span className="chart-tooltip-row">+{hoverValues.length - 6} more</span>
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
  const rowHeight = 19;
  const top = 7;
  const left = 43;
  const width = 900;
  const totalHeight = Math.max(78, visible.length * rowHeight + 10);
  const x = (number) => left + ((number - 1) / Math.max(1, maxLap)) * (width - left - 12);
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
        viewBox={`0 0 ${width} ${totalHeight + 5}`}
        role="img"
        aria-label="Tyre compound by driver and lap"
        style={{ height: Math.max(126, totalHeight + 8) }}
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
                x={left - 7}
                y={y + 8}
                textAnchor="end"
                fill={driverColor(driver, index)}
              >
                {driver.driver_code}
              </text>
              {groups.map((group) => (
                <rect
                  key={`${group.start}-${group.compound}`}
                  className="tire-bar"
                  x={x(group.start)}
                  y={y}
                  width={Math.max(2, x(group.end + 1) - x(group.start))}
                  height="10"
                  fill={tireColors[group.compound] || "#858a92"}
                  opacity=".88"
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
                </rect>
              ))}
            </g>
          );
        })}
        <line className="chart-gridline" x1={left} x2={width - 12} y1={totalHeight - 7} y2={totalHeight - 7} />
        <line
          x1={x(Math.max(lap, 1))}
          x2={x(Math.max(lap, 1))}
          y1="0"
          y2={totalHeight - 4}
          stroke="#e10600"
          strokeDasharray="3 4"
        />
        <text className="chart-axis" x={left} y={totalHeight} textAnchor="middle">1</text>
        <text className="chart-axis" x={width - 12} y={totalHeight} textAnchor="middle">{maxLap}</text>
      </svg>
      <div className="legend">
        {compounds.map((compound) => (
          <span className="legend-item" key={compound}>
            <i className="legend-swatch" style={{ background: tireColors[compound] || "#858a92" }} />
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
  const width = 900;
  const left = 42;
  const top = 6;
  const rowHeight = 19;
  const height = Math.max(80, visible.length * rowHeight + 18);
  const x = (number) => left + ((number - 1) / Math.max(1, maxLap)) * (width - left - 11);
  if (!visible.length || !pits.length) {
    return <div className="chart-empty">Pit-in/out lap markers are not available.</div>;
  }
  return (
    <svg
      viewBox={`0 0 ${width} ${height + 9}`}
      role="img"
      aria-label="Pit stop markers by driver and lap"
      style={{ height: Math.max(126, height + 12) }}
    >
      {visible.map((driver, index) => {
        const y = top + index * rowHeight + 4;
        const markers = pits.filter((pit) =>
          String(pit.driver_number ?? pit.DriverNumber) === String(driver.driver_number)
          && numberOrNull(pit.lap ?? pit.lap_number ?? pit.Lap) <= lap,
        );
        return (
          <g key={String(driver.driver_number)}>
            <text className="timeline-driver" x={left - 7} y={y + 3} textAnchor="end">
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
      <line className="chart-gridline" x1={left} x2={width - 11} y1={height - 5} y2={height - 5} />
      <line
        x1={x(Math.max(lap, 1))}
        x2={x(Math.max(lap, 1))}
        y1="0"
        y2={height - 5}
        stroke="#e10600"
        strokeDasharray="3 4"
      />
      <text className="chart-axis" x={left} y={height + 5} textAnchor="middle">1</text>
      <text className="chart-axis" x={width - 11} y={height + 5} textAnchor="middle">{maxLap}</text>
    </svg>
  );
}

function RaceOrderDiagram({ rows, histories, lap, maxLap, selectedDriver, onSelectDriver }) {
  const cars = rows
    .map((driver, index) => {
      const number = driverNumber(driver);
      const position = positionFor(
        driver, histories, lap, maxLap,
      );
      return {
        number: String(number),
        code: driverCode(driver),
        position,
        color: driverColor(driver, index),
      };
    })
    .filter((car) => car.position !== null)
    .sort((a, b) => a.position - b.position);

  if (!cars.length) {
    return (
      <section className="panel race-order-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">POSITION SCHEMATIC</p><h2>Where are the cars in the race?</h2></div>
        </div>
        <div className="chart-empty">Recorded positions are not available for this lap.</div>
      </section>
    );
  }

  return (
    <section className="panel race-order-panel">
      <div className="panel-heading race-order-heading">
        <div>
          <p className="eyebrow">POSITION SCHEMATIC · LAP {lap} OF {maxLap}</p>
          <h2>Where are the cars in the race?</h2>
          <p className="chart-explanation">
            Each marker uses the recorded position for this lap. This schematic loop is not a map, GPS trace, or representation of distance between cars.
            Click a driver to highlight their recorded charts.
          </p>
        </div>
        <span className="assumption-badge">POSITION ORDER · NOT GPS</span>
      </div>
      <div className="race-order-visual">
        <svg viewBox="0 0 600 250" role="group" aria-label={`Schematic position order for lap ${lap} of ${maxLap}`}>
          <ellipse className="race-order-track" cx="300" cy="125" rx="232" ry="82" />
          <ellipse className="race-order-track-line" cx="300" cy="125" rx="232" ry="82" />
          <text className="race-order-center-label" x="300" y="118" textAnchor="middle">
            {lap === 0 ? "STARTING GRID" : `LAP ${lap} / ${maxLap}`}
          </text>
          <text className="race-order-center-note" x="300" y="138" textAnchor="middle">
            {cars.length} recorded positions
          </text>
          {cars.map((car, index) => {
            const angle = -Math.PI / 2 + (index / cars.length) * Math.PI * 2;
            const x = 300 + 232 * Math.cos(angle);
            const y = 125 + 82 * Math.sin(angle);
            const isSelected = selectedDriver === car.number;
            const activate = () => onSelectDriver(isSelected ? "" : car.number);
            return (
              <g
                key={car.number}
                className={`race-car-marker${isSelected ? " is-selected" : ""}`}
                transform={`translate(${x.toFixed(2)} ${y.toFixed(2)})`}
                role="button"
                tabIndex="0"
                aria-pressed={isSelected}
                aria-label={`${car.code}, recorded position ${car.position}, lap ${lap}`}
                onClick={activate}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    activate();
                  }
                }}
              >
                <title>{`${car.code} · position ${car.position} · lap ${lap}; select to highlight this driver`}</title>
                <rect x="-18" y="-11" width="36" height="22" rx="5" fill={car.color} />
                <text x="0" y="3.5" textAnchor="middle">{car.code}</text>
                <circle className="race-car-position-dot" cx="0" cy="-15" r="6" />
                <text className="race-car-position" x="0" y="-12.5" textAnchor="middle">{car.position}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="race-order-legend">
        <span><i className="race-order-dot is-leader" /> {lap === 0 ? "P1 is pole position on the starting grid" : "P1 is the recorded lap leader"}</span>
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
  const [activeModule, setActiveModule] = useState("replay");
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
      <header className="topbar">
        <a className="brand" href="/" aria-label="F1 Race Intelligence home">
          <span className="brand-mark" aria-hidden="true">F1</span>
          <span>RACE INTELLIGENCE</span>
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
          ["replay", "01", "Race Replay"],
          ["prediction", "02", "AI Predictions"],
          ["strategy", "03", "Strategy Lab"],
          ["analytics", "04", "Analytics"],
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
        {activeModule === "prediction" ? (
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
          <div className="heading-mark" aria-hidden="true">01 / 05</div>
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

        {raceData && (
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
                  <span className="eyebrow">RACE PROGRESS</span>
                  <strong>{controls.lap}<small> / {controls.maxLap} LAPS</small></strong>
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
                <div className={`replay-state${controls.playing ? " is-playing" : ""}`}>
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
                        <th>POS</th><th>DRIVER</th><th>TEAM</th><th>LAP</th><th>LAP TIME</th>
                        <th>GAP LEADER</th><th>GAP AHEAD</th><th>TYRE</th><th>AGE</th><th>STOPS</th><th>STATUS</th>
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
                  unit="SECONDS"
                  description="A lower time means a quicker lap in this race. Only recorded lap times are shown."
                >
                  <LineChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onSelectDriver={setSelectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} field="lap_time_seconds" label="Lap time" format={(value) => value.toFixed(1)} />
                </ChartCard>
                <ChartCard
                  eyebrow="RACE PACE"
                  title="How far behind the leader were they?"
                  unit="SECONDS"
                  description="Gap values use recorded elapsed times; missing timing rows are left unavailable."
                >
                  <LineChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onSelectDriver={setSelectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} field="gap" label="Gap to leader" format={(value) => value.toFixed(1)} />
                </ChartCard>
                <ChartCard
                  eyebrow="STRATEGY"
                  title="Which tyre compound was each driver using?"
                  unit="COMPOUND BY LAP"
                  description="Recorded compounds by lap. Click a segment to jump playback to that lap; unknown compounds remain labeled."
                  wide
                  short
                  height={Math.max(126, (selectedDriver ? 1 : histories.length) * 19 + 40)}
                >
                  <TyreChart histories={histories} lap={controls.lap} maxLap={controls.maxLap} selectedDriver={selectedDriver} onLapChange={(nextLap) => dispatch({ type: "set-lap", lap: nextLap })} />
                </ChartCard>
                <ChartCard
                  eyebrow="STRATEGY"
                  title="When were pit markers recorded?"
                  unit="LAP"
                  description="Markers come from recorded pit-in/out events. They do not measure stationary service duration."
                  short
                  height={Math.max(126, (selectedDriver ? 1 : histories.length) * 19 + 40)}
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
      <footer className="site-footer">
        <span>F1 RACE INTELLIGENCE</span>
        <span>HISTORICAL DATA · NOT A SIMULATION</span>
      </footer>
    </div>
  );
}
