import { Check, Copy, Printer, ScanLine, Smile, X, FileText, Pill, Download, ArrowUpDown, GitCompare, Maximize, Image, Hash } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Status, Study } from "../lib/api";
import { api } from "../lib/api";
import { kind, toothName } from "../lib/dental";
import { useToast } from "../shared/Toasts";
import { ArchChart, ReviewRing } from "./ArchChart";
import { XrayViewer, type ViewerHandle, type Measurement } from "./XrayViewer";

export function StudyView({ study: initial, patientName, fresh }: { study: Study; patientName: string; fresh: boolean }) {
  const [study, setStudy] = useState(initial);
  const [active, setActive] = useState<number | null>(null);
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [animateIn, setAnimateIn] = useState(fresh);
  const [prevStudy, setPrevStudy] = useState<Study | null>(null);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [treatmentPlan, setTreatmentPlan] = useState<TreatmentItem[]>([]);
  const [showTreatment, setShowTreatment] = useState(false);
  const viewer = useRef<ViewerHandle>(null);
  const toast = useToast();

  useEffect(() => { setStudy(initial); setActive(null); setSelectedTooth(null); }, [initial]);
  useEffect(() => { if (!animateIn) return; const t = setTimeout(() => setAnimateIn(false), 1700); return () => clearTimeout(t); }, [animateIn]);
  useEffect(() => {
    if (study.patient_id) {
      api<Study[]>(`/api/patients/${study.patient_id}/studies`).then((studies) => {
        const prev = studies.find((s) => s.id !== study.id && s.created_at < study.created_at);
        if (prev) setPrevStudy(prev);
      }).catch(() => {});
    }
  }, [study.id, study.patient_id]);

  const ordered = useMemo(() => [...study.findings].sort((a, b) => (a.fdi ?? 99) - (b.fdi ?? 99) || a.id - b.id), [study.findings]);
  const counts = useMemo(() => ({
    total: study.findings.length,
    confirmed: study.findings.filter((f) => f.status === "confirmed").length,
    rejected: study.findings.filter((f) => f.status === "rejected").length,
  }), [study.findings]);
  const pending = counts.total - counts.confirmed - counts.rejected;

  interface TreatmentItem {
    id: string;
    tooth: number | null;
    finding: string;
    treatment: string;
    priority: "urgent" | "soon" | "routine";
    notes: string;
    status: "planned" | "in-progress" | "completed";
  }

  function select(id: number, zoom = true) {
    const f = study.findings.find((x) => x.id === id);
    if (!f) return;
    setActive(id);
    setSelectedTooth(f.fdi);
    if (zoom) viewer.current?.focusBox(f.box);
    document.querySelector(`li[data-id="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function selectTooth(fdi: number) {
    if (selectedTooth === fdi && active == null) { setSelectedTooth(null); viewer.current?.fit(); return; }
    setActive(null);
    setSelectedTooth(fdi);
    const f = ordered.find((x) => x.fdi === fdi), t = study.teeth.find((x) => x.fdi === fdi);
    if (f) viewer.current?.focusBox(f.box); else if (t) viewer.current?.focusBox(t.box);
  }

  async function review(fid: number, status: Status, { advance = false, quiet = false } = {}) {
    const f = study.findings.find((x) => x.id === fid);
    if (!f || f.status === status) return;
    const prev = f.status;
    const patch = (s: Status) => setStudy((st) => ({ ...st, findings: st.findings.map((x) => (x.id === fid ? { ...x, status: s } : x)) }));
    patch(status); // optimistic: the list reacts instantly, the server catches up
    if (advance) {
      const next = ordered.find((x) => x.status === "pending" && x.id !== fid);
      if (next) select(next.id, false);
    }
    try {
      const saved = await api<Study>(`/api/studies/${study.id}/findings/${fid}`, { method: "PATCH", json: { status } });
      setStudy((st) => ({ ...st, report: saved.report }));
      // Auto-add to treatment plan when confirming
      if (status === "confirmed") {
        addToTreatmentPlan(f);
      }
    } catch (e) {
      patch(prev);
      toast((e as Error).message, { tone: "error" });
      return;
    }
    if (!quiet) {
      const what = `${kind(f.label).word.toLowerCase()}${f.fdi ? ` on ${f.fdi}` : ""}`;
      const verb = status === "confirmed" ? "Confirmed" : status === "rejected" ? "Rejected" : "Cleared";
      toast(`${verb} ${what}`, status === "pending" ? {} : { action: { label: "Undo", run: () => review(fid, prev, { quiet: true }) } });
    }
  }

  const addToTreatmentPlan = (f: typeof study.findings[0]) => {
    const existing = treatmentPlan.find((t) => t.finding === f.label && t.tooth === f.fdi);
    if (existing) return;
    const k = kind(f.label);
    const priority = ((): "urgent" | "soon" | "routine" => {
      if (f.label.includes("periapical") || f.label.includes("abscess") || f.label.includes("root")) return "urgent";
      if (f.label.includes("caries") || f.label.includes("decay")) return "soon";
      return "routine";
    })();
    const treatmentMap: Record<string, string> = {
      "Caries": "Restoration (composite/amalgam)",
      "Periapical lesion": "Root canal treatment",
      "Impacted tooth": "Surgical extraction",
      "Root canal treated": "Monitor / Retreatment if symptomatic",
      "Crown": "Crown assessment / Replacement",
      "Filling": "Monitor / Replace if defective",
      "Abrasion": "Desensitizing / Composite restoration",
      "Calculus": "Scaling and root planing",
      "Periodontal": "Periodontal therapy",
    };
    setTreatmentPlan((prev) => [...prev, {
      id: crypto.randomUUID(),
      tooth: f.fdi,
      finding: f.label,
      treatment: treatmentMap[k.word] || "Clinical evaluation needed",
      priority,
      notes: "",
      status: "planned",
    }]);
  };

  const updateTreatmentItem = (id: string, updates: Partial<TreatmentItem>) => {
    setTreatmentPlan((prev) => prev.map((t) => t.id === id ? { ...t, ...updates } : t));
  };

  const removeTreatmentItem = (id: string) => {
    setTreatmentPlan((prev) => prev.filter((t) => t.id !== id));
  };

  const exportTreatmentPlan = () => {
    const data = JSON.stringify({ patient: patientName, studyId: study.id, plan: treatmentPlan, date: new Date().toISOString() }, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `treatment-plan-${patientName.replace(/\s+/g, "-")}-${study.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportFindings = (format: "json" | "csv") => {
    const data = ordered.map((f) => {
      const k = kind(f.label);
      return {
        id: f.id,
        label: f.label,
        displayName: k.word,
        abbreviation: k.abbr,
        tooth: f.fdi,
        toothName: f.fdi ? toothName(f.fdi) : null,
        confidence: Math.round(f.conf * 100),
        status: f.status,
        box: f.box,
        color: k.color,
      };
    });
    if (format === "json") {
      const json = JSON.stringify({ patient: patientName, studyId: study.id, studyDate: study.created_at, findings: data, exportedAt: new Date().toISOString() }, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `findings-${patientName.replace(/\s+/g, "-")}-${study.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const headers = ["ID", "Finding", "Tooth", "Tooth Name", "Confidence %", "Status", "Box (x1,y1,x2,y2)", "Color"];
      const rows = data.map((f) => [f.id, f.displayName, f.tooth ?? "", f.toothName ?? "", f.confidence, f.status, f.box.join(","), f.color]);
      const csv = [headers, ...rows].map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `findings-${patientName.replace(/\s+/g, "-")}-${study.id}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
    toast(`Findings exported as ${format.toUpperCase()}`);
  };

  const exportMeasurements = () => {
    if (measurements.length === 0) return;
    const data = measurements.map((m) => ({
      id: m.id,
      type: m.type,
      points: m.points,
      label: m.label,
      color: m.color,
      createdAt: new Date(m.createdAt).toISOString(),
    }));
    const json = JSON.stringify({ patient: patientName, studyId: study.id, measurements: data, exportedAt: new Date().toISOString() }, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `measurements-${patientName.replace(/\s+/g, "-")}-${study.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast("Measurements exported");
  };

  const exportNote = (format: "txt" | "json") => {
    const noteText = study.report.join("\n\n");
    if (format === "txt") {
      const blob = new Blob([noteText], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `note-${patientName.replace(/\s+/g, "-")}-${study.id}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const json = JSON.stringify({ patient: patientName, studyId: study.id, studyDate: study.created_at, note: study.report, exportedAt: new Date().toISOString() }, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `note-${patientName.replace(/\s+/g, "-")}-${study.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
    toast(`Note exported as ${format.toUpperCase()}`);
  };

  // keyboard: J/K move, C confirm, X reject, U undo, F zoom, 0 fit, +/- zoom, Esc clear
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open], .sheet")) return;
      if ((e.target as HTMLElement).closest("input:not([type=checkbox]):not([type=range]), textarea, select")) return;
      const i = ordered.findIndex((f) => f.id === active);
      const step = (d: number) => { const n = i < 0 ? (d > 0 ? ordered[0] : ordered.at(-1)) : ordered[Math.min(ordered.length - 1, Math.max(0, i + d))]; if (n) select(n.id); };
      const decide = (s: Status) => {
        if (active == null) { const first = ordered.find((f) => f.status === "pending") ?? ordered[0]; if (first) select(first.id); return; }
        review(active, s, { advance: s !== "pending" });
      };
      const actions: Record<string, () => void> = {
        j: () => step(1), k: () => step(-1), c: () => decide("confirmed"), x: () => decide("rejected"), u: () => decide("pending"),
        f: () => { const f = ordered[i]; if (f) viewer.current?.focusBox(f.box); },
        "0": () => viewer.current?.fit(), "+": () => viewer.current?.zoomBy(1.5), "=": () => viewer.current?.zoomBy(1.5), "-": () => viewer.current?.zoomBy(1 / 1.5),
        escape: () => { setActive(null); setSelectedTooth(null); viewer.current?.fit(); },
      };
      const act = actions[e.key.toLowerCase()];
      if (act) { e.preventDefault(); act(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const hasTreatmentPlan = treatmentPlan.length > 0;

  return (
    <div className="study">
      <div className="study-main">
        <XrayViewer ref={viewer} study={study} active={active} selectedTooth={selectedTooth} hover={hover} fresh={animateIn}
          onSelect={(id) => select(id, false)} onHover={setHover}
          onMeasurementsChange={setMeasurements} />
        <section className="tile">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-teal)" }}><span className="squircle"><Smile /></span>Tooth chart
            <span className="end">FDI numbering</span></div>
          <ArchChart study={study} selectedTooth={selectedTooth} onSelectTooth={selectTooth}
            center={<ReviewRing total={counts.total} confirmed={counts.confirmed} rejected={counts.rejected} />} />
        </section>
      </div>

      <div className="study-side">
        <section className="tile findings-tile">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--brand)" }}><span className="squircle"><ScanLine /></span>Findings
            <span className="end num">{pending ? `${pending} to review` : counts.total ? "All reviewed" : ""}</span></div>
          <p className="subhead">Suggested by the AI. Nothing reaches the patient until you confirm it.</p>
          {ordered.length === 0 ? (
            <div className="empty-note" style={{ display: "grid", gap: 8, textAlign: "left" }}>
              <p style={{ fontWeight: 600 }}>No findings detected</p>
              <p className="muted" style={{ margin: 0 }}>The AI didn't flag any issues on this X-ray. This doesn't guarantee the X-ray is clear—always review it yourself before telling the patient.</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <button className="btn secondary small" onClick={() => viewer.current?.fit()}><Maximize />Fit X-ray to screen</button>
                <button className="btn secondary small" onClick={() => { const t = study.teeth[0]; if (t) viewer.current?.focusBox(t.box); }}><Image />Inspect tooth 11</button>
                <button className="btn secondary small" onClick={() => viewer.current?.toggleTeeth()}><Hash />Show tooth numbers</button>
              </div>
            </div>
          ) : (
            <ul className="findings">
              {ordered.map((f) => {
                const k = kind(f.label);
                return (
                  <li key={f.id} data-id={f.id} className={`finding ${f.status}${active === f.id ? " active" : ""}${hover === f.id ? " hover" : ""}`}
                    onClick={() => select(f.id)} onMouseEnter={() => setHover(f.id)} onMouseLeave={() => setHover(null)}>
                    <span className="squircle" style={{ ["--hue" as string]: k.color }}>{k.abbr}</span>
                    <span className="f-body">
                      <span className="f-name">{k.word}</span>
                      <span className="f-where">{f.fdi ? `Tooth ${f.fdi}, ${toothName(f.fdi)}` : "Not linked to a tooth"}</span>
                    </span>
                    <span className="f-conf num" title="How sure the AI is">{Math.round(f.conf * 100)}%</span>
                    <span className="decide">
                      <button className="yes" aria-pressed={f.status === "confirmed"} aria-label={`Confirm ${k.word}`}
                        onClick={(e) => { e.stopPropagation(); review(f.id, f.status === "confirmed" ? "pending" : "confirmed"); }}><Check /></button>
                      <button className="no" aria-pressed={f.status === "rejected"} aria-label={`Reject ${k.word}`}
                        onClick={(e) => { e.stopPropagation(); review(f.id, f.status === "rejected" ? "pending" : "rejected"); }}><X /></button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button className="btn secondary small" onClick={() => exportFindings("json")}><Download />Export findings (JSON)</button>
            <button className="btn secondary small" onClick={() => exportFindings("csv")}><Download />Export findings (CSV)</button>
            <button className="btn secondary small" onClick={() => exportMeasurements()} disabled={measurements.length === 0}><Download />Export measurements</button>
          </div>
          <p className="keys caption"><kbd>J</kbd><kbd>K</kbd> move <kbd>C</kbd> confirm <kbd>X</kbd> reject <kbd>F</kbd> zoom</p>
        </section>

        {hasTreatmentPlan && (
          <section className="tile">
            <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-amber)" }}><span className="squircle"><Pill /></span>Treatment Plan
              <span className="end no-print">
                <button className="icon-btn" aria-label="Export treatment plan" title="Export" onClick={exportTreatmentPlan}><Download /></button>
                <button className="icon-btn" aria-label="Toggle treatment plan" onClick={() => setShowTreatment(!showTreatment)}><ArrowUpDown /></button>
              </span></div>
            {showTreatment && (
              <div className="treatment-plan" style={{ display: "grid", gap: 10 }}>
                {treatmentPlan.map((item) => {
                  const priorityColors = { urgent: "var(--hue-red)", soon: "var(--hue-orange)", routine: "var(--hue-blue)" };
                  const priorityLabels = { urgent: "Urgent", soon: "Soon", routine: "Routine" };
                  return (
                    <div key={item.id} className="treatment-item" style={{ display: "grid", gap: 8, padding: 12, background: "var(--fill)", borderRadius: 12, borderLeft: `4px solid ${priorityColors[item.priority]}` }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {item.tooth && <span className="squircle" style={{ ["--hue" as string]: priorityColors[item.priority] }}>{item.tooth}</span>}
                        <span className="headline">{kind(item.finding).word}</span>
                        <span className="tag" style={{ background: `color-mix(in srgb, ${priorityColors[item.priority]} 15%, transparent)`, color: priorityColors[item.priority] }}>{priorityLabels[item.priority]}</span>
                        <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
                          <select value={item.status} onChange={(e) => updateTreatmentItem(item.id, { status: e.target.value as TreatmentItem["status"] })} className="input" style={{ width: "auto", height: 32, padding: "0 10px", fontSize: 12 }}>
                            <option value="planned">Planned</option>
                            <option value="in-progress">In Progress</option>
                            <option value="completed">Completed</option>
                          </select>
                          <button className="icon-btn" aria-label="Remove from plan" onClick={() => removeTreatmentItem(item.id)}><X size={16} /></button>
                        </span>
                      </div>
                      <div style={{ display: "grid", gap: 8 }}>
                        <div className="field" style={{ margin: 0 }}>
                          <label className="label" style={{ fontSize: 12 }}>Recommended Treatment</label>
                          <input value={item.treatment} onChange={(e) => updateTreatmentItem(item.id, { treatment: e.target.value })} className="input" style={{ height: 38, fontSize: 14 }} />
                        </div>
                        <div className="field" style={{ margin: 0 }}>
                          <label className="label" style={{ fontSize: 12 }}>Clinical Notes</label>
                          <textarea value={item.notes} onChange={(e) => updateTreatmentItem(item.id, { notes: e.target.value })} className="input" style={{ height: 60, fontSize: 13, resize: "vertical", fontFamily: "inherit" }} placeholder="Add notes..." />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <section className="tile note-tile printable">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-violet)" }}><span className="squircle"><FileText /></span>Note for {patientName.split(" ")[0]}
            <span className="end no-print">
              <button className="icon-btn" aria-label="Copy the note" title="Copy" onClick={async () => {
                try { await navigator.clipboard.writeText(study.report.join("\n\n")); toast("Note copied"); }
                catch { toast("Copying isn't allowed here. Select the text instead.", { tone: "error" }); }
              }}><Copy /></button>
              <button className="icon-btn" aria-label="Export note as text" title="Export note" onClick={() => exportNote("txt")}><Download /></button>
              <button className="icon-btn" aria-label="Export note as JSON" title="Export note (JSON)" onClick={() => exportNote("json")}><FileText /></button>
              <button className="icon-btn" aria-label="Print the note" title="Print" onClick={() => print()}><Printer /></button>
            </span></div>
          {pending > 0 && <p className="pending-note no-print">Only confirmed findings are written here. {pending} still need{pending === 1 ? "s" : ""} your review.</p>}
          <div className="note">{study.report.map((line, i) => <p key={i}>{line}</p>)}</div>
        </section>

        {prevStudy && (
          <section className="tile">
            <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-teal)" }}><span className="squircle"><GitCompare /></span>Previous X-ray
              <span className="end">{new Date(prevStudy.created_at * 1000).toLocaleDateString()}</span></div>
            <p className="caption">Use the Compare tool (C) in the X-ray viewer to overlay this image.</p>
            <button className="btn secondary small" onClick={() => viewer.current?.focusBox(prevStudy.teeth[0]?.box || [0,0,1,1])}>Open in viewer</button>
          </section>
        )}
      </div>
    </div>
  );
}
