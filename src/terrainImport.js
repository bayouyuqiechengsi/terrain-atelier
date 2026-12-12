const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));

function luminance(data, index) {
  const offset = index * 4;
  const alpha = data[offset + 3] / 255;
  const red = data[offset] * alpha + 255 * (1 - alpha);
  const green = data[offset + 1] * alpha + 255 * (1 - alpha);
  const blue = data[offset + 2] * alpha + 255 * (1 - alpha);
  return (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255;
}

function borderBackground(data, width, height) {
  const samples = [];
  for (let x = 0; x < width; x += 1) {
    samples.push(luminance(data, x), luminance(data, (height - 1) * width + x));
  }
  for (let y = 1; y < height - 1; y += 1) {
    samples.push(luminance(data, y * width), luminance(data, y * width + width - 1));
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)] ?? 1;
}

function dilate(mask, width, height, radius = 1) {
  const result = new Uint8Array(mask);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const sampleX = x + offsetX;
          const sampleY = y + offsetY;
          if (sampleX >= 0 && sampleX < width && sampleY >= 0 && sampleY < height) {
            result[sampleY * width + sampleX] = 1;
          }
        }
      }
    }
  }
  return result;
}

function labelRegions(mask, width, height) {
  const labels = new Int32Array(width * height);
  labels.fill(-1);
  const regions = [];
  const queue = new Int32Array(width * height);
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  for (let start = 0; start < labels.length; start += 1) {
    if (mask[start] || labels[start] !== -1) continue;
    const id = regions.length;
    let head = 0;
    let tail = 0;
    let touchesBorder = false;
    queue[tail++] = start;
    labels[start] = id;
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      touchesBorder ||= x === 0 || y === 0 || x === width - 1 || y === height - 1;
      for (const [offsetX, offsetY] of neighbors) {
        const sampleX = x + offsetX;
        const sampleY = y + offsetY;
        if (sampleX < 0 || sampleX >= width || sampleY < 0 || sampleY >= height) continue;
        const sample = sampleY * width + sampleX;
        if (mask[sample] || labels[sample] !== -1) continue;
        labels[sample] = id;
        queue[tail++] = sample;
      }
    }
    regions.push({ id, size: tail, touchesBorder, edges: new Set(), depth: Number.POSITIVE_INFINITY });
  }
  return { labels, regions };
}

function connectRegions(mask, labels, regions, width, height) {
  const radius = 3;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      const nearby = new Set();
      for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
        for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
          const sampleX = x + offsetX;
          const sampleY = y + offsetY;
          if (sampleX < 0 || sampleX >= width || sampleY < 0 || sampleY >= height) continue;
          const region = labels[sampleY * width + sampleX];
          if (region >= 0) nearby.add(region);
        }
      }
      const ids = [...nearby];
      for (let first = 0; first < ids.length; first += 1) {
        for (let second = first + 1; second < ids.length; second += 1) {
          regions[ids[first]].edges.add(ids[second]);
          regions[ids[second]].edges.add(ids[first]);
        }
      }
    }
  }
}

function assignDepths(regions) {
  const queue = [];
  regions.forEach((region) => {
    if (region.touchesBorder) {
      region.depth = 0;
      queue.push(region.id);
    }
  });
  if (!queue.length && regions.length) {
    const largest = regions.reduce((best, region) => region.size > best.size ? region : best, regions[0]);
    largest.depth = 0;
    queue.push(largest.id);
  }
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const region = regions[queue[cursor]];
    region.edges.forEach((neighborId) => {
      const neighbor = regions[neighborId];
      if (neighbor.depth <= region.depth + 1) return;
      neighbor.depth = region.depth + 1;
      queue.push(neighborId);
    });
  }
  return regions.reduce((maximum, region) => Number.isFinite(region.depth) ? Math.max(maximum, region.depth) : maximum, 0);
}

