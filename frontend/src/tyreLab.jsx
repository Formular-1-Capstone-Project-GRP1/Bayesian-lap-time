import { useEffect, useId, useRef, useState } from "react";
import { COMPOUNDS, TRACK_CONDITIONS, bestCompound, stintCurve, temperatureGrip, tyreState } from "./carPhysics.js";
import { FUEL_EFFECT_S_PER_LAP, realStintCurves } from "./tyreStints.js";

const COMPOUND_IDS = Object.keys(COMPOUNDS);
const STATUS = {
  cold: { label: "Too cold", icon: "❄" },
  ok: { label: "In the window", icon: "✓" },
  hot: { label: "Overheating", icon: "▲" },
};
const STINT_LAPS = 50;

// Colour of the tread for a temperature, relative to the compound's window:
// blue below it, green to amber inside it, orange to red above it.
function mix(a, b, t) {
  const p = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((value, i) => Math.round(value + (y[i] - value) * t)).join(",")})`;
}
function heatColour(temperature, [low, high]) {
  const t = (temperature - low) / (high - low);
  if (t < 0) return mix("#43d39e", "#4997ed", Math.min(1, -t * 1.5));
  if (t <= 1) return mix("#43d39e", "#e8c34f", t);
  return mix("#ff8a3d", "#ff2a1f", Math.min(1, (t - 1) * 1.5));
}

// Split a line wherever a value is missing, so gaps are not drawn across.
function segments(points) {
  const runs = [[]];
  for (const point of points) {
    if (point[1] == null) { if (runs[runs.length - 1].length) runs.push([]); } else runs[runs.length - 1].push(point);
  }
  return runs.filter((run) => run.length > 1);
}

function LineChart({ title, series, selected, domain, xTicks, yTicks, xTitle, yTitle, formatX, formatY, band, marker, size = [560, 250] }) {
  const clip = useId().replace(/:/g, "");
  const [hover, setHover] = useState(null);
  const [width, height] = size;
  const pad = { top: 22, right: 16, bottom: 36, left: 46 };
  const [x0, x1, y0, y1] = domain;
  const sx = (value) => pad.left + ((value - x0) / (x1 - x0)) * (width - pad.left - pad.right);
  const sy = (value) => pad.top + (1 - (value - y0) / (y1 - y0)) * (height - pad.top - pad.bottom);
  const xs = series[0].points.map(([x]) => x);
  function onMove(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const value = x0 + (((event.clientX - box.left) / box.width) * width - pad.left) / (width - pad.left - pad.right) * (x1 - x0);
    if (value < x0 || value > x1) { setHover(null); return; }
    let best = 0;
    xs.forEach((x, index) => { if (Math.abs(x - value) < Math.abs(xs[best] - value)) best = index; });
    setHover(best);
  }
  const ordered = [...series].sort((a, b) => (a.id === selected) - (b.id === selected));
  const active = series.find((item) => item.id === selected) || series[0];
  return (
    <figure className="tyre-chart">
      <figcaption>{title}</figcaption>
      <div className="plan-chart-legend tyre-chart-legend">
        {series.map((item) => (
          <span key={item.id} className={item.id === selected ? "is-selected" : ""}><i style={{ background: item.dash ? `repeating-linear-gradient(90deg, ${item.colour} 0 4px, transparent 4px 7px)` : item.colour }} />{item.label}</span>
        ))}
      </div>
      <div className="plan-chart-frame">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          <defs>
            <clipPath id={clip}><rect x={pad.left} y={pad.top} width={width - pad.left - pad.right} height={height - pad.top - pad.bottom} /></clipPath>
          </defs>
          {band && (
            <g>
              <rect className="tyre-window" x={sx(band[0])} y={pad.top} width={sx(band[1]) - sx(band[0])} height={height - pad.top - pad.bottom} style={{ fill: active.colour }} />
              <text className="plan-axis tyre-window-label" x={(sx(band[0]) + sx(band[1])) / 2} y={height - pad.bottom - 8} textAnchor="middle">{active.label.toUpperCase()} WINDOW</text>
            </g>
          )}
          {yTicks.map((tick) => (
            <g key={tick}>
              <line className="plan-grid" x1={pad.left} x2={width - pad.right} y1={sy(tick)} y2={sy(tick)} />
              <text className="plan-axis" x={pad.left - 8} y={sy(tick) + 4} textAnchor="end">{formatY(tick)}</text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <text key={tick} className="plan-axis" x={sx(tick)} y={height - 18} textAnchor="middle">{formatX(tick)}</text>
          ))}
          <text className="plan-axis" x={width - pad.right} y={height - 3} textAnchor="end">{xTitle}</text>
          <text className="plan-axis" x={2} y={12}>{yTitle}</text>
          <g clipPath={`url(#${clip})`}>
            {ordered.map((item) => segments(item.points).map((run, index) => (
              <polyline
                key={`${item.id}-${index}`}
                className={`plan-line tyre-line${item.id === selected || item.emphasis ? " is-selected" : ""}${item.dash ? " is-dashed" : ""}`}
                style={{ stroke: item.colour }}
                points={run.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")}
              />
            )))}
          </g>
          {marker && marker.y >= y0 && marker.y <= y1 && (
            <g>
              <circle className="plan-dot tyre-marker" cx={sx(marker.x)} cy={sy(marker.y)} r="6" style={{ fill: active.colour }} />
              <text className="tyre-marker-label" x={sx(marker.x) + (sx(marker.x) > width - 150 ? -12 : 12)} y={sy(marker.y) - 10} textAnchor={sx(marker.x) > width - 150 ? "end" : "start"}>{marker.label}</text>
            </g>
          )}
          {hover !== null && (
            <g>
              <line className="plan-cursor" x1={sx(xs[hover])} x2={sx(xs[hover])} y1={pad.top} y2={height - pad.bottom} />
              {series.map((item) => item.points[hover][1] != null && item.points[hover][1] >= y0 && item.points[hover][1] <= y1 && (
                <circle key={item.id} className="plan-dot" cx={sx(xs[hover])} cy={sy(item.points[hover][1])} r="4" style={{ fill: item.colour }} />
              ))}
            </g>
          )}
        </svg>
        {hover !== null && (
          <div className="plan-tooltip" style={{ left: `${Math.min(80, Math.max(20, (sx(xs[hover]) / width) * 100))}%` }}>
            <strong>{formatX(xs[hover], true)}</strong>
            {[...series].sort((a, b) => {
              const [va, vb] = [a.points[hover][1], b.points[hover][1]];
              if (va == null) return 1;
              if (vb == null) return -1;
              return a.better(va, vb);
            }).map((item) => (
              <span key={item.id}><i style={{ background: item.dash ? `repeating-linear-gradient(90deg, ${item.colour} 0 4px, transparent 4px 7px)` : item.colour }} />{item.label}<b>{item.points[hover][1] == null ? "—" : formatY(item.points[hover][1], true)}</b></span>
            ))}
          </div>
        )}
      </div>
    </figure>
  );
}

