// Simplified aerodynamics for the Setup Lab. The formulas are the real ones
// (downforce and drag grow with the square of speed); the coefficients are
// illustrative values chosen to land in the range quoted for 2022–2025 cars,
// not any team's data.
//
//   downforce F = ½ · ρ · v² · ClA        drag D = ½ · ρ · v² · CdA
//   top speed: engine power = drag power + rolling resistance power
//   cornering grip (g) = μ · (weight + downforce) / weight

export const AIR_DENSITY = 1.2;      // kg/m³ at sea level, ~20 °C
export const CAR_MASS = 850;         // kg: 798 kg minimum with driver, plus some fuel
export const GRAVITY = 9.81;         // m/s²
export const POWER_KW = 740;         // combined engine + MGU-K
export const DRIVETRAIN_EFFICIENCY = 0.92;
export const ROLLING_COEFFICIENT = 0.015;
export const TYRE_GRIP = 1.8;        // friction coefficient of a warm slick tyre

export const WING_LEVELS = [
  { level: 1, label: "Low", example: "Monza, Las Vegas" },
  { level: 2, label: "Medium-low", example: "Spa, Baku" },
  { level: 3, label: "Medium", example: "Bahrain, Silverstone" },
  { level: 4, label: "Medium-high", example: "Barcelona, Suzuka" },
  { level: 5, label: "High", example: "Monaco, Singapore" },
];

const kmhToMs = (kmh) => kmh / 3.6;
const msToKmh = (ms) => ms * 3.6;

// How well the venturi floor works at a given ride height (mm, at speed).
// Lower is better until the airflow under the car chokes (stalls) and the
// downforce suddenly drops, which is what makes the car bounce (porpoising).
export function floorEfficiency(rideHeightMm) {
  const stallHeight = 20;
  if (rideHeightMm >= stallHeight) return 1 + 0.025 * (35 - rideHeightMm);
  return 1 + 0.025 * (35 - stallHeight) - 0.06 * (stallHeight - rideHeightMm);
}

export function porpoisingRisk(rideHeightMm) {
  if (rideHeightMm < 22) return "high";
  if (rideHeightMm < 28) return "medium";
  return "low";
}

// Lift (ClA) and drag (CdA) areas in m² for one setup.
export function aeroCoefficients({ wing, rideHeight, drs }) {
  const floor = 2.4 * floorEfficiency(rideHeight);
  const frontWing = 0.7 + 0.15 * (wing - 1);
  const rearWingClosed = 0.6 + 0.25 * (wing - 1);
  // An open DRS flap sheds most of the rear wing's downforce and some drag.
  const rearWing = drs ? rearWingClosed * 0.35 : rearWingClosed;
  const body = 0.3;
  const cda = 1.05 + 0.1 * (wing - 1) + 0.05 * floorEfficiency(rideHeight) - (drs ? 0.15 : 0);
  return {
    parts: { floor, frontWing, rearWing, body },
    cla: floor + frontWing + rearWing + body,
    cda,
  };
}

export function topSpeedKmh(cda) {
  // Solve P = ½ρ·CdA·v³ + Crr·m·g·v for v by bisection.
  const power = POWER_KW * 1000 * DRIVETRAIN_EFFICIENCY;
  const rolling = ROLLING_COEFFICIENT * CAR_MASS * GRAVITY;
  let low = 0;
  let high = 200;
  for (let step = 0; step < 60; step += 1) {
    const v = (low + high) / 2;
    const needed = 0.5 * AIR_DENSITY * cda * v ** 3 + rolling * v;
    if (needed > power) high = v; else low = v;
  }
  return msToKmh((low + high) / 2);
}

