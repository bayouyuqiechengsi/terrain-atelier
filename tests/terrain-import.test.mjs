import test from "node:test";
import assert from "node:assert/strict";
import { heightfieldFromPixels } from "../src/terrainImport.js";

function imageData(size, background = 255) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let index = 0; index < size * size; index += 1) {
    data[index * 4] = background;
    data[index * 4 + 1] = background;
    data[index * 4 + 2] = background;
    data[index * 4 + 3] = 255;
  }
  return data;
}

function drawSquare(data, size, inset, color = 0) {
  for (let coordinate = inset; coordinate < size - inset; coordinate += 1) {
    for (const [x, y] of [[coordinate, inset], [coordinate, size - inset - 1], [inset, coordinate], [size - inset - 1, coordinate]]) {
      const index = (y * size + x) * 4;
      data[index] = color;
      data[index + 1] = color;
      data[index + 2] = color;
    }
  }
}

test("closed contour rings become nested elevation levels", () => {
  const size = 72;
  const data = imageData(size);
  drawSquare(data, size, 7);
  drawSquare(data, size, 19);
  drawSquare(data, size, 29);
  const result = heightfieldFromPixels({ data, width: size, height: size }, {
    size: 36, mode: "contour", direction: "up", threshold: 0.2,
  });
  assert.ok(result.meta.maxDepth >= 3);
  assert.ok(result.terrain.values[18 * 36 + 18] > result.terrain.values[2 * 36 + 2] + 0.7);
});

test("depression mode creates a high rim with a lower center", () => {
  const size = 72;
  const data = imageData(size);
  drawSquare(data, size, 7);
  drawSquare(data, size, 19);
  drawSquare(data, size, 29);
  const result = heightfieldFromPixels({ data, width: size, height: size }, {
    size: 36, mode: "contour", direction: "down", threshold: 0.2,
  });
  const center = result.terrain.values[18 * 36 + 18];
  const rim = result.terrain.values[11 * 36 + 11];
  assert.ok(rim > center + 0.45);
});

test("grayscale heightmaps preserve their light-to-high gradient and can invert it", () => {
  const size = 16;
  const data = imageData(size, 0);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = Math.round((x / (size - 1)) * 255);
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
    }
  }
  const normal = heightfieldFromPixels({ data, width: size, height: size }, { size, mode: "heightmap", invert: false });
  const inverted = heightfieldFromPixels({ data, width: size, height: size }, { size, mode: "heightmap", invert: true });
  assert.ok(normal.terrain.values[size - 1] > normal.terrain.values[0]);
  assert.ok(inverted.terrain.values[size - 1] < inverted.terrain.values[0]);
});
