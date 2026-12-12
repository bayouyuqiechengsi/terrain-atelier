import test from "node:test";
import assert from "node:assert/strict";
import * as terrain from "../src/terrain.js";

test("line spacing changes the number of generated contour levels", () => {
  assert.equal(typeof terrain.buildContourLevels, "function");
  const tight = terrain.buildContourLevels(24, 0.5);
  const wide = terrain.buildContourLevels(24, 3);
  assert.ok(tight.length > wide.length * 2);
  assert.ok(tight.every((value, index) => index === 0 || value > tight[index - 1]));
});

test("terrain smoothing reduces a single-cell spike without changing grid size", () => {
  assert.equal(typeof terrain.smoothTerrainValues, "function");
  const values = new Float32Array([
    0, 0, 0,
    0, 1, 0,
    0, 0, 0,
  ]);
  const smoothed = terrain.smoothTerrainValues(values, 3, 1);
  assert.equal(smoothed.length, values.length);
  assert.ok(smoothed[4] < 1);
  assert.ok(smoothed[4] > 0);
  assert.ok(smoothed[1] > 0);
});

test("removing one route point preserves every other point", () => {
  assert.equal(typeof terrain.removeRoutePoint, "function");
  const points = [
    { id: "start", type: "start" },
    { id: "via-1", type: "via" },
    { id: "via-2", type: "via" },
    { id: "end", type: "end" },
  ];
  assert.deepEqual(terrain.removeRoutePoint(points, "via-1").map((point) => point.id), ["start", "via-2", "end"]);
});

test("marching contours produce a closed loop around a hill", () => {
  assert.equal(typeof terrain.traceContourLoops, "function");
  const values = new Float32Array([
    0, 0, 0, 0, 0,
    0, 0.6, 0.8, 0.6, 0,
    0, 0.8, 1, 0.8, 0,
    0, 0.6, 0.8, 0.6, 0,
    0, 0, 0, 0, 0,
  ]);
  const loops = terrain.traceContourLoops(values, 5, 0.5);
  assert.ok(loops.length >= 1);
  const loop = loops[0];
  assert.ok(loop.length >= 6);
  assert.ok(Math.abs(loop[0].x - loop.at(-1).x) < 1e-4);
  assert.ok(Math.abs(loop[0].z - loop.at(-1).z) < 1e-4);
});

test("contour smoothing adds intermediate points while preserving closure", () => {
  assert.equal(typeof terrain.smoothClosedLoop, "function");
  const square = [
    { x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }, { x: 0, z: 1 }, { x: 0, z: 0 },
  ];
  const smooth = terrain.smoothClosedLoop(square, 2);
  assert.ok(smooth.length > square.length);
  assert.deepEqual(smooth[0], smooth.at(-1));
});

test("nested contour loops become one region with a crater hole", () => {
  assert.equal(typeof terrain.groupContourLoops, "function");
  const outer = [
    { x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }, { x: 0, z: 1 }, { x: 0, z: 0 },
  ];
  const crater = [
    { x: 0.3, z: 0.3 }, { x: 0.7, z: 0.3 }, { x: 0.7, z: 0.7 }, { x: 0.3, z: 0.7 }, { x: 0.3, z: 0.3 },
  ];
  const regions = terrain.groupContourLoops([crater, outer]);
  assert.equal(regions.length, 1);
  assert.deepEqual(regions[0].outer, outer);
  assert.deepEqual(regions[0].holes, [crater]);
});

test("foam layer plan always contains a base slab below the first contour", () => {
  assert.equal(typeof terrain.buildFoamLayerPlan, "function");
  const plan = terrain.buildFoamLayerPlan(24, 0.16);
  assert.equal(plan.base.bottom, -0.16);
  assert.equal(plan.base.top, 0);
  assert.equal(plan.layers.length, 24);
  assert.equal(plan.layers[0].bottom, 0);
  assert.ok(plan.layers.every((layer, index) => index === 0 || layer.level > plan.layers[index - 1].level));
});

test("camera optics map aperture and strength to a visible bokeh range", () => {
  assert.equal(typeof terrain.calculateDofParameters, "function");
  const wide = terrain.calculateDofParameters(1.4, 1.4);
  const stoppedDown = terrain.calculateDofParameters(11, 1.4);
  const off = terrain.calculateDofParameters(1.4, 0);
  assert.ok(wide.aperture > stoppedDown.aperture * 20);
  assert.ok(wide.maxblur >= 0.02);
  assert.deepEqual(off, { aperture: 0, maxblur: 0 });
});

test("volcano preset contains nested contour holes instead of a filled center", () => {
  const volcano = terrain.createTerrain("volcano", 72, 12);
  const regions = terrain.groupContourLoops(terrain.traceContourLoops(volcano.values, volcano.size, 0.5));
  assert.ok(regions.some((region) => region.holes.length > 0));
});

test("lowering a plateau produces a multi-level editable crater", () => {
  let plateau = terrain.createTerrain("plateau", 72, 482917);
  for (let stroke = 0; stroke < 80; stroke += 1) {
    plateau = terrain.sculptTerrain(plateau, 0.5, 0.5, 0.18, 2, "lower");
  }
  for (const level of [0.3, 0.4, 0.5, 0.6]) {
    const regions = terrain.groupContourLoops(terrain.traceContourLoops(plateau.values, plateau.size, level));
    assert.ok(regions.some((region) => region.holes.length > 0));
  }
});
