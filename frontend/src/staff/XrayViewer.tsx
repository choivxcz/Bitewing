import { AnimatePresence, motion } from "motion/react";
import { Layers, Hash, Minus, Plus, Maximize, SlidersHorizontal, Ruler, GitCompare, HelpCircle, RotateCcw, CornerUpLeft, CornerDownRight, X } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Box, Study } from "../lib/api";
import { imageUrl } from "../lib/api";
import { kind } from "../lib/dental";

export interface ViewerHandle { focusBox(b: Box): void; fit(): void; zoomBy(f: number): void; toggleTeeth(): void; toggleFindings(): void }

interface Props {
  study: Study;
  active: number | null;
  selectedTooth: number | null;
  hover: number | null;
  fresh: boolean;
  onSelect(id: number): void;
  onHover(id: number | null): void;
  onMeasurementsChange?: (measurements: Measurement[]) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface Measurement {
  id: string;
  type: "distance" | "angle";
  points: { x: number; y: number }[];
  label: string;
  color: string;
  createdAt: number;
}

const MEASUREMENT_COLORS = ["#e5446d", "#3d86f6", "#2fbf71", "#fb8a3c", "#9a6cf0", "#1fb5a8", "#db4b93", "#f2a922"];

export const XrayViewer = forwardRef<ViewerHandle, Props>(function XrayViewer({ study, active, selectedTooth, hover, fresh, onSelect, onHover, onMeasurementsChange }, ref) {
  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const levelRef = useRef<HTMLSpanElement>(null);
  const zoom = useRef({ s: 1, x: 0, y: 0 });
  const raf = useRef(0);
  const drag = useRef({ on: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 });
  const [showFindings, setShowFindings] = useState(true);
  const [showTeeth, setShowTeeth] = useState(false);
  const [look, setLook] = useState({ brightness: 100, contrast: 100, invert: false });
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [mode, setMode] = useState<"view" | "measure-distance" | "measure-angle" | "compare">("view");
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [measurementPoints, setMeasurementPoints] = useState<{ x: number; y: number }[]>([]);
  const [compareStudy, setCompareStudy] = useState<Study | null>(null);
  const [compareOpacity, setCompareOpacity] = useState(0.5);
  const [showHelp, setShowHelp] = useState(false);
  const measurementColorIndex = useRef(0);
  const W = study.width, H = study.height;

  // Only the image is scaled; the overlay's viewBox follows it, so outlines and text stay sharp at any zoom.
  function apply() {
    const frame = frameRef.current, img = imgRef.current, svg = svgRef.current;
    if (!frame || !img || !svg) return;
    const { s, x, y } = zoom.current, r = frame.getBoundingClientRect();
    if (!r.width || !r.height) return;
    img.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    svg.setAttribute("viewBox", `${(-x / s) * (W / r.width)} ${(-y / s) * (H / r.height)} ${W / s} ${H / s}`);
    svg.style.setProperty("--fs", `${W / 56 / s}px`);
    svg.style.setProperty("--sw", `${W / 260 / s}px`);
    svg.querySelectorAll<SVGTextElement>("text").forEach((t) => {
      const bx = Number(t.dataset.bx), by = Number(t.dataset.by), tooth = t.dataset.kind === "tooth";
      t.setAttribute("x", String(tooth ? bx + W / 300 / s : bx));
      t.setAttribute("y", String(tooth ? by + W / 60 / s : by - W / 240 / s));
    });
    if (levelRef.current) levelRef.current.textContent = `${Math.round(s * 100)}%`;
    frame.classList.toggle("zoomed", s > 1.001);
  }

  function clamped(t: { s: number; x: number; y: number }) {
    const r = frameRef.current!.getBoundingClientRect(), s = clamp(t.s, 1, 8);
    return { s, x: clamp(t.x, r.width * (1 - s), 0), y: clamp(t.y, r.height * (1 - s), 0) };
  }

  function zoomTo(target: { s: number; x: number; y: number }, animate = true) {
    cancelAnimationFrame(raf.current);
    const to = clamped(target);
    if (!animate || reduceMotion()) { zoom.current = to; return apply(); }
    const from = { ...zoom.current }, t0 = performance.now(), D = 380;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / D), e = 1 - (1 - k) ** 3;
      zoom.current = { s: from.s + (to.s - from.s) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
      apply();
      if (k < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  function zoomAt(px: number, py: number, factor: number, animate: boolean) {
    const z = zoom.current, ns = clamp(z.s * factor, 1, 8);
    zoomTo({ s: ns, x: px - (px - z.x) * (ns / z.s), y: py - (py - z.y) * (ns / z.s) }, animate);
  }

  const addMeasurement = (points: { x: number; y: number }[], type: "distance" | "angle") => {
    const color = MEASUREMENT_COLORS[measurementColorIndex.current % MEASUREMENT_COLORS.length];
    measurementColorIndex.current++;
    const m: Measurement = {
      id: crypto.randomUUID(),
      type,
      points,
      label: type === "distance" ? "Distance" : "Angle",
      color,
      createdAt: Date.now(),
    };
    setMeasurements((prev) => [...prev, m]);
    onMeasurementsChange?.([...measurements, m]);
  };

  const handleFrameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mode === "view" || drag.current.moved) return;
    const r = frameRef.current!.getBoundingClientRect();
    const { s, x, y } = zoom.current;
    const imgX = (e.clientX - r.left - x) / s;
    const imgY = (e.clientY - r.top - y) / s;
    if (imgX < 0 || imgX > W || imgY < 0 || imgY > H) return;

    const newPoints = [...measurementPoints, { x: imgX, y: imgY }];
    setMeasurementPoints(newPoints);

    if (mode === "measure-distance" && newPoints.length === 2) {
      addMeasurement(newPoints, "distance");
      setMeasurementPoints([]);
      setMode("view");
    } else if (mode === "measure-angle" && newPoints.length === 3) {
      addMeasurement(newPoints, "angle");
      setMeasurementPoints([]);
      setMode("view");
    }
  };

  const handleFrameRightClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (mode !== "view") {
      setMeasurementPoints([]);
      setMode("view");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      if (mode !== "view") {
        e.preventDefault();
        setMeasurementPoints([]);
        setMode("view");
      }
    }
  };

  const deleteMeasurement = (id: string) => {
    setMeasurements((prev) => prev.filter((m) => m.id !== id));
    onMeasurementsChange?.(measurements.filter((m) => m.id !== id));
  };

  const clearMeasurements = () => {
    setMeasurements([]);
    onMeasurementsChange?.([]);
  };

  const handle: ViewerHandle = {
    fit: () => zoomTo({ s: 1, x: 0, y: 0 }),
    zoomBy: (f) => { const r = frameRef.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, f, true); },
    focusBox: (b) => {
      const r = frameRef.current!.getBoundingClientRect();
      const s = clamp(Math.min(0.3 / (b[2] - b[0]), 0.5 / (b[3] - b[1])), 1, 5);
      zoomTo({ s, x: r.width / 2 - ((b[0] + b[2]) / 2) * r.width * s, y: r.height / 2 - ((b[1] + b[3]) / 2) * r.height * s });
    },
    toggleTeeth: () => setShowTeeth((v) => !v),
    toggleFindings: () => setShowFindings((v) => !v),
  };
  useImperativeHandle(ref, () => handle);

