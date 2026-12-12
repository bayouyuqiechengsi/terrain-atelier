export const PRESETS = [
  { id: "mountain", name: "山脉" },
  { id: "canyon", name: "峡谷" },
  { id: "island", name: "岛屿" },
  { id: "volcano", name: "火山" },
  { id: "plateau", name: "台地" },
  { id: "plain", name: "平原" },
];

const gaussian = (x, y, cx, cy, sx, sy = sx) =>
  Math.exp(-(((x - cx) ** 2) / (2 * sx ** 2) + ((y - cy) ** 2) / (2 * sy ** 2)));

const hashNoise = (x, y, seed) => {
  const value = Math.sin((x * 127.1 + y * 311.7 + seed * 73.31) * 1.7) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
};

function terrainValue(preset, x, y, seed) {
  const noise = hashNoise(x * 9, y * 9, seed) * 0.035;
  const ripple = Math.sin((x * 2.8 + y * 1.7 + seed) * Math.PI) * 0.02;

  if (preset === "canyon") {
    const valley = Math.exp(-((x + Math.sin(y * 2.4) * 0.22) ** 2) / 0.05);
    return 0.52 + Math.abs(x) * 0.36 + gaussian(x, y, -0.55, -0.22, 0.34, 0.55) * 0.35 - valley * 0.72 + noise;
  }
  if (preset === "island") {
    const radius = Math.sqrt((x * 0.9) ** 2 + (y * 1.05) ** 2);
    return Math.max(0, 1 - radius) ** 1.45 + gaussian(x, y, -0.25, -0.2, 0.28) * 0.35 + ripple + noise;
  }
  if (preset === "volcano") {
    const radius = Math.sqrt((x + 0.06) ** 2 + (y - 0.03) ** 2);
    const cone = Math.max(0, 1 - radius * 0.92);
    const crater = gaussian(x, y, -0.06, 0.03, 0.18) * 0.72;
    return cone - crater + gaussian(x, y, 0.58, 0.42, 0.28) * 0.2 + noise;
  }
  if (preset === "plateau") {
    const mesa = Math.min(0.82, gaussian(x, y, -0.08, -0.02, 0.52, 0.43) * 1.5);
    return mesa + gaussian(x, y, 0.58, -0.38, 0.24) * 0.38 + noise * 0.6;
  }
  if (preset === "plain") {
    return 0.34 + gaussian(x, y, -0.42, -0.18, 0.48) * 0.18 + gaussian(x, y, 0.48, 0.34, 0.34) * 0.12 + ripple + noise * 0.35;
  }

  return (
    gaussian(x, y, 0, 0, 0.72, 0.72) * 0.24 +
    gaussian(x, y, -0.3, -0.2, 0.46, 0.48) * 0.72 +
    gaussian(x, y, 0.42, 0.16, 0.36, 0.42) * 0.5 +
    gaussian(x, y, -0.5, 0.42, 0.3, 0.25) * 0.26 -
    gaussian(x, y, 0.08, 0.04, 0.25, 0.34) * 0.24 +
    ripple * 0.7 + noise * 0.62
  );
}

export function createTerrain(preset = "mountain", size = 48, seed = 12) {
  const values = new Float32Array(size * size);
  let min = Infinity;
  let max = -Infinity;
  for (let z = 0; z < size; z += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x / (size - 1)) * 2 - 1;
      const nz = (z / (size - 1)) * 2 - 1;
      const value = terrainValue(preset, nx, nz, seed);
      values[z * size + x] = value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  const span = max - min || 1;
  for (let i = 0; i < values.length; i += 1) {
    const x = i % size;
    const z = Math.floor(i / size);
    const nx = (x / (size - 1)) * 2 - 1;
    const nz = (z / (size - 1)) * 2 - 1;
    const edge = Math.max(0, Math.min(1, (1 - Math.max(Math.abs(nx), Math.abs(nz))) / 0.12));
    const edgeFade = edge * edge * (3 - 2 * edge);
    values[i] = Math.max(0, Math.min(1, (values[i] - min) / span)) * edgeFade;
  }
  return { size, values, preset, seed };
}

