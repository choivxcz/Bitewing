import { motion } from "motion/react";
import { CalendarDays, ChartColumn, ChevronRight, CheckCircle, Images, Inbox, ScanLine, ShieldCheck, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { ModelReport, Summary, TriageRequest, User } from "../lib/api";
import { api } from "../lib/api";
import { URGENCY, URGENCY_ORDER } from "../lib/dental";
import { ago, greeting } from "../lib/format";
import { ReviewRing } from "./ArchChart";
import { AiScores, FindingsBreakdown, RecentXrays, WeekChart } from "./Insights";
import { Avatar } from "./Patients";

const rise = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { type: "spring" as const, stiffness: 260, damping: 28, delay: i * 0.06 } });

export function Today({ user, queue, go }: { user: User; queue: TriageRequest[] | null; go(view: "patients" | "requests" | "report", patientId?: number): void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [report, setReport] = useState<ModelReport | null>(null);
  useEffect(() => { api<ModelReport>("/api/model-report").then(setReport).catch(() => {}); }, []);
  useEffect(() => { api<Summary>("/api/summary").then(setSummary).catch(() => setSummary(null)); }, [queue]);

  const open = queue ?? [];
  const needsCall = open.filter((t) => t.urgency === "emergency" || t.urgency === "urgent").length;
  const toReview = (summary?.studies ?? []).filter((s) => s.pending > 0);
  const all = summary?.studies ?? [];
  const totals = all.reduce((a, s) => ({ total: a.total + s.total, confirmed: a.confirmed + s.confirmed, pending: a.pending + s.pending }), { total: 0, confirmed: 0, pending: 0 });
  const date = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="page">
      <header className="page-head stacked">
        <span className="caption today-date">{date}</span>
        <h1 className="large-title">{greeting()}, {user.display_name.split(" ").slice(0, 2).join(" ")}</h1>
      </header>

      <div className="today-grid">
        <motion.button className="tile tile-link requests-tile" onClick={() => go("requests")} {...rise(0)} style={{ ["--hue" as string]: "var(--hue-orange)" }}>
          <div className="tile-head"><span className="squircle"><Inbox /></span>Requests<span className="end">Open<ChevronRight size={16} /></span></div>
          <div className="metric"><span className="round num metric-num">{open.length}</span><span className="muted">{open.length === 1 ? "patient waiting" : "patients waiting"} for a call</span></div>
          {needsCall > 0 && <p className="callout" style={{ ["--hue" as string]: "var(--hue-red)" }}><span className="dot" />{needsCall} should be seen today</p>}
          <div className="urgency-bar" aria-hidden="true">
            {URGENCY_ORDER.map((u) => { const n = summary?.open_by_urgency[u] ?? 0; return n ? <span key={u} style={{ flex: n, background: URGENCY[u].color }} /> : null; })}
          </div>
          {queue && !open.length && (
            <div className="tile-empty">
              <span className="squircle lg" style={{ ["--hue" as string]: "var(--hue-green)" }}><CheckCircle /></span>
              <span className="headline">No one waiting</span>
              <span className="caption">Requests from the patient page land here, most urgent first.</span>
              <span className="caption" style={{ color: "var(--hue-green)", fontWeight: 600 }}>All caught up!</span>
            </div>
          )}
          <ul className="mini-list">
            {open.slice(0, 3).map((t) => (
              <li key={t.id}><span className="dot" style={{ ["--hue" as string]: URGENCY[t.urgency].color }} /><b>{t.name}</b><span className="faint one-line">{t.reasons[0]}</span><span className="caption">{ago(t.created_at)}</span></li>
            ))}
          </ul>
        </motion.button>

        <motion.div className="tile review-tile" {...rise(1)} style={{ ["--hue" as string]: "var(--brand)" }}>
          <div className="tile-head"><span className="squircle"><ScanLine /></span>X-rays to review</div>
          <div className="metric"><span className="round num metric-num">{toReview.length}</span><span className="muted">{toReview.length === 1 ? "X-ray has" : "X-rays have"} findings waiting for you</span></div>
          <ul className="review-list">
            {toReview.slice(0, 4).map((s) => (
              <li key={s.study_id}>
                <button className="review-row" onClick={() => go("patients", s.patient_id)}>
                  <Avatar name={s.patient_name} size={34} />
                  <span className="row-body"><span className="headline">{s.patient_name}</span><span className="caption">{s.pending} of {s.total} to review, {ago(s.created_at).toLowerCase()}</span></span>
                  <ChevronRight className="chev" />
                </button>
              </li>
            ))}
            {summary && toReview.length === 0 && <li className="faint">Nothing waiting. Every finding has a decision.</li>}
          </ul>
        </motion.div>

        <motion.div className="tile ring-tile" {...rise(2)} style={{ ["--hue" as string]: "var(--hue-green)" }}>
          <div className="tile-head"><span className="squircle"><ScanLine /></span>Findings decided</div>
          <ReviewRing total={totals.total} confirmed={totals.confirmed} rejected={totals.total - totals.confirmed - totals.pending} size={148} />
          <p className="muted center">Across the last {all.length} X-ray{all.length === 1 ? "" : "s"}. The AI suggests, you decide.</p>
        </motion.div>

        <motion.button className="tile tile-link quick-tile" onClick={() => go("patients")} {...rise(3)} style={{ ["--hue" as string]: "var(--hue-blue)" }}>
          <div className="tile-head"><span className="squircle"><UserPlus /></span>Patients<span className="end">Open<ChevronRight size={16} /></span></div>
          <div className="metric"><span className="round num metric-num small">{summary?.patient_count ?? "–"}</span><span className="muted">patients on file</span></div>
        </motion.button>

        <motion.div className="tile week-tile" {...rise(4)} style={{ ["--hue" as string]: "var(--hue-orange)" }}>
          <div className="tile-head"><span className="squircle"><CalendarDays /></span>Requests this week</div>
          <WeekChart times={summary?.request_times ?? []} />
        </motion.div>

        <motion.div className="tile breakdown-tile" {...rise(5)} style={{ ["--hue" as string]: "var(--hue-violet)" }}>
          <div className="tile-head"><span className="squircle"><ChartColumn /></span>What the AI is finding<span className="end">Last {all.length} X-ray{all.length === 1 ? "" : "s"}</span></div>
          <FindingsBreakdown counts={summary?.findings_by_label ?? {}} />
        </motion.div>

        <motion.div className="tile recent-tile" {...rise(6)} style={{ ["--hue" as string]: "var(--hue-blue)" }}>
          <div className="tile-head"><span className="squircle"><Images /></span>Recent X-rays</div>
          <RecentXrays studies={all} onOpen={(id) => go("patients", id)} limit={3} />
        </motion.div>

        <motion.button className="tile tile-link ai-tile" onClick={() => go("report")} {...rise(7)} style={{ ["--hue" as string]: "var(--hue-violet)" }}>
          <div className="tile-head"><span className="squircle"><ShieldCheck /></span>How reliable is the AI<span className="end">Report<ChevronRight size={16} /></span></div>
          <AiScores report={report} />
        </motion.button>
      </div>
    </div>
  );
}