// Realistic side view of the tyre plus a cut-away cross-section.
function TyreDiagram({ compoundId, state, lap }) {
  const compound = COMPOUNDS[compoundId];
  const heat = heatColour(state.temperature, compound.window);
  const grooved = compoundId === "INTERMEDIATE" || compoundId === "WET";
  const tread = 16 * (1 - (state.wearPct / 100) * 0.85);
  const top = 92 - tread;
  const sidewallText = `${compound.label.toUpperCase()} · 305/720 R18 · `;
  const graining = state.status === "cold" && lap >= 1;
  const blistering = state.status === "hot";
  return (
    <svg className="tyre-diagram" viewBox="0 0 800 300" role="img"
      aria-label={`${compound.label} tyre at ${Math.round(state.temperature)} °C, ${Math.round(state.wearPct)} % of the tread worn`}>
      <defs>
        <radialGradient id="tl-rubber" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#0c0d0f" /><stop offset=".78" stopColor="#17181b" />
          <stop offset=".9" stopColor="#2c2e33" /><stop offset=".97" stopColor="#1b1c1f" /><stop offset="1" stopColor="#0a0b0c" />
        </radialGradient>
        <radialGradient id="tl-rim" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#24272c" /><stop offset=".86" stopColor="#5b6069" /><stop offset="1" stopColor="#b5bac2" />
        </radialGradient>
        <radialGradient id="tl-cover" cx=".5" cy=".5" r=".5" fx=".36" fy=".3">
          <stop offset="0" stopColor="#5b616b" /><stop offset=".55" stopColor="#2b2e34" /><stop offset="1" stopColor="#141518" />
        </radialGradient>
        <path id="tl-sidewall" d="M40,150 a110,110 0 1,1 220,0 a110,110 0 1,1 -220,0" />
      </defs>

      {/* Tyre side view */}
      <ellipse className="tyre-floor-shadow" cx="150" cy="284" rx="120" ry="8" />
      <circle cx="150" cy="150" r="132" className="tyre-heat" style={{ stroke: heat }} />
      <circle cx="150" cy="150" r="128" fill="url(#tl-rubber)" />
      {grooved && Array.from({ length: 36 }, (_, index) => {
        const angle = (index / 36) * Math.PI * 2;
        return <line key={index} className="tyre-groove-mark" x1={150 + Math.cos(angle) * 121} y1={150 + Math.sin(angle) * 121} x2={150 + Math.cos(angle) * 128} y2={150 + Math.sin(angle) * 128} />;
      })}
      <circle cx="150" cy="150" r="99" className="tyre-colour-band" style={{ stroke: compound.colour }} />
      <circle cx="150" cy="150" r="94" className="tyre-colour-band is-thin" style={{ stroke: compound.colour }} />
      <text className="tyre-sidewall-text"><textPath href="#tl-sidewall">{sidewallText.repeat(3)}</textPath></text>
      <circle cx="150" cy="150" r="84" fill="url(#tl-rim)" />
      <circle cx="150" cy="150" r="76" fill="url(#tl-cover)" />
      <circle cx="150" cy="150" r="14" className="tyre-nut" />
      <path className="tyre-gloss" d="M50,108 A110,110 0 0 1 176,42" />
      {graining && Array.from({ length: 14 }, (_, index) => {
        const angle = -0.4 + index * 0.33;
        return <path key={index} className="tyre-graining" d={`M${150 + Math.cos(angle) * 124},${150 + Math.sin(angle) * 124} l3,-2 l3,2`} />;
      })}
      {blistering && Array.from({ length: 10 }, (_, index) => {
        const angle = -2.4 + index * 0.5;
        return <circle key={index} className="tyre-blister" cx={150 + Math.cos(angle) * 124} cy={150 + Math.sin(angle) * 124} r="2.6" />;
      })}

      {/* Cut-away cross-section */}
      <text className="tyre-section-title" x="440" y="22" textAnchor="middle">CROSS-SECTION</text>
      <path className="tyre-carcass" d={`M340,${top + 6} Q322,${top + 8} 318,120 Q312,170 352,222 L366,222 Q340,170 344,120 Q346,104 360,98 L520,98 Q534,104 536,120 Q540,170 514,222 L528,222 Q568,170 562,120 Q558,${top + 8} 540,${top + 6} Z`} />
      <rect className="tyre-tread" x="336" y={top} width="208" height={tread} rx="5" style={{ fill: heat }} />
      {grooved && [372, 408, 472, 508].map((x) => <rect key={x} className="tyre-groove" x={x - 4} y={top} width="8" height={Math.min(tread, 9)} />)}
      <rect className="tyre-tread-new" x="336" y="76" width="208" height="16" rx="5" />
      <line className="tyre-belts" x1="344" y1="95" x2="536" y2="95" />
      <path className="tyre-rim-section" d="M352,222 L352,244 L366,244 L380,262 L500,262 L514,244 L528,244 L528,222 L514,222 L514,234 L366,234 L366,222 Z" />
      <circle className="tyre-bead" cx="359" cy="226" r="5" /><circle className="tyre-bead" cx="521" cy="226" r="5" />

      {[
        [544, top + tread / 2, "Tread: the rubber compound"],
        [536, 95, "Belts: keep the tread flat"],
        [552, 150, "Carcass and sidewall"],
        [527, 226, "Bead: locks onto the rim"],
        [514, 254, "18-inch rim"],
      ].map(([x, y, label], index) => (
        <g key={label} className="tyre-callout">
          <path d={`M${x},${y} L574,${y} L590,${46 + index * 50} L598,${46 + index * 50}`} />
          <text x="604" y={50 + index * 50}>{label}</text>
        </g>
      ))}
    </svg>
  );
}