export function sculptTerrain(terrain, nx, nz, radius, strength, tool) {
  const { size, values } = terrain;
  const next = new Float32Array(values);
  const cx = nx * (size - 1);
  const cz = nz * (size - 1);
  const gridRadius = Math.max(1.5, radius * size);
  const centerIndex = Math.round(cz) * size + Math.round(cx);
  const centerHeight = values[Math.max(0, Math.min(values.length - 1, centerIndex))];

  for (let z = Math.max(0, Math.floor(cz - gridRadius)); z <= Math.min(size - 1, Math.ceil(cz + gridRadius)); z += 1) {
    for (let x = Math.max(0, Math.floor(cx - gridRadius)); x <= Math.min(size - 1, Math.ceil(cx + gridRadius)); x += 1) {
      const distance = Math.hypot(x - cx, z - cz) / gridRadius;
      if (distance > 1) continue;
      const falloff = (1 - distance) ** 2 * strength * 0.018;
      const index = z * size + x;
      if (tool === "raise") next[index] = Math.min(1, next[index] + falloff);
      if (tool === "lower") next[index] = Math.max(0, next[index] - falloff);
      if (tool === "level") next[index] += (centerHeight - next[index]) * Math.min(0.24, falloff * 5);
      if (tool === "slope") next[index] = Math.max(0, Math.min(1, next[index] + (x - cx) * falloff * 0.035));
      if (tool === "plateau") next[index] += (Math.round(next[index] * 7) / 7 - next[index]) * Math.min(0.32, falloff * 7);
      if (tool === "smooth") {
        let total = 0;
        let count = 0;
        for (let dz = -1; dz <= 1; dz += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const sx = Math.max(0, Math.min(size - 1, x + dx));
            const sz = Math.max(0, Math.min(size - 1, z + dz));
            total += values[sz * size + sx];
            count += 1;
          }
        }
        next[index] += (total / count - next[index]) * Math.min(0.4, falloff * 9);
      }
    }
  }
  return { ...terrain, values: next };
}

export function terrainStats(terrain) {
  let min = 1;
  let max = 0;
  let sum = 0;
  for (const value of terrain.values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
    sum += value;
  }
  return { min, max, avg: sum / terrain.values.length };
}

export function sampleHeight(terrain, nx, nz) {
  const { size, values } = terrain;
  const x = clampIndex(nx * (size - 1), size);
  const z = clampIndex(nz * (size - 1), size);
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const x1 = Math.min(size - 1, x0 + 1);
  const z1 = Math.min(size - 1, z0 + 1);
  const tx = x - x0;
  const tz = z - z0;
  const a = values[z0 * size + x0] * (1 - tx) + values[z0 * size + x1] * tx;
  const b = values[z1 * size + x0] * (1 - tx) + values[z1 * size + x1] * tx;
  return a * (1 - tz) + b * tz;
}

function clampIndex(value, size) {
  return Math.max(0, Math.min(size - 1, value));
}

function routeSegment(terrain, start, end) {
  const { size, values } = terrain;
  const startX = Math.round(start.x * (size - 1));
  const startZ = Math.round(start.z * (size - 1));
  const endX = Math.round(end.x * (size - 1));
  const endZ = Math.round(end.z * (size - 1));
  const startIndex = startZ * size + startX;
  const endIndex = endZ * size + endX;
  const total = size * size;
  const g = new Float32Array(total);
  g.fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const inOpen = new Uint8Array(total);
  const open = [startIndex];
  inOpen[startIndex] = 1;
  g[startIndex] = 0;
  const neighbors = [
    [-1, -1, 1.414], [0, -1, 1], [1, -1, 1.414],
    [-1, 0, 1], [1, 0, 1],
    [-1, 1, 1.414], [0, 1, 1], [1, 1, 1.414],
  ];
  const heuristic = (index) => {
    const x = index % size;
    const z = Math.floor(index / size);
    return Math.hypot(endX - x, endZ - z);
  };

  while (open.length) {
    let bestPosition = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = 0; i < open.length; i += 1) {
      const score = g[open[i]] + heuristic(open[i]);
      if (score < bestScore) {
        bestScore = score;
        bestPosition = i;
      }
    }
    const current = open.splice(bestPosition, 1)[0];
    inOpen[current] = 0;
    if (current === endIndex) break;
    const x = current % size;
    const z = Math.floor(current / size);
    for (const [dx, dz, distance] of neighbors) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
      const next = nz * size + nx;
      const slope = Math.abs(values[next] - values[current]);
      const climb = Math.max(0, values[next] - values[current]);
      const terrainCost = distance * (1 + slope * 22 + climb * 26);
      const tentative = g[current] + terrainCost;
      if (tentative >= g[next]) continue;
      cameFrom[next] = current;
      g[next] = tentative;
      if (!inOpen[next]) {
        open.push(next);
        inOpen[next] = 1;
      }
    }
  }

  const path = [];
  let current = endIndex;
  let guard = 0;
  while (current !== -1 && guard < total) {
    const x = current % size;
    const z = Math.floor(current / size);
    path.push({ x: x / (size - 1), z: z / (size - 1) });
    if (current === startIndex) break;
    current = cameFrom[current];
    guard += 1;
  }
  if (path[path.length - 1]?.x !== startX / (size - 1) || path[path.length - 1]?.z !== startZ / (size - 1)) {
    return [start, end];
  }
  return path.reverse();
}