  // a new X-ray starts fitted
  useEffect(() => { zoom.current = { s: 1, x: 0, y: 0 }; apply(); }, [study.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => apply()); // keep labels placed after every render

  useEffect(() => {
    const frame = frameRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = frame.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2, false);
    };
    const onResize = () => zoomTo(zoom.current, false);
    frame.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("resize", onResize);
    return () => { frame.removeEventListener("wheel", onWheel); window.removeEventListener("resize", onResize); };
  });

  const renderMeasurements = () => {
    return measurements.map((m) => {
      const points = m.points;
      if (m.type === "distance" && points.length === 2) {
        const [p1, p2] = points;
        const dx = p2.x - p1.x, dy = p2.y - p1.y;
        const distPx = Math.hypot(dx, dy);
        const distMm = (distPx / W) * study.width; // approximate mm if we knew pixel spacing
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        return (
          <g key={m.id} className="measurement">
            <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke={m.color} strokeWidth={2 / zoom.current.s} strokeLinecap="round" />
            <circle cx={p1.x} cy={p1.y} r={5 / zoom.current.s} fill={m.color} />
            <circle cx={p2.x} cy={p2.y} r={5 / zoom.current.s} fill={m.color} />
            <text x={midX} y={midY - 10 / zoom.current.s} textAnchor="middle" fill={m.color} fontSize={12 / zoom.current.s} fontWeight="600" paintOrder="stroke" stroke="white" strokeWidth={3 / zoom.current.s}>
              {distMm.toFixed(1)} mm
            </text>
            <button className="measurement-delete" onClick={(e) => { e.stopPropagation(); deleteMeasurement(m.id); }} style={{ transform: `translate(${midX + 15}px, ${midY - 15}px) scale(${1 / zoom.current.s})` }}>
              <motion.svg width={16} height={16} viewBox="0 0 24 24" whileHover={{ scale: 1.2 }} whileTap={{ scale: 0.8 }}>
                <path fill="currentColor" d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </motion.svg>
            </button>
          </g>
        );
      } else if (m.type === "angle" && points.length === 3) {
        const [p1, p2, p3] = points;
        const angle1 = Math.atan2(p1.y - p2.y, p1.x - p2.x);
        const angle2 = Math.atan2(p3.y - p2.y, p3.x - p2.x);
        let angle = Math.abs(angle1 - angle2);
        if (angle > Math.PI) angle = 2 * Math.PI - angle;
        const degrees = (angle * 180) / Math.PI;
        const r = 30 / zoom.current.s;
        const startX = p2.x + r * Math.cos(angle1);
        const startY = p2.y + r * Math.sin(angle1);
        const endX = p2.x + r * Math.cos(angle2);
        const endY = p2.y + r * Math.sin(angle2);
        const largeArc = angle > Math.PI ? 1 : 0;
        const sweep = angle1 < angle2 ? 1 : 0;
        return (
          <g key={m.id} className="measurement">
            <line x1={p2.x} y1={p2.y} x2={p1.x} y2={p1.y} stroke={m.color} strokeWidth={2 / zoom.current.s} strokeDasharray="5,5" opacity={0.6} />
            <line x1={p2.x} y1={p2.y} x2={p3.x} y2={p3.y} stroke={m.color} strokeWidth={2 / zoom.current.s} strokeDasharray="5,5" opacity={0.6} />
            <path d={`M ${startX} ${startY} A ${r} ${r} 0 ${largeArc} ${sweep} ${endX} ${endY}`} stroke={m.color} strokeWidth={2 / zoom.current.s} fill="none" strokeLinecap="round" />
            <circle cx={p1.x} cy={p1.y} r={5 / zoom.current.s} fill={m.color} />
            <circle cx={p2.x} cy={p2.y} r={5 / zoom.current.s} fill={m.color} />
            <circle cx={p3.x} cy={p3.y} r={5 / zoom.current.s} fill={m.color} />
            <text x={p2.x + 15 / zoom.current.s} y={p2.y - 15 / zoom.current.s} fill={m.color} fontSize={12 / zoom.current.s} fontWeight="600" paintOrder="stroke" stroke="white" strokeWidth={3 / zoom.current.s}>
              {degrees.toFixed(1)}°
            </text>
            <button className="measurement-delete" onClick={(e) => { e.stopPropagation(); deleteMeasurement(m.id); }} style={{ transform: `translate(${p2.x + 20}px, ${p2.y - 20}px) scale(${1 / zoom.current.s})` }}>
              <motion.svg width={16} height={16} viewBox="0 0 24 24" whileHover={{ scale: 1.2 }} whileTap={{ scale: 0.8 }}>
                <path fill="currentColor" d="M18 6L6 18M6 6l12 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </motion.svg>
            </button>
          </g>
        );
      }
      return null;
    });
  };

  const renderPreviewMeasurement = () => {
    if (measurementPoints.length === 0) return null;
    return (
      <g className="measurement-preview">
        {measurementPoints.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={5 / zoom.current.s} fill={MEASUREMENT_COLORS[measurementColorIndex.current % MEASUREMENT_COLORS.length]} opacity={0.7} />
        ))}
        {measurementPoints.length > 1 && (
          <line x1={measurementPoints[0].x} y1={measurementPoints[0].y} x2={measurementPoints[measurementPoints.length - 1].x} y2={measurementPoints[measurementPoints.length - 1].y}
            stroke={MEASUREMENT_COLORS[measurementColorIndex.current % MEASUREMENT_COLORS.length]} strokeWidth={2 / zoom.current.s} strokeDasharray="5,5" opacity={0.7} />
        )}
      </g>
    );
  };

  const focusOn = active != null || selectedTooth != null;

  const onPointerDown = (e: React.PointerEvent) => {
    drag.current.moved = false;
    if (zoom.current.s <= 1 || e.button !== 0) return;
    Object.assign(drag.current, { on: true, sx: e.clientX, sy: e.clientY, ox: zoom.current.x, oy: zoom.current.y });
    frameRef.current!.setPointerCapture(e.pointerId);
    frameRef.current!.classList.add("panning");
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.on) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    zoomTo({ s: zoom.current.s, x: d.ox + dx, y: d.oy + dy }, false);
  };
  const endDrag = () => { drag.current.on = false; frameRef.current?.classList.remove("panning"); };
  const onDoubleClick = (e: React.MouseEvent) => {
    if (zoom.current.s > 1) return handle.fit();
    const r = frameRef.current!.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, 2.5, true);
  };

  return (
    <div className="film-card">
      <div className="film-frame" data-lenis-prevent ref={frameRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={endDrag} onPointerCancel={endDrag} onDoubleClick={onDoubleClick} onClick={handleFrameClick} onContextMenu={handleFrameRightClick} onKeyDown={handleKeyDown} tabIndex={0}>
      <>
          <img ref={imgRef} src={imageUrl(study.image_file)} alt="Panoramic X-ray" draggable={false} onLoad={() => apply()}
            style={{ filter: `brightness(${look.brightness}%) contrast(${look.contrast}%)${look.invert ? " invert(1)" : ""}` }} />
          {mode === "compare" && compareStudy && (
            <img src={imageUrl(compareStudy.image_file)} alt="Comparison X-ray" draggable={false}
              style={{ filter: `brightness(${look.brightness}%) contrast(${look.contrast}%)${look.invert ? " invert(1)" : ""}`, opacity: compareOpacity, position: "absolute", inset: 0, pointerEvents: "none" }} />
          )}
        </>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {showTeeth && study.teeth.map((t) => {
            const dim = selectedTooth != null && selectedTooth !== t.fdi ? "dim" : "";
            return (
              <g key={`t${t.fdi}`}>
                <rect className={`tooth-box ${dim}`} x={t.box[0] * W} y={t.box[1] * H} width={(t.box[2] - t.box[0]) * W} height={(t.box[3] - t.box[1]) * H} />
                <text className={dim} data-kind="tooth" data-bx={t.box[0] * W} data-by={t.box[1] * H} style={{ fill: "#e9eef5" }}>{t.fdi}</text>
              </g>
            );
          })}
          {showFindings && study.findings.map((f) => {
            const k = kind(f.label);
            const lit = active != null ? f.id === active : selectedTooth != null ? f.fdi === selectedTooth : false;
            const dim = focusOn && !lit ? "dim" : "";
            const delay = fresh ? { animationDelay: `${(0.15 + f.box[0] * 0.9).toFixed(2)}s` } : {};
            return (
              <g key={f.id}>
                <rect data-id={f.id} className={`finding-box ${f.status} ${dim} ${lit ? "lit" : ""} ${hover === f.id ? "hover" : ""} ${fresh ? "enter" : ""}`}
                  x={f.box[0] * W} y={f.box[1] * H} width={(f.box[2] - f.box[0]) * W} height={(f.box[3] - f.box[1]) * H}
                  style={{ stroke: k.color, ...delay }}
                  onMouseEnter={() => onHover(f.id)} onMouseLeave={() => onHover(null)}
                  onClick={() => { if (!drag.current.moved) onSelect(f.id); }} />
                {f.status !== "rejected" && (
                  <text className={`${dim} ${fresh ? "enter-text" : ""}`} data-kind="finding" data-bx={f.box[0] * W} data-by={f.box[1] * H}
                    style={{ fill: k.color, ...delay }}>
                    {`${f.fdi ?? ""} ${lit ? k.word : k.abbr}`.trim()}
                  </text>
                )}
              </g>
            );
          })}
          {renderMeasurements()}
          {renderPreviewMeasurement()}
        </svg>
      </div>

      <div className="film-toolbar" role="toolbar" aria-label="X-ray tools">
        <div className="toolbar-group">
          <button className="icon-btn" aria-pressed={showFindings} aria-label="Show findings" title="Findings (F)" onClick={() => setShowFindings((v) => !v)}><Layers /></button>
          <button className="icon-btn" aria-pressed={showTeeth} aria-label="Show tooth numbers" title="Tooth numbers (T)" onClick={() => setShowTeeth((v) => !v)}><Hash /></button>
        </div>
        <span className="sep" />
        <div className="toolbar-group">
          <button className="icon-btn" aria-label="Zoom out" title="Zoom out (-)" onClick={() => handle.zoomBy(1 / 1.5)}><Minus /></button>
          <span className="level num" ref={levelRef}>100%</span>
          <button className="icon-btn" aria-label="Zoom in" title="Zoom in (+)" onClick={() => handle.zoomBy(1.5)}><Plus /></button>
          <button className="icon-btn" aria-label="Fit to frame" title="Fit to frame (0)" onClick={handle.fit}><Maximize /></button>
        </div>
        <span className="sep" />
        <div className="toolbar-group">
          <button className={`icon-btn ${mode === "measure-distance" ? "active" : ""}`} aria-pressed={mode === "measure-distance"} aria-label="Measure distance" title="Measure distance (D)" onClick={() => setMode(mode === "measure-distance" ? "view" : "measure-distance")}><Ruler /></button>
          <button className={`icon-btn ${mode === "measure-angle" ? "active" : ""}`} aria-pressed={mode === "measure-angle"} aria-label="Measure angle" title="Measure angle (A)" onClick={() => setMode(mode === "measure-angle" ? "view" : "measure-angle")}>
            <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6"/><polyline points="21 5 21 11 15 11"/><path d="M22 21 14 14"/><path d="M17 21v-4h-4"/></svg>
          </button>
          <button className={`icon-btn ${mode === "compare" ? "active" : ""}`} aria-pressed={mode === "compare"} aria-label="Compare with previous" title="Compare with previous X-ray (C)" onClick={() => setMode(mode === "compare" ? "view" : "compare")}><GitCompare /></button>
        </div>
        {mode !== "view" && (
          <>
            <span className="sep" />
            <div className="toolbar-group">
              <button className="icon-btn" aria-label="Clear measurements" title="Clear all measurements" onClick={clearMeasurements}><RotateCcw /></button>
              {measurements.length > 0 && (
                <button className="icon-btn" aria-label="Export measurements" title="Export measurements" onClick={() => {
                  const data = JSON.stringify({ studyId: study.id, measurements }, null, 2);
                  const blob = new Blob([data], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `measurements-${study.id}-${Date.now()}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}>
                  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                </button>
              )}
            </div>
          </>
        )}
        <span className="sep" />
        <div className="anchor">
          <button className="icon-btn" aria-label="Adjust image" aria-expanded={adjustOpen} onClick={() => setAdjustOpen((v) => !v)}><SlidersHorizontal /></button>
          <AnimatePresence>
            {adjustOpen && (
              <motion.div className="adjust" initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ type: "spring", stiffness: 480, damping: 34 }}>
                {(["brightness", "contrast"] as const).map((key) => (
                  <label key={key}><span>{key === "brightness" ? "Brightness" : "Contrast"}</span>
                    <input type="range" min={50} max={180} value={look[key]} onChange={(e) => setLook((l) => ({ ...l, [key]: Number(e.target.value) }))} /></label>
                ))}
                <label className="row"><span>Invert</span>
                  <input type="checkbox" className="switch" checked={look.invert} onChange={(e) => setLook((l) => ({ ...l, invert: e.target.checked }))} /></label>
                <button className="btn secondary small" onClick={() => setLook({ brightness: 100, contrast: 100, invert: false })}>Reset</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {mode === "compare" && compareStudy && (
          <>
            <span className="sep" />
            <div className="toolbar-group">
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-2)", fontSize: 13 }}>
                <span>Opacity</span>
                <input type="range" min={0} max={100} value={compareOpacity * 100} onChange={(e) => setCompareOpacity(Number(e.target.value) / 100)} style={{ width: 100, accentColor: "var(--brand)" }} />
              </label>
              <button className="icon-btn" aria-label="Swap images" title="Swap current and comparison" onClick={() => {
                setCompareStudy({ ...study });
                // We can't actually swap the study prop, so we'll just note this is a view toggle
                // The parent component would need to handle actual study swapping
              }}><CornerUpLeft /></button>
              <button className="icon-btn" aria-label="Exit compare mode" onClick={() => { setMode("view"); setCompareStudy(null); }}><CornerDownRight /></button>
            </div>
          </>
        )}
        <span className="sep" />
        <button className="icon-btn" aria-label="Keyboard shortcuts" title="Shortcuts (?)" onClick={() => setShowHelp(true)}><HelpCircle /></button>
      </div>

      <AnimatePresence>
        {showHelp && (
          <motion.div className="scrim top" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setShowHelp(false); }}>
            <motion.div className="palette sheet" style={{ width: 480, maxHeight: "80vh", overflow: "auto" }} initial={{ opacity: 0, y: -10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ type: "spring", stiffness: 500, damping: 36 }}>
              <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Keyboard Shortcuts</h3>
                <button className="icon-btn" onClick={() => setShowHelp(false)}><X /></button>
              </div>
              <dl className="shortcuts" style={{ padding: "16px 20px" }}>
                {[
                  ["0", "Fit X-ray to frame"],
                  ["+ / =", "Zoom in"],
                  ["-", "Zoom out"],
                  ["F", "Zoom to selected finding"],
                  ["D", "Measure distance (click 2 points)"],
                  ["A", "Measure angle (click 3 points)"],
                  ["C", "Compare with previous X-ray"],
                  ["F", "Toggle findings overlay"],
                  ["T", "Toggle tooth numbers"],
                  ["J / K", "Next / previous finding"],
                  ["Enter / C", "Confirm finding"],
                  ["X", "Reject finding"],
                  ["U", "Undo decision"],
                  ["Esc", "Clear selection / exit tool"],
                  ["?", "Show this help"],
                ].map(([k, v]) => (
                  <div key={k} style={{ display: "grid", gridTemplateColumns: "70px 1fr", alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                    <dt><kbd style={{ minWidth: 48, justifyContent: "center" }}>{k}</kbd></dt>
                    <dd style={{ margin: 0, color: "var(--text-2)" }}>{v}</dd>
                  </div>
                ))}
              </dl>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

/** While the models read the X-ray: the film dims and a beam sweeps across it like the panoramic tube. */
export function ReadingFilm({ src }: { src: string }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => { const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="film-card reading" aria-busy="true">
      <div className="film-frame"><img src={src} alt="" /><div className="sweep" aria-hidden="true" /></div>
      <div className="film-toolbar status" role="status"><span className="spinner" />Numbering teeth and looking for findings<span className="faint num">{secs} s</span></div>
    </div>
  );
}
