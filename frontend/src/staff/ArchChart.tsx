import { motion } from "motion/react";
import { useMemo, useState } from "react";
import type { Finding, Study } from "../lib/api";
import { FINDING_ORDER, capitalize, kind, toothName } from "../lib/dental";

// Teeth laid out along two arches, the way a dentist sees them looking into the mouth.
// Upper arch on top (incisors at the top), lower arch below (incisors at the bottom).
// Patient's right is on the viewer's left, as on every dental chart.
const CX = 210, RX = 170, RY = 122, CY_UP = 176, CY_LO = 214;
const WIDTH: Record<number, number> = { 1: 22, 2: 18, 3: 21, 4: 20, 5: 20, 6: 29, 7: 27, 8: 25 };
const DEPTH: Record<number, number> = { 1: 16, 2: 14, 3: 18, 4: 21, 5: 21, 6: 27, 7: 25, 8: 22 };
const GAP = 3;

interface Placed { fdi: number; x: number; y: number; rot: number; w: number; d: number; lx: number; ly: number }

function arch(order: number[], upper: boolean): Placed[] {
  const sizes = order.map((f) => WIDTH[f % 10] + GAP);
  const total = sizes.reduce((a, b) => a + b, 0);
  const start = 176, end = 4; // degrees along the arch
  let run = 0;
  return order.map((fdi, i) => {
    const mid = run + sizes[i] / 2;
    run += sizes[i];
    const th = ((start + (end - start) * (mid / total)) * Math.PI) / 180;
    const cy = upper ? CY_UP : CY_LO, sign = upper ? -1 : 1;
    const x = CX + RX * Math.cos(th), y = cy + sign * RY * Math.sin(th);
    const rot = (Math.atan2(-sign * RY * Math.cos(th), RX * Math.sin(th)) * 180) / Math.PI;
    const nx = x - CX, ny = y - cy, len = Math.hypot(nx, ny) || 1, out = DEPTH[fdi % 10] / 2 + 12;
    return { fdi, x, y, rot, w: WIDTH[fdi % 10], d: DEPTH[fdi % 10], lx: x + (nx / len) * out, ly: y + (ny / len) * out };
  });
}
const range = (q: number, reverse: boolean) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => q * 10 + n)[reverse ? "reverse" : "slice"]();
const UPPER = arch([...range(1, true), ...range(2, false)], true);
const LOWER = arch([...range(4, true), ...range(3, false)], false);

export function ArchChart({ study, selectedTooth, onSelectTooth, center }: {
  study: Study; selectedTooth: number | null; onSelectTooth(fdi: number): void; center?: React.ReactNode;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const seen = useMemo(() => new Set(study.teeth.map((t) => t.fdi)), [study.teeth]);
  const byTooth = useMemo(() => {
    const m = new Map<number, Finding[]>();
    for (const f of study.findings) {
      if (f.status === "rejected" || f.fdi == null) continue;
      m.set(f.fdi, [...(m.get(f.fdi) ?? []), f].sort((a, b) => FINDING_ORDER.indexOf(a.label) - FINDING_ORDER.indexOf(b.label)));
    }
    return m;
  }, [study.findings]);

  const info = hovered ?? selectedTooth;
  const infoFindings = info != null ? byTooth.get(info) ?? [] : [];

  return (
    <div className="arch">
      <div className="arch-figure">
        <svg viewBox="0 18 420 362" role="group" aria-label="Tooth chart, patient's right on the left">
          <text className="arch-side" x={4} y={199}>R</text>
          <text className="arch-side" x={416} y={199} textAnchor="end">L</text>
          {[...UPPER, ...LOWER].map((t) => {
            const fs = byTooth.get(t.fdi) ?? [];
            const top = fs[0], k = top ? kind(top.label) : null;
            const state = top ? (top.status === "confirmed" ? "confirmed" : "pending") : seen.has(t.fdi) ? "healthy" : "unseen";
            const selected = selectedTooth === t.fdi;
            const label = `Tooth ${t.fdi}, ${toothName(t.fdi)}${fs.length ? `: ${fs.map((f) => kind(f.label).word).join(", ")}` : seen.has(t.fdi) ? "" : ", not seen on this X-ray"}`;
            return (
              <g key={t.fdi} className={`arch-tooth ${state}${selected ? " selected" : ""}`} role="button" tabIndex={0} aria-pressed={selected} aria-label={label}
                onClick={() => onSelectTooth(t.fdi)} onMouseEnter={() => setHovered(t.fdi)} onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(t.fdi)} onBlur={() => setHovered(null)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectTooth(t.fdi); } }}
                style={k ? ({ ["--hue" as string]: k.color } as React.CSSProperties) : undefined}>
                <g transform={`rotate(${t.rot} ${t.x} ${t.y})`}>
                  <motion.rect x={t.x - t.w / 2} y={t.y - t.d / 2} width={t.w} height={t.d} rx={Math.min(t.w, t.d) * 0.42}
                    animate={{ scale: selected ? 1.22 : 1 }} style={{ transformBox: "fill-box", transformOrigin: "center" }}
                    transition={{ type: "spring", stiffness: 500, damping: 26 }} />
                </g>
                <text x={t.lx} y={t.ly + 3.5} textAnchor="middle">{t.fdi}</text>
              </g>
            );
          })}
        </svg>
        {center && <div className="arch-center">{center}</div>}
      </div>
      <p className="arch-info" aria-live="polite">
        {info == null ? <span className="faint">Point at a tooth to see what was found. Select one to find it on the X-ray.</span> : (
          <><b>Tooth {info}</b>, {toothName(info)}{infoFindings.length
            ? <>: {infoFindings.map((f) => `${kind(f.label).word.toLowerCase()}${f.status === "confirmed" ? " (confirmed)" : ""}`).join(", ")}</>
            : seen.has(info) ? <>: nothing found</> : <>: not seen on this X-ray</>}</>
        )}
      </p>
      <ul className="arch-key">
        <li><span className="key-swatch confirmed" />Confirmed</li>
        <li><span className="key-swatch pending" />Waiting for review</li>
        <li><span className="key-swatch healthy" />Nothing found</li>
        <li><span className="key-swatch unseen" />Not seen</li>
      </ul>
    </div>
  );
}

/** The review ring: fills as the dentist decides on each finding. */
export function ReviewRing({ total, confirmed, rejected, size = 132 }: { total: number; confirmed: number; rejected: number; size?: number }) {
  const r = 52, c = 2 * Math.PI * r;
  const decided = confirmed + rejected;
  const fc = total ? confirmed / total : 0, fr = total ? rejected / total : 0;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={r} className="ring-track" />
        <motion.circle cx="60" cy="60" r={r} className="ring-confirmed" strokeDasharray={c} transform="rotate(-90 60 60)"
          initial={false} animate={{ strokeDashoffset: c * (1 - fc) }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
        <g transform={`rotate(${-90 + 360 * fc} 60 60)`}>
          <motion.circle cx="60" cy="60" r={r} className="ring-rejected" strokeDasharray={c}
            initial={false} animate={{ strokeDashoffset: c * (1 - fr) }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
        </g>
      </svg>
      <div className="ring-label">
        <span className="round num ring-num">{decided}<span className="ring-of">/{total}</span></span>
        <span className="caption">{total ? (decided === total ? "All decided" : "decided") : "No findings"}</span>
      </div>
    </div>
  );
}

export const describeTooth = (fdi: number) => capitalize(toothName(fdi));
