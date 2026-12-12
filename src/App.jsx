import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box, Camera, ChevronDown, Circle, Diamond, Dices, Download, Focus,
  Grid3X3, Hand, Layers3, Map, MapPin, MapPinned, Mountain, MoveDown,
  MoveUp, Orbit, Palette, Redo2, Route, SlidersHorizontal, Square, Target,
  Trash2, Triangle, Undo2, Upload, Waves,
} from "lucide-react";
import { TerrainCanvas } from "./TerrainCanvas.jsx";
import { PRESETS, createTerrain, findTerrainRoute, removeRoutePoint, sculptTerrain, terrainStats } from "./terrain.js";
import { terrainFromImageFile } from "./terrainImport.js";

const TERRAIN_SIZE = 72;

const INITIAL_SETTINGS = {
  material: "foam", contourDensity: 18, majorEvery: 5, majorWidth: 2.4,
  minorWidth: 0.8, contourSpacing: 1, contourSmoothness: 2, showContours: true,
  modelColor: "#ede9e2", modelAlpha: 1, contourColor: "#0b1220",
  contourAlpha: 0.66, backgroundColor: "#0a0f1f", backgroundAlpha: 1,
  boardThickness: 3, layerCount: 47, heightScale: 1, blockSize: 12,
  focalLength: 65, aperture: 2.8, dofStrength: 1.15,
};

const INITIAL_ROUTE_STYLE = {
  lineColor: "#f3b52f", lineWidth: 3, markerColor: "#111827",
  waypointColor: "#f3b52f", markerSize: 14, shape: "circle", customImage: "",
  labelColor: "#f8fafc", labelOpacity: 1, labelFont: "Inter", labelSize: 13,
  labelBackgroundEnabled: true, labelBackgroundColor: "#070d1b", labelBackgroundOpacity: 0.78,
};

const TOOLS = [
  { id: "orbit", name: "浏览", icon: Orbit },
  { id: "raise", name: "抬高", icon: MoveUp }, { id: "lower", name: "降低", icon: MoveDown },
  { id: "smooth", name: "平滑", icon: Waves }, { id: "level", name: "平整", icon: SlidersHorizontal },
  { id: "slope", name: "斜坡", icon: Triangle }, { id: "plateau", name: "台地", icon: Layers3 },
];

function RangeControl({ label, value, min, max, step = 1, suffix = "", onChange, hint }) {
  return <label className="range-control">
    <span className="control-label"><span>{label}</span>{hint ? <small>{hint}</small> : null}</span>
    <span className="range-row"><input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} /><output>{Number(value).toFixed(step < 1 ? 1 : 0)}{suffix}</output></span>
  </label>;
}