const REAL_SEASONS = [2022, 2023, 2024, 2025]; // 18-inch tyres from 2022
const REAL_MAX_LIFE = 35;

// Real race laps next to the model: lap time lost by tyre age within each stint.
function RealStints({ trackTemp }) {
  const [season, setSeason] = useState(2024);
  const [round, setRound] = useState(1);
  const [races, setRaces] = useState([]);
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState("loading");
  // The laps are about 1.3 MB, so they are only fetched once this section is near the screen.
  const box = useRef(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !box.current) return undefined;
    const watcher = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setNear(true); }, { rootMargin: "300px" });
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false;
    fetch(`/api/races?season=${season}`).then((response) => response.json()).then((body) => {
      if (cancelled) return;
      const list = body.data || [];
      setRaces(list);
      if (list.length && !list.some((race) => race.round === round)) setRound(list[0].round);
    }).catch(() => { if (!cancelled) setRaces([]); });
    return () => { cancelled = true; };
  }, [season, near]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false;
    setStatus("loading");
    fetch(`/api/tyres?season=${season}&round=${round}&limit=5000`).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then((body) => {
      if (cancelled) return;
      const analysis = realStintCurves(body.data || [], { maxLife: REAL_MAX_LIFE });
      setResult(analysis);
      setStatus(Object.keys(analysis.curves).length ? "ready" : "empty");
    }).catch(() => { if (!cancelled) { setResult(null); setStatus("error"); } });
    return () => { cancelled = true; };
  }, [season, round, near]);

  const race = races.find((item) => item.round === round);
  const compounds = result ? Object.keys(result.curves) : [];
  const series = compounds.flatMap((id) => [
    {
      id: `real-${id}`, label: `${COMPOUNDS[id].label}: real (${result.curves[id].stints} stints)`, colour: COMPOUNDS[id].colour, emphasis: true,
      better: (a, b) => a - b, points: result.curves[id].points.map((value, age) => [age, value]),
    },
    {
      id: `model-${id}`, label: `${COMPOUNDS[id].label}: model`, colour: COMPOUNDS[id].colour, dash: true,
      better: (a, b) => a - b,
      points: Array.from({ length: REAL_MAX_LIFE + 1 }, (_, age) => [age, tyreState(id, { trackTemp, wetness: 0, lap: age }).degradationS]),
    },
  ]);
  const values = series.flatMap((item) => item.points.map(([, y]) => y)).filter((y) => y != null);
  const top = Math.max(2, Math.ceil(Math.min(6, Math.max(...values, 0))));

  return (
    <div className="tyre-real" ref={box}>
      <div className="tyre-real-head">
        <div>
          <p className="eyebrow">REAL RACE DATA</p>
          <h3>Real stints versus the model</h3>
          <p className="chart-explanation">
            How much slower each lap was than the start of its stint, from real race laps. Solid lines are real (median of all drivers); dashed lines are this lab's simplified model at {trackTemp} °C.
          </p>
        </div>
        <div className="tyre-real-pickers">
          <label>SEASON
            <select value={season} onChange={(event) => setSeason(Number(event.target.value))}>
              {REAL_SEASONS.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
          <label>RACE
            <select value={round} onChange={(event) => setRound(Number(event.target.value))}>
              {races.map((item) => <option key={item.round} value={item.round}>R{item.round} · {item.event_name}</option>)}
            </select>
          </label>
        </div>
      </div>
      {status === "loading" && <p className="tyre-real-note">Loading laps…</p>}
      {status === "error" && <p className="tyre-real-note">No lap data is available for this race.</p>}
      {status === "empty" && <p className="tyre-real-note">Not enough clean stints in this race to compare (for example a wet or heavily interrupted race).</p>}
      {status === "ready" && (
        <>
          <LineChart
            title={`${race ? race.event_name : "Race"} ${season}: lap time lost by tyre age`}
            series={series}
            selected={series[0].id}
            domain={[0, REAL_MAX_LIFE, -0.5, top]}
            size={[1160, 300]}
            xTicks={[0, 5, 10, 15, 20, 25, 30, 35]}
            yTicks={Array.from({ length: top + 1 }, (_, index) => index)}
            xTitle="LAPS INTO THE STINT"
            yTitle="SLOWER (s)"
            formatX={(value, long) => (long ? `${value} LAPS INTO THE STINT` : value)}
            formatY={(value, long) => (long ? `${value >= 0 ? "+" : ""}${value.toFixed(2)} s` : value)}
          />
          <p className="tyre-real-note">
            {result.stints} stints from green-flag laps only. Laps more than 3 % off a stint's best (traffic, mistakes) are left out, and each lap is corrected for fuel burn ({FUEL_EFFECT_S_PER_LAP} s per lap), so what is left is mostly the tyre.
          </p>
        </>
      )}
    </div>
  );
}

