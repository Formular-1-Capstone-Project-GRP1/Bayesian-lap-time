import { useEffect, useRef, useState } from "react";
import { CAMERA_VIEWS, createViewer } from "./car3dScene.js";
import { porpoisingRisk } from "./carPhysics.js";

function webglAvailable() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

// Interactive 3D car: drag to rotate, scroll to zoom, click a part to select it.
export default function Car3D({ active, activeColour, xray, airflow, drs, pressure, setup, tyre, partNames, onSelect }) {
  const mount = useRef(null);
  const viewer = useRef(null);
  const selectRef = useRef(onSelect);
  const [hover, setHover] = useState(null);
  const [turntable, setTurntable] = useState(true);
  const [supported] = useState(webglAvailable);
  selectRef.current = onSelect;

  useEffect(() => {
    if (!supported || !mount.current) return undefined;
    const box = mount.current;
    viewer.current = createViewer(box, {
      onSelect: (part) => selectRef.current(part),
      onHover: (part, event) => {
        if (!part || !event) { setHover(null); return; }
        const rect = box.getBoundingClientRect();
        setHover({ part, x: event.clientX - rect.left, y: event.clientY - rect.top });
      },
    });
    return () => { viewer.current.dispose(); viewer.current = null; };
  }, [supported]);

  useEffect(() => { viewer.current?.setActive(active, activeColour); }, [active, activeColour]);
  useEffect(() => { viewer.current?.setXray(xray); }, [xray]);
  useEffect(() => { viewer.current?.setAirflow(airflow); }, [airflow]);
  useEffect(() => { viewer.current?.setDrs(drs); }, [drs]);
  useEffect(() => { viewer.current?.setPressure(pressure); }, [pressure]);
  useEffect(() => {
    if (setup) viewer.current?.setSetup({ ...setup, porpoising: porpoisingRisk(setup.rideHeight) });
  }, [setup]);
  useEffect(() => { if (tyre) viewer.current?.setTyre(tyre); }, [tyre]);

  if (!supported) {
    return <p className="car3d-fallback">This browser cannot show 3D graphics (WebGL is turned off). Use the side and top views instead.</p>;
  }

  const goTo = (name) => { viewer.current?.view(name); setTurntable(false); };
  return (
    <div className="car3d">
      <div
        className="car3d-canvas"
        ref={mount}
        tabIndex={0}
        role="application"
        aria-label="3D car. Arrow keys rotate, plus and minus zoom, Home resets the view. Choose parts from the list below."
        onPointerDown={() => setTurntable(false)}
        onKeyDown={(event) => { if (event.key.startsWith("Arrow")) setTurntable(false); }}
      />
      <div className="car3d-views" role="group" aria-label="Camera angle">
        {Object.entries(CAMERA_VIEWS).map(([id, view]) => (
          <button key={id} type="button" onClick={() => goTo(id)}>{view.label}</button>
        ))}
        <button
          type="button"
          className={turntable ? "is-active" : ""}
          aria-pressed={turntable}
          onClick={() => { const next = !turntable; setTurntable(next); viewer.current?.setAutoRotate(next); }}
        >
          Turntable
        </button>
      </div>
      <p className="car3d-hint">DRAG OR ARROW KEYS TO ROTATE · SCROLL OR +/− TO ZOOM · CLICK A PART</p>
      {(airflow || setup) && (
        <div className="car3d-status">
          {airflow && <span className="is-flow">{drs ? "DRS OPEN · AIR PASSES STRAIGHT THROUGH" : "DRS CLOSED · AIR THROWN UPWARDS"}</span>}
          {airflow && setup && <span>{setup.speed} km/h · SLOW MOTION</span>}
          {setup && <span>WING {setup.wing}/5 · RIDE HEIGHT {setup.rideHeight} mm (SHOWN ×3)</span>}
          {airflow && setup && porpoisingRisk(setup.rideHeight) !== "low" && <span className="is-warn">PORPOISING · CAR BOUNCING</span>}
        </div>
      )}
      {pressure && (
        <div className="car3d-pressure" aria-label="Pressure colour scale">
          <span>LOW PRESSURE · PULLS</span>
          <i />
          <span>HIGH PRESSURE · PUSHES</span>
          <small>Illustrative, not a wind-tunnel result. Blue under the floor and wings is the suction that makes downforce.</small>
        </div>
      )}
      {hover && partNames[hover.part] && (
        <span className="car3d-tip" style={{ left: hover.x, top: hover.y }}>{partNames[hover.part]}</span>
      )}
    </div>
  );
}
