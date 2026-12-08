import { useState } from "react";
import { ModuleHeading } from "./moduleViews.jsx";

// Generic illustration of a 2022–2025 ground-effect Formula 1 car. It is not any
// team's car. Drawing scale: about 160 units per metre (5.6 m car ≈ 900 units).

const SYSTEMS = {
  aero: { label: "Aerodynamics", colour: "#4cc3ff" },
  chassis: { label: "Chassis & safety", colour: "#f2f2f2" },
  power: { label: "Power unit", colour: "#ff6a3d" },
  dynamics: { label: "Tyres, brakes & suspension", colour: "#ffd400" },
  cooling: { label: "Cooling", colour: "#43d39e" },
};

// Facts use regulation values for 2022–2025 cars; "≈" marks approximate figures.
const PARTS = [
  {
    id: "front-wing", name: "Front wing", system: "aero",
    top: [918, 62], side: [930, 222],
    summary: "The first part of the car to meet the air.",
    detail: "Generates downforce on the front axle and shapes the airflow around the front tyres and towards the floor. The flap angle can be changed during a pit stop to tune the car's balance.",
    facts: [["Elements", "up to 4"], ["Pit-stop adjustment", "flap angle"]],
  },
  {
    id: "nose", name: "Nose cone", system: "chassis",
    top: [890, 200], side: [870, 200],
    summary: "Front impact structure that also carries the front wing.",
    detail: "A carbon-fibre crash structure bolted to the front of the survival cell. It is designed to crush progressively and absorb energy in a frontal impact, and must pass an FIA crash test.",
    facts: [["Material", "carbon-fibre composite"], ["Homologation", "FIA frontal crash test"]],
  },
  {
    id: "survival-cell", name: "Survival cell (monocoque)", system: "chassis",
    top: [690, 200], side: [690, 188],
    summary: "The carbon-fibre tub the driver sits in.",
    detail: "The structural heart of the car. The front suspension mounts to it, the power unit bolts to its rear, and the fuel cell sits inside it behind the driver. Anti-intrusion panels line its sides.",
    facts: [["Material", "carbon-fibre composite"], ["Side protection", "Zylon anti-intrusion panels"]],
  },
  {
    id: "halo", name: "Halo", system: "chassis",
    top: [612, 236], side: [600, 118],
    summary: "Titanium hoop that protects the driver's head.",
    detail: "Mandatory since 2018. It deflects debris and can support very large loads, for example another car landing on it. A shaped fairing over the titanium tube keeps it aerodynamically neat.",
    facts: [["Introduced", "2018"], ["Material", "titanium"], ["Mass (kg)", "≈ 7–9"]],
  },
  {
    id: "cockpit", name: "Cockpit & steering wheel", system: "chassis",
    top: [556, 200], side: [556, 132],
    summary: "Where the driver lies almost reclined.",
    detail: "The seat is moulded to each driver and can be lifted out with them for medical extraction. The quick-release steering wheel carries controls for brake balance, differential, energy modes, radio, pit limiter and DRS.",
    facts: [["Seat", "moulded, removable with the driver"], ["Steering wheel", "quick-release"]],
  },
  {
    id: "airbox", name: "Airbox & roll hoop", system: "chassis",
    top: [500, 200], side: [490, 78],
    summary: "Engine air intake above the driver's head.",
    detail: "The intake feeds air to the engine's compressor and often to coolers. The structure around it is the roll hoop, which protects the driver if the car overturns, and carries the onboard camera.",
    facts: [["Functions", "engine intake, rollover protection"]],
  },
  {
    id: "mirrors", name: "Mirrors", system: "chassis",
    top: [596, 104], side: [596, 140],
    summary: "Mandatory rear-view mirrors.",
    detail: "Mounted on the sidepods or the halo. Their size and position are regulated so drivers can see cars behind them.",
    facts: [["Mounting", "sidepod or halo"]],
  },
  {
    id: "sidepods", name: "Sidepods & radiators", system: "cooling",
    top: [470, 104], side: [556, 220],
    summary: "Bodywork that houses the cooling system.",
    detail: "Inside are the radiators and coolers for the power unit's water, oil, charge air and electrical systems. The outer shape steers air towards the rear of the car and the top of the floor.",
    facts: [["Contains", "water, oil, charge-air and ERS coolers"]],
  },
  {
    id: "floor", name: "Floor & venturi tunnels", system: "aero",
    top: [430, 330], side: [430, 256],
    summary: "Where most of the downforce comes from.",
    detail: "Since 2022 the cars use ground effect: two venturi tunnels under the floor speed up the air and lower the pressure beneath the car, sucking it onto the track. It is very sensitive to ride height and can cause bouncing, known as porpoising.",
    facts: [["Concept", "ground effect (from 2022)"], ["Sensitive to", "ride height, porpoising"]],
  },
  {
    id: "plank", name: "Plank (skid block)", system: "chassis",
    top: null, side: [640, 256],
    summary: "Wear strip under the floor that limits ride height.",
    detail: "A strip running along the underside of the car. If it wears too much from scraping the track, the car is disqualified, which stops teams running dangerously low.",
    facts: [["New thickness (mm)", "10"], ["Minimum after the race (mm)", "9"]],
  },
  {
    id: "diffuser", name: "Diffuser", system: "aero",
    top: [150, 200], side: [134, 226],
    summary: "Expanding exit at the rear of the floor.",
    detail: "Slows the fast underbody air and returns it to normal pressure, which lets the venturi tunnels work harder and produce more downforce.",
    facts: [["Works with", "floor tunnels and beam wing"]],
  },
  {
    id: "rear-wing", name: "Rear wing", system: "aero",
    top: [80, 300], side: [96, 132],
    summary: "Generates rear downforce for traction and stability.",
    detail: "A mainplane and an upper flap held between two endplates. Teams bring different wing levels: low-drag wings for fast tracks, high-downforce wings for twisty ones.",
    facts: [["Elements", "mainplane + flap"]],
  },
  {
    id: "drs", name: "DRS flap", system: "aero",
    top: null, side: [100, 70],
    summary: "Opens on straights to cut drag and help overtaking.",
    detail: "Normally the upper flap sits at a steep angle, turning the air upwards for downforce at the cost of drag. Opening DRS pivots the flap flat, parallel to the mainplane, so the air passes through with less drag and the car gains top speed. In races it may be used in DRS zones when a driver is less than 1 second behind the car ahead at the detection point. Switch DRS and Airflow on above to compare.",
    facts: [["Maximum slot gap (mm)", "85"], ["Gap to car ahead (s)", "< 1.0 at detection"]],
  },
  {
    id: "beam-wing", name: "Beam wing", system: "aero",
    top: null, side: [118, 194],
    summary: "Small lower wing between the diffuser and rear wing.",
    detail: "Links the airflow from the diffuser to the rear wing, helping both work more effectively.",
    facts: [["Elements", "up to 2"]],
  },
  {
    id: "tyres", name: "Tyres & wheels", system: "dynamics",
    top: [800, 64], side: [770, 252],
    summary: "Slick tyres on 18-inch wheels since 2022.",
    detail: "Each weekend uses three dry compounds labelled Soft, Medium and Hard, plus Intermediate and Full Wet tyres for rain. Wheel covers reduce turbulence.",
    facts: [["Rim diameter (mm)", "≈ 457"], ["Tyre diameter (mm)", "720"], ["Front tyre width (mm)", "≈ 305"], ["Rear tyre width (mm)", "≈ 405"]],
  },
  {
    id: "brakes", name: "Brakes & brake ducts", system: "dynamics",
    top: [800, 112], side: [800, 204],
    summary: "Carbon brakes cooled by shaped ducts.",
    detail: "Carbon-carbon discs and pads work at very high temperatures. The ducts feed them cooling air and also act as small aerodynamic devices. At the rear, braking is shared with the MGU-K, which recovers energy (brake-by-wire).",
    facts: [["Disc material", "carbon-carbon"], ["Front disc diameter (mm)", "≤ 330"], ["Operating temperature (°C)", "up to ≈ 1000"]],
  },
  {
    id: "suspension", name: "Suspension", system: "dynamics",
    top: [752, 146], side: [752, 178],
    summary: "Double wishbones with inboard springs and dampers.",
    detail: "Carbon-fibre arms link the wheels to the car. Springs and dampers sit inside the bodywork and are worked by push-rods or pull-rods. The arms are shaped as aerofoils to manage airflow.",
    facts: [["Layout", "double wishbone, push-rod or pull-rod"]],
  },
  {
    id: "ice", name: "Internal combustion engine", system: "power", xray: true,
    top: null, side: [378, 196],
    summary: "1.6-litre turbocharged V6.",
    detail: "The engine is a stressed member: it bolts to the survival cell and carries the gearbox and rear suspension. It runs on fuel with a limited flow rate, so efficiency matters as much as power.",
    facts: [["Displacement (L)", "1.6"], ["Layout", "90° V6, single turbo"], ["Maximum engine speed (min⁻¹)", "15 000"], ["Maximum fuel flow (kg/h)", "100"]],
  },
  {
    id: "turbo", name: "Turbocharger", system: "power", xray: true,
    top: null, side: [300, 132],
    summary: "Exhaust-driven turbine and intake compressor.",
    detail: "Exhaust gas spins the turbine, which drives the compressor through a shaft and pushes more air into the engine. The MGU-H sits on the same shaft.",
    facts: [["Parts", "turbine, shaft, compressor"]],
  },
  {
    id: "mgu-h", name: "MGU-H", system: "power", xray: true,
    top: null, side: [372, 124],
    summary: "Motor generator unit (heat) on the turbo shaft.",
    detail: "Turns spare exhaust energy into electricity and can also spin the turbo up to remove turbo lag. It was removed from the rules for 2026.",
    facts: [["Shaft speed (min⁻¹)", "up to 125 000"], ["Removed", "2026 rules"]],
  },
  {
    id: "mgu-k", name: "MGU-K", system: "power", xray: true,
    top: null, side: [424, 230],
    summary: "Motor generator unit (kinetic) on the crankshaft.",
    detail: "Recovers energy under braking and gives it back as extra power on acceleration.",
    facts: [["Maximum power (kW)", "120"], ["Maximum recovery per lap (MJ)", "2"], ["Maximum deployment per lap (MJ)", "4"]],
  },
  {
    id: "energy-store", name: "Energy store (battery)", system: "power", xray: true,
    top: null, side: [490, 236],
    summary: "Lithium-ion battery under the fuel cell.",
    detail: "Stores the energy recovered by the MGU-K and MGU-H for later use. It sits low in the survival cell for safety and a low centre of gravity.",
    facts: [["Mass (kg)", "20–24"], ["Chemistry", "lithium-ion"]],
  },
  {
    id: "fuel-cell", name: "Fuel cell", system: "power", xray: true,
    top: null, side: [490, 168],
    summary: "Flexible fuel bladder behind the driver.",
    detail: "A puncture-resistant, Kevlar-reinforced rubber bladder inside the survival cell. Refuelling during races has been banned since 2010, so cars start with all the fuel they need.",
    facts: [["Maximum race fuel (kg)", "110"], ["Refuelling in races", "banned since 2010"]],
  },
  {
    id: "gearbox", name: "Gearbox", system: "power", xray: true,
    top: null, side: [246, 208],
    summary: "Seamless-shift sequential gearbox.",
    detail: "Its casing is part of the car's structure: it carries the rear suspension and the rear crash structure. Gear changes take only milliseconds.",
    facts: [["Forward gears", "8"], ["Type", "seamless-shift sequential"]],
  },
];

