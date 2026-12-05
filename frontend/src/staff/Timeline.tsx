import { AnimatePresence, motion } from "motion/react";
import { Calendar, Image, FileText, Pill, AlertCircle, CheckCircle, ChevronDown, Download, Eye, ScanLine, Smile, X } from "lucide-react";
import { useState, useMemo, useRef } from "react";
import type { Study } from "../lib/api";
import { kind, toothName } from "../lib/dental";
import { fmtDate, ago } from "../lib/format";
import { XrayViewer, type ViewerHandle } from "./XrayViewer";
import { ArchChart, ReviewRing } from "./ArchChart";

export interface TimelineEvent {
  id: string;
  type: "study" | "finding_confirmed" | "finding_rejected" | "treatment_planned" | "note_added" | "measurement_taken";
  date: number;
  studyId?: number;
  findingId?: number;
  tooth?: number;
  label?: string;
  title: string;
  description: string;
  metadata?: Record<string, unknown>;
}

function studyToEvents(study: Study): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  events.push({
    id: `study-${study.id}`,
    type: "study",
    date: study.created_at,
    studyId: study.id,
    title: "X-ray taken",
    description: `Panoramic X-ray uploaded${study.findings.length ? `, ${study.findings.length} finding${study.findings.length > 1 ? "s" : ""} detected` : ", no findings"}`,
    metadata: { totalFindings: study.findings.length, pending: study.findings.filter((f) => f.status === "pending").length },
  });

  for (const f of study.findings) {
    if (f.status === "confirmed") {
      events.push({
        id: `confirmed-${f.id}`,
        type: "finding_confirmed",
        date: study.created_at,
        studyId: study.id,
        findingId: f.id,
        tooth: f.fdi ?? undefined,
        label: f.label,
        title: `Confirmed: ${kind(f.label).word}`,
        description: f.fdi ? `Tooth ${f.fdi} (${toothName(f.fdi)})` : "Not linked to a specific tooth",
        metadata: { confidence: f.conf },
      });
    } else if (f.status === "rejected") {
      events.push({
        id: `rejected-${f.id}`,
        type: "finding_rejected",
        date: study.created_at,
        studyId: study.id,
        findingId: f.id,
        tooth: f.fdi ?? undefined,
        label: f.label,
        title: `Rejected: ${kind(f.label).word}`,
        description: f.fdi ? `Tooth ${f.fdi} (${toothName(f.fdi)})` : "Not linked to a specific tooth",
      });
    }
  }

  if (study.report.length) {
    events.push({
      id: `note-${study.id}`,
      type: "note_added",
      date: study.created_at,
      studyId: study.id,
      title: "Clinical note added",
      description: `${study.report.length} line${study.report.length > 1 ? "s" : ""} in report`,
    });
  }

  return events.sort((a, b) => b.date - a.date);
}