function tyreAdvice(compoundId, state, wetness, lap) {
  const compound = COMPOUNDS[compoundId];
  const slick = compound.condition[0] === 1;
  const notes = [];
  if (state.status === "cold") {
    notes.push(lap < 2
      ? "Out of the pits the tyre is below its window (it left a 70 °C blanket). Drivers weave and brake hard to build heat."
      : "The tyre is below its window: the rubber stays stiff and slides instead of gripping. A softer compound would warm up faster.");
  } else if (state.status === "hot") {
    notes.push("Above its window the surface overheats: grip falls and wear speeds up, and bubbles can form in the rubber (blistering). A harder compound copes better.");
  } else {
    notes.push("In the window: the rubber is warm and soft enough to key into the track surface, which is where the grip comes from.");
  }
  if (slick && wetness === 2) notes.push("Slicks have no grooves to clear water, so on a wet track they aquaplane.");
  else if (slick && wetness === 1) notes.push("Damp track: slicks struggle to get heat in. Intermediates are usually quicker until a dry line appears.");
  if (!slick && wetness === 0) notes.push("Wet-weather tyres on a dry track overheat and their tread blocks wear away very quickly.");
  if (state.pastCliff) notes.push(`Past the cliff (about lap ${Math.round(state.lifeLaps)}): the tread is nearly gone and lap times fall away fast. Time to pit.`);
  else if (state.wearPct > 45) notes.push("Lap times are creeping up as the tread wears, but the tyre still has some life left.");
  return notes;
}

