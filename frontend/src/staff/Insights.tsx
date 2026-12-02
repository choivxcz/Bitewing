import { motion } from "motion/react";
import type { Summary } from "../lib/api";
import { imageUrl } from "../lib/api";
import { FINDING_ORDER, kind } from "../lib/dental";
import { ago } from "../lib/format";

/** Requests received on each of the last seven days, grouped by the viewer's local day. */
export function WeekChart({ times }: { times: number[] }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (6 - i));
    return d;
  });
  const counts = days.map((d) => {
    const start = d.getTime() / 1000, end = start + 86400;
    return times.filter((t) => t >= start && t < end).length;
  });
  const max = Math.max(1, ...counts);
  return (
    <div className="week">
      {days.map((d, i) => (
        <div key={i} className={`week-col${i === 6 ? " today" : ""}`}>
          <span className="week-n num">{counts[i] || ""}</span>
          <div className="week-track">
            <motion.span className="week-bar" initial={{ height: 0 }} animate={{ height: `${(counts[i] / max) * 100}%` }}
              transition={{ type: "spring", stiffness: 140, damping: 20, delay: i * 0.04 }} />
          </div>
          <span className="caption">{i === 6 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" })}</span>
        </div>
      ))}
    </div>
  );
}

/** What the AI has been finding across recent X-rays (rejected findings left out). */
export function FindingsBreakdown({ counts }: { counts: Record<string, number> }) {
  const rows = FINDING_ORDER.filter((l) => counts[l]).map((l) => ({ label: l, n: counts[l] }));
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <p className="faint">No findings yet. Upload an X-ray to see what the AI picks up.</p>;
  return (
    <ul className="breakdown">
      {rows.map((r, i) => {
        const k = kind(r.label);
        return (
          <li key={r.label}>
            <span className="squircle" style={{ ["--hue" as string]: k.color }}>{k.abbr}</span>
            <span className="bd-body">
              <span className="bd-top"><span className="headline">{k.word}</span><span className="num faint">{r.n}</span></span>
              <span className="bd-track"><motion.span style={{ background: k.color }} initial={{ width: 0 }} animate={{ width: `${(r.n / max) * 100}%` }}
                transition={{ type: "spring", stiffness: 120, damping: 22, delay: 0.1 + i * 0.05 }} /></span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Thumbnails of the latest X-rays; each opens its patient. */
export function RecentXrays({ studies, onOpen, limit = 6 }: { studies: Summary["studies"]; onOpen(patientId: number): void; limit?: number }) {
  if (!studies.length) return <p className="faint">X-rays you upload will appear here.</p>;
  return (
    <ul className="xray-strip">
      {studies.slice(0, limit).map((s) => (
        <li key={s.study_id}>
          <button className="xray-card" onClick={() => onOpen(s.patient_id)}>
            <span className="xray-thumb"><img src={imageUrl(s.image_file)} alt="" loading="lazy" />
              {s.pending > 0 && <span className="xray-badge num">{s.pending} to review</span>}</span>
            <span className="headline one-line">{s.patient_name}</span>
            <span className="caption">{ago(s.created_at)}, {s.total} finding{s.total === 1 ? "" : "s"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
