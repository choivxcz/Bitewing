import { motion } from "motion/react";
import { Copy } from "lucide-react";
import type { ModelReport, Summary } from "../lib/api";
import { imageUrl } from "../lib/api";
import { FINDING_ORDER, URGENCY, URGENCY_ORDER, kind } from "../lib/dental";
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

/** Each model's overall score on images it never trained on (from tools/report.py). */
export function AiScores({ report }: { report: ModelReport | null }) {
  const models = (["findings", "teeth", "photo"] as const).map((k) => report?.models[k]).filter((m) => m !== undefined);
  if (report && !models.length) return <p className="faint">No score yet. Run tools/report.py on the server.</p>;
  return (
    <>
      <ul className="breakdown single">
        {models.map((m) => (
          <li key={m.title}>
            <span className="bd-body">
              <span className="bd-top"><span className="headline">{m.title}</span><span className="num faint">{Math.round(m.map50 * 100)}%</span></span>
              <span className="bd-track"><motion.span style={{ background: "var(--hue-violet)" }} initial={{ width: 0 }} animate={{ width: `${m.map50 * 100}%` }}
                transition={{ type: "spring", stiffness: 120, damping: 22, delay: 0.3 }} /></span>
            </span>
          </li>
        ))}
      </ul>
      <p className="caption">Scored on images the models never trained on. You confirm every finding.</p>
    </>
  );
}

// Mirrors the rules in app/ml.py triage(): the highest level any answer reaches wins.
const RULES: Record<string, string> = {
  emergency: "Trouble breathing or swallowing",
  urgent: "Face or jaw swollen, fever, broken or knocked-out tooth, bleeding that won't stop, pain 7 or more",
  soon: "Pain 4 to 6, swollen gums, or the photo check sees a possible cavity",
  routine: "None of the above",
};

/** How a patient's answers turn into an urgency level. */
export function UrgencyGuide() {
  return (
    <ul className="urgency-guide">
      {URGENCY_ORDER.map((u) => (
        <li key={u} style={{ ["--hue" as string]: URGENCY[u].color }}>
          <span className="dot" /><span className="row-body"><span className="headline">{URGENCY[u].word}</span><span className="caption">{RULES[u]}</span></span>
        </li>
      ))}
    </ul>
  );
}

/** The public page patients use to send a request, with a copy button. */
export function PatientLink({ onCopied }: { onCopied(): void }) {
  const url = `${location.origin}/`;
  return (
    <div className="patient-link">
      <span className="num one-line">{url}</span>
      <button className="icon-btn" aria-label="Copy link" title="Copy link" onClick={() => navigator.clipboard.writeText(url).then(onCopied)}><Copy size={17} /></button>
    </div>
  );
}