export function setupResult({ wing, rideHeight, speedKmh, drs }) {
  const { parts, cla, cda } = aeroCoefficients({ wing, rideHeight, drs });
  const v = kmhToMs(speedKmh);
  const q = 0.5 * AIR_DENSITY * v * v;           // dynamic pressure, Pa
  const weight = CAR_MASS * GRAVITY;              // N
  const downforce = q * cla;                      // N
  const drag = q * cda;                           // N
  const frontShare = (parts.frontWing + 0.45 * parts.floor + 0.5 * parts.body) / cla;
  return {
    downforceKn: downforce / 1000,
    downforceKg: downforce / GRAVITY,
    weightMultiple: downforce / weight,
    dragKn: drag / 1000,
    dragPowerKw: (drag * v) / 1000,
    topSpeedKmh: topSpeedKmh(cda),
    corneringG: (TYRE_GRIP * (weight + downforce)) / weight,
    // Speed at which downforce equals the car's weight: in theory it could drive upside down.
    upsideDownKmh: msToKmh(Math.sqrt((2 * weight) / (AIR_DENSITY * cla))),
    efficiency: cla / cda,
    frontBalance: frontShare,
    porpoising: porpoisingRisk(rideHeight),
    floorStalled: rideHeight < 20,
    breakdown: Object.entries(parts).map(([part, value]) => ({ part, share: value / cla, kn: (q * value) / 1000 })),
    cla,
    cda,
  };
}

// Power-unit energy flow per mode, in kW. Positive = delivering power.
export const ENERGY_MODES = {
  attack: {
    label: "Accelerating",
    summary: "Full power out of a corner. The engine and the MGU-K both drive the wheels; the battery supplies the MGU-K.",
    flows: { iceToWheels: 560, batteryToMguk: 120, mgukToWheels: 120, mguhToBattery: 40, brakesHarvest: 0 },
    wheelsKw: 680,
  },
  braking: {
    label: "Braking",
    summary: "Into a corner. The MGU-K works as a generator on the rear axle, turning braking energy into electricity for the battery.",
    flows: { iceToWheels: 0, batteryToMguk: 0, mgukToWheels: 0, mguhToBattery: 0, brakesHarvest: 120 },
    wheelsKw: -120,
  },
  straight: {
    label: "Long straight",
    summary: "Flat out on a straight. The MGU-H turns spare exhaust energy into electricity, which can go straight to the MGU-K instead of the battery.",
    flows: { iceToWheels: 560, batteryToMguk: 0, mgukToWheels: 120, mguhToBattery: 120, brakesHarvest: 0 },
    wheelsKw: 680,
  },
};

// ---------------------------------------------------------------------------
// Tyres. Simplified, illustrative model for the Tyre Lab: the behaviour (an
// operating temperature window, softer = faster but shorter-lived, wet tyres
// only pay off on a wet track) matches how F1 tyres work; the numbers are
// round illustrative values, not supplier data.

export const TRACK_CONDITIONS = [
  { id: 0, label: "Dry" },
  { id: 1, label: "Damp" },
  { id: 2, label: "Wet" },
];

export const COMPOUNDS = {
  SOFT: {
    label: "Soft", short: "S", colour: "#ea4f4d",
    window: [85, 110], heat: 5, peak: 1, degPerLap: 0.085, lifeLaps: 18,
    condition: [1, 0.86, 0.66],
    summary: "Most grip and the quickest warm-up, but it wears fastest.",
  },
  MEDIUM: {
    label: "Medium", short: "M", colour: "#e8c34f",
    window: [90, 115], heat: 0, peak: 0.987, degPerLap: 0.05, lifeLaps: 30,
    condition: [1, 0.86, 0.66],
    summary: "The all-rounder: a little slower than the soft, lasts much longer.",
  },
  HARD: {
    label: "Hard", short: "H", colour: "#dedede",
    window: [95, 120], heat: -5, peak: 0.975, degPerLap: 0.03, lifeLaps: 44,
    condition: [1, 0.86, 0.66],
    summary: "Slowest on a fresh set and hardest to warm up, but it can run very long stints.",
  },
  INTERMEDIATE: {
    label: "Intermediate", short: "I", colour: "#43b980",
    window: [55, 85], heat: 0, peak: 0.95, degPerLap: 0.07, lifeLaps: 26,
    condition: [0.94, 0.97, 0.86],
    summary: "Grooved tyre for a damp track or light rain. On a dry track it overheats and wears quickly.",
  },
  WET: {
    label: "Full wet", short: "W", colour: "#4997ed",
    window: [40, 70], heat: -5, peak: 0.93, degPerLap: 0.06, lifeLaps: 30,
    condition: [0.86, 0.9, 0.95],
    summary: "Deep grooves clear about 85 litres of water a second at full speed. Slow on anything but a wet track.",
  },
};