function bilinear(values, width, height, nx, ny) {
  const x = clamp(nx) * (width - 1);
  const y = clamp(ny) * (height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const top = values[y0 * width + x0] * (1 - tx) + values[y0 * width + x1] * tx;
  const bottom = values[y1 * width + x0] * (1 - tx) + values[y1 * width + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

function resample(values, width, height, size) {
  const result = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      result[y * size + x] = bilinear(values, width, height, x / (size - 1), y / (size - 1));
    }
  }
  return result;
}

function contourHeightfield(image, options) {
  const { data, width, height } = image;
  const threshold = clamp(Number(options.threshold) || 0.2, 0.04, 0.75);
  const background = borderBackground(data, width, height);
  const rawMask = new Uint8Array(width * height);
  for (let index = 0; index < rawMask.length; index += 1) {
    rawMask[index] = Math.abs(luminance(data, index) - background) >= threshold ? 1 : 0;
  }
  const mask = dilate(rawMask, width, height, 1);
  const { labels, regions } = labelRegions(mask, width, height);
  connectRegions(mask, labels, regions, width, height);
  const maxDepth = assignDepths(regions);
  const field = new Float32Array(width * height);
  const regionValue = (regionId) => {
    if (regionId < 0 || !Number.isFinite(regions[regionId]?.depth) || maxDepth === 0) return 0;
    const normalized = regions[regionId].depth / maxDepth;
    return options.direction === "down" ? Math.sin(Math.PI * normalized) : normalized;
  };
  for (let index = 0; index < field.length; index += 1) {
    const region = labels[index];
    if (region >= 0) {
      field[index] = regionValue(region);
      continue;
    }
    const x = index % width;
    const y = Math.floor(index / width);
    let total = 0;
    let count = 0;
    for (let offsetY = -2; offsetY <= 2; offsetY += 1) {
      for (let offsetX = -2; offsetX <= 2; offsetX += 1) {
        const sampleX = x + offsetX;
        const sampleY = y + offsetY;
        if (sampleX < 0 || sampleX >= width || sampleY < 0 || sampleY >= height) continue;
        const sampleRegion = labels[sampleY * width + sampleX];
        if (sampleRegion < 0) continue;
        total += regionValue(sampleRegion);
        count += 1;
      }
    }
    field[index] = count ? total / count : 0;
  }
  return { values: resample(field, width, height, options.size), meta: { maxDepth, regionCount: regions.length, background } };
}

function grayscaleHeightfield(image, options) {
  const source = new Float32Array(image.width * image.height);
  let minimum = 1;
  let maximum = 0;
  for (let index = 0; index < source.length; index += 1) {
    const value = options.invert ? 1 - luminance(image.data, index) : luminance(image.data, index);
    source[index] = value;
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  const span = maximum - minimum || 1;
  for (let index = 0; index < source.length; index += 1) source[index] = (source[index] - minimum) / span;
  return { values: resample(source, image.width, image.height, options.size), meta: { maxDepth: 0, regionCount: 1 } };
}

export function heightfieldFromPixels(image, options = {}) {
  const size = Math.max(16, Math.round(options.size || 72));
  const mode = options.mode === "heightmap" ? "heightmap" : "contour";
  const result = mode === "heightmap"
    ? grayscaleHeightfield(image, { ...options, size })
    : contourHeightfield(image, { ...options, size });
  return {
    terrain: { size, values: result.values, preset: "imported", seed: 0 },
    meta: { ...result.meta, mode },
  };
}

export async function terrainFromImageFile(file, options = {}) {
  const bitmap = await createImageBitmap(file);
  try {
    const analysisSize = Math.max(96, Math.round(options.analysisSize || 192));
    const canvas = document.createElement("canvas");
    canvas.width = analysisSize;
    canvas.height = analysisSize;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, analysisSize, analysisSize);
    context.drawImage(bitmap, 0, 0, analysisSize, analysisSize);
    const pixels = context.getImageData(0, 0, analysisSize, analysisSize);
    return heightfieldFromPixels(pixels, options);
  } finally {
    bitmap.close?.();
  }
}