const CAR_FACTS = [
  ["Minimum mass with driver, no fuel (kg)", "798"],
  ["Maximum width (mm)", "2000"],
  ["Maximum wheelbase (mm)", "3600"],
  ["Combined power (kW)", "≈ 740"],
];

// Mirrors upper-half points [x, offset] about the car's centre line (y = 200).
function sym(points, cy = 200) {
  const upper = points.map(([x, dy]) => `${x},${cy - dy}`);
  const lower = [...points].reverse().map(([x, dy]) => `${x},${cy + dy}`);
  return `M${upper.join(" L")} L${lower.join(" L")} Z`;
}

function TopView({ active, xray, airflow }) {
  const is = (id) => (active === id ? " is-active" : "");
  const wheel = (cx, cy, w) => <rect x={cx - 57} y={cy - w / 2} width="115" height={w} rx="14" />;
  return (
    <g>
      {airflow && (
        <g className="airflow">
          {[-150, -100, -45, 45, 100, 150].map((dy) => (
            <path key={dy} d={`M990,${200 + dy} C700,${200 + dy * 0.9} 300,${200 + dy * 1.05} 10,${200 + dy * 0.8}`} />
          ))}
        </g>
      )}
      <g className={`part part-floor${is("floor")}`}>
        <path d={sym([[150, 72], [210, 128], [330, 150], [600, 150], [690, 128], [730, 42]])} />
        <path className="detail-line" d="M220,120 C350,140 520,140 680,122 M220,280 C350,260 520,260 680,278" />
      </g>
      <g className={`part part-diffuser${is("diffuser")}`}>
        <path d={sym([[112, 80], [200, 80], [210, 60], [210, 0]])} />
        <path className="detail-line" d="M115,150 H205 M115,175 H205 M115,225 H205 M115,250 H205" />
      </g>
      <g className={`part part-suspension${is("suspension")}`}>
        <path className="arm" d="M705,170 L800,108 M770,174 L800,108 M705,230 L800,292 M770,226 L800,292" />
        <path className="arm" d="M270,182 L224,118 M190,184 L224,118 M270,218 L224,282 M190,216 L224,282" />
      </g>
      <g className={`part part-tyres${is("tyres")}`}>
        {wheel(224, 72, 65)}{wheel(224, 328, 65)}{wheel(800, 67, 49)}{wheel(800, 333, 49)}
        <path className="tyre-band" d="M180,40 H268 M180,105 H268 M180,295 H268 M180,360 H268 M756,43 H844 M756,91 H844 M756,309 H844 M756,357 H844" />
      </g>
      <g className={`part part-brakes${is("brakes")}`}>
        <rect x="786" y="91" width="28" height="12" rx="3" /><rect x="786" y="297" width="28" height="12" rx="3" />
        <rect x="210" y="105" width="28" height="12" rx="3" /><rect x="210" y="283" width="28" height="12" rx="3" />
      </g>
      <g className={`part part-sidepods${is("sidepods")}`}>
        <path d={sym([[300, 40], [380, 96], [540, 112], [578, 108], [584, 40]])} />
        <path className="inlet" d="M570,95 L582,95 L582,58 L570,64 Z M570,305 L582,305 L582,342 L570,336 Z" />
      </g>
      <g className="part part-engine-cover">
        <path d={sym([[140, 12], [300, 30], [470, 40], [520, 40]])} />
      </g>
      <g className={`part part-survival-cell${is("survival-cell")}`}>
        <path d={sym([[470, 40], [700, 34], [722, 26]])} />
      </g>
      <g className={`part part-cockpit${is("cockpit")}`}>
        <ellipse className="opening" cx="572" cy="200" rx="50" ry="25" />
        <circle className="helmet" cx="556" cy="200" r="13" />
        <rect className="wheel" x="600" y="188" width="8" height="24" rx="2" />
      </g>
      <g className={`part part-airbox${is("airbox")}`}>
        <ellipse cx="500" cy="200" rx="24" ry="16" />
        <ellipse className="inlet" cx="510" cy="200" rx="8" ry="10" />
      </g>
      <g className={`part part-halo${is("halo")}`}>
        <path className="halo" d="M652,200 L626,200" />
        <ellipse className="halo" cx="572" cy="200" rx="56" ry="34" />
      </g>
      <g className={`part part-mirrors${is("mirrors")}`}>
        <path className="arm" d="M590,138 L592,112 M590,262 L592,288" />
        <rect x="584" y="98" width="18" height="14" rx="3" /><rect x="584" y="288" width="18" height="14" rx="3" />
      </g>
      <g className={`part part-nose${is("nose")}`}>
        <path d={sym([[720, 28], [860, 20], [944, 11], [954, 0]])} />
      </g>
      <g className={`part part-front-wing${is("front-wing")}`}>
        <path d="M942,52 Q905,200 942,348 L928,348 Q890,200 928,52 Z" />
        <path d="M922,58 Q880,200 922,342 L908,342 Q866,200 908,58 Z" />
        <path d="M902,66 Q858,200 902,334 L890,334 Q846,200 890,66 Z" />
        <rect x="878" y="44" width="68" height="8" rx="2" /><rect x="878" y="348" width="68" height="8" rx="2" />
      </g>
      <g className={`part part-rear-wing${is("rear-wing")}`}>
        <rect x="50" y="118" width="60" height="164" rx="4" />
        <path className="detail-line" d="M78,120 V280" />
        <rect x="46" y="112" width="68" height="8" rx="2" /><rect x="46" y="280" width="68" height="8" rx="2" />
      </g>
      {xray && <text className="view-note" x="500" y="392" textAnchor="middle">Power-unit parts are shown in the side view</text>}
    </g>
  );
}

