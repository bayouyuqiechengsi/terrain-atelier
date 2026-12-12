import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import {
  buildFoamLayerPlan,
  buildContourLevels,
  calculateDofParameters,
  groupContourLoops,
  sampleHeight,
  smoothClosedLoop,
  smoothTerrainValues,
  traceContourLoops,
} from "./terrain.js";

const WORLD_SIZE = 17.5;
const MAP_METERS = 58.9;
const SURFACE_HEIGHT = 5.2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function disposeObject(object) {
  object.traverse((child) => {
    child.geometry?.dispose?.();
    if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose?.());
    else child.material?.dispose?.();
    child.material?.map?.dispose?.();
  });
  object.clear();
}

function makeSurfaceGeometry(terrain, heightAt) {
  const { size } = terrain;
  const positions = [];
  const indices = [];
  for (let z = 0; z < size; z += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = x / (size - 1);
      const nz = z / (size - 1);
      positions.push((nx - 0.5) * WORLD_SIZE, heightAt(sampleHeight(terrain, nx, nz)), (nz - 0.5) * WORLD_SIZE);
    }
  }
  for (let z = 0; z < size - 1; z += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const a = z * size + x;
      const b = a + 1;
      const d = (z + 1) * size + x;
      const c = d + 1;
      indices.push(a, d, b, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function loopToWorld(loop, y) {
  return loop.slice(0, -1).map((point) => new THREE.Vector3((point.x - 0.5) * WORLD_SIZE, y, (point.z - 0.5) * WORLD_SIZE));
}

function addLoopLine(group, loop, y, material, width = 1) {
  const points = loopToWorld(loop, y);
  if (points.length < 3) return;
  const curve = new THREE.CatmullRomCurve3(points, true, "centripetal", 0.25);
  const geometry = new THREE.TubeGeometry(curve, Math.max(24, points.length), Math.max(0.003, width * 0.0042), 6, true);
  group.add(new THREE.Mesh(geometry, material));
}

function worldShapePoints(loop) {
  return loop.slice(0, -1).map((point) => new THREE.Vector2(
    (point.x - 0.5) * WORLD_SIZE,
    -(point.z - 0.5) * WORLD_SIZE,
  ));
}

function makeRegionShape(region) {
  let outer = worldShapePoints(region.outer);
  if (!THREE.ShapeUtils.isClockWise(outer)) outer = outer.reverse();
  const shape = new THREE.Shape(outer);
  region.holes.forEach((holeLoop) => {
    let hole = worldShapePoints(holeLoop);
    if (THREE.ShapeUtils.isClockWise(hole)) hole = hole.reverse();
    shape.holes.push(new THREE.Path(hole));
  });
  return shape;
}

function makeBaseShape() {
  const half = WORLD_SIZE / 2;
  const radius = 0.42;
  const shape = new THREE.Shape();
  shape.moveTo(-half + radius, -half);
  shape.lineTo(half - radius, -half);
  shape.quadraticCurveTo(half, -half, half, -half + radius);
  shape.lineTo(half, half - radius);
  shape.quadraticCurveTo(half, half, half - radius, half);
  shape.lineTo(-half + radius, half);
  shape.quadraticCurveTo(-half, half, -half, half - radius);
  shape.lineTo(-half, -half + radius);
  shape.quadraticCurveTo(-half, -half, -half + radius, -half);
  return shape;
}

function loopBoundsArea(loop) {
  const xs = loop.map((point) => point.x);
  const zs = loop.map((point) => point.z);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs));
}

