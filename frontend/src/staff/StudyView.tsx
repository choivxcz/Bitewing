import { Check, Copy, Printer, ScanLine, Smile, X, FileText } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Status, Study } from "../lib/api";
import { api } from "../lib/api";
import { kind, toothName } from "../lib/dental";
import { useToast } from "../shared/Toasts";
import { ArchChart, ReviewRing } from "./ArchChart";
import { XrayViewer, type ViewerHandle } from "./XrayViewer";

export function StudyView({ study: initial, patientName, fresh }: { study: Study; patientName: string; fresh: boolean }) {
  const [study, setStudy] = useState(initial);
  const [active, setActive] = useState<number | null>(null);
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [animateIn, setAnimateIn] = useState(fresh);
  const viewer = useRef<ViewerHandle>(null);
  const toast = useToast();

  useEffect(() => { setStudy(initial); setActive(null); setSelectedTooth(null); }, [initial]);
  useEffect(() => { if (!animateIn) return; const t = setTimeout(() => setAnimateIn(false), 1700); return () => clearTimeout(t); }, [animateIn]);

  const ordered = useMemo(() => [...study.findings].sort((a, b) => (a.fdi ?? 99) - (b.fdi ?? 99) || a.id - b.id), [study.findings]);
  const counts = useMemo(() => ({
    total: study.findings.length,
    confirmed: study.findings.filter((f) => f.status === "confirmed").length,
    rejected: study.findings.filter((f) => f.status === "rejected").length,
  }), [study.findings]);
  const pending = counts.total - counts.confirmed - counts.rejected;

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

  return (
    <div className="study">
      <div className="study-main">
        <XrayViewer ref={viewer} study={study} active={active} selectedTooth={selectedTooth} hover={hover} fresh={animateIn}
          onSelect={(id) => select(id, false)} onHover={setHover} />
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
          {ordered.length === 0 ? <p className="empty-note">Nothing was flagged on this X-ray. Read it yourself before telling the patient it's clear.</p> : (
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
          <p className="keys caption"><kbd>J</kbd><kbd>K</kbd> move <kbd>C</kbd> confirm <kbd>X</kbd> reject <kbd>F</kbd> zoom</p>
        </section>

        <section className="tile note-tile printable">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-violet)" }}><span className="squircle"><FileText /></span>Note for {patientName.split(" ")[0]}
            <span className="end no-print">
              <button className="icon-btn" aria-label="Copy the note" title="Copy" onClick={async () => {
                try { await navigator.clipboard.writeText(study.report.join("\n\n")); toast("Note copied"); }
                catch { toast("Copying isn't allowed here. Select the text instead.", { tone: "error" }); }
              }}><Copy /></button>
              <button className="icon-btn" aria-label="Print the note" title="Print" onClick={() => print()}><Printer /></button>
            </span></div>
          {pending > 0 && <p className="pending-note no-print">Only confirmed findings are written here. {pending} still need{pending === 1 ? "s" : ""} your review.</p>}
          <div className="note">{study.report.map((line, i) => <p key={i}>{line}</p>)}</div>
        </section>
      </div>
    </div>
  );
}