export function PatientTimeline({ studies }: { patientId: number; studies: Study[] }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [viewerStudy, setViewerStudy] = useState<Study | null>(null);
  const viewer = useRef<ViewerHandle>(null);

  const allEvents = useMemo(() => {
    const events: TimelineEvent[] = [];
    for (const study of studies) {
      events.push(...studyToEvents(study));
    }
    return events.sort((a, b) => b.date - a.date);
  }, [studies]);

  const groupedEvents = useMemo(() => {
    const groups = new Map<string, TimelineEvent[]>();
    for (const event of allEvents) {
      const date = new Date(event.date * 1000);
      const key = date.toLocaleDateString(undefined, { year: "numeric", month: "long" });
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
    return [...groups.entries()].sort(([a], [b]) => new Date(b).getTime() - new Date(a).getTime());
  }, [allEvents]);

  const typeIcon = (type: TimelineEvent["type"]): React.ReactNode => {
    switch (type) {
      case "study": return <Image size={16} />;
      case "finding_confirmed": return <CheckCircle size={16} style={{ color: "var(--hue-green)" }} />;
      case "finding_rejected": return <AlertCircle size={16} style={{ color: "var(--hue-red)" }} />;
      case "treatment_planned": return <Pill size={16} style={{ color: "var(--hue-amber)" }} />;
      case "note_added": return <FileText size={16} />;
      case "measurement_taken": return <Download size={16} />;
    }
  };

  const typeColor = (type: TimelineEvent["type"]) => {
    switch (type) {
      case "study": return "var(--hue-blue)";
      case "finding_confirmed": return "var(--hue-green)";
      case "finding_rejected": return "var(--hue-red)";
      case "treatment_planned": return "var(--hue-amber)";
      case "note_added": return "var(--hue-violet)";
      case "measurement_taken": return "var(--hue-teal)";
    }
  };

  return (
    <section className="tile">
      <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-teal)" }}>
        <span className="squircle"><Calendar /></span>Patient History
        <span className="end">{studies.length} X-ray{studies.length === 1 ? "" : "s"}, {allEvents.length} events</span>
      </div>
      <div className="timeline" style={{ display: "grid", gap: 16 }}>
        {groupedEvents.map(([month, events]) => (
          <div key={month} className="timeline-month">
            <div className="timeline-month-header" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid var(--line)" }}>
              <span className="headline" style={{ fontFamily: "var(--round)", fontWeight: 800 }}>{month}</span>
              <span className="badge" style={{ background: "var(--fill-2)", color: "var(--text-2)" }}>{events.length} event{events.length > 1 ? "s" : ""}</span>
            </div>
            <div className="timeline-events" style={{ display: "grid", gap: 8 }}>
              {events.map((event, idx) => (
                <motion.div
                  key={event.id}
                  className="timeline-event"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "auto 1fr auto",
                    gap: 12,
                    alignItems: "start",
                    padding: "12px 0 12px 16px",
                    borderLeft: `2px solid ${typeColor(event.type)}`,
                    borderRadius: "0 8px 8px 0",
                    background: "color-mix(in srgb, var(--fill) 50%, transparent)",
                    position: "relative",
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, marginTop: 2 }}>
                    <span className="dot" style={{ ["--hue" as string]: typeColor(event.type) }} />
                    {idx < events.length - 1 && <div style={{ width: 2, flex: 1, background: "var(--line)", marginTop: 4 }} />}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{typeIcon(event.type)}</span>
                      <span className="headline" style={{ fontSize: 15 }}>{event.title}</span>
                      {event.tooth && (
                        <span className="squircle" style={{ ["--hue" as string]: typeColor(event.type), width: 24, height: 24, borderRadius: 7, fontSize: 10 }}>{event.tooth}</span>
                      )}
                    </div>
                    <p className="caption" style={{ marginTop: 4, marginRight: 0, marginBottom: 0, marginLeft: 28, maxWidth: "60ch" }}>{event.description}</p>
                    {event.type === "finding_confirmed" && typeof event.metadata?.confidence === "number" && (
                      <p className="caption" style={{ margin: "4px 0 0 28", color: "var(--hue-green)" }}>AI confidence: {Math.round(event.metadata.confidence * 100)}%</p>
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "end", gap: 6, minWidth: 140 }}>
                    <span className="caption" style={{ whiteSpace: "nowrap" }}>{fmtDate(event.date)}</span>
                    <span className="faint" style={{ whiteSpace: "nowrap" }}>{ago(event.date)}</span>
                    <div style={{ display: "flex", gap: 4 }}>
                      {event.studyId && (
                        <>
                          <button
                            className="icon-btn"
                            aria-label="View X-ray"
                            title="View X-ray"
                            onClick={() => {
                              const study = studies.find((s) => s.id === event.studyId);
                              if (study) setViewerStudy(study);
                            }}
                          ><Eye size={16} /></button>
                          {event.type === "note_added" && (
                            <button
                              className="icon-btn"
                              aria-label="View note"
                              title="View clinical note"
                              onClick={() => {
                                const study = studies.find((s) => s.id === event.studyId);
                                if (study) setViewerStudy(study);
                              }}
                            ><FileText size={16} /></button>
                          )}
                        </>
                      )}
                      <button
                        className="icon-btn"
                        aria-label={expanded === event.id ? "Collapse" : "Expand"}
                        title={expanded === event.id ? "Collapse" : "Expand"}
                        onClick={() => setExpanded(expanded === event.id ? null : event.id)}
                      ><ChevronDown size={16} style={{ transform: expanded === event.id ? "rotate(180deg)" : undefined }} /></button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        ))}
        {allEvents.length === 0 && (
          <div className="empty" style={{ gridColumn: "1 / -1", textAlign: "center", padding: 40 }}>
            <span className="squircle lg" style={{ ["--hue" as string]: "var(--hue-blue)" }}><Calendar /></span>
            <h3 className="title-2">No history yet</h3>
            <p className="muted">Upload the first X-ray to start building the patient's timeline.</p>
          </div>
        )}
      </div>

      <AnimatePresence>
        {viewerStudy && (
          <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setViewerStudy(null); }}>
            <motion.div className="side-sheet sheet" style={{ width: "min(900px, calc(100vw - 20px))" }} initial={{ x: "104%" }} animate={{ x: 0 }} exit={{ x: "104%" }} transition={{ type: "spring", stiffness: 360, damping: 38 }}>
              <header className="sheet-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1 }}>
                  <span className="headline">X-ray from {fmtDate(viewerStudy.created_at)}</span>
                  <span className="caption">{viewerStudy.findings.length} finding{viewerStudy.findings.length === 1 ? "" : "s"}</span>
                </div>
                <button className="icon-btn" aria-label="Close" onClick={() => setViewerStudy(null)}><X size={20} /></button>
              </header>
              <div className="sheet-body" style={{ padding: 0, overflow: "hidden" }}>
                <div className="study" style={{ height: "100%", display: "grid", gridTemplateColumns: "1fr 380px" }}>
                  <div className="study-main" style={{ overflow: "auto" }}>
                    <XrayViewer ref={viewer} study={viewerStudy} active={null} selectedTooth={null} hover={null} fresh={false}
                      onSelect={() => {}} onHover={() => {}} />
                  </div>
                  <div className="study-side" style={{ overflow: "auto", borderLeft: "1px solid var(--line)" }}>
                    <section className="tile" style={{ margin: 16 }}>
                      <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-teal)" }}><span className="squircle"><Smile /></span>Tooth chart</div>
                      <ArchChart study={viewerStudy} selectedTooth={null} onSelectTooth={() => {}} center={<ReviewRing total={viewerStudy.findings.length} confirmed={viewerStudy.findings.filter((f) => f.status === "confirmed").length} rejected={viewerStudy.findings.filter((f) => f.status === "rejected").length} />} />
                    </section>
                    <section className="tile findings-tile" style={{ margin: "0 16 16" }}>
                      <div className="tile-head" style={{ ["--hue" as string]: "var(--brand)" }}><span className="squircle"><ScanLine /></span>Findings</div>
                      <ul className="findings">
                        {viewerStudy.findings.map((f) => {
                          const k = kind(f.label);
                          return (
                            <li key={f.id} className={`finding ${f.status}`} style={{ cursor: "default" }}>
                              <span className="squircle" style={{ ["--hue" as string]: k.color }}>{k.abbr}</span>
                              <span className="f-body">
                                <span className="f-name">{k.word}</span>
                                <span className="f-where">{f.fdi ? `Tooth ${f.fdi}, ${toothName(f.fdi)}` : "Not linked to a tooth"}</span>
                              </span>
                              <span className="f-conf num">{Math.round(f.conf * 100)}%</span>
                              <span className="decide">
                                <span className={`status ${f.status === "confirmed" ? "" : f.status === "rejected" ? "error" : ""}`} style={{ fontSize: 11, padding: "2px 8px" }}>{f.status}</span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}