function createLabelSprite(point, style) {
  const scale = 2;
  const fontSize = Math.max(10, style.labelSize) * scale;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  context.font = `600 ${fontSize}px ${style.labelFont}, sans-serif`;
  const width = Math.ceil(context.measureText(point.label).width + 30 * scale);
  const height = Math.ceil((style.labelSize + 18) * scale);
  canvas.width = width;
  canvas.height = height;
  context.font = `600 ${fontSize}px ${style.labelFont}, sans-serif`;
  if (style.labelBackgroundEnabled !== false) {
    context.globalAlpha = style.labelBackgroundOpacity ?? 0.78;
    context.fillStyle = style.labelBackgroundColor || "#070d1b";
    context.fillRect(0, 0, width, height);
    context.globalAlpha = Math.min(1, (style.labelBackgroundOpacity ?? 0.78) + 0.18);
    context.strokeStyle = "rgba(255,255,255,.24)";
    context.strokeRect(0.5, 0.5, width - 1, height - 1);
  }
  context.fillStyle = style.labelColor;
  context.globalAlpha = style.labelOpacity;
  context.textBaseline = "middle";
  context.fillText(point.label, 15 * scale, height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  const worldHeight = 0.36;
  sprite.scale.set(worldHeight * (width / height), worldHeight, 1);
  sprite.center.set(0, 0.5);
  return sprite;
}

function markerGeometry(shape, size) {
  if (shape === "square") return new THREE.BoxGeometry(size, size, size);
  if (shape === "diamond") return new THREE.OctahedronGeometry(size * 0.72, 0);
  if (shape === "triangle") return new THREE.ConeGeometry(size * 0.62, size * 1.35, 3);
  return new THREE.SphereGeometry(size * 0.56, 20, 14);
}

export const Terrain3D = forwardRef(function Terrain3D(props, ref) {
  const hostRef = useRef(null);
  const runtimeRef = useRef(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useImperativeHandle(ref, () => ({
    exportPNG(filename = "terrain-atelier.png") {
      const runtime = runtimeRef.current;
      if (!runtime) return;
      runtime.composer.render();
      const link = document.createElement("a");
      link.download = filename;
      link.href = runtime.renderer.domElement.toDataURL("image/png");
      link.click();
    },
    getCanvas() {
      return runtimeRef.current?.renderer.domElement || null;
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 140);
    camera.position.set(34, 21, 40.5);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = "terrain-canvas terrain-webgl";
    renderer.domElement.setAttribute("aria-label", "三维地形画布");
    renderer.domElement.setAttribute("tabindex", "0");
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 2.15, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.zoomToCursor = true;
    controls.minDistance = 8;
    controls.maxDistance = 82;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xeaf0ff, 0x72798a, 1.2));
    const key = new THREE.DirectionalLight(0xffffff, 2.35);
    key.position.set(-7, 14, 10);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -13;
    key.shadow.camera.right = 13;
    key.shadow.camera.top = 13;
    key.shadow.camera.bottom = -13;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x6f8cff, 0.62);
    rim.position.set(8, 5, -7);
    scene.add(rim);

    const grid = new THREE.GridHelper(38, 38, 0x31456d, 0x172541);
    grid.position.y = -0.03;
    grid.material.transparent = true;
    grid.material.opacity = 0.34;
    scene.add(grid);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(42, 42),
      new THREE.ShadowMaterial({ color: 0x02050c, opacity: 0.38 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.025;
    floor.receiveShadow = true;
    scene.add(floor);

    const content = new THREE.Group();
    scene.add(content);
    const brush = new THREE.Group();
    brush.visible = false;
    const brushWall = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 0.62, 64, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x4f7cff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthTest: true }),
    );
    brushWall.position.y = 0.31;
    const brushRing = new THREE.Mesh(
      new THREE.RingGeometry(0.91, 1, 64),
      new THREE.MeshBasicMaterial({ color: 0x74a0ff, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthTest: true }),
    );
    brushRing.rotation.x = -Math.PI / 2;
    brushRing.position.y = 0.02;
    const brushCenter = new THREE.Mesh(
      new THREE.CircleGeometry(0.18, 32),
      new THREE.MeshBasicMaterial({ color: 0xaec5ff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthTest: true }),
    );
    brushCenter.rotation.x = -Math.PI / 2;
    brushCenter.position.y = 0.025;
    brush.add(brushWall, brushRing, brushCenter);
    scene.add(brush);

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bokeh = new BokehPass(scene, camera, { focus: 38, aperture: 0.0012, maxblur: 0.0095, width: 1, height: 1 });
    composer.addPass(bokeh);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pickMesh = null;
    let sculpting = false;
    let lastSculpt = 0;

    const hitFromEvent = (event) => {
      if (!pickMesh) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const surfaceHit = raycaster.intersectObject(pickMesh, false)[0];
      if (surfaceHit) return surfaceHit;

      const current = propsRef.current;
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const point = new THREE.Vector3();
      let height = 0;
      for (let iteration = 0; iteration < 3; iteration += 1) {
        plane.constant = -height;
        if (!raycaster.ray.intersectPlane(plane, point)) return null;
        const nx = point.x / WORLD_SIZE + 0.5;
        const nz = point.z / WORLD_SIZE + 0.5;
        if (nx < 0 || nx > 1 || nz < 0 || nz > 1) return null;
        const sampled = sampleHeight(current.terrain, nx, nz);
        height = current.settings.material === "foam"
          ? Math.ceil(sampled * current.settings.layerCount) * Math.max(0.025, current.settings.boardThickness * 0.055)
          : sampled * SURFACE_HEIGHT * current.settings.heightScale;
      }
      point.y = height;
      return { point: point.clone(), object: pickMesh, distance: camera.position.distanceTo(point) };
    };

    const placeBrush = (hit) => {
      const current = propsRef.current;
      const show = Boolean(hit && current.interactive !== false && current.activeTool !== "orbit" && !current.routePlacement && !current.focusPick);
      brush.visible = show;
      host.dataset.brushVisible = String(show);
      if (!show) return;
      const radius = clamp(current.brushSize / MAP_METERS / 2, 0.035, 0.55) * WORLD_SIZE;
      brush.position.copy(hit.point);
      brush.position.y += 0.02;
      brush.scale.set(radius, Math.max(0.32, current.brushStrength * 0.55), radius);
    };

    const worldToTerrain = (point) => ({
      x: clamp(point.x / WORLD_SIZE + 0.5, 0, 1),
      z: clamp(point.z / WORLD_SIZE + 0.5, 0, 1),
    });

    const applyTool = (hit, force = false) => {
      const current = propsRef.current;
      if (!hit || current.activeTool === "orbit" || current.routePlacement || current.focusPick) return;
      const now = performance.now();
      if (!force && now - lastSculpt < 42) return;
      lastSculpt = now;
      const point = worldToTerrain(hit.point);
      current.onSculpt?.(point.x, point.z, current.brushSize / MAP_METERS / 2, current.brushStrength, current.activeTool);
    };

    const onPointerMove = (event) => {
      const hit = hitFromEvent(event);
      placeBrush(hit);
      if (sculpting && (event.buttons & 1) === 1) applyTool(hit);
    };
    const onPointerDownCapture = (event) => {
      const current = propsRef.current;
      if (event.button === 0) {
        if (event.shiftKey) controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
        else controls.mouseButtons.LEFT = current.activeTool === "orbit" && !current.routePlacement && !current.focusPick ? THREE.MOUSE.ROTATE : null;
      }
    };
    const onPointerDown = (event) => {
      const current = propsRef.current;
      if (event.button !== 0) return;
      const hit = hitFromEvent(event);
      if (!hit) return;
      placeBrush(hit);
      const point = worldToTerrain(hit.point);
      if (current.routePlacement) {
        current.onRouteAdd?.({ ...point, type: current.routePlacement });
        return;
      }
      if (current.focusPick) {
        current.onFocusChange?.({ x: point.x, y: point.z });
        return;
      }
      if (current.activeTool !== "orbit" && !event.shiftKey) {
        sculpting = true;
        applyTool(hit, true);
      }
    };
    const onPointerUp = () => {
      sculpting = false;
      controls.mouseButtons.LEFT = propsRef.current.activeTool === "orbit" ? THREE.MOUSE.ROTATE : null;
    };
    const onPointerLeave = () => {
      sculpting = false;
      brush.visible = false;
    };
    const preventMenu = (event) => event.preventDefault();
    const preventPageZoomScroll = (event) => event.preventDefault();
    renderer.domElement.addEventListener("pointerdown", onPointerDownCapture, true);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);
    renderer.domElement.addEventListener("contextmenu", preventMenu);
    renderer.domElement.addEventListener("wheel", preventPageZoomScroll, { passive: false, capture: true });

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(dpr);
      composer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const focusCameraSpace = new THREE.Vector3();
    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      const currentRuntime = runtimeRef.current;
      if (currentRuntime?.focusWorld) {
        camera.updateMatrixWorld();
        focusCameraSpace.copy(currentRuntime.focusWorld).applyMatrix4(camera.matrixWorldInverse);
        bokeh.uniforms.focus.value = Math.max(camera.near, -focusCameraSpace.z);
      }
      composer.render();
    };
    animate();

    runtimeRef.current = { scene, camera, renderer, controls, composer, bokeh, content, brush, setPickMesh: (mesh) => { pickMesh = mesh; } };
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDownCapture, true);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("contextmenu", preventMenu);
      renderer.domElement.removeEventListener("wheel", preventPageZoomScroll, true);
      controls.dispose();
      composer.dispose();
      disposeObject(content);
      renderer.dispose();
      host.removeChild(renderer.domElement);
      runtimeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const { terrain, settings, transparent, routePath = [], routePoints = [], routeStyle, focusPoint } = props;
    const { scene, camera, renderer, controls, content, bokeh } = runtime;
    disposeObject(content);

    scene.background = transparent ? null : new THREE.Color(settings.backgroundColor);
    renderer.setClearColor(settings.backgroundColor, transparent ? 0 : settings.backgroundAlpha);
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(24 / (2 * settings.focalLength)));
    camera.fov = clamp(fov, 18, 58);
    camera.updateProjectionMatrix();

    const smoothPasses = Math.round(settings.contourSmoothness || 0);
    const smoothValues = smoothTerrainValues(terrain.values, terrain.size, smoothPasses);
    const smoothTerrain = { ...terrain, values: smoothValues };
    const foamThickness = Math.max(0.025, settings.boardThickness * 0.055);
    const heightAt = (height) => settings.material === "foam"
      ? Math.ceil(height * settings.layerCount) * foamThickness
      : height * SURFACE_HEIGHT * settings.heightScale;
    const pickGeometry = makeSurfaceGeometry(smoothTerrain, heightAt);
    const pickMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false, side: THREE.DoubleSide });
    const pickMesh = new THREE.Mesh(pickGeometry, pickMaterial);
    pickMesh.renderOrder = -10;
    content.add(pickMesh);
    runtime.setPickMesh(pickMesh);

    const modelColor = new THREE.Color(settings.modelColor);
    const contourColor = new THREE.Color(settings.contourColor);
    const topMaterial = new THREE.MeshStandardMaterial({ color: modelColor, roughness: 0.92, metalness: 0, transparent: settings.modelAlpha < 1, opacity: settings.modelAlpha });
    const sideColor = modelColor.clone().multiplyScalar(0.92);
    const sideMaterial = new THREE.MeshStandardMaterial({ color: sideColor, roughness: 1, metalness: 0, transparent: settings.modelAlpha < 1, opacity: settings.modelAlpha });
    const displayContourColor = contourColor.clone();
    if (settings.material === "smooth") displayContourColor.lerp(modelColor, 0.48);
    const lineMaterial = new THREE.MeshBasicMaterial({ color: displayContourColor, transparent: true, opacity: Math.max(settings.contourAlpha * (settings.material === "foam" ? 0.38 : 1), settings.material === "smooth" ? 0.78 : 0), depthTest: true, depthWrite: true });

    if (settings.material === "foam") {
      const layers = Math.max(4, Math.round(settings.layerCount));
      const plan = buildFoamLayerPlan(layers, foamThickness);
      const footprintLevel = Math.min(0.012, plan.layers[0].level * 0.45);
      const footprint = traceContourLoops(smoothValues, terrain.size, footprintLevel)
        .map((loop) => smoothClosedLoop(loop, smoothPasses))
        .filter((loop) => loop.length >= 7)
        .sort((a, b) => loopBoundsArea(b) - loopBoundsArea(a))[0];
      const baseShape = footprint ? makeRegionShape({ outer: footprint, holes: [] }) : makeBaseShape();
      const baseGeometry = new THREE.ExtrudeGeometry(baseShape, { depth: foamThickness, bevelEnabled: false, steps: 1, curveSegments: 4 });
      baseGeometry.rotateX(-Math.PI / 2);
      const base = new THREE.Mesh(baseGeometry, [topMaterial, sideMaterial]);
      base.position.y = plan.base.bottom;
      base.castShadow = true;
      base.receiveShadow = true;
      content.add(base);

      for (let index = 0; index < plan.layers.length; index += 1) {
        const layer = plan.layers[index];
        const loops = traceContourLoops(smoothValues, terrain.size, layer.level)
          .map((loop) => smoothClosedLoop(loop, smoothPasses))
          .filter((loop) => loop.length >= 7);
        const regions = groupContourLoops(loops);
        for (const region of regions) {
          const shape = makeRegionShape(region);
          const geometry = new THREE.ExtrudeGeometry(shape, { depth: foamThickness, bevelEnabled: false, steps: 1, curveSegments: 1 });
          geometry.rotateX(-Math.PI / 2);
          const mesh = new THREE.Mesh(geometry, [topMaterial, sideMaterial]);
          mesh.position.y = layer.bottom;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          content.add(mesh);
          addLoopLine(content, region.outer, layer.top + 0.004, lineMaterial, index % settings.majorEvery === 0 ? settings.majorWidth : settings.minorWidth);
          region.holes.forEach((hole) => addLoopLine(content, hole, layer.top + 0.004, lineMaterial, index % settings.majorEvery === 0 ? settings.majorWidth : settings.minorWidth));
        }
      }
    } else if (settings.material === "smooth") {
      const depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide });
      content.add(new THREE.Mesh(makeSurfaceGeometry(smoothTerrain, heightAt), depthMaterial));
      const levels = buildContourLevels(settings.contourDensity, settings.contourSpacing);
      levels.forEach((level, index) => {
        traceContourLoops(smoothValues, terrain.size, level).forEach((rawLoop) => {
          addLoopLine(content, smoothClosedLoop(rawLoop, smoothPasses), heightAt(level) + 0.018, lineMaterial, index % settings.majorEvery === 0 ? settings.majorWidth : settings.minorWidth);
        });
      });
    } else {
      const side = clamp(settings.blockSize / 12, 0.34, 1.9);
      const count = Math.max(4, Math.floor(WORLD_SIZE / side));
      const geometry = new THREE.BoxGeometry(1, 1, 1);
      const material = new THREE.MeshStandardMaterial({ color: modelColor, roughness: 0.88, transparent: settings.modelAlpha < 1, opacity: settings.modelAlpha });
      const blocks = new THREE.InstancedMesh(geometry, material, count * count);
      const matrix = new THREE.Matrix4();
      let index = 0;
      for (let z = 0; z < count; z += 1) {
        for (let x = 0; x < count; x += 1) {
          const nx = (x + 0.5) / count;
          const nz = (z + 0.5) / count;
          const height = Math.max(0.04, heightAt(sampleHeight(smoothTerrain, nx, nz)));
          matrix.compose(
            new THREE.Vector3((nx - 0.5) * WORLD_SIZE, height / 2, (nz - 0.5) * WORLD_SIZE),
            new THREE.Quaternion(),
            new THREE.Vector3(side * 0.82, height, side * 0.82),
          );
          blocks.setMatrixAt(index, matrix);
          index += 1;
        }
      }
      blocks.castShadow = true;
      blocks.receiveShadow = true;
      blocks.instanceMatrix.needsUpdate = true;
      content.add(blocks);
    }

    const routeWorld = (point) => {
      const height = heightAt(sampleHeight(smoothTerrain, point.x, point.z));
      return new THREE.Vector3((point.x - 0.5) * WORLD_SIZE, height + 0.055, (point.z - 0.5) * WORLD_SIZE);
    };
    if (routePath.length > 1) {
      const points = routePath.map(routeWorld);
      const curve = new THREE.CatmullRomCurve3(points, false, "centripetal", 0.2);
      const tube = new THREE.TubeGeometry(curve, Math.max(24, points.length * 2), routeStyle.lineWidth * 0.008, 8, false);
      const material = new THREE.MeshBasicMaterial({ color: routeStyle.lineColor, depthTest: true, depthWrite: true });
      content.add(new THREE.Mesh(tube, material));
    }

    const textureLoader = new THREE.TextureLoader();
    routePoints.forEach((point) => {
      const position = routeWorld(point);
      const markerSize = routeStyle.markerSize * 0.014;
      let marker;
      if (routeStyle.shape === "image" && routeStyle.customImage) {
        const texture = textureLoader.load(routeStyle.customImage);
        texture.colorSpace = THREE.SRGBColorSpace;
        marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: true, depthWrite: false }));
        marker.scale.set(markerSize * 1.7, markerSize * 1.7, 1);
      } else {
        marker = new THREE.Mesh(
          markerGeometry(routeStyle.shape, markerSize),
          new THREE.MeshStandardMaterial({ color: point.type === "via" ? routeStyle.waypointColor : routeStyle.markerColor, roughness: 0.65, depthTest: true }),
        );
        marker.castShadow = true;
      }
      marker.position.copy(position);
      marker.position.y += markerSize * 0.55;
      content.add(marker);
      if (point.label) {
        const label = createLabelSprite(point, routeStyle);
        label.position.copy(marker.position);
        label.position.y += markerSize * 0.8 + 0.14;
        content.add(label);
      }
    });

    const focusWorld = new THREE.Vector3(
      (focusPoint.x - 0.5) * WORLD_SIZE,
      heightAt(sampleHeight(smoothTerrain, focusPoint.x, focusPoint.y)),
      (focusPoint.y - 0.5) * WORLD_SIZE,
    );
    runtime.focusWorld = focusWorld;
    camera.updateMatrixWorld();
    const focusCameraSpace = focusWorld.clone().applyMatrix4(camera.matrixWorldInverse);
    const dof = calculateDofParameters(settings.aperture, settings.dofStrength);
    bokeh.uniforms.focus.value = Math.max(camera.near, -focusCameraSpace.z);
    bokeh.uniforms.aperture.value = dof.aperture;
    bokeh.uniforms.maxblur.value = dof.maxblur;
    bokeh.enabled = settings.dofStrength > 0.001;
    hostRef.current.dataset.focusDistance = bokeh.uniforms.focus.value.toFixed(3);
    hostRef.current.dataset.dofAperture = dof.aperture.toFixed(6);
    hostRef.current.dataset.dofMaxblur = dof.maxblur.toFixed(4);
    controls.update();
  }, [props.terrain, props.settings, props.transparent, props.routePath, props.routePoints, props.routeStyle, props.focusPoint]);

  return <div ref={hostRef} className="terrain-canvas-host" role="img" aria-label="三维地形画布" />;
});
