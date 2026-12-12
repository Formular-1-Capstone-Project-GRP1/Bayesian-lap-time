import { WING_LEVELS, setupResult } from "./carPhysics.js";
import { Toggle } from "./simControls.jsx";

const BREAKDOWN_LABELS = { floor: "Floor", frontWing: "Front wing", rearWing: "Rear wing", body: "Body" };
const BREAKDOWN_COLOURS = { floor: "#4cc3ff", frontWing: "#9adfff", rearWing: "#2b8fc4", body: "#5c6670" };
const RISK_TEXT = { low: "LOW", medium: "MEDIUM", high: "HIGH" };

function setupAdvice(input, result) {
  const notes = [];
  const wing = WING_LEVELS[input.wing - 1];
  if (input.wing >= 4) notes.push(`${wing.label} wing: lots of grip in the corners but slower on the straights, the kind of setup used at ${wing.example}.`);
  else if (input.wing <= 2) notes.push(`${wing.label} wing: fast on the straights but less grip in the corners, the kind of setup used at ${wing.example}.`);
  else notes.push(`Medium wing: a balance of corner grip and straight-line speed, the kind of setup used at ${wing.example}.`);
  if (result.floorStalled) notes.push("The floor is so close to the track that the air under it chokes: downforce drops suddenly, then recovers, and the car bounces (porpoising).");
  else if (result.porpoising === "high" || result.porpoising === "medium") notes.push("A low ride height makes the floor work harder, but the car is close to bouncing (porpoising) over bumps.");
  else if (input.rideHeight >= 38) notes.push("A high ride height is safe over bumps and kerbs but gives away floor downforce.");
  if (input.drs) notes.push("DRS open: the flap lies flat, so drag falls and top speed rises, but the rear loses grip. It is only allowed on straights.");
  return notes;
}

export const DEFAULT_SETUP = { wing: 3, rideHeight: 30, speed: 250 };