// Rear-wing streamlines, flowing front (right) to back (left).
// Closed: the steep flap turns the air sharply upwards and leaves a turbulent wake.
// Open: the flap lies flat, the slot opens and the air passes almost straight through.
const REAR_WING_FLOW = {
  closed: {
    slot: "C180,100 150,96 132,92 C112,80 84,60 30,40",
    extra: [
      "M240,128 C180,130 150,128 132,122 C108,128 80,116 40,94",
      "M240,76 C180,74 150,70 136,66 C112,54 90,44 60,36",
    ],
    wake: [
      "M60,120 c-14,-4 -20,-18 -8,-24 c12,-6 20,8 8,14",
      "M34,92 c-12,-2 -16,-14 -6,-18 c10,-4 16,6 6,11",
    ],
  },
  open: {
    slot: "C180,100 150,98 132,98 C110,96 80,94 20,90",
    extra: [
      "M240,128 C180,130 150,126 132,120 C110,118 80,114 20,108",
      "M240,76 C180,76 150,76 132,78 C110,78 80,78 20,76",
    ],
    wake: [],
  },
};

function SideView({ active, xray, airflow, drs }) {
  const is = (id) => (active === id ? " is-active" : "");
  const wheel = (cx) => (
    <g>
      <circle className="tyre" cx={cx} cy="204" r="58" />
      <circle className="tyre-band-circle" cx={cx} cy="204" r="49" />
      <circle className="rim" cx={cx} cy="204" r="36" />
    </g>
  );
  return (
    <g>
      <line className="ground" x1="0" y1="262" x2="1000" y2="262" />
      {airflow && (
        <g className={`airflow${drs ? " drs-open" : ""}`}>
          {/* Over the roof, then through the rear wing. */}
          <path d={`M995,212 C880,190 760,150 640,140 C560,100 470,60 300,90 S255,100 240,100 ${REAR_WING_FLOW[drs ? "open" : "closed"].slot}`} />
          {REAR_WING_FLOW[drs ? "open" : "closed"].extra.map((d) => <path key={d} d={d} />)}
          {!drs && REAR_WING_FLOW.closed.wake.map((d) => <path key={d} className="wake" d={d} />)}
          <path d="M995,232 C900,214 760,186 600,172 C450,160 300,190 160,200 C100,190 60,170 10,160" />
          <path className="under" d="M995,255 C800,256 500,257 250,256 C180,250 120,235 10,215" />
          <text className={`airflow-note${drs ? " is-open" : ""}`} x="168" y="50">
            {drs ? "FLAP FLAT · AIR PASSES STRAIGHT THROUGH · LESS DRAG, HIGHER TOP SPEED" : "FLAP STEEP · AIR TURNED UPWARDS · MORE DOWNFORCE AND DRAG"}
          </text>
        </g>
      )}
      <g className={`part part-floor${is("floor")}`}>
        <path d="M250,240 H735 V250 H250 Z" />
      </g>
      <g className={`part part-plank${is("plank")}`}>
        <rect x="320" y="250" width="400" height="5" />
      </g>
      <g className={`part part-diffuser${is("diffuser")}`}>
        <path d="M252,250 L152,250 L112,220 L126,216 L168,240 L252,240 Z" />
      </g>
      <g className={`part part-body${xray ? " is-xray" : ""}`}>
        <path d="M150,226 L150,204 C190,196 240,192 290,184 C370,170 420,140 452,116 L470,90 L506,90 L516,112 C520,124 526,134 534,140 L640,148 C680,152 705,156 722,160 L722,244 L252,244 C220,242 180,236 150,226 Z" />
        <path className="livery" d="M200,196 C300,182 380,160 440,124 L448,132 C390,170 300,192 204,204 Z" />
      </g>
      <g className={`part part-sidepods${is("sidepods")}${xray ? " is-xray" : ""}`}>
        <path d="M300,238 L300,206 C360,186 460,170 548,166 C566,166 576,168 584,172 L584,236 Z" />
        <path className="livery" d="M330,206 C400,190 480,180 570,178 L572,186 C480,188 400,198 334,214 Z" />
        <path className="inlet" d="M570,174 L582,174 L582,206 L570,204 Z" />
        {xray && <path className="radiator" d="M480,184 L560,178 L560,230 L480,232 Z" />}
      </g>
      {xray && (
        <g className="xray">
          <g className={`part part-gearbox${is("gearbox")}`}><path d="M196,190 L310,186 L310,234 L210,236 Z" /></g>
          <g className={`part part-ice${is("ice")}`}>
            <rect x="314" y="150" width="128" height="82" rx="6" />
            <path className="detail-line" d="M330,160 V222 M352,160 V222 M374,160 V222 M396,160 V222 M418,160 V222" />
          </g>
          <g className={`part part-turbo${is("turbo")}`}>
            <circle cx="300" cy="148" r="13" /><circle cx="446" cy="140" r="10" />
            <path className="shaft" d="M300,142 H446" />
          </g>
          <g className={`part part-mgu-h${is("mgu-h")}`}><rect x="358" y="134" width="30" height="14" rx="3" /></g>
          <g className={`part part-mgu-k${is("mgu-k")}`}><rect x="410" y="220" width="30" height="16" rx="4" /></g>
          <g className={`part part-fuel-cell${is("fuel-cell")}`}><rect x="456" y="140" width="64" height="80" rx="8" /></g>
          <g className={`part part-energy-store${is("energy-store")}`}><rect x="456" y="224" width="64" height="16" rx="3" /></g>
        </g>
      )}
      <g className={`part part-survival-cell${is("survival-cell")}${xray ? " is-xray" : ""}`}>
        <path d="M534,140 L640,148 C680,152 705,156 722,160 L722,236 C640,238 570,238 528,236 C524,200 526,164 534,140 Z" />
      </g>
      <g className={`part part-nose${is("nose")}`}>
        <path d="M720,160 Q840,190 954,224 L952,236 Q840,216 720,214 Z" />
      </g>
      <g className={`part part-airbox${is("airbox")}`}>
        <path d="M440,112 L470,88 L506,88 L516,112 L500,120 L452,120 Z" />
        <path className="inlet" d="M503,92 L512,112 L503,112 Z" />
      </g>
      <g className={`part part-cockpit${is("cockpit")}`}>
        <circle className="helmet" cx="556" cy="132" r="15" />
        <path className="visor" d="M560,127 H571 V134 H560 Z" />
        <rect className="wheel" x="600" y="136" width="5" height="14" rx="2" />
      </g>
      <g className={`part part-halo${is("halo")}`}>
        <path className="halo" d="M644,152 Q610,112 548,116 L530,140" />
      </g>
      <g className={`part part-mirrors${is("mirrors")}`}>
        <path className="arm" d="M592,158 L596,146" />
        <rect x="588" y="136" width="18" height="10" rx="3" />
      </g>
      <g className={`part part-suspension${is("suspension")}`}>
        <path className="arm" d="M800,204 L720,190 M800,188 L720,168 M800,198 L735,150 M224,204 L300,214 M224,188 L300,188" />
      </g>
      <g className={`part part-tyres${is("tyres")}`}>{wheel(224)}{wheel(800)}</g>
      <g className={`part part-brakes${is("brakes")}`}>
        <circle cx="800" cy="204" r="25" className="disc" /><circle cx="224" cy="204" r="23" className="disc" />
        <path className="detail-line" d="M780,204 H820 M800,184 V224 M205,204 H243 M224,185 V223" />
      </g>
      <g className={`part part-front-wing${is("front-wing")}`}>
        <path className="endplate" d="M882,254 L882,232 Q884,222 896,220 L958,226 L960,254 Z" />
        <path d="M884,248 L960,244 L960,250 L884,254 Z" />
        <path d="M890,240 L950,232 L950,237 L890,245 Z" />
        <path d="M898,232 L940,222 L940,227 L898,236 Z" />
      </g>
      <g className={`part part-beam-wing${is("beam-wing")}`}>
        <path d="M84,190 L136,184 L136,190 L84,196 Z" /><path d="M90,202 L134,197 L134,202 L90,207 Z" />
      </g>
      <g className={`part part-rear-wing${is("rear-wing")}`}>
        <path className="endplate" d="M58,204 L58,78 Q58,64 72,64 L134,64 L134,118 L122,204 Z" />
        <path d="M62,124 L130,112 L130,120 L62,132 Z" />
        <path className="pillar" d="M120,120 L150,200" />
      </g>
      <g className={`part part-drs${is("drs")}`}>
        {/* Drawn open (parallel to the mainplane); closed tilts its rear edge up about the leading edge. */}
        <g className="drs-flap" style={{ transform: drs ? "rotate(0deg)" : "rotate(30deg)" }}>
          <path d="M70,103 L128,93 L128,99 L70,109 Z" />
        </g>
        {drs && <text className="drs-label" x="96" y="56" textAnchor="middle">DRS OPEN</text>}
      </g>
    </g>
  );
}