export function findTerrainRoute(terrain, routePoints) {
  if (routePoints.length < 2) return [];
  const route = [];
  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const segment = routeSegment(terrain, routePoints[i], routePoints[i + 1]);
    route.push(...(i === 0 ? segment : segment.slice(1)));
  }
  return route;
}

export function buildContourLevels(density, spacing = 1) {
  const safeDensity = Math.max(2, Number(density) || 2);
  const safeSpacing = Math.max(0.1, Number(spacing) || 1);
  const count = Math.max(2, Math.min(96, Math.round(safeDensity / safeSpacing)));
  return Array.from({ length: count }, (_, index) => (index + 1) / (count + 1));
}

export function smoothTerrainValues(values, size, passes = 1) {
  let current = Float32Array.from(values);
  const iterations = Math.max(0, Math.round(passes));
  for (let pass = 0; pass < iterations; pass += 1) {
    const next = new Float32Array(current.length);
    for (let z = 0; z < size; z += 1) {
      for (let x = 0; x < size; x += 1) {
        let total = 0;
        let weight = 0;
        for (let oz = -1; oz <= 1; oz += 1) {
          for (let ox = -1; ox <= 1; ox += 1) {
            const sx = Math.max(0, Math.min(size - 1, x + ox));
            const sz = Math.max(0, Math.min(size - 1, z + oz));
            const sampleWeight = ox === 0 && oz === 0 ? 4 : (ox === 0 || oz === 0 ? 2 : 1);
            total += current[sz * size + sx] * sampleWeight;
            weight += sampleWeight;
          }
        }
        next[z * size + x] = total / weight;
      }
    }
    current = next;
  }
  return current;
}

export function removeRoutePoint(points, id) {
  return points.filter((point) => point.id !== id);
}

export function buildFoamLayerPlan(layerCount, thickness) {
  const count = Math.max(1, Math.round(Number(layerCount) || 1));
  const safeThickness = Math.max(0.001, Number(thickness) || 0.001);
  return {
    base: { bottom: -safeThickness, top: 0 },
    layers: Array.from({ length: count }, (_, index) => ({
      level: (index + 1) / (count + 1),
      bottom: index * safeThickness,
      top: (index + 1) * safeThickness,
    })),
  };
}

export function calculateDofParameters(fNumber, strength) {
  const safeStrength = Math.max(0, Number(strength) || 0);
  if (safeStrength === 0) return { aperture: 0, maxblur: 0 };
  const safeFNumber = Math.max(1.2, Number(fNumber) || 2.8);
  const apertureRatio = 2.8 / safeFNumber;
  return {
    aperture: 0.0012 * safeStrength * apertureRatio ** 2,
    maxblur: Math.min(0.045, Math.max(0.0025, 0.0095 * safeStrength * apertureRatio ** 0.6)),
  };
}

function signedLoopArea(loop) {
  let area = 0;
  for (let index = 0; index < loop.length - 1; index += 1) {
    area += loop[index].x * loop[index + 1].z - loop[index + 1].x * loop[index].z;
  }
  return area / 2;
}

function loopCentroid(loop) {
  const points = loop.slice(0, -1);
  return points.reduce((center, point) => ({
    x: center.x + point.x / points.length,
    z: center.z + point.z / points.length,
  }), { x: 0, z: 0 });
}

