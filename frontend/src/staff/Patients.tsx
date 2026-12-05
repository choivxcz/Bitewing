import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, ImagePlus, Images, Phone, Plus, Search, ShieldCheck, UserRound, Upload, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Patient, PatientRow, Study, ModelReport, Summary } from "../lib/api";
import { api } from "../lib/api";
import { age, avatarColor, fmtDate, initials } from "../lib/format";
import { useToast } from "../shared/Toasts";
import { AiScores, RecentXrays } from "./Insights";
import { Modal } from "./Sheet";
import { StudyView } from "./StudyView";
import { ReadingFilm } from "./XrayViewer";
import { PatientTimeline } from "./Timeline";

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: avatarColor(name) }}>{initials(name)}</span>;
}

// ---------------------------------------------------------------- the list

export function PatientList({ onOpen, newOpen, setNewOpen }: { onOpen(id: number): void; newOpen: boolean; setNewOpen(v: boolean): void }) {
  const [patients, setPatients] = useState<PatientRow[] | null>(null);
  const [q, setQ] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (query: string) => setPatients(await api<PatientRow[]>(`/api/patients?q=${encodeURIComponent(query)}`)), []);
  useEffect(() => { load(q); }, [q, load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target as HTMLElement).closest("input, textarea")) { e.preventDefault(); searchRef.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const groups = useMemo(() => {
    const m = new Map<string, PatientRow[]>();
    for (const p of patients ?? []) {
      const letter = p.name.trim()[0]?.toUpperCase() ?? "#";
      m.set(letter, [...(m.get(letter) ?? []), p]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [patients]);

  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => { api<Summary>("/api/summary").then(setSummary).catch(() => setSummary(null)); }, []);
  const [report, setReport] = useState<ModelReport | null>(null);
  useEffect(() => { api<ModelReport>("/api/model-report").then(setReport).catch(() => {}); }, []);
  const xrays = summary?.studies.length ?? 0;

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="large-title">Patients</h1>
        <button className="btn" onClick={() => setNewOpen(true)}><Plus />New patient</button>
      </header>
      <div className="split-page">
      <div className="split-main">
      <label className="search-field">
        <Search aria-hidden="true" />
        <input ref={searchRef} type="search" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search patients" />
        <kbd>/</kbd>
      </label>

      {patients === null ? (
        <div className="group">{[0, 1, 2, 3].map((i) => <div key={i} className="row skeleton-row"><span className="skel circle" /><span className="skel line" /></div>)}</div>
      ) : patients.length === 0 ? (
        <div className="empty big">
          <span className="squircle lg" style={{ ["--hue" as string]: q ? "var(--hue-amber)" : "var(--hue-blue)" }}>
            {q ? <Search /> : <UserRound />}
          </span>
          <h2 className="title-2">{q ? "No patients found" : "No patients yet"}</h2>
          <p className="muted" style={{ maxWidth: "40ch" }}>
            {q
              ? "No patients match your search. Check the spelling or try a different name."
              : "Get started by adding your first patient. You'll be able to upload X-rays, review AI findings, and build treatment plans."}
          </p>
          {!q && (
            <div className="empty-note" style={{ marginTop: 16, textAlign: "left", maxWidth: "300px" }}>
              <p style={{ fontWeight: 600, marginBottom: 8 }}>What you can do:</p>
              <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
                <li>Add patients with name, birth year, and phone</li>
                <li>Upload panoramic X-rays (drag & drop supported)</li>
                <li>Review AI-detected findings with one click</li>
                <li>Create treatment plans from confirmed findings</li>
                <li>Track patient history over time</li>
              </ul>
            </div>
          )}
          <button className="btn" onClick={() => setNewOpen(true)} style={{ marginTop: 12 }}><Plus />{q ? "Clear search" : "Add your first patient"}</button>
        </div>
      ) : groups.map(([letter, rows]) => (
        <section key={letter} className="list-section">
          <h2 className="group-label">{letter}</h2>
          <div className="group">
            {rows.map((p, i) => (
              <motion.button key={p.id} className="row link-row" onClick={() => onOpen(p.id)}
                initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.025 }}>
                <Avatar name={p.name} />
                <span className="row-body">
                  <span className="headline">{p.name}</span>
                  <span className="subhead">{[age(p.birth_year) != null && `${age(p.birth_year)} years`, p.study_count ? `${p.study_count} X-ray${p.study_count > 1 ? "s" : ""}` : "No X-rays yet"].filter(Boolean).join(", ")}</span>
                </span>
                <ChevronRight className="chev" />
              </motion.button>
            ))}
          </div>
        </section>
      ))}
      <section className="tile main-xrays">
        <div className="tile-head" style={{ ["--hue" as string]: "var(--brand)" }}><span className="squircle"><Images /></span>Recent X-rays<span className="end">{xrays >= 50 ? "50+" : xrays} on file</span></div>
        <RecentXrays studies={summary?.studies ?? []} onOpen={onOpen} limit={6} />
      </section>
      </div>
      <aside className="split-side">
        <section className="tile">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-blue)" }}><span className="squircle"><Users /></span>At a glance</div>
          <dl className="stats">
            <div><dt>Patients on file</dt><dd className="round num">{summary?.patient_count ?? "–"}</dd></div>
            <div><dt>X-rays on file</dt><dd className="round num">{xrays >= 50 ? "50+" : xrays}</dd></div>
            <div><dt>Waiting for your review</dt><dd className="round num" style={{ color: "var(--brand)" }}>{summary?.studies.filter((s) => s.pending > 0).length ?? "–"}</dd></div>
          </dl>
        </section>
        <section className="tile ai-tile">
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-violet)" }}><span className="squircle"><ShieldCheck /></span>How reliable is the AI</div>
          <AiScores report={report} />
        </section>
      </aside>
      </div>
      <NewPatient open={newOpen} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); onOpen(id); }} />
    </div>
  );
}

