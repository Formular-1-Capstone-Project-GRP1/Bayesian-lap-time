import { describe, expect, it } from "vitest";
import { ENERGY_MODES, floorEfficiency, setupResult, tyreState, temperatureGrip, bestCompound } from "./carPhysics.js";

const base = { wing: 3, rideHeight: 30, speedKmh: 250, drs: false };

describe("Setup Lab physics", () => {
  it("lands in the range quoted for modern F1 cars", () => {
    const result = setupResult(base);
    expect(result.weightMultiple).toBeGreaterThan(1.3);
    expect(result.weightMultiple).toBeLessThan(2.5);
    expect(result.topSpeedKmh).toBeGreaterThan(310);
    expect(result.topSpeedKmh).toBeLessThan(370);
    expect(result.corneringG).toBeGreaterThan(3.5);
    expect(result.corneringG).toBeLessThan(6.5);
  });

  it("downforce and drag grow with the square of speed", () => {
    const slow = setupResult({ ...base, speedKmh: 100 });
    const fast = setupResult({ ...base, speedKmh: 200 });
    expect(fast.downforceKn / slow.downforceKn).toBeCloseTo(4, 5);
    expect(fast.dragKn / slow.dragKn).toBeCloseTo(4, 5);
  });

  it("more wing trades top speed for downforce", () => {
    const low = setupResult({ ...base, wing: 1 });
    const high = setupResult({ ...base, wing: 5 });
    expect(high.downforceKn).toBeGreaterThan(low.downforceKn);
    expect(high.topSpeedKmh).toBeLessThan(low.topSpeedKmh);
  });

  it("opening DRS cuts drag and downforce and adds top speed", () => {
    const closed = setupResult(base);
    const open = setupResult({ ...base, drs: true });
    expect(open.dragKn).toBeLessThan(closed.dragKn);
    expect(open.downforceKn).toBeLessThan(closed.downforceKn);
    expect(open.topSpeedKmh - closed.topSpeedKmh).toBeGreaterThan(5);
    expect(open.topSpeedKmh - closed.topSpeedKmh).toBeLessThan(25);
  });

  it("the floor works best just above its stall height", () => {
    expect(floorEfficiency(20)).toBeGreaterThan(floorEfficiency(35));
    expect(floorEfficiency(15)).toBeLessThan(floorEfficiency(20));
    expect(setupResult({ ...base, rideHeight: 18 }).porpoising).toBe("high");
    expect(setupResult({ ...base, rideHeight: 40 }).porpoising).toBe("low");
  });

  it("downforce breakdown adds up to 100%", () => {
    const total = setupResult(base).breakdown.reduce((sum, item) => sum + item.share, 0);
    expect(total).toBeCloseTo(1, 6);
  });

  it("energy modes respect the MGU-K's 120 kW limit", () => {
    Object.values(ENERGY_MODES).forEach((mode) => {
      expect(mode.flows.mgukToWheels).toBeLessThanOrEqual(120);
      expect(mode.flows.brakesHarvest).toBeLessThanOrEqual(120);
    });
  });
});

describe("tyre model", () => {
  const dry = { trackTemp: 35, wetness: 0 };
  it("orders fresh dry compounds soft < medium < hard on a dry track", () => {
    const at = (id) => tyreState(id, { ...dry, lap: 4 }).lapDeltaS;
    expect(at("SOFT")).toBeLessThan(at("MEDIUM"));
    expect(at("MEDIUM")).toBeLessThan(at("HARD"));
  });
  it("makes the soft lose more time over a long stint than the hard", () => {
    expect(tyreState("SOFT", { ...dry, lap: 35 }).lapDeltaS).toBeGreaterThan(tyreState("HARD", { ...dry, lap: 35 }).lapDeltaS);
  });
  it("loses grip outside the temperature window", () => {
    expect(temperatureGrip("MEDIUM", 105)).toBe(1);
    expect(temperatureGrip("MEDIUM", 70)).toBeLessThan(1);
    expect(temperatureGrip("MEDIUM", 140)).toBeLessThan(1);
  });
  it("starts cold on the out-lap", () => {
    expect(tyreState("HARD", { ...dry, lap: 0 }).status).toBe("cold");
  });
  it("picks slicks in the dry and wets in the rain", () => {
    expect(["SOFT", "MEDIUM", "HARD"]).toContain(bestCompound(dry));
    expect(bestCompound({ trackTemp: 20, wetness: 1 })).toBe("INTERMEDIATE");
    expect(bestCompound({ trackTemp: 18, wetness: 2 })).toBe("WET");
  });
});
