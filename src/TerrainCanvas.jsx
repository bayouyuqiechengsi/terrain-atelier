import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { buildContourLevels, sampleHeight, smoothTerrainValues } from "./terrain.js";
import { Terrain3D } from "./Terrain3D.jsx";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function hexToRgb(hex) {
  const normalized = hex.replace("#", "");
  const value = Number.parseInt(normalized.length === 3 ? normalized.split("").map((c) => c + c).join("") : normalized, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function rgba(hex, alpha = 1, shade = 0) {
  const { r, g, b } = hexToRgb(hex);
  const adjust = (channel) => clamp(Math.round(channel + shade), 0, 255);
  return `rgba(${adjust(r)}, ${adjust(g)}, ${adjust(b)}, ${alpha})`;
}

function setupCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(rect.width * dpr));
  const height = Math.max(1, Math.floor(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { context, width: rect.width, height: rect.height, dpr };
}

function quantizedHeight(value, settings) {
  if (settings.material === "foam") {
    return Math.round(value * settings.layerCount) / settings.layerCount;
  }
  return value;
}

function displayHeight(terrain, x, z, settings) {
  const { size, values } = terrain;
  if (settings.material !== "foam") return quantizedHeight(values[z * size + x], settings);
  let total = 0;
  let weight = 0;
  for (let oz = -1; oz <= 1; oz += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const sx = clamp(x + ox, 0, size - 1);
      const sz = clamp(z + oz, 0, size - 1);
      const sampleWeight = ox === 0 && oz === 0 ? 4 : (ox === 0 || oz === 0 ? 2 : 1);
      total += values[sz * size + sx] * sampleWeight;
      weight += sampleWeight;
    }
  }
  return quantizedHeight(total / weight, settings);
}

function drawBackdrop(context, width, height, settings, transparent) {
  context.clearRect(0, 0, width, height);
  if (!transparent) {
    context.fillStyle = rgba(settings.backgroundColor, settings.backgroundAlpha);
    context.fillRect(0, 0, width, height);
  }
}

function marchingSegments(a, b, c, d, level) {
  const edges = [];
  const cross = (v1, v2, p1, p2) => {
    if ((v1 < level && v2 >= level) || (v2 < level && v1 >= level)) {
      const t = (level - v1) / (v2 - v1 || 1);
      edges.push([p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t]);
    }
  };
  cross(a, b, [0, 0], [1, 0]);
  cross(b, c, [1, 0], [1, 1]);
  cross(c, d, [1, 1], [0, 1]);
  cross(d, a, [0, 1], [0, 0]);
  if (edges.length === 2) return [[edges[0], edges[1]]];
  if (edges.length === 4) return [[edges[0], edges[1]], [edges[2], edges[3]]];
  return [];
}

function drawMarker(context, x, y, point, style, image, blur = 0) {
  const size = style.markerSize;
  context.save();
  context.filter = blur > 0.65 ? `blur(${blur.toFixed(1)}px)` : "none";
  context.translate(x, y);
  context.fillStyle = point.type === "via" ? style.waypointColor : style.markerColor;
  context.strokeStyle = "rgba(255,255,255,.82)";
  context.lineWidth = 1.4;
  if (style.shape === "image" && image?.complete) {
    context.beginPath();
    context.arc(0, 0, size * 0.66, 0, Math.PI * 2);
    context.clip();
    context.drawImage(image, -size * 0.66, -size * 0.66, size * 1.32, size * 1.32);
  } else {
    context.beginPath();
    if (style.shape === "square") context.rect(-size / 2, -size / 2, size, size);
    else if (style.shape === "diamond") {
      context.moveTo(0, -size * 0.68);
      context.lineTo(size * 0.68, 0);
      context.lineTo(0, size * 0.68);
      context.lineTo(-size * 0.68, 0);
      context.closePath();
    } else if (style.shape === "triangle") {
      context.moveTo(0, -size * 0.72);
      context.lineTo(size * 0.7, size * 0.55);
      context.lineTo(-size * 0.7, size * 0.55);
      context.closePath();
    } else context.arc(0, 0, size / 2, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
  context.restore();
}

function drawPointLabel(context, x, y, point, style, blur = 0) {
  if (!point.label) return;
  context.save();
  context.filter = blur > 0.65 ? `blur(${blur.toFixed(1)}px)` : "none";
  context.font = `600 ${style.labelSize}px ${style.labelFont}, system-ui, sans-serif`;
  const metrics = context.measureText(point.label);
  const boxWidth = metrics.width + 14;
  const boxHeight = style.labelSize + 10;
  if (style.labelBackgroundEnabled !== false) {
    context.fillStyle = rgba(style.labelBackgroundColor || "#070d1b", style.labelBackgroundOpacity ?? 0.78);
    context.fillRect(x + style.markerSize * 0.65, y - boxHeight - 4, boxWidth, boxHeight);
  }
  context.fillStyle = rgba(style.labelColor, style.labelOpacity);
  context.fillText(point.label, x + style.markerSize * 0.65 + 7, y - 10);
  context.restore();
}

function draw2DRoute(context, width, height, routePath, routePoints, routeStyle, markerImage) {
  if (!routePath.length && !routePoints.length) return;
  const margin = Math.max(26, Math.min(width, height) * 0.06);
  const plotWidth = width - margin * 2;
  const plotHeight = height - margin * 2;
  const project = (point) => [margin + point.x * plotWidth, margin + point.z * plotHeight];
  if (routePath.length > 1) {
    context.save();
    context.beginPath();
    routePath.forEach((point, index) => {
      const [x, y] = project(point);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.strokeStyle = routeStyle.lineColor;
    context.lineWidth = routeStyle.lineWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
    context.restore();
  }
  routePoints.forEach((point) => {
    const [x, y] = project(point);
    drawMarker(context, x, y, point, routeStyle, markerImage);
    drawPointLabel(context, x, y, point, routeStyle);
  });
}

function draw2D(context, width, height, terrain, settings, transparent, routePath, routePoints, routeStyle, markerImage) {
  drawBackdrop(context, width, height, settings, transparent);
  const { size } = terrain;
  const values = smoothTerrainValues(terrain.values, size, settings.contourSmoothness || 0);
  const margin = Math.max(26, Math.min(width, height) * 0.06);
  const plotWidth = width - margin * 2;
  const plotHeight = height - margin * 2;

  if (!transparent) {
    context.save();
    context.strokeStyle = rgba(settings.contourColor, 0.08);
    context.lineWidth = 1;
    const gridSize = Math.max(24, Math.min(plotWidth, plotHeight) / 12);
    for (let x = margin; x <= width - margin; x += gridSize) {
      context.beginPath();
      context.moveTo(x, margin);
      context.lineTo(x, height - margin);
      context.stroke();
    }
    for (let y = margin; y <= height - margin; y += gridSize) {
      context.beginPath();
      context.moveTo(margin, y);
      context.lineTo(width - margin, y);
      context.stroke();
    }
    context.restore();
  }

  const levels = buildContourLevels(settings.contourDensity, settings.contourSpacing);
  const point = (x, z) => [margin + (x / (size - 1)) * plotWidth, margin + (z / (size - 1)) * plotHeight];
  for (let levelIndex = 0; levelIndex < levels.length; levelIndex += 1) {
    const level = levels[levelIndex];
    const major = levelIndex % settings.majorEvery === 0;
    context.beginPath();
    for (let z = 0; z < size - 1; z += 1) {
      for (let x = 0; x < size - 1; x += 1) {
        const a = values[z * size + x];
        const b = values[z * size + x + 1];
        const c = values[(z + 1) * size + x + 1];
        const d = values[(z + 1) * size + x];
        for (const [start, end] of marchingSegments(a, b, c, d, level)) {
          const p1 = point(x + start[0], z + start[1]);
          const p2 = point(x + end[0], z + end[1]);
          context.moveTo(p1[0], p1[1]);
          context.lineTo(p2[0], p2[1]);
        }
      }
    }
    context.strokeStyle = rgba(settings.contourColor, settings.contourAlpha);
    context.lineWidth = major ? settings.majorWidth : settings.minorWidth;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.stroke();
  }

  context.fillStyle = rgba(settings.contourColor, 0.52);
  context.font = "600 12px Inter, system-ui, sans-serif";
  context.fillText("2D 等高线平面", margin, margin - 10);
  draw2DRoute(context, width, height, routePath, routePoints, routeStyle, markerImage);
}

function draw3D(context, width, height, terrain, settings, transparent, focusPoint, routePath, routePoints, routeStyle, markerImage) {
  drawBackdrop(context, width, height, settings, transparent);
  const { size, values } = terrain;
  const angle = -Math.PI / 4;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const focalZoom = 0.82 + (settings.focalLength - 24) / 150;
  const scale = Math.min(width, height) * 0.92 * focalZoom;
  const perspective = 0.16 + (90 - settings.focalLength) / 220;
  const thicknessScale = settings.material === "foam" ? settings.boardThickness / 3 : 1;
  const verticalScale = settings.heightScale * thicknessScale;

  const project = (gx, gz, h) => {
    const x = gx / (size - 1) - 0.5;
    const z = gz / (size - 1) - 0.5;
    const rx = x * cos - z * sin;
    const rz = x * sin + z * cos;
    const depthScale = 1 + rz * perspective;
    return [
      width * 0.5 + rx * scale * depthScale,
      height * 0.61 + rz * scale * 0.5 - h * scale * 0.48 * verticalScale,
    ];
  };

  if (!transparent) {
    context.save();
    context.strokeStyle = "rgba(85,112,168,.12)";
    context.lineWidth = 1;
    for (let i = -8; i <= 8; i += 1) {
      const x = width / 2 + i * 58;
      context.beginPath();
      context.moveTo(x - 340, height);
      context.lineTo(x + 340, 0);
      context.stroke();
      context.beginPath();
      context.moveTo(x + 340, height);
      context.lineTo(x - 340, 0);
      context.stroke();
    }
    context.restore();
  }

  const blurStrength = settings.dofStrength * (3.8 / settings.aperture);
  const layers = Array.from({ length: 5 }, () => {
    const layer = document.createElement("canvas");
    layer.width = Math.max(1, Math.floor(width));
    layer.height = Math.max(1, Math.floor(height));
    return { canvas: layer, context: layer.getContext("2d") };
  });

  const drawFace = (ctx, points, fill, stroke = null, lineWidth = 0.4) => {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  const renderCell = (x, z, step = 1) => {
    const h = displayHeight(terrain, x, z, settings);
    const layerIndex = clamp(Math.floor((z / (size - 1)) * 5), 0, 4);
    const ctx = layers[layerIndex].context;
    const x2 = Math.min(size - 1, x + step);
    const z2 = Math.min(size - 1, z + step);
    const top = [project(x, z, h), project(x2, z, h), project(x2, z2, h), project(x, z2, h)];
    const shade = 8 + h * 18;
    const gap = settings.material === "city" ? 0.82 : 1;
    if (gap < 1) {
      const cx = top.reduce((sum, p) => sum + p[0], 0) / 4;
      const cy = top.reduce((sum, p) => sum + p[1], 0) / 4;
      for (const p of top) {
        p[0] = cx + (p[0] - cx) * gap;
        p[1] = cy + (p[1] - cy) * gap;
      }
    }

    if (settings.material !== "smooth") {
      const frontNeighbor = z2 < size - 1 ? displayHeight(terrain, x, Math.min(size - 1, z2 + step), settings) : 0;
      if (h > frontNeighbor + 0.002) {
        drawFace(ctx, [top[3], top[2], project(x2, z2, frontNeighbor), project(x, z2, frontNeighbor)], rgba(settings.modelColor, settings.modelAlpha, settings.material === "foam" ? -16 : -34), rgba(settings.contourColor, 0.1));
      }
      const sideNeighbor = x2 < size - 1 ? displayHeight(terrain, Math.min(size - 1, x2 + step), z, settings) : 0;
      if (h > sideNeighbor + 0.002) {
        drawFace(ctx, [top[1], top[2], project(x2, z2, sideNeighbor), project(x2, z, sideNeighbor)], rgba(settings.modelColor, settings.modelAlpha, settings.material === "foam" ? -10 : -24), rgba(settings.contourColor, 0.1));
      }
    }

    drawFace(
      ctx,
      top,
      rgba(settings.modelColor, settings.modelAlpha, shade),
      settings.material === "foam" ? rgba(settings.contourColor, settings.contourAlpha * 0.18) : rgba(settings.contourColor, 0.08),
      0.45,
    );
  };

  if (settings.material === "foam") {
    const layerCount = Math.max(2, Math.round(settings.layerCount));
    for (let layer = 1; layer <= layerCount; layer += 1) {
      const h = layer / layerCount;
      const below = (layer - 1) / layerCount;
      for (let z = 0; z < size - 1; z += 1) {
        const ctx = layers[clamp(Math.floor((z / (size - 1)) * 5), 0, 4)].context;
        for (let x = 0; x < size - 1; x += 1) {
          if (displayHeight(terrain, x, z, settings) + 0.0001 < h) continue;
          const top = [project(x, z, h), project(x + 1, z, h), project(x + 1, z + 1, h), project(x, z + 1, h)];
          const frontOutside = z === size - 2 || displayHeight(terrain, x, z + 1, settings) + 0.0001 < h;
          const sideOutside = x === size - 2 || displayHeight(terrain, x + 1, z, settings) + 0.0001 < h;
          if (frontOutside) {
            drawFace(ctx, [top[3], top[2], project(x + 1, z + 1, below), project(x, z + 1, below)], rgba(settings.modelColor, settings.modelAlpha, -18), rgba(settings.contourColor, 0.1));
          }
          if (sideOutside) {
            drawFace(ctx, [top[1], top[2], project(x + 1, z + 1, below), project(x + 1, z, below)], rgba(settings.modelColor, settings.modelAlpha, -11), rgba(settings.contourColor, 0.1));
          }
          drawFace(ctx, top, rgba(settings.modelColor, settings.modelAlpha, 8 + h * 14), rgba(settings.contourColor, settings.contourAlpha * 0.1), 0.35);
        }
      }
    }
  } else {
    const step = settings.material === "city" ? clamp(Math.round(settings.blockSize / 4), 2, 6) : 1;
    for (let z = 0; z < size - step; z += step) {
      for (let x = 0; x < size - step; x += step) renderCell(x, z, step);
    }
  }

  const focus = focusPoint.y;
  for (let index = 0; index < layers.length; index += 1) {
    const depth = (index + 0.5) / layers.length;
    const blur = Math.abs(depth - focus) * 16 * blurStrength;
    context.save();
    context.filter = blur > 0.65 ? `blur(${blur.toFixed(1)}px)` : "none";
    context.globalAlpha = 1;
    context.drawImage(layers[index].canvas, 0, 0, width, height);
    context.restore();
  }

  if (settings.showContours) {
    const levels = settings.contourDensity;
    for (let levelIndex = 1; levelIndex < levels; levelIndex += 1) {
      const level = levelIndex / levels;
      const major = levelIndex % settings.majorEvery === 0;
      context.beginPath();
      for (let z = 0; z < size - 1; z += 1) {
        for (let x = 0; x < size - 1; x += 1) {
          const a = values[z * size + x];
          const b = values[z * size + x + 1];
          const c = values[(z + 1) * size + x + 1];
          const d = values[(z + 1) * size + x];
          for (const [start, end] of marchingSegments(a, b, c, d, level)) {
            const p1 = project(x + start[0], z + start[1], level + 0.004);
            const p2 = project(x + end[0], z + end[1], level + 0.004);
            context.moveTo(p1[0], p1[1]);
            context.lineTo(p2[0], p2[1]);
          }
        }
      }
      context.strokeStyle = rgba(settings.contourColor, settings.contourAlpha);
      context.lineWidth = major ? settings.majorWidth : settings.minorWidth;
      context.lineCap = "round";
      context.stroke();
    }
  }

  const routeProject = (point) => project(point.x * (size - 1), point.z * (size - 1), sampleHeight(terrain, point.x, point.z) + 0.02);
  const blurAt = (z) => Math.abs(z - focusPoint.y) * 16 * blurStrength;
  if (routePath.length > 1) {
    for (let index = 1; index < routePath.length; index += 1) {
      const previous = routePath[index - 1];
      const current = routePath[index];
      const p1 = routeProject(previous);
      const p2 = routeProject(current);
      context.save();
      const blur = blurAt((previous.z + current.z) / 2);
      context.filter = blur > 0.65 ? `blur(${blur.toFixed(1)}px)` : "none";
      context.strokeStyle = routeStyle.lineColor;
      context.lineWidth = routeStyle.lineWidth;
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(p1[0], p1[1]);
      context.lineTo(p2[0], p2[1]);
      context.stroke();
      context.restore();
    }
  }
  routePoints.forEach((point) => {
    const [x, y] = routeProject(point);
    const blur = blurAt(point.z);
    drawMarker(context, x, y, point, routeStyle, markerImage, blur);
    drawPointLabel(context, x, y, point, routeStyle, blur);
  });

  const targetX = width * (0.24 + focusPoint.x * 0.5);
  const targetY = height * (0.24 + (1 - focusPoint.y) * 0.42);
  context.save();
  context.strokeStyle = "rgba(95,131,255,.92)";
  context.lineWidth = 1.25;
  context.beginPath();
  context.arc(targetX, targetY, 13, 0, Math.PI * 2);
  context.moveTo(targetX - 20, targetY);
  context.lineTo(targetX - 6, targetY);
  context.moveTo(targetX + 6, targetY);
  context.lineTo(targetX + 20, targetY);
  context.moveTo(targetX, targetY - 20);
  context.lineTo(targetX, targetY - 6);
  context.moveTo(targetX, targetY + 6);
  context.lineTo(targetX, targetY + 20);
  context.stroke();
  context.restore();

  context.fillStyle = "rgba(238,243,255,.82)";
  context.fillRect(width - 94, height - 48, 58, 2);
  context.font = "600 12px Inter, system-ui, sans-serif";
  context.fillText("20 m", width - 72, height - 56);
}

const TerrainCanvas2D = forwardRef(function TerrainCanvas2D(
  {
    terrain,
    mode,
    settings,
    transparent = false,
    activeTool = "raise",
    brushSize = 24,
    brushStrength = 1,
    focusPoint,
    focusPick,
    onFocusChange,
    onSculpt,
    routePath = [],
    routePoints = [],
    routeStyle,
    routePlacement = null,
    onRouteAdd,
    interactive = true,
    className = "",
  },
  ref,
) {
  const canvasRef = useRef(null);
  const draggingRef = useRef(false);
  const markerImageRef = useRef(null);

  const render = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { context, width, height } = setupCanvas(canvas);
    if (mode === "2d") draw2D(context, width, height, terrain, settings, transparent, routePath, routePoints, routeStyle, markerImageRef.current);
    else draw3D(context, width, height, terrain, settings, transparent, focusPoint, routePath, routePoints, routeStyle, markerImageRef.current);
  };

  useImperativeHandle(ref, () => ({
    exportPNG(filename = "terrain-atelier.png") {
      render();
      const link = document.createElement("a");
      link.download = filename;
      link.href = canvasRef.current.toDataURL("image/png");
      link.click();
    },
    getCanvas() {
      return canvasRef.current;
    },
  }));

  useEffect(() => {
    render();
    const canvas = canvasRef.current;
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [terrain, mode, settings, transparent, focusPoint, routePath, routePoints, routeStyle]);

  useEffect(() => {
    markerImageRef.current = null;
    if (!routeStyle?.customImage) return;
    const image = new Image();
    image.onload = () => {
      markerImageRef.current = image;
      render();
    };
    image.src = routeStyle.customImage;
  }, [routeStyle?.customImage]);

  const normalizedPoint = (event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const act = (event) => {
    const point = normalizedPoint(event);
    if (routePlacement) {
      onRouteAdd?.({ x: point.x, z: point.y, type: routePlacement });
      return;
    }
    if (focusPick) {
      onFocusChange?.({ x: point.x, y: 1 - point.y });
      return;
    }
    onSculpt?.(point.x, point.y, brushSize / 100, brushStrength, activeTool);
  };

  return (
    <canvas
      ref={canvasRef}
      className={`terrain-canvas ${className}`}
      aria-label={mode === "2d" ? "二维等高线画布" : "三维地形画布"}
      onPointerDown={(event) => {
        if (!interactive) return;
        draggingRef.current = true;
        canvasRef.current.setPointerCapture(event.pointerId);
        act(event);
      }}
      onPointerMove={(event) => {
        if (!interactive || !draggingRef.current || focusPick || routePlacement) return;
        act(event);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
    />
  );
});

export const TerrainCanvas = forwardRef(function TerrainCanvas(props, ref) {
  if (props.mode === "3d") return <Terrain3D ref={ref} {...props} />;
  return <TerrainCanvas2D ref={ref} {...props} />;
});
