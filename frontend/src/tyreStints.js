// Real tyre degradation from race laps: how much slower each lap of a stint is
// than the start of that stint, by tyre age, for each compound.

export const FUEL_EFFECT_S_PER_LAP = 0.05; // a lighter car is ≈ 0.05 s faster each lap
const COMPOUNDS = new Set(["SOFT", "MEDIUM", "HARD", "INTERMEDIATE", "WET"]);
const MIN_STINT_LAPS = 6;
const MIN_STINTS = 3;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// A lap counts if it is a timed green-flag lap that is not an in- or out-lap.
function cleanLap(row) {
  return Number.isFinite(row.LapTime_s)
    && Number.isFinite(row.TyreLife)
    && row.LapNumber > 1
    && String(row.TrackStatus) === "1"
    && row.PitInTime_s == null
    && row.PitOutTime_s == null
    && !row.Deleted
    && COMPOUNDS.has(row.Compound);
}

export function realStintCurves(rows, { maxLife = 40 } = {}) {
  const stints = new Map();
  for (const row of rows) {
    if (!cleanLap(row)) continue;
    const key = `${row.Driver}|${row.Stint}`;
    if (!stints.has(key)) stints.set(key, { compound: row.Compound, laps: [] });
    // Add back the time the burning fuel gains, so only the tyre effect is left.
    stints.get(key).laps.push({ life: Math.round(row.TyreLife), time: row.LapTime_s + FUEL_EFFECT_S_PER_LAP * row.LapNumber });
  }

  const byCompound = {};
  let used = 0;
  for (const { compound, laps } of stints.values()) {
    // Drop laps lost in traffic or to mistakes (more than 3 % off the stint's best).
    const best = Math.min(...laps.map((lap) => lap.time));
    const kept = laps.filter((lap) => lap.time <= best * 1.03).sort((a, b) => a.life - b.life);
    if (kept.length < MIN_STINT_LAPS) continue;
    const opening = kept.slice(0, 3).map((lap) => lap.time);
    const start = opening.reduce((sum, value) => sum + value, 0) / opening.length;
    const firstLife = kept[0].life;
    used += 1;
    byCompound[compound] ??= { stints: 0, deltas: new Map() };
    byCompound[compound].stints += 1;
    for (const lap of kept) {
      // Age within the stint, so used and new sets line up from the start of their stint.
      const age = lap.life - firstLife;
      if (age > maxLife) continue;
      if (!byCompound[compound].deltas.has(age)) byCompound[compound].deltas.set(age, []);
      byCompound[compound].deltas.get(age).push(lap.time - start);
    }
  }

  const curves = {};
  for (const [compound, { stints: count, deltas }] of Object.entries(byCompound)) {
    if (count < MIN_STINTS) continue;
    curves[compound] = {
      stints: count,
      points: Array.from({ length: maxLife + 1 }, (_, age) => {
        const values = deltas.get(age) || [];
        return values.length >= MIN_STINTS ? median(values) : null;
      }),
    };
  }
  return { curves, stints: used };
}