function Toggle({ label, checked, onChange, disabled }) {
  return (
    <label className={`sim-toggle${checked ? " is-on" : ""}${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="sim-toggle-track" aria-hidden="true"><span /></span>
      {label}
    </label>
  );
}

export default function Simulator() {
  const [view, setView] = useState("side");
  const [activeId, setActiveId] = useState("floor");
  const [xray, setXray] = useState(false);
  const [airflow, setAirflow] = useState(false);
  const [drs, setDrs] = useState(false);
  const active = PARTS.find((part) => part.id === activeId) || PARTS[0];

  // Choosing a part that only appears in one view (or under the X-ray) switches to it.
  const select = (part) => {
    setActiveId(part.id);
    if (!part[view]) setView(part.top ? "top" : "side");
    if (part.xray) { setXray(true); setView("side"); }
    if (part.id === "drs") setView("side");
  };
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
            {[["side", "Side view"], ["top", "Top view"]].map(([id, label]) => (
              <button key={id} type="button" className={view === id ? "is-active" : ""} aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </div>
          <Toggle label="X-ray power unit" checked={xray} onChange={(value) => { setXray(value); if (value) setView("side"); }} />
          <Toggle label="Airflow" checked={airflow} onChange={setAirflow} />
          <Toggle label="DRS open" checked={drs} onChange={(value) => { setDrs(value); setView("side"); }} />
          <span className="assumption-badge sim-badge">GENERIC 2022–2025 CAR · NOT A TEAM DESIGN</span>
        </div>

        <div className="sim-stage">
          <svg
            className={`sim-car sim-${view}`}
            style={{ "--active": systemColour }}
            viewBox={view === "top" ? "0 0 1000 400" : "0 30 1000 250"}
            role="group"
            aria-label={`${view === "top" ? "Top" : "Side"} view of a Formula 1 car with numbered parts`}
          >
            {view === "top"
              ? <TopView active={active.id} xray={xray} airflow={airflow} />
              : <SideView active={active.id} xray={xray} airflow={airflow} drs={drs} />}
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
    </>
  );
}
