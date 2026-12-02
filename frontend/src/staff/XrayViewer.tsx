import { AnimatePresence, motion } from "motion/react";
import { Layers, Hash, Minus, Plus, Maximize, SlidersHorizontal } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { Box, Study } from "../lib/api";
import { imageUrl } from "../lib/api";
import { kind } from "../lib/dental";

export interface ViewerHandle { focusBox(b: Box): void; fit(): void; zoomBy(f: number): void }

interface Props {
  study: Study;
  active: number | null;
  selectedTooth: number | null;
  hover: number | null;
  fresh: boolean;
  onSelect(id: number): void;
  onHover(id: number | null): void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const XrayViewer = forwardRef<ViewerHandle, Props>(function XrayViewer({ study, active, selectedTooth, hover, fresh, onSelect, onHover }, ref) {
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
  const W = study.width, H = study.height;

  // Only the image is scaled; the overlay's viewBox follows it, so outlines and text stay sharp at any zoom.
  function apply() {
    const frame = frameRef.current, img = imgRef.current, svg = svgRef.current;
    if (!frame || !img || !svg) return;
    const { s, x, y } = zoom.current, r = frame.getBoundingClientRect();
    if (!r.width || !r.height) return; // image not laid out yet; onLoad runs this again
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

  const handle: ViewerHandle = {
    fit: () => zoomTo({ s: 1, x: 0, y: 0 }),
    zoomBy: (f) => { const r = frameRef.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, f, true); },
    focusBox: (b) => {
      const r = frameRef.current!.getBoundingClientRect();
      const s = clamp(Math.min(0.3 / (b[2] - b[0]), 0.5 / (b[3] - b[1])), 1, 5);
      zoomTo({ s, x: r.width / 2 - ((b[0] + b[2]) / 2) * r.width * s, y: r.height / 2 - ((b[1] + b[3]) / 2) * r.height * s });
    },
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

  const focusOn = active != null || selectedTooth != null;
  return (
    <div className="film-card">
      <div className="film-frame" data-lenis-prevent ref={frameRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={endDrag} onPointerCancel={endDrag} onDoubleClick={onDoubleClick}>
        <img ref={imgRef} src={imageUrl(study.image_file)} alt="Panoramic X-ray" draggable={false} onLoad={() => apply()}
          style={{ filter: `brightness(${look.brightness}%) contrast(${look.contrast}%)${look.invert ? " invert(1)" : ""}` }} />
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
        </svg>
      </div>

      <div className="film-toolbar" role="toolbar" aria-label="X-ray tools">
        <button className="icon-btn" aria-pressed={showFindings} aria-label="Show findings" title="Findings" onClick={() => setShowFindings((v) => !v)}><Layers /></button>
        <button className="icon-btn" aria-pressed={showTeeth} aria-label="Show tooth numbers" title="Tooth numbers" onClick={() => setShowTeeth((v) => !v)}><Hash /></button>
        <span className="sep" />
        <button className="icon-btn" aria-label="Zoom out" onClick={() => handle.zoomBy(1 / 1.5)}><Minus /></button>
        <span className="level num" ref={levelRef}>100%</span>
        <button className="icon-btn" aria-label="Zoom in" onClick={() => handle.zoomBy(1.5)}><Plus /></button>
        <button className="icon-btn" aria-label="Fit to frame" title="Fit (0)" onClick={handle.fit}><Maximize /></button>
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
      </div>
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