// The setup lives in the simulator so the 3D car can show it too.
export default function SetupLab({ setup, onSetup, drs, setDrs, onShowCar }) {
  const { wing, rideHeight, speed } = setup;
  const setWing = (value) => onSetup({ ...setup, wing: value });
  const setRideHeight = (value) => onSetup({ ...setup, rideHeight: value });
  const setSpeed = (value) => onSetup({ ...setup, speed: value });
  const input = { wing, rideHeight, speedKmh: speed, drs };
  const result = setupResult(input);
  const v = speed / 3.6;
  const advice = setupAdvice(input, result);
  return (
    <section className="panel sim-lab">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">ENGINEERING LAB · A</p>
          <h2>Setup Lab: downforce versus drag</h2>
          <p className="chart-explanation">
            Change the setup and see the forces on the car. Downforce pushes the car onto the track for grip; drag holds it back on the straights. Both grow with the square of speed.
          </p>
        </div>
        <div className="sim-lab-badges">
          <span className="assumption-badge">SIMPLIFIED PHYSICS · ILLUSTRATIVE COEFFICIENTS</span>
          {onShowCar && <button type="button" className="sim-show-car" onClick={onShowCar}>See it on the 3D car ↑</button>}
        </div>
      </div>
      <div className="sim-lab-grid">
        <div className="sim-lab-controls">
          <label className="sim-slider">
            <span>WING LEVEL <b>{WING_LEVELS[wing - 1].label}</b></span>
            <input type="range" min="1" max="5" step="1" value={wing} onChange={(e) => setWing(Number(e.target.value))} style={{ "--progress": `${((wing - 1) / 4) * 100}%` }} />
            <small>Low = fast straights · High = corner grip</small>
          </label>
          <label className="sim-slider">
            <span>RIDE HEIGHT AT SPEED (mm) <b>{rideHeight}</b></span>
            <input type="range" min="15" max="45" step="1" value={rideHeight} onChange={(e) => setRideHeight(Number(e.target.value))} style={{ "--progress": `${((rideHeight - 15) / 30) * 100}%` }} />
            <small>Lower = stronger ground effect, until the floor stalls</small>
          </label>
          <label className="sim-slider">
            <span>SPEED (km/h) <b>{speed}</b></span>
            <input type="range" min="80" max="340" step="10" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} style={{ "--progress": `${((speed - 80) / 260) * 100}%` }} />
            <small>Slow hairpin ≈ 80 · fast corner ≈ 250 · straight ≈ 330</small>
          </label>
          <Toggle label="DRS open" checked={drs} onChange={setDrs} />
          <div className="sim-formula">
            <span>DOWNFORCE = 0.5 × ρ × v² × ClA</span>
            <code>0.5 × 1.2 kg/m³ × ({v.toFixed(1)} m/s)² × {result.cla.toFixed(2)} m² = {result.downforceKn.toFixed(1)} kN</code>
            <span>DRAG = 0.5 × ρ × v² × CdA</span>
            <code>0.5 × 1.2 kg/m³ × ({v.toFixed(1)} m/s)² × {result.cda.toFixed(2)} m² = {result.dragKn.toFixed(2)} kN</code>
          </div>
        </div>
        <div className="sim-lab-results">
          <div className="sim-tiles">
            <div className="sim-tile">
              <span>DOWNFORCE (kN)</span>
              <strong>{result.downforceKn.toFixed(1)}</strong>
              <small>{result.weightMultiple.toFixed(1)}× the car's weight · like {Math.round(result.downforceKg).toLocaleString()} kg pressing down</small>
            </div>
            <div className="sim-tile">
              <span>DRAG (kN)</span>
              <strong>{result.dragKn.toFixed(2)}</strong>
              <small>Takes {Math.round(result.dragPowerKw)} kW of engine power at this speed</small>
            </div>
            <div className="sim-tile">
              <span>TOP SPEED (km/h)</span>
              <strong>{Math.round(result.topSpeedKmh)}</strong>
              <small>Where drag uses all 740 kW of power</small>
            </div>
            <div className="sim-tile">
              <span>CORNERING GRIP (g)</span>
              <strong>{result.corneringG.toFixed(1)}</strong>
              <small>Sideways force the tyres can hold at {speed} km/h</small>
            </div>
          </div>
          <div className="sim-breakdown">
            <div className="sim-breakdown-head">
              <span>WHERE THE DOWNFORCE COMES FROM</span>
              <span>{result.downforceKn.toFixed(1)} kN TOTAL</span>
            </div>
            <div className="sim-breakdown-bar" role="img" aria-label={result.breakdown.map((item) => `${BREAKDOWN_LABELS[item.part]} ${(item.share * 100).toFixed(0)}%`).join(", ")}>
              {result.breakdown.map((item) => (
                <div key={item.part} style={{ width: `${item.share * 100}%`, background: BREAKDOWN_COLOURS[item.part] }} title={`${BREAKDOWN_LABELS[item.part]}: ${item.kn.toFixed(1)} kN (${(item.share * 100).toFixed(0)}%)`} />
              ))}
            </div>
            <div className="sim-breakdown-legend">
              {result.breakdown.map((item) => (
                <span key={item.part}><i style={{ background: BREAKDOWN_COLOURS[item.part] }} />{BREAKDOWN_LABELS[item.part]} <b>{(item.share * 100).toFixed(0)}%</b> · {item.kn.toFixed(1)} kN</span>
              ))}
            </div>
          </div>
          <dl className="sim-lab-stats">
            <div><dt>AERO BALANCE</dt><dd>{(result.frontBalance * 100).toFixed(0)}% front</dd></div>
            <div><dt>EFFICIENCY (DOWNFORCE ÷ DRAG)</dt><dd>{result.efficiency.toFixed(2)}</dd></div>
            <div><dt>COULD DRIVE UPSIDE DOWN ABOVE (km/h)</dt><dd>{Math.round(result.upsideDownKmh)}</dd></div>
            <div><dt>PORPOISING RISK</dt><dd className={`risk-${result.porpoising}`}>{RISK_TEXT[result.porpoising]}</dd></div>
          </dl>
          <div className="sim-advice">
            <strong>What this setup means</strong>
            <ul>{advice.map((note) => <li key={note}>{note}</li>)}</ul>
          </div>
        </div>
      </div>
    </section>
  );
}