function ColorControl({ label, color, alpha, onColor, onAlpha, allowTransparent = false }) {
  return <div className="color-control"><span>{label}</span><div className="color-field">
    <input type="color" value={color} onChange={(event) => onColor(event.target.value)} aria-label={`${label}颜色`} />
    <input className="hex-input" value={color.toUpperCase()} onChange={(event) => /^#[0-9a-f]{6}$/i.test(event.target.value) && onColor(event.target.value)} />
    <label className="alpha-field">A <input type="number" min="0" max="1" step="0.05" value={alpha} onChange={(event) => onAlpha(Number(event.target.value))} /></label>
    {allowTransparent ? <span className="checker-swatch" title="支持透明背景" /> : null}
  </div></div>;
}

function Accordion({ icon: Icon, title, children, defaultOpen = true, className = "" }) {
  return <details className={`inspector-section ${className}`} open={defaultOpen}>
    <summary><span><Icon size={17} />{title}</span><ChevronDown size={16} /></summary><div className="section-body">{children}</div>
  </details>;
}

function ModeSwitch({ mode, onChange }) {
  return <div className="mode-switch" role="group" aria-label="二维三维切换">
    <button className={mode === "2d" ? "active" : ""} onClick={() => onChange("2d")}><Map size={16} />2D 平面</button>
    <button className={mode === "3d" ? "active" : ""} onClick={() => onChange("3d")}><Box size={16} />3D 立体</button>
  </div>;
}

function PresetThumb({ preset, selected, settings, onSelect }) {
  const previewTerrain = useMemo(() => createTerrain(preset.id, 24, 12), [preset.id]);
  const previewSettings = useMemo(() => ({ ...settings, contourDensity: 12, dofStrength: 0, showContours: false }), [settings]);
  return <button className={`preset-thumb ${selected ? "active" : ""}`} onClick={onSelect}>
    <span className="preset-preview"><TerrainCanvas terrain={previewTerrain} mode="3d" settings={previewSettings} focusPoint={{ x: 0.5, y: 0.5 }} routeStyle={INITIAL_ROUTE_STYLE} interactive={false} /></span><span>{preset.name}</span>
  </button>;
}

function MaterialControls({ settings, update }) {
  const materials = [
    { id: "foam", name: "泡沫板堆叠", icon: Layers3 }, { id: "smooth", name: "空间等高线", icon: Mountain }, { id: "city", name: "城市方块", icon: Grid3X3 },
  ];
  return <>
    <div className="material-grid">{materials.map(({ id, name, icon: Icon }) => <button key={id} className={settings.material === id ? "active" : ""} onClick={() => update("material", id)}><Icon size={24} /><span>{name}</span></button>)}</div>
    {settings.material === "foam" ? <div className="context-panel">
      <RangeControl label="板材厚度" value={settings.boardThickness} min={0.5} max={8} step={0.5} suffix=" mm" onChange={(value) => update("boardThickness", value)} />
      <RangeControl label="层数" value={settings.layerCount} min={6} max={60} suffix=" 层" onChange={(value) => update("layerCount", value)} />
      <div className="property-row"><span>固定层高 / 等高距</span><b>已联动</b></div><div className="property-row"><span>直角侧壁</span><b>90°</b></div>
    </div> : null}
    {settings.material === "smooth" ? <div className="context-panel"><RangeControl label="高度拉伸" value={settings.heightScale} min={0.35} max={2.4} step={0.05} onChange={(value) => update("heightScale", value)} /><div className="property-row"><span>显示方式</span><b>仅 3D 等高线 · 无面</b></div></div> : null}
    {settings.material === "city" ? <div className="context-panel"><RangeControl label="方块边长" value={settings.blockSize} min={4} max={24} suffix=" m" onChange={(value) => update("blockSize", value)} /><div className="property-row"><span>顶面形状</span><b>正方形</b></div></div> : null}
  </>;
}

function TerrainImportPanel({ options, updateOption, onFile, status, busy, fileName }) {
  return <div className="terrain-import-panel">
    <p className="helper-text">上传等高线图或灰度高度图，自动转换为当前可编辑地形。</p>
    <div className="import-mode-switch" role="group" aria-label="地形图类型">
      <button className={options.mode === "contour" ? "active" : ""} onClick={() => updateOption("mode", "contour")}><Layers3 size={15} />等高线图</button>
      <button className={options.mode === "heightmap" ? "active" : ""} onClick={() => updateOption("mode", "heightmap")}><Grid3X3 size={15} />灰度高度图</button>
    </div>
    {options.mode === "contour" ? <>
      <div className="import-direction" role="group" aria-label="等高线高度方向">
        <button className={options.direction === "up" ? "active" : ""} onClick={() => updateOption("direction", "up")}><MoveUp size={14} />向内升高</button>
        <button className={options.direction === "down" ? "active" : ""} onClick={() => updateOption("direction", "down")}><MoveDown size={14} />中心降低</button>
      </div>
      <RangeControl label="线条识别阈值" hint="低 = 识别更多线条" value={Math.round(options.threshold * 100)} min={4} max={60} suffix="%" onChange={(value) => updateOption("threshold", value / 100)} />
    </> : <label className="import-invert"><span>反转明暗</span><input type="checkbox" checked={options.invert} onChange={(event) => updateOption("invert", event.target.checked)} /><i /></label>}
    <label className={`import-upload ${busy ? "busy" : ""}`}><Upload size={16} />{busy ? "正在解析…" : fileName ? "重新选择图片" : "选择地形图片"}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file); event.target.value = ""; }} /></label>
    <div className={`import-status ${status.kind}`}><span>{status.kind === "success" ? "已生成" : status.kind === "error" ? "无法生成" : "说明"}</span><p>{status.message}</p></div>
  </div>;
}

