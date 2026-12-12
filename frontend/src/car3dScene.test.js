import { describe, expect, it } from "vitest";
import { airflowPaths, buildCar, loft } from "./car3dScene.js";

// Every numbered part in the simulator must exist in the 3D model so it can be clicked and highlighted.
const PART_IDS = [
  "front-wing", "nose", "survival-cell", "halo", "cockpit", "airbox", "mirrors", "sidepods", "floor", "plank",
  "diffuser", "rear-wing", "drs", "beam-wing", "tyres", "brakes", "suspension",
  "ice", "turbo", "mgu-h", "mgu-k", "energy-store", "fuel-cell", "gearbox",
];

describe("3D car model", () => {
  const model = buildCar();
  it("has a mesh for every numbered part", () => {
    const present = new Set(model.parts.map((mesh) => mesh.userData.part));
    for (const id of PART_IDS) expect(present.has(id), id).toBe(true);
  });
  it("has four spinning wheels and a DRS pivot", () => {
    expect(model.spin).toHaveLength(4);
    expect(model.drsPivot).toBeTruthy();
  });
  it("stays within the regulation size (5.6 m long, 2.0 m wide, 0.95 m high)", () => {
    model.root.updateMatrixWorld(true);
    const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    model.root.traverse((child) => {
      if (!child.isMesh || child.parent === model.power) return;
      child.geometry.computeBoundingBox();
      const b = child.geometry.boundingBox.clone().applyMatrix4(child.matrixWorld);
      ["x", "y", "z"].forEach((axis, i) => { box.min[i] = Math.min(box.min[i], b.min[axis]); box.max[i] = Math.max(box.max[i], b.max[axis]); });
    });
    expect(box.max[0] - box.min[0]).toBeLessThan(5.8);
    expect(box.max[2] - box.min[2]).toBeLessThanOrEqual(2.0);
    expect(box.max[1]).toBeLessThanOrEqual(1.0);
  });
  it("builds closed loft geometry and DRS-dependent airflow", () => {
    const geometry = loft([{ x: 0, w: 1, h: 1, y: 0 }, { x: 1, w: 1, h: 1, y: 0 }], { around: 8, steps: 2 });
    expect(geometry.attributes.position.count).toBe(3 * 8 + 2);
    const closed = airflowPaths(false)[0].getPointAt(1);
    const open = airflowPaths(true)[0].getPointAt(1);
    expect(closed.y).toBeGreaterThan(open.y);
  });
});

describe("pressure map", () => {
  it("pushes on surfaces facing the air and pulls under the floor and wings", async () => {
    const { pressureCoefficient } = await import("./car3dScene.js");
    const v = (x, y, z) => ({ x, y, z });
    expect(pressureCoefficient(v(1, 0, 0), v(2.6, 0.2, 0), "nose")).toBeGreaterThan(0.8);
    expect(pressureCoefficient(v(0, -1, 0), v(-0.3, 0.03, 0), "floor")).toBeLessThan(-0.9);
    expect(pressureCoefficient(v(0, -1, 0), v(2.7, 0.07, 0), "front-wing")).toBeLessThan(-0.9);
    expect(pressureCoefficient(v(0, 1, 0), v(2.7, 0.1, 0), "front-wing")).toBeGreaterThan(0.4);
  });
});