function NewPatient({ open, onClose, onCreated }: { open: boolean; onClose(): void; onCreated(id: number): void }) {
  const [name, setName] = useState(""), [year, setYear] = useState(""), [phone, setPhone] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { if (open) { setName(""); setYear(""); setPhone(""); setError(""); } }, [open]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter the patient's name.");
    setBusy(true);
    try {
      const { id } = await api<{ id: number }>("/api/patients", { method: "POST", json: { name, birth_year: year ? Number(year) : null, phone: phone || null } });
      toast(`Added ${name.trim()}`);
      onCreated(id);
    } catch (ex) { setError((ex as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal open={open} onClose={onClose} title="New patient">
      <form className="form-stack" onSubmit={save} noValidate>
        <div className="field"><label htmlFor="np-name">Full name</label><input id="np-name" className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></div>
        <div className="pair">
          <div className="field"><label htmlFor="np-year">Birth year</label><input id="np-year" className="input" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1990" /></div>
          <div className="field"><label htmlFor="np-phone">Phone</label><input id="np-phone" className="input" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0917 123 4567" /></div>
        </div>
        {error && <p className="banner-error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? <span className="spinner" /> : null}Add patient</button></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- one patient

export function PatientPage({ id, onBack }: { id: number; onBack(): void }) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [study, setStudy] = useState<Study | null>(null);
  const [studies, setStudies] = useState<Study[]>([]);
  const [reading, setReading] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const openStudy = useCallback(async (sid: number) => { setFresh(false); setStudy(await api<Study>(`/api/studies/${sid}`)); }, []);
  useEffect(() => {
    let live = true;
    api<Patient>(`/api/patients/${id}`).then((p) => { if (!live) return; setPatient(p); if (p.studies[0]) openStudy(p.studies[0].id); });
    api<Study[]>(`/api/patients/${id}/studies`).then(setStudies).catch(() => setStudies([]));
    return () => { live = false; };
  }, [id, openStudy]);

  const upload = useCallback(async (file: File) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast("That file isn't an X-ray image. Use PNG, JPEG or WebP.", { tone: "error" });
    const url = URL.createObjectURL(file);
    setReading(url);
    try {
      const form = new FormData();
      form.append("xray", file);
      const s = await api<Study>(`/api/patients/${id}/studies`, { method: "POST", form });
      setPatient((p) => p && { ...p, studies: [{ id: s.id, created_at: s.created_at }, ...p.studies] });
      setFresh(true);
      setStudy(s);
      toast(s.findings.length ? `${s.teeth.length} teeth numbered, ${s.findings.length} findings to review` : `${s.teeth.length} teeth numbered, nothing flagged`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      URL.revokeObjectURL(url);
      setReading(null);
    }
  }, [id, toast]);

  // drop an X-ray anywhere on the page
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");
    const enter = (e: DragEvent) => { if (has(e)) { depth++; setDropping(true); } };
    const over = (e: DragEvent) => { if (has(e)) e.preventDefault(); };
    const leave = () => { if (--depth <= 0) { depth = 0; setDropping(false); } };
    const drop = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); depth = 0; setDropping(false); const f = e.dataTransfer!.files[0]; if (f) upload(f); };
    document.addEventListener("dragenter", enter); document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave); document.addEventListener("drop", drop);
    return () => { document.removeEventListener("dragenter", enter); document.removeEventListener("dragover", over); document.removeEventListener("dragleave", leave); document.removeEventListener("drop", drop); };
  }, [upload]);

  if (!patient) return <div className="page"><div className="skel line" style={{ width: 220, height: 34 }} /></div>;
  const years = age(patient.birth_year);
  return (
    <div className="page wide">
      <button className="back" onClick={onBack}><ChevronLeft />Patients</button>
      <header className="patient-head">
        <Avatar name={patient.name} size={64} />
        <div className="who">
          <h1 className="large-title">{patient.name}</h1>
          <div className="chips">
            {years != null && <span className="chip">{years} years old</span>}
            {patient.phone && <a className="chip" href={`tel:${patient.phone}`}><Phone />{patient.phone}</a>}
            <span className="chip num">Record {String(patient.id).padStart(4, "0")}</span>
          </div>
        </div>
        <div className="head-actions">
          {patient.studies.length > 1 && (
            <select className="visit-select" aria-label="Choose an X-ray" value={study?.id ?? ""} onChange={(e) => openStudy(Number(e.target.value))}>
              {patient.studies.map((s) => <option key={s.id} value={s.id}>X-ray of {fmtDate(s.created_at)}</option>)}
            </select>
          )}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
          <button className="btn" id="upload-btn" disabled={!!reading} onClick={() => fileRef.current?.click()}>{reading ? <span className="spinner" /> : <Upload />}{reading ? "Reading" : "Upload X-ray"}</button>
        </div>
      </header>

      {reading ? (
        <div className="study"><div className="study-main"><ReadingFilm src={reading} /></div>
          <div className="study-side"><div className="tile">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skel line" style={{ marginBottom: 14 }} />)}</div></div></div>
      ) : study ? (
        <StudyView key={study.id} study={study} patientName={patient.name} fresh={fresh} />
      ) : (
        <div className="empty big">
          <span className="squircle lg" style={{ ["--hue" as string]: "var(--brand)" }}><ImagePlus /></span>
          <h2 className="title-2">No X-rays yet</h2>
          <p className="muted">Upload a panoramic X-ray, or drop the file anywhere on this page. Bitewing numbers the teeth and marks possible problems for you to review.</p>
          <button className="btn" onClick={() => fileRef.current?.click()}><Upload />Upload X-ray</button>
        </div>
      )}

      <AnimatePresence>
        {dropping && (
          <motion.div className="drop-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="drop-card" initial={{ scale: 0.94 }} animate={{ scale: 1 }}><ImagePlus />Drop the X-ray to add it to {patient.name.split(" ")[0]}'s record</motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {studies.length > 0 && <PatientTimeline patientId={patient.id} studies={studies} />}
    </div>
  );
}