function RoutePanel({ points, selectedId, setSelectedId, placement, setPlacement, style, updateStyle, onLabelChange, onDelete, onClear }) {
  const selected = points.find((point) => point.id === selectedId) || points[0];
  const placementButtons = [{ id: "start", label: "起点", icon: MapPin }, { id: "via", label: "途经点", icon: MapPinned }, { id: "end", label: "终点", icon: Target }];
  const shapes = [{ id: "circle", icon: Circle, label: "圆形" }, { id: "square", icon: Square, label: "方形" }, { id: "diamond", icon: Diamond, label: "菱形" }, { id: "triangle", icon: Triangle, label: "三角" }];
  const uploadMarker = (event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { updateStyle("customImage", String(reader.result)); updateStyle("shape", "image"); }; reader.readAsDataURL(file); };
  return <div className="route-panel">
    <div className="placement-grid">{placementButtons.map(({ id, label, icon: Icon }) => <button key={id} className={placement === id ? "active" : ""} onClick={() => setPlacement(placement === id ? null : id)}><Icon size={15} />{label}</button>)}<button className="danger-quiet" onClick={onClear}><Trash2 size={15} />清空</button></div>
    <p className="helper-text">选择类型后点击地形，路线会避开陡坡自动连接。</p>
    {points.length ? <div className="point-list">{points.map((point, index) => <div key={point.id} className={`point-item ${selected?.id === point.id ? "active" : ""}`}><button className="point-select" onClick={() => setSelectedId(point.id)}><span>{index + 1}</span>{point.type === "start" ? "起点" : point.type === "end" ? "终点" : "途经点"}<small>{point.label}</small></button><button className="point-delete" title="删除这个点" onClick={() => onDelete(point.id)}><Trash2 size={13} /></button></div>)}</div> : null}
    <div className="two-column-controls"><ColorControl label="路线" color={style.lineColor} alpha={1} onColor={(value) => updateStyle("lineColor", value)} onAlpha={() => {}} /><RangeControl label="线宽" value={style.lineWidth} min={1} max={12} step={0.5} suffix=" px" onChange={(value) => updateStyle("lineWidth", value)} /></div>
    <div className="two-column-controls"><ColorControl label="路线点" color={style.markerColor} alpha={1} onColor={(value) => updateStyle("markerColor", value)} onAlpha={() => {}} /><ColorControl label="途经点" color={style.waypointColor} alpha={1} onColor={(value) => updateStyle("waypointColor", value)} onAlpha={() => {}} /></div>
    <RangeControl label="点位大小" value={style.markerSize} min={6} max={36} suffix=" px" onChange={(value) => updateStyle("markerSize", value)} />
    <div className="shape-row">{shapes.map(({ id, icon: Icon, label }) => <button key={id} title={label} className={style.shape === id ? "active" : ""} onClick={() => updateStyle("shape", id)}><Icon size={16} /></button>)}<label className={`upload-shape ${style.shape === "image" ? "active" : ""}`} title="上传自定义点位图像"><Upload size={16} /><input type="file" accept="image/*" onChange={uploadMarker} /></label></div>
    {selected ? <div className="label-editor"><span className="subsection-title">点位文字</span><input className="text-field" value={selected.label} onChange={(event) => onLabelChange(selected.id, event.target.value)} placeholder="输入标注文字" /><div className="font-row"><select value={style.labelFont} onChange={(event) => updateStyle("labelFont", event.target.value)}><option value="Inter">Inter</option><option value="Noto Sans SC">思源黑体</option><option value="Georgia">Georgia</option><option value="Courier New">等宽字体</option></select><input type="number" min="8" max="36" value={style.labelSize} onChange={(event) => updateStyle("labelSize", Number(event.target.value))} /><input type="color" value={style.labelColor} onChange={(event) => updateStyle("labelColor", event.target.value)} aria-label="文字颜色" /></div><RangeControl label="文字透明度" value={style.labelOpacity} min={0} max={1} step={0.05} onChange={(value) => updateStyle("labelOpacity", value)} /><label className="label-background-toggle"><span>显示文字背景</span><input type="checkbox" checked={style.labelBackgroundEnabled !== false} onChange={(event) => updateStyle("labelBackgroundEnabled", event.target.checked)} /><i /></label>{style.labelBackgroundEnabled !== false ? <ColorControl label="文字背景" color={style.labelBackgroundColor || "#070d1b"} alpha={style.labelBackgroundOpacity ?? 0.78} onColor={(value) => updateStyle("labelBackgroundColor", value)} onAlpha={(value) => updateStyle("labelBackgroundOpacity", value)} allowTransparent /> : null}</div> : null}
  </div>;
}

