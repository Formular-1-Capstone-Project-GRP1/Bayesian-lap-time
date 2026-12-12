import { useState } from "react";
import { ENERGY_MODES } from "./carPhysics.js";

// Energy paths in the power unit. Each path flows in the direction it is drawn.
const ENERGY_PATHS = [
  { id: "fuel", d: "M150,150 H230", label: "FUEL", lx: 190, ly: 140, kw: { attack: "fuel", braking: 0, straight: "fuel" } },
  { id: "exhaust", d: "M305,120 V72", label: "EXHAUST", lx: 316, ly: 100, anchor: "start", kw: { attack: "gas", braking: 0, straight: "gas" } },
  { id: "ice-k", d: "M380,150 H470", label: "560 kW", lx: 425, ly: 140, kw: { attack: 560, braking: 0, straight: 560 } },
  { id: "k-wheels", d: "M620,150 H700", label: "680 kW", lx: 660, ly: 140, kw: { attack: 680, braking: 0, straight: 680 } },
  { id: "wheels-k", d: "M700,166 H620", label: "120 kW", lx: 660, ly: 184, kw: { attack: 0, braking: 120, straight: 0 } },
  { id: "battery-k", electric: true, d: "M532,70 V120", label: "120 kW", lx: 524, ly: 100, anchor: "end", kw: { attack: 120, braking: 0, straight: 0 } },
  { id: "k-battery", electric: true, d: "M560,120 V70", label: "120 kW", lx: 568, ly: 100, anchor: "start", kw: { attack: 0, braking: 120, straight: 0 } },
  { id: "h-battery", electric: true, d: "M380,40 H470", label: "UP TO 120 kW", lx: 425, ly: 30, kw: { attack: 40, braking: 0, straight: 0 } },
  { id: "h-k", electric: true, d: "M380,62 C430,62 440,130 470,138", label: "120 kW DIRECT", lx: 400, ly: 100, anchor: "end", kw: { attack: 0, braking: 0, straight: 120 } },
];

const ENERGY_BOXES = [
  { id: "fuel", x: 20, y: 120, label: "FUEL CELL", sub: "≤ 100 kg/h" },
  { id: "ice", x: 230, y: 120, label: "ENGINE (ICE)", sub: "1.6 L V6 · 560 kW" },
  { id: "turbo", x: 230, y: 12, label: "TURBO + MGU-H", sub: "exhaust → power" },
  { id: "battery", x: 470, y: 12, label: "BATTERY (ES)", sub: "4 MJ per lap" },
  { id: "mguk", x: 470, y: 120, label: "MGU-K", sub: "120 kW motor-gen" },
  { id: "wheels", x: 700, y: 120, label: "REAR WHEELS", sub: "8-speed gearbox" },
];

export default function EnergyFlow() {
  const [mode, setMode] = useState("attack");
  const info = ENERGY_MODES[mode];
  const activeBoxes = new Set(
    ENERGY_PATHS.filter((path) => path.kw[mode]).flatMap((path) => ({
      fuel: ["fuel", "ice"], exhaust: ["ice", "turbo"], "ice-k": ["ice", "mguk"], "k-wheels": ["mguk", "wheels"],
      "wheels-k": ["wheels", "mguk"], "battery-k": ["battery", "mguk"], "k-battery": ["mguk", "battery"],
      "h-battery": ["turbo", "battery"], "h-k": ["turbo", "mguk"],
    })[path.id]),
  );
  return (
    <section className="panel sim-lab">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">ENGINEERING LAB · B</p>
          <h2>Power unit: where the energy goes</h2>
          <p className="chart-explanation">
            A modern F1 power unit is a hybrid: a petrol engine plus two electric motor-generators that recover energy the car would otherwise waste. Pick a moment in the lap to see the energy move.
          </p>
        </div>
        <div className="sim-view-switch" role="group" aria-label="Moment in the lap">
          {Object.entries(ENERGY_MODES).map(([id, item]) => (
            <button key={id} type="button" className={mode === id ? "is-active" : ""} aria-pressed={mode === id} onClick={() => setMode(id)}>{item.label}</button>
          ))}
        </div>
      </div>
      <div className="energy-stage">
        <svg viewBox="0 0 880 210" role="img" aria-label={`Power unit energy flow while ${info.label.toLowerCase()}: ${info.summary}`}>
          <defs>
            <marker id="energy-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 Z" />
            </marker>
          </defs>
          {ENERGY_PATHS.map((path) => {
            const on = Boolean(path.kw[mode]);
            const value = path.kw[mode];
            const label = typeof value === "number" && path.id === "h-battery" ? `${value} kW` : path.label;
            return (
              <g key={path.id} className={`energy-path${on ? " is-on" : ""}${path.electric ? " is-electric" : ""}`}>
                <path d={path.d} markerEnd={on ? "url(#energy-arrow)" : undefined} />
                {on && <text x={path.lx} y={path.ly} textAnchor={path.anchor || "middle"}>{label}</text>}
              </g>
            );
          })}
          {ENERGY_BOXES.map((box) => (
            <g key={box.id} className={`energy-box${activeBoxes.has(box.id) ? " is-on" : ""}`} transform={`translate(${box.x} ${box.y})`}>
              <rect width="150" height="58" rx="6" />
              <text x="75" y="25" textAnchor="middle" className="energy-box-label">{box.label}</text>
              <text x="75" y="43" textAnchor="middle" className="energy-box-sub">{box.sub}</text>
            </g>
          ))}
        </svg>
        <div className="energy-legend">
          <span><i className="is-fuel" />Fuel and mechanical power</span>
          <span><i className="is-electric" />Electrical energy</span>
        </div>
      </div>
      <div className="energy-readout">
        <div className={`energy-wheels${info.wheelsKw < 0 ? " is-harvest" : ""}`}>
          <span>{info.wheelsKw < 0 ? "RECOVERING AT THE REAR AXLE (kW)" : "POWER TO THE WHEELS (kW)"}</span>
          <strong>{Math.abs(info.wheelsKw)}</strong>
          <small>{info.wheelsKw < 0 ? "Braking energy that would otherwise heat the brakes" : `≈ ${Math.round(info.wheelsKw * 1.341)} hp`}</small>
        </div>
        <p>{info.summary}</p>
      </div>
      <div className="sim-car-facts energy-rules">
        <div><span>MGU-K deploy per lap (MJ)</span><strong>≤ 4</strong></div>
        <div><span>Full MGU-K boost per lap (s)</span><strong>≈ 33</strong></div>
        <div><span>MGU-K harvest per lap (MJ)</span><strong>≤ 2</strong></div>
        <div><span>MGU-H harvest per lap</span><strong>unlimited</strong></div>
      </div>
    </section>
  );
}