export const DEFAULT_TYRE = { compoundId: "MEDIUM", wetness: 0, trackTemp: 35, lap: 8 };

// Current tyre for the 3D car: compound colours and the tread temperature colour.
export function tyreAppearance({ compoundId, wetness, trackTemp, lap }) {
  const compound = COMPOUNDS[compoundId];
  const state = tyreState(compoundId, { trackTemp, wetness, lap });
  return { label: compound.label.toUpperCase(), colour: compound.colour, heat: heatColour(state.temperature, compound.window), status: state.status };
}

// The tyre choice lives in the simulator so the 3D car can show it too.
export default function TyreLab({ tyre, onTyre, onShowCar }) {
  const { compoundId, wetness, trackTemp, lap } = tyre;
  const setCompoundId = (value) => onTyre({ ...tyre, compoundId: value });
  const setWetness = (value) => onTyre({ ...tyre, wetness: value });
  const setTrackTemp = (value) => onTyre({ ...tyre, trackTemp: value });
  const setLap = (value) => onTyre({ ...tyre, lap: value });
  const conditions = { trackTemp, wetness };
  const compound = COMPOUNDS[compoundId];
  const state = tyreState(compoundId, { ...conditions, lap });
  const best = bestCompound(conditions);
  const status = STATUS[state.status];

  const temperatures = Array.from({ length: 61 }, (_, index) => 20 + index * 2);
  const gripSeries = COMPOUND_IDS.map((id) => ({
    id, label: COMPOUNDS[id].label, colour: COMPOUNDS[id].colour,
    better: (a, b) => b - a,
    points: temperatures.map((t) => [t, COMPOUNDS[id].peak * COMPOUNDS[id].condition[wetness] * temperatureGrip(id, t) * 100]),
  }));
  const stintSeries = COMPOUND_IDS.map((id) => ({
    id, label: COMPOUNDS[id].label, colour: COMPOUNDS[id].colour,
    better: (a, b) => a - b,
    points: stintCurve(id, conditions, STINT_LAPS).map((value, index) => [index, value]),
  }));
  const floor = Math.floor(Math.min(...stintSeries.flatMap((item) => item.points.slice(1).map(([, y]) => y))));
  const gripFloor = Math.max(55, Math.floor(Math.min(...gripSeries.map((item) => Math.max(...item.points.map(([, y]) => y)))) / 5) * 5 - 15);
  const notes = tyreAdvice(compoundId, state, wetness, lap);

  return (
    <section className="panel sim-lab tyre-lab">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">ENGINEERING LAB · C</p>
          <h2>Tyres: grip, heat and wear</h2>
          <p className="chart-explanation">
            The tyres are the only part of the car touching the track: four contact patches, each about the size of a sheet of A4 paper. They only grip properly inside a temperature window, and they wear out over a stint.
          </p>
        </div>
        <div className="sim-lab-badges">
          <span className="assumption-badge">SIMPLIFIED MODEL · ILLUSTRATIVE NUMBERS</span>
          {onShowCar && <button type="button" className="sim-show-car" onClick={onShowCar}>See it on the 3D car ↑</button>}
        </div>
      </div>

      <div className="sim-lab-grid">
        <div className="sim-lab-controls">
          <div>
            <p className="sim-control-label">COMPOUND</p>
            <div className="tyre-picker" role="group" aria-label="Tyre compound">
              {COMPOUND_IDS.map((id) => (
                <button key={id} type="button" className={compoundId === id ? "is-active" : ""} aria-pressed={compoundId === id} onClick={() => setCompoundId(id)} style={{ "--tyre": COMPOUNDS[id].colour }}>
                  <span className="tyre-badge">{COMPOUNDS[id].short}</span>
                  {COMPOUNDS[id].label}
                </button>
              ))}
            </div>
            <small className="tyre-picker-note">{compound.summary}</small>
          </div>
          <div>
            <p className="sim-control-label">TRACK</p>
            <div className="sim-view-switch tyre-track-switch" role="group" aria-label="Track condition">
              {TRACK_CONDITIONS.map((item) => (
                <button key={item.id} type="button" className={wetness === item.id ? "is-active" : ""} aria-pressed={wetness === item.id} onClick={() => setWetness(item.id)}>{item.label}</button>
              ))}
            </div>
          </div>
          <label className="sim-slider">
            <span>TRACK TEMPERATURE (°C) <b>{trackTemp}</b></span>
            <input type="range" min="15" max="55" step="1" value={trackTemp} onChange={(e) => setTrackTemp(Number(e.target.value))} style={{ "--progress": `${((trackTemp - 15) / 40) * 100}%` }} />
            <small>Cool evening ≈ 20 · typical ≈ 35 · hot afternoon ≈ 50</small>
          </label>
          <label className="sim-slider">
            <span>LAPS ON THIS SET <b>{lap}</b></span>
            <input type="range" min="0" max={STINT_LAPS} step="1" value={lap} onChange={(e) => setLap(Number(e.target.value))} style={{ "--progress": `${(lap / STINT_LAPS) * 100}%` }} />
            <small>0 = out-lap from the pits on a fresh set</small>
          </label>
          <div className={`tyre-best${best === compoundId ? " is-match" : ""}`}>
            <span>BEST TYRE FOR A 20-LAP STINT HERE</span>
            <strong style={{ "--tyre": COMPOUNDS[best].colour }}><i className="tyre-badge">{COMPOUNDS[best].short}</i>{COMPOUNDS[best].label}</strong>
            {best !== compoundId && <button type="button" onClick={() => setCompoundId(best)}>Fit it</button>}
          </div>
        </div>

        <div className="sim-lab-results">
          <div className="tyre-stage">
            <TyreDiagram compoundId={compoundId} state={state} lap={lap} />
            <div className="tyre-heat-legend">
              <span className={`tyre-status is-${state.status}`}><b aria-hidden="true">{status.icon}</b>{status.label.toUpperCase()}</span>
              <span><i style={{ background: "#4997ed" }} />Too cold</span>
              <span><i style={{ background: "#43d39e" }} />In the window</span>
              <span><i style={{ background: "#ff2a1f" }} />Overheating</span>
              <span className="tyre-heat-note">Tread colour shows its temperature; the dashed outline in the cross-section is a new tread</span>
            </div>
          </div>
          <div className="sim-tiles">
            <div className="sim-tile">
              <span>SURFACE TEMPERATURE (°C)</span>
              <strong>{Math.round(state.temperature)}</strong>
              <small>Window {compound.window[0]}–{compound.window[1]} °C · {status.label.toLowerCase()}</small>
            </div>
            <div className="sim-tile">
              <span>GRIP (% OF THE BEST TYRE)</span>
              <strong>{(state.grip * 100).toFixed(0)}</strong>
              <small>{state.tempGrip < 0.995 ? `Losing ${((1 - state.tempGrip) * 100).toFixed(0)} % to temperature` : "Full grip from the temperature"}</small>
            </div>
            <div className="sim-tile">
              <span>TREAD WORN (%)</span>
              <strong>{Math.round(state.wearPct)}</strong>
              <small>{state.pastCliff ? "Past the cliff" : `Performance cliff ≈ lap ${Math.round(state.lifeLaps)}`}</small>
            </div>
            <div className="sim-tile">
              <span>LAP TIME LOST (s)</span>
              <strong>{state.lapDeltaS.toFixed(2)}</strong>
              <small>Against a perfect tyre on a ~90 s lap · {state.degradationS.toFixed(2)} s of it from wear</small>
            </div>
          </div>
        </div>
      </div>

      <div className="tyre-charts">
        <LineChart
          title="Grip versus tyre temperature"
          series={gripSeries}
          selected={compoundId}
          domain={[20, 140, gripFloor, 101]}
          xTicks={[20, 40, 60, 80, 100, 120, 140]}
          yTicks={Array.from({ length: Math.floor((100 - gripFloor) / 10) + 1 }, (_, index) => 100 - index * 10)}
          xTitle="TYRE TEMPERATURE (°C)"
          yTitle="GRIP (%)"
          formatX={(value, long) => (long ? `${value} °C` : value)}
          formatY={(value, long) => (long ? `${value.toFixed(1)} %` : value)}
          band={compound.window}
          marker={{ x: state.temperature, y: state.grip * 100, label: `NOW ${Math.round(state.temperature)} °C` }}
        />
        <LineChart
          title="Lap time lost over a stint"
          series={stintSeries}
          selected={compoundId}
          domain={[0, STINT_LAPS, floor, floor + 8]}
          xTicks={[0, 10, 20, 30, 40, 50]}
          yTicks={[0, 2, 4, 6, 8].map((step) => floor + step)}
          xTitle="LAPS ON THE SET"
          yTitle="LOST (s)"
          formatX={(value, long) => (long ? `LAP ${value}` : value)}
          formatY={(value, long) => (long ? `+${value.toFixed(2)} s` : value)}
          marker={{ x: lap, y: state.lapDeltaS, label: `LAP ${lap}` }}
        />
      </div>
      <RealStints trackTemp={trackTemp} />
      <p className="tyre-chart-note">Hover a chart to compare all five tyres. Lines that leave the chart are far off the pace in these conditions. Lap 0 is the cold out-lap; fuel burn-off, which makes the car faster as the race goes on, is left out.</p>

      <div className="sim-advice tyre-advice">
        <strong>What the tyre is doing</strong>
        <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
      </div>

      <div className="sim-car-facts energy-rules">
        <div><span>Rim diameter (inch)</span><strong>18</strong></div>
        <div><span>Tyre diameter (mm)</span><strong>720</strong></div>
        <div><span>Width front / rear (mm)</span><strong>305 / 405</strong></div>
        <div><span>Dry compounds per race</span><strong>3 of 6</strong></div>
      </div>
    </section>
  );
}