function Inspector({ settings, update, focusPoint, setFocusPoint, focusPick, setFocusPick, routeProps, importProps }) {
  return <aside className="inspector" aria-label="地形参数">
    <Accordion icon={Dices} title="地形生成" defaultOpen={false}><TerrainImportPanel {...importProps} /></Accordion>
    <Accordion icon={Layers3} title="等高线规则"><RangeControl label="间隔密度" hint="极疏 — 极密" value={settings.contourDensity} min={4} max={64} onChange={(value) => update("contourDensity", value)} /><div className="stepper-row"><span>主线每 N 条细线</span><button onClick={() => update("majorEvery", Math.max(2, settings.majorEvery - 1))}>−</button><b>{settings.majorEvery}</b><button onClick={() => update("majorEvery", Math.min(12, settings.majorEvery + 1))}>＋</button></div><RangeControl label="主线粗细" value={settings.majorWidth} min={0.5} max={6} step={0.1} suffix=" px" onChange={(value) => update("majorWidth", value)} /><RangeControl label="细线粗细" value={settings.minorWidth} min={0.1} max={3} step={0.1} suffix=" px" onChange={(value) => update("minorWidth", value)} /><RangeControl label="线距系数" hint="小 = 密 · 大 = 疏" value={settings.contourSpacing} min={0.25} max={4} step={0.05} onChange={(value) => update("contourSpacing", value)} /><RangeControl label="线条平滑度" hint="原始 — 圆润" value={settings.contourSmoothness} min={0} max={4} onChange={(value) => update("contourSmoothness", value)} /></Accordion>
    <Accordion icon={Box} title="视觉材质"><MaterialControls settings={settings} update={update} /></Accordion>
    <Accordion icon={Route} title="路线标注"><RoutePanel {...routeProps} /></Accordion>
    <Accordion icon={Camera} title="相机光学"><RangeControl label="焦距" value={settings.focalLength} min={24} max={120} suffix=" mm" onChange={(value) => update("focalLength", value)} /><RangeControl label="光圈" value={settings.aperture} min={1.2} max={16} step={0.1} suffix=" f" onChange={(value) => update("aperture", value)} /><RangeControl label="对焦距离" value={focusPoint.y} min={0} max={1} step={0.01} onChange={(value) => setFocusPoint((point) => ({ ...point, y: value }))} /><RangeControl label="景深强度" value={settings.dofStrength} min={0} max={2.4} step={0.05} onChange={(value) => update("dofStrength", value)} /><button className={`focus-pick ${focusPick ? "active" : ""}`} onClick={() => setFocusPick(!focusPick)}><Focus size={16} />{focusPick ? "点击画布选择对焦点" : "画布取景点"}</button><div className="focus-diagram"><span>前景虚化</span><i style={{ left: `${focusPoint.y * 100}%` }} /><b>对焦平面</b><span>背景虚化</span></div></Accordion>
    <Accordion icon={Palette} title="外观"><ColorControl label="模型颜色" color={settings.modelColor} alpha={settings.modelAlpha} onColor={(value) => update("modelColor", value)} onAlpha={(value) => update("modelAlpha", value)} /><ColorControl label="等高线颜色" color={settings.contourColor} alpha={settings.contourAlpha} onColor={(value) => update("contourColor", value)} onAlpha={(value) => update("contourAlpha", value)} /><ColorControl label="背景颜色" color={settings.backgroundColor} alpha={settings.backgroundAlpha} onColor={(value) => update("backgroundColor", value)} onAlpha={(value) => update("backgroundAlpha", value)} allowTransparent /></Accordion>
  </aside>;
}

