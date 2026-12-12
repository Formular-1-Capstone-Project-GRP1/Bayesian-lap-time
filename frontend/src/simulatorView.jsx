import { Suspense, lazy, useMemo, useRef, useState } from "react";
import { ModuleHeading } from "./moduleViews.jsx";
import { CAR_FACTS, PARTS, SYSTEMS } from "./simulatorParts.js";
import { CarPaint, SideView, TopView } from "./carDiagrams.jsx";
import SetupLab, { DEFAULT_SETUP } from "./setupLab.jsx";
import EnergyFlow from "./energyFlow.jsx";
import TyreLab, { DEFAULT_TYRE, tyreAppearance } from "./tyreLab.jsx";
import { Toggle } from "./simControls.jsx";

// three.js is large, so the 3D view loads only when it is opened.
const Car3D = lazy(() => import("./car3d.jsx"));

export default function Simulator() {
  const [view, setView] = useState("3d");
  const [activeId, setActiveId] = useState("floor");
  const [xray, setXray] = useState(false);
  const [airflow, setAirflow] = useState(false);
  const [drs, setDrs] = useState(false);
  const [dims, setDims] = useState(false);
  const [pressure, setPressure] = useState(false);
  const [setup, setSetup] = useState(DEFAULT_SETUP);
  const [tyre, setTyre] = useState(DEFAULT_TYRE);
  const stage = useRef(null);
  const tyreLook = useMemo(() => tyreAppearance(tyre), [tyre]);
  const partNames = useMemo(() => Object.fromEntries(PARTS.map((part, index) => [part.id, `${index + 1}. ${part.name}`])), []);
  // Lab buttons jump back up to the 3D car so the change can be seen on it.
  const showCar = () => { setView("3d"); stage.current?.scrollIntoView({ behavior: "smooth", block: "center" }); };
  const active = PARTS.find((part) => part.id === activeId) || PARTS[0];

  // Choosing a part that only appears in one view (or under the X-ray) switches to it.
  // In 3D every part can be seen, so the view stays put.
  const select = (part) => {
    setActiveId(part.id);
    if (part.xray) setXray(true);
    if (view === "3d") return;
    if (!part[view]) setView(part.top ? "top" : "side");
    if (part.xray) setView("side");
    if (part.id === "drs") setView("side");
  };
  const is3d = view === "3d";
  const hotspots = PARTS.filter((part) => part[view] && (!part.xray || (xray && view === "side")));
  const systemColour = SYSTEMS[active.system].colour;

  return (
    <>
      <ModuleHeading
        eyebrow="ANATOMY OF A GROUND-EFFECT CAR"
        title={<>Car <span>Simulator</span></>}
        subtitle="Explore the parts of a modern Formula 1 car and what each one does."
        index="05"
      />
      <section className="panel sim-panel">
        <div className="sim-toolbar">
          <div className="sim-view-switch" role="group" aria-label="Diagram view">
            {[["3d", "3D view"], ["side", "Side view"], ["top", "Top view"]].map(([id, label]) => (
              <button key={id} type="button" className={view === id ? "is-active" : ""} aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </div>
          <Toggle label="X-ray power unit" checked={xray} onChange={(value) => { setXray(value); if (value && view === "top") setView("side"); }} />
          <Toggle label={is3d ? "Airflow + wheels" : "Airflow"} checked={airflow} onChange={setAirflow} />
          <Toggle label="DRS open" checked={drs} onChange={(value) => { setDrs(value); if (view === "top") setView("side"); }} />
          {is3d
            ? <Toggle label="Pressure map" checked={pressure} onChange={setPressure} />
            : <Toggle label="Dimensions" checked={dims} onChange={setDims} />}
          <span className="assumption-badge sim-badge">GENERIC 2022–2025 CAR · NOT A TEAM DESIGN</span>
        </div>

        <div className={`sim-stage${is3d ? " is-3d" : ""}`} ref={stage}>
          {is3d ? (
            <Suspense fallback={<div className="car3d car3d-loading">LOADING 3D MODEL…</div>}>
              <Car3D
                active={active.id}
                activeColour={systemColour}
                xray={xray}
                airflow={airflow}
                drs={drs}
                pressure={pressure}
                setup={setup}
                tyre={tyreLook}
                partNames={partNames}
                onSelect={(id) => { const part = PARTS.find((item) => item.id === id); if (part) select(part); }}
              />
            </Suspense>
          ) : (
          <svg
            className={`sim-car sim-${view}${dims ? " is-blueprint" : ""}`}
            style={{ "--active": systemColour }}
            viewBox={view === "top" ? "0 0 1000 400" : dims ? "0 30 1010 290" : "0 30 1000 250"}
            role="group"
            aria-label={`${view === "top" ? "Top" : "Side"} view of a Formula 1 car with numbered parts`}
          >
            <CarPaint />
            {view === "top"
              ? <TopView active={active.id} xray={xray} airflow={airflow} dims={dims} />
              : <SideView active={active.id} xray={xray} airflow={airflow} drs={drs} dims={dims} />}
            {hotspots.map((part) => {
              const [x, y] = part[view];
              const number = PARTS.indexOf(part) + 1;
              const isActive = part.id === active.id;
              return (
                <g
                  key={part.id}
                  className={`hotspot${isActive ? " is-active" : ""}`}
                  transform={`translate(${x} ${y})`}
                  style={{ "--system": SYSTEMS[part.system].colour }}
                  role="button"
                  tabIndex="0"
                  aria-pressed={isActive}
                  aria-label={`${number}. ${part.name}`}
                  onClick={() => select(part)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(part); }
                  }}
                >
                  <title>{part.name}</title>
                  {isActive && <circle className="hotspot-pulse" r="15" />}
                  <circle r="10" />
                  <text y="4" textAnchor="middle">{number}</text>
                </g>
              );
            })}
          </svg>
          )}
          <div className="sim-legend">
            {Object.entries(SYSTEMS).map(([id, system]) => (
              <span key={id}><i style={{ background: system.colour }} />{system.label}</span>
            ))}
          </div>
        </div>

        <div className="sim-body">
          <article className="sim-detail" style={{ "--system": systemColour }}>
            <p className="eyebrow">{String(PARTS.indexOf(active) + 1).padStart(2, "0")} · {SYSTEMS[active.system].label.toUpperCase()}</p>
            <h2>{active.name}</h2>
            <p className="sim-summary">{active.summary}</p>
            <p className="sim-text">{active.detail}</p>
            <dl className="sim-facts">
              {active.facts.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </article>
          <div className="sim-parts">
            {Object.entries(SYSTEMS).map(([systemId, system]) => (
              <div className="sim-part-group" key={systemId}>
                <p className="eyebrow" style={{ color: system.colour }}>{system.label.toUpperCase()}</p>
                <ul>
                  {PARTS.filter((part) => part.system === systemId).map((part) => (
                    <li key={part.id}>
                      <button
                        type="button"
                        className={part.id === active.id ? "is-active" : ""}
                        aria-pressed={part.id === active.id}
                        onClick={() => select(part)}
                      >
                        <b>{PARTS.indexOf(part) + 1}</b>{part.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="sim-car-facts">
          {CAR_FACTS.map(([label, value]) => (
            <div key={label}><span>{label}</span><strong>{value}</strong></div>
          ))}
        </div>
        <p className="sim-note">
          Generic illustration for learning, not drawn to any team's design. Figures are regulation values for the 2022–2025 cars; ≈ marks approximate values.
          From 2026 the rules changed: the MGU-H was removed, the MGU-K's power rose sharply, movable front and rear wings replaced DRS, and the cars became smaller and lighter.
        </p>
      </section>
      <SetupLab setup={setup} onSetup={setSetup} drs={drs} setDrs={setDrs} onShowCar={showCar} />
      <EnergyFlow />
      <TyreLab tyre={tyre} onTyre={setTyre} onShowCar={showCar} />
    </>
  );
}
