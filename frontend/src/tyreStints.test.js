import { describe, expect, it } from "vitest";
import { FUEL_EFFECT_S_PER_LAP, realStintCurves } from "./tyreStints.js";

// Three drivers, one 10-lap medium stint each, losing 0.1 s per lap of tyre age.
function stint(driver, extra = {}) {
  return Array.from({ length: 10 }, (_, i) => ({
    Driver: driver, Stint: 1, Compound: "MEDIUM", TyreLife: i + 1, LapNumber: i + 5, TrackStatus: "1",
    PitInTime_s: null, PitOutTime_s: null, Deleted: false,
    // Fuel makes each lap 0.05 s faster, the tyre makes it 0.1 s slower.
    LapTime_s: 90 + 0.1 * i - FUEL_EFFECT_S_PER_LAP * (i + 5),
    ...extra,
  }));
}

describe("real stint curves", () => {
  it("recovers tyre degradation after removing the fuel effect", () => {
    const { curves, stints } = realStintCurves([...stint("AAA"), ...stint("BBB"), ...stint("CCC")]);
    expect(stints).toBe(3);
    const points = curves.MEDIUM.points;
    expect(points[9] - points[0]).toBeCloseTo(0.9, 5);
  });
  it("ignores safety-car laps and needs at least three stints", () => {
    const rows = [...stint("AAA"), ...stint("BBB"), ...stint("CCC", { TrackStatus: "4" })];
    expect(realStintCurves(rows).curves.MEDIUM).toBeUndefined();
  });
});