function pointInLoop(point, loop) {
  let inside = false;
  for (let index = 0, previous = loop.length - 2; index < loop.length - 1; previous = index, index += 1) {
    const a = loop[index];
    const b = loop[previous];
    const crosses = (a.z > point.z) !== (b.z > point.z)
      && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z || Number.EPSILON) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function groupContourLoops(loops) {
  const nodes = loops
    .filter((loop) => loop.length >= 4)
    .map((loop) => ({ loop, area: Math.abs(signedLoopArea(loop)), parent: null, depth: 0 }))
    .sort((a, b) => b.area - a.area);

  nodes.forEach((node, index) => {
    const center = loopCentroid(node.loop);
    let parent = null;
    for (let candidateIndex = 0; candidateIndex < index; candidateIndex += 1) {
      const candidate = nodes[candidateIndex];
      if (!pointInLoop(center, candidate.loop)) continue;
      if (!parent || candidate.area < parent.area) parent = candidate;
    }
    node.parent = parent;
    node.depth = parent ? parent.depth + 1 : 0;
  });

  const regions = nodes
    .filter((node) => node.depth % 2 === 0)
    .map((node) => ({ outer: node.loop, holes: [] }));
  const regionByOuter = new Map(regions.map((region) => [region.outer, region]));
  nodes.filter((node) => node.depth % 2 === 1).forEach((node) => {
    let ancestor = node.parent;
    while (ancestor && ancestor.depth % 2 === 1) ancestor = ancestor.parent;
    regionByOuter.get(ancestor?.loop)?.holes.push(node.loop);
  });
  return regions;
}

function contourCellSegments(a, b, c, d, x, z, level) {
  const points = [];
  const cross = (v1, v2, p1, p2) => {
    if ((v1 < level && v2 >= level) || (v2 < level && v1 >= level)) {
      const t = (level - v1) / (v2 - v1 || 1);
      points.push({ x: p1.x + (p2.x - p1.x) * t, z: p1.z + (p2.z - p1.z) * t });
    }
  };
  cross(a, b, { x, z }, { x: x + 1, z });
  cross(b, c, { x: x + 1, z }, { x: x + 1, z: z + 1 });
  cross(c, d, { x: x + 1, z: z + 1 }, { x, z: z + 1 });
  cross(d, a, { x, z: z + 1 }, { x, z });
  if (points.length === 2) return [[points[0], points[1]]];
  if (points.length === 4) return [[points[0], points[1]], [points[2], points[3]]];
  return [];
}

export function traceContourLoops(values, size, level) {
  const segments = [];
  for (let z = 0; z < size - 1; z += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const a = values[z * size + x];
      const b = values[z * size + x + 1];
      const c = values[(z + 1) * size + x + 1];
      const d = values[(z + 1) * size + x];
      segments.push(...contourCellSegments(a, b, c, d, x, z, level).map(([start, end]) => ({ start, end })));
    }
  }
  const keyOf = (point) => `${Math.round(point.x * 10000)}:${Math.round(point.z * 10000)}`;
  const connected = new Map();
  segments.forEach((segment, index) => {
    for (const side of ["start", "end"]) {
      const key = keyOf(segment[side]);
      if (!connected.has(key)) connected.set(key, []);
      connected.get(key).push({ index, side });
    }
  });
  const used = new Set();
  const loops = [];
  segments.forEach((segment, index) => {
    if (used.has(index)) return;
    used.add(index);
    const chain = [segment.start, segment.end];
    let guard = segments.length + 2;
    while (guard > 0 && keyOf(chain[0]) !== keyOf(chain.at(-1))) {
      guard -= 1;
      const candidates = connected.get(keyOf(chain.at(-1))) || [];
      const next = candidates.find((candidate) => !used.has(candidate.index));
      if (!next) break;
      used.add(next.index);
      const nextSegment = segments[next.index];
      chain.push(next.side === "start" ? nextSegment.end : nextSegment.start);
    }
    if (chain.length >= 4 && keyOf(chain[0]) === keyOf(chain.at(-1))) {
      loops.push(chain.map((point) => ({ x: point.x / (size - 1), z: point.z / (size - 1) })));
    }
  });
  return loops;
}

export function smoothClosedLoop(loop, passes = 1) {
  if (loop.length < 4 || passes <= 0) return loop.map((point) => ({ ...point }));
  let points = loop.slice(0, -1).map((point) => ({ ...point }));
  for (let pass = 0; pass < Math.round(passes); pass += 1) {
    const next = [];
    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const following = points[(index + 1) % points.length];
      next.push({ x: current.x * 0.75 + following.x * 0.25, z: current.z * 0.75 + following.z * 0.25 });
      next.push({ x: current.x * 0.25 + following.x * 0.75, z: current.z * 0.25 + following.z * 0.75 });
    }
    points = next;
  }
  return [...points, { ...points[0] }];
}
