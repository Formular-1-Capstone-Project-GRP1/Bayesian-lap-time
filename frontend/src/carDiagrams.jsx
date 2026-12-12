// Flat side and top drawings of the car, with numbered hotspots drawn by the caller.
// Mirrors upper-half points [x, offset] about the car's centre line (y = 200).
function sym(points, cy = 200) {
  const upper = points.map(([x, dy]) => `${x},${cy - dy}`);
  const lower = [...points].reverse().map(([x, dy]) => `${x},${cy + dy}`);
  return `M${upper.join(" L")} L${lower.join(" L")} Z`;
}

// Blueprint dimension line with end ticks and a centred label.
function Dimension({ x1, y1, x2, y2, label, vertical = false }) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const tick = 7;
  return (
    <g className="dimension">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {vertical ? (
        <>
          <line x1={x1 - tick} y1={y1} x2={x1 + tick} y2={y1} />
          <line x1={x2 - tick} y1={y2} x2={x2 + tick} y2={y2} />
          <text x={mx} y={my} transform={`rotate(-90 ${mx} ${my})`} textAnchor="middle" dy="-6">{label}</text>
        </>
      ) : (
        <>
          <line x1={x1} y1={y1 - tick} x2={x1} y2={y1 + tick} />
          <line x1={x2} y1={y2 - tick} x2={x2} y2={y2 + tick} />
          <text x={mx} y={my - 6} textAnchor="middle">{label}</text>
        </>
      )}
    </g>
  );
}

// Paint shared by both views: glossy bodywork, carbon weave, rubber, metal.
export function CarPaint() {
  return (
    <defs>
      <linearGradient id="sim-body" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#4a4f58" /><stop offset=".16" stopColor="#30343a" />
        <stop offset=".62" stopColor="#1e2125" /><stop offset="1" stopColor="#0f1012" />
      </linearGradient>
      <linearGradient id="sim-body-top" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#15171a" /><stop offset=".38" stopColor="#30343a" />
        <stop offset=".5" stopColor="#454a52" /><stop offset=".62" stopColor="#30343a" /><stop offset="1" stopColor="#15171a" />
      </linearGradient>
      <linearGradient id="sim-red" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ff4a3d" /><stop offset=".35" stopColor="#d80b00" /><stop offset="1" stopColor="#6a0300" />
      </linearGradient>
      <linearGradient id="sim-red-top" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7a0400" /><stop offset=".5" stopColor="#ff3b2f" /><stop offset="1" stopColor="#7a0400" />
      </linearGradient>
      <pattern id="sim-carbon" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="#141619" />
        <rect width="3" height="3" fill="#202328" /><rect x="3" y="3" width="3" height="3" fill="#202328" />
      </pattern>
      <radialGradient id="sim-tyre" cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#0b0c0e" /><stop offset=".8" stopColor="#16171a" />
        <stop offset=".9" stopColor="#2b2d32" /><stop offset=".97" stopColor="#1a1b1e" /><stop offset="1" stopColor="#0a0b0c" />
      </radialGradient>
      <linearGradient id="sim-tyre-top" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#09090b" /><stop offset=".5" stopColor="#2c2e33" /><stop offset="1" stopColor="#09090b" />
      </linearGradient>
      <radialGradient id="sim-rim" cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#24272c" /><stop offset=".84" stopColor="#5b6069" /><stop offset="1" stopColor="#b5bac2" />
      </radialGradient>
      <radialGradient id="sim-cover" cx=".5" cy=".5" r=".5" fx=".36" fy=".3">
        <stop offset="0" stopColor="#5b616b" /><stop offset=".55" stopColor="#2b2e34" /><stop offset="1" stopColor="#141518" />
      </radialGradient>
      <radialGradient id="sim-brake" cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#141517" /><stop offset=".55" stopColor="#2a201c" />
        <stop offset=".86" stopColor="#8a3a1c" /><stop offset="1" stopColor="#ff7a45" />
      </radialGradient>
      <radialGradient id="sim-helmet" cx=".5" cy=".5" r=".5" fx=".35" fy=".3">
        <stop offset="0" stopColor="#ffffff" /><stop offset=".7" stopColor="#d9dce0" /><stop offset="1" stopColor="#868b93" />
      </radialGradient>
      <radialGradient id="sim-shadow" cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#000" stopOpacity=".8" /><stop offset=".7" stopColor="#000" stopOpacity=".35" /><stop offset="1" stopColor="#000" stopOpacity="0" />
      </radialGradient>
      <filter id="sim-soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="10" /></filter>
    </defs>
  );
}