// Seconds of lap time per 1 % of grip, on a ~90 s lap (illustrative).
const SECONDS_PER_GRIP_PERCENT = 0.4;

// Tyre surface temperature (°C): track temperature, plus the heat the car puts
// in, minus cooling from water, minus the first laps of warm-up.
export function tyreTemperature(compoundId, { trackTemp, wetness, lap }) {
  const compound = COMPOUNDS[compoundId];
  const warmUp = lap < 1 ? 28 : lap < 2 ? 12 : lap < 3 ? 4 : 0;
  return trackTemp + 62 + compound.heat - 20 * wetness - warmUp;
}

// Share of peak grip (0–1) at a tyre temperature: flat inside the window,
// dropping when the tyre is too cold (no stickiness) or too hot (the rubber
// overheats and slides).
export function temperatureGrip(compoundId, temperature) {
  const [low, high] = COMPOUNDS[compoundId].window;
  if (temperature < low) return Math.max(0.6, 1 - 0.00025 * (low - temperature) ** 2);
  if (temperature > high) return Math.max(0.6, 1 - 0.0008 * (temperature - high) ** 2);
  return 1;
}

// Running hot or on the wrong surface speeds up wear.
function wearFactor(compoundId, temperature, wetness) {
  const compound = COMPOUNDS[compoundId];
  const over = Math.max(0, temperature - compound.window[1]);
  const isSlick = compound.condition[0] === 1;
  const surface = isSlick ? 1 : [2.4, 1.2, 1][wetness];
  return (1 + 0.04 * over) * surface;
}

export function tyreState(compoundId, { trackTemp, wetness, lap }) {
  const compound = COMPOUNDS[compoundId];
  const temperature = tyreTemperature(compoundId, { trackTemp, wetness, lap });
  // Wear depends on the running temperature once warmed up, not the cold first lap.
  const runningTemp = tyreTemperature(compoundId, { trackTemp, wetness, lap: 5 });
  const factor = wearFactor(compoundId, runningTemp, wetness);
  const life = compound.lifeLaps / factor;
  const wearPct = Math.min(100, (lap / life) * 75);
  const pastCliff = Math.max(0, lap - life);
  const degradationS = compound.degPerLap * factor * lap + 0.12 * pastCliff ** 1.3;
  const tempGrip = temperatureGrip(compoundId, temperature);
  const grip = compound.peak * compound.condition[wetness] * tempGrip;
  const paceS = (1 - grip) * 100 * SECONDS_PER_GRIP_PERCENT;
  const window = compound.window;
  return {
    temperature,
    tempGrip,
    grip,
    wearPct,
    lifeLaps: life,
    pastCliff: pastCliff > 0,
    degradationS,
    lapDeltaS: paceS + degradationS,
    // A few degrees outside the window costs almost nothing, so only flag clear misses.
    status: temperature < window[0] - 3 ? "cold" : temperature > window[1] + 3 ? "hot" : "ok",
  };
}

// Lap-time loss (s) against a perfect tyre, for every lap of a stint.
export function stintCurve(compoundId, { trackTemp, wetness }, laps = 50) {
  return Array.from({ length: laps + 1 }, (_, lap) => tyreState(compoundId, { trackTemp, wetness, lap }).lapDeltaS);
}

// Best compound for the conditions: lowest average loss over a stint of the given length.
export function bestCompound({ trackTemp, wetness }, stintLaps = 20) {
  let best = null;
  for (const id of Object.keys(COMPOUNDS)) {
    const curve = stintCurve(id, { trackTemp, wetness }, stintLaps);
    const average = curve.slice(1).reduce((sum, value) => sum + value, 0) / stintLaps;
    if (!best || average < best.average) best = { id, average };
  }
  return best.id;
}