export function App() {
  const [preset, setPreset] = useState("mountain"); const [seed, setSeed] = useState(482917);
  const [terrain, setTerrain] = useState(() => createTerrain("mountain", TERRAIN_SIZE, 482917)); const [mode, setMode] = useState("3d");
  const [settings, setSettings] = useState(INITIAL_SETTINGS); const [activeTool, setActiveTool] = useState("orbit");
  const [brushSize, setBrushSize] = useState(24); const [brushStrength, setBrushStrength] = useState(1);
  const [focusPoint, setFocusPoint] = useState({ x: 0.37, y: 0.39 }); const [focusPick, setFocusPick] = useState(false);
  const [transparentExport, setTransparentExport] = useState(false); const [routePoints, setRoutePoints] = useState([]);
  const [routePlacement, setRoutePlacement] = useState(null); const [selectedRoutePointId, setSelectedRoutePointId] = useState(null);
  const [routeStyle, setRouteStyle] = useState(INITIAL_ROUTE_STYLE); const canvasRef = useRef(null);
  const [importFile, setImportFile] = useState(null);
  const [importOptions, setImportOptions] = useState({ mode: "contour", direction: "up", threshold: 0.2, invert: false });
  const [importStatus, setImportStatus] = useState({ kind: "idle", message: "闭合线越完整，生成的高程层级越准确。" });
  const [importBusy, setImportBusy] = useState(false);
  const stats = useMemo(() => terrainStats(terrain), [terrain]); const routePath = useMemo(() => findTerrainRoute(terrain, routePoints), [terrain, routePoints]);
  const update = (key, value) => setSettings((current) => ({ ...current, [key]: value }));
  const updateRouteStyle = (key, value) => setRouteStyle((current) => ({ ...current, [key]: value }));
  const updateImportOption = (key, value) => setImportOptions((current) => ({ ...current, [key]: value }));
  const choosePreset = (nextPreset) => { setPreset(nextPreset); setImportFile(null); setImportStatus({ kind: "idle", message: "闭合线越完整，生成的高程层级越准确。" }); setTerrain(createTerrain(nextPreset, TERRAIN_SIZE, seed)); };
  const randomize = () => { const nextSeed = Math.floor(100000 + Math.random() * 899999); const nextPreset = preset === "imported" ? "mountain" : preset; setSeed(nextSeed); setPreset(nextPreset); setImportFile(null); setTerrain(createTerrain(nextPreset, TERRAIN_SIZE, nextSeed)); };
  const addRoutePoint = (point) => { const id = `${point.type}-${Date.now()}`; const label = point.type === "start" ? "起点" : point.type === "end" ? "终点" : `途经点 ${routePoints.filter((item) => item.type === "via").length + 1}`; const nextPoint = { ...point, id, label }; setRoutePoints((current) => { if (point.type === "start") return [nextPoint, ...current.filter((item) => item.type !== "start")]; if (point.type === "end") return [...current.filter((item) => item.type !== "end"), nextPoint]; const end = current.find((item) => item.type === "end"); const rest = current.filter((item) => item.type !== "end"); return end ? [...rest, nextPoint, end] : [...rest, nextPoint]; }); setSelectedRoutePointId(id); };
  const routeProps = { points: routePoints, selectedId: selectedRoutePointId, setSelectedId: setSelectedRoutePointId, placement: routePlacement, setPlacement: setRoutePlacement, style: routeStyle, updateStyle: updateRouteStyle, onLabelChange: (id, label) => setRoutePoints((items) => items.map((item) => item.id === id ? { ...item, label } : item)), onDelete: (id) => { setRoutePoints((items) => removeRoutePoint(items, id)); setSelectedRoutePointId((current) => current === id ? null : current); }, onClear: () => { setRoutePoints([]); setSelectedRoutePointId(null); } };

  useEffect(() => {
    if (!importFile) return undefined;
    let cancelled = false;
    setImportBusy(true);
    setImportStatus({ kind: "idle", message: `正在解析 ${importFile.name}…` });
    terrainFromImageFile(importFile, { ...importOptions, size: TERRAIN_SIZE })
      .then((result) => {
        if (cancelled) return;
        if (importOptions.mode === "contour" && result.meta.maxDepth < 1) {
          throw new Error("没有识别到闭合等高线，请降低阈值或检查线条是否断开。");
        }
        setTerrain(result.terrain);
        setPreset("imported");
        setSeed(0);
        setRoutePoints([]);
        setSelectedRoutePointId(null);
        setFocusPoint({ x: 0.5, y: 0.5 });
        setImportStatus({
          kind: "success",
          message: importOptions.mode === "contour"
            ? `识别到 ${result.meta.maxDepth} 个相对高程层级，可继续塑形和切换材质。`
            : "灰度高度已转换；白色为高处，黑色为低处。",
        });
      })
      .catch((error) => {
        if (!cancelled) setImportStatus({ kind: "error", message: error instanceof Error ? error.message : "图片解析失败。" });
      })
      .finally(() => { if (!cancelled) setImportBusy(false); });
    return () => { cancelled = true; };
  }, [importFile, importOptions.mode, importOptions.direction, importOptions.threshold, importOptions.invert]);

  const importProps = { options: importOptions, updateOption: updateImportOption, onFile: setImportFile, status: importStatus, busy: importBusy, fileName: importFile?.name || "" };

  return <main className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark"><Mountain size={21} /></span><strong>Terrain Atelier</strong><span className="document-name">地形创作—01</span></div><div className="history-actions"><button title="撤销"><Undo2 size={17} /></button><button title="重做"><Redo2 size={17} /></button><button onClick={randomize}><Dices size={17} />随机种子 <b>{seed}</b></button></div><ModeSwitch mode={mode} onChange={setMode} /><div className="export-actions"><label className="toggle-row">透明背景<input type="checkbox" checked={transparentExport} onChange={(event) => setTransparentExport(event.target.checked)} /><span /></label><button className="primary-button" onClick={() => canvasRef.current?.exportPNG(`terrain-${preset}-${mode}.png`)}><Download size={17} />导出 PNG</button></div></header>
    <section className="workspace"><div className={`stage ${focusPick || routePlacement ? "targeting" : ""}`}>
      <TerrainCanvas ref={canvasRef} terrain={terrain} mode={mode} settings={settings} transparent={transparentExport} activeTool={activeTool} brushSize={brushSize} brushStrength={brushStrength} focusPoint={focusPoint} focusPick={focusPick} onFocusChange={(point) => { setFocusPoint(point); setFocusPick(false); }} onSculpt={(x, z, radius, strength, tool) => setTerrain((current) => sculptTerrain(current, x, z, radius, strength, tool))} routePath={routePath} routePoints={routePoints} routeStyle={routeStyle} routePlacement={routePlacement} onRouteAdd={(point) => { addRoutePoint(point); if (point.type !== "via") setRoutePlacement(null); }} />
      <button className="mini-map" onClick={() => setMode("2d")} aria-label="打开二维等高线"><span>等高线平面</span><TerrainCanvas terrain={terrain} mode="2d" settings={{ ...settings, backgroundColor: "#071022", backgroundAlpha: 1, contourColor: "#dce6ff" }} focusPoint={focusPoint} routePath={routePath} routePoints={routePoints} routeStyle={routeStyle} interactive={false} /></button>
      {routePlacement ? <div className="placement-banner"><MapPin size={16} />点击地形放置{routePlacement === "start" ? "起点" : routePlacement === "end" ? "终点" : "途经点"}</div> : null}{focusPick ? <div className="placement-banner"><Focus size={16} />点击模型选择对焦平面</div> : null}
      <div className="bottom-controls"><div className="preset-strip"><div className="strip-title">地形预设</div><div className="preset-list">{PRESETS.map((item) => <PresetThumb key={item.id} preset={item} selected={item.id === preset} settings={settings} onSelect={() => choosePreset(item.id)} />)}</div></div><div className="sculpt-strip"><div className="tool-list">{TOOLS.map(({ id, name, icon: Icon }) => <button key={id} className={activeTool === id ? "active" : ""} onClick={() => { setActiveTool(id); setRoutePlacement(null); setFocusPick(false); }}><Icon size={18} /><span>{name}</span></button>)}</div><div className="brush-controls"><RangeControl label="笔刷大小" value={brushSize} min={6} max={60} suffix=" m" onChange={setBrushSize} /><RangeControl label="强度" value={brushStrength} min={0.2} max={2} step={0.1} onChange={setBrushStrength} /></div></div></div>
    </div><Inspector settings={settings} update={update} focusPoint={focusPoint} setFocusPoint={setFocusPoint} focusPick={focusPick} setFocusPick={(value) => { setFocusPick(value); if (value) setRoutePlacement(null); }} routeProps={routeProps} importProps={importProps} /></section>
    <footer className="statusbar"><span><Hand size={14} />左键浏览/塑形 · 右键旋转 · 滚轮缩放 · Shift 平移</span><span>范围 58.9 × 58.9 m</span><span>最高点 {(stats.max * 58.9).toFixed(1)} m</span><span>平均高度 {(stats.avg * 58.9).toFixed(1)} m</span><span>路径节点 {routePath.length}</span></footer>
  </main>;
}