export function TopView({ active, xray, airflow, dims }) {
  const is = (id) => (active === id ? " is-active" : "");
  const wheel = (cx, cy, w) => <rect x={cx - 57} y={cy - w / 2} width="115" height={w} rx="14" />;
  return (
    <g>
      <rect className="car-shadow-top" x="60" y="44" width="900" height="320" rx="70" />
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
        <path className="livery" d={sym([[150, 3], [300, 6], [470, 8], [530, 6]])} />
        <path className="detail-line sheen" d="M150,196 L520,190 M150,204 L520,210" />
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
      {xray && !dims && <text className="view-note" x="500" y="392" textAnchor="middle">Power-unit parts are shown in the side view</text>}
      {dims && (
        <g>
          <Dimension x1={22} y1={39.5} x2={22} y2={360.5} label="2 000 mm · MAX WIDTH" vertical />
          <Dimension x1={224} y1={384} x2={800} y2={384} label="3 600 mm · MAX WHEELBASE" />
        </g>
      )}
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

export function SideView({ active, xray, airflow, drs, dims }) {
  const is = (id) => (active === id ? " is-active" : "");
  const wheel = (cx, id) => (
    <g>
      <defs><path id={`sidewall-${id}`} d={`M${cx - 52},204 a52,52 0 1,1 104,0 a52,52 0 1,1 -104,0`} /></defs>
      <circle className="tyre" cx={cx} cy="204" r="58" />
      <circle className="tyre-band-circle" cx={cx} cy="204" r="46" />
      <text className="sidewall-text"><textPath href={`#sidewall-${id}`}>MEDIUM · 18 · MEDIUM · 18 · MEDIUM · 18 · MEDIUM · 18 ·</textPath></text>
      <circle className="rim" cx={cx} cy="204" r="39" />
      <circle className="wheel-cover" cx={cx} cy="204" r="34" />
      <circle className="wheel-nut" cx={cx} cy="204" r="6" />
      <path className="detail-line tyre-gloss" d={`M${cx - 48},172 A57,57 0 0 1 ${cx + 22},150`} />
    </g>
  );
  return (
    <g>
      <rect className="asphalt" x="0" y="262" width="1000" height="18" />
      <line className="ground" x1="0" y1="262" x2="1000" y2="262" />
      <ellipse className="car-shadow" cx="540" cy="263" rx="480" ry="9" />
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
        <path className="detail-line sheen" d="M156,207 C200,199 250,194 292,186 C372,172 422,142 454,118" />
        <path className="detail-line sheen" d="M520,124 C524,132 530,138 540,142 L640,150 C680,154 704,158 720,162" />
      </g>
      <g className={`part part-sidepods${is("sidepods")}${xray ? " is-xray" : ""}`}>
        <path d="M300,238 L300,206 C360,186 460,170 548,166 C566,166 576,168 584,172 L584,236 Z" />
        <path className="livery" d="M330,206 C400,190 480,180 570,178 L572,186 C480,188 400,198 334,214 Z" />
        <path className="inlet" d="M570,174 L582,174 L582,206 L570,204 Z" />
        <path className="undercut" d="M300,238 L584,236 L584,224 C520,226 400,230 300,232 Z" />
        <path className="detail-line sheen" d="M304,206 C364,187 462,172 548,168" />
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
        <rect className="tcam" x="472" y="81" width="18" height="6" rx="2" />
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
      <g className={`part part-tyres${is("tyres")}`}>{wheel(224, "rear")}{wheel(800, "front")}</g>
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
      <rect className="rain-light" x="141" y="208" width="9" height="6" rx="1.5" />
      <g className={`part part-beam-wing${is("beam-wing")}`}>
        <path d="M84,190 L136,184 L136,190 L84,196 Z" /><path d="M90,202 L134,197 L134,202 L90,207 Z" />
      </g>
      <g className={`part part-rear-wing${is("rear-wing")}`}>
        <path className="endplate" d="M58,204 L58,78 Q58,64 72,64 L134,64 L134,118 L122,204 Z" />
        <path className="livery" d="M58,80 Q58,64 72,64 L134,64 L134,72 L70,72 Q64,72 64,80 Z" />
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
      {dims && (
        <g>
          <line className="dimension-ext" x1="224" y1="262" x2="224" y2="290" />
          <line className="dimension-ext" x1="800" y1="262" x2="800" y2="290" />
          <Dimension x1={224} y1={286} x2={800} y2={286} label="3 600 mm · MAX WHEELBASE" />
          <line className="dimension-ext" x1="58" y1="262" x2="58" y2="310" />
          <line className="dimension-ext" x1="960" y1="262" x2="960" y2="310" />
          <Dimension x1={58} y1={306} x2={960} y2={306} label="≈ 5 600 mm · OVERALL LENGTH" />
          <Dimension x1={985} y1={262} x2={985} y2={110} label="950 mm · MAX HEIGHT" vertical />
        </g>
      )}
    </g>
  );
}
