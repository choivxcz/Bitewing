import { AnimatePresence, motion } from "motion/react";
import { House, Inbox, Keyboard, LogOut, Search, ShieldCheck, Upload, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PatientRow, TriageRequest, User } from "../lib/api";
import { ApiError, api } from "../lib/api";
import { initials } from "../lib/format";
import { ToothMark } from "../shared/Brand";
import { useToast } from "../shared/Toasts";
import { PatientList, PatientPage } from "./Patients";
import { Report } from "./Report";
import { Requests } from "./Requests";
import { Modal } from "./Sheet";
import { Today } from "./Today";

export type View = "today" | "patients" | "requests" | "report";

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => { api<User>("/api/me").then(setUser).catch(() => setUser(null)); }, []);
  if (user === undefined) return null;
  if (user === null) return <Login onSignedIn={setUser} />;
  return <Shell user={user} />;
}

function Login({ onSignedIn }: { onSignedIn(u: User): void }) {
  const [username, setUsername] = useState(""), [password, setPassword] = useState("");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/login", { method: "POST", json: { username: username.trim().toLowerCase(), password } });
      onSignedIn(await api<User>("/api/me"));
    } catch (ex) { setError((ex as Error).message); setShake((s) => s + 1); } finally { setBusy(false); }
  }
  return (
    <main className="login">
      <motion.form key={shake} className="login-card" onSubmit={submit} noValidate
        initial={shake ? { x: 0 } : { opacity: 0, y: 18 }} animate={shake ? { x: [0, -8, 8, -6, 6, 0] } : { opacity: 1, y: 0 }}
        transition={shake ? { duration: 0.35 } : { type: "spring", stiffness: 240, damping: 26 }}>
        <span className="brand-badge"><ToothMark size={30} /></span>
        <h1 className="title-2">Bitewing</h1>
        <p className="muted">Sign in to see today's patients and X-rays.</p>
        <div className="login-fields">
          <input className="input" placeholder="Username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} aria-label="Username" autoFocus />
          <input className="input" placeholder="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
        </div>
        {error && <p className="banner-error" role="alert">{error}</p>}
        <button className="btn large full" disabled={busy}>{busy && <span className="spinner" />}Sign in</button>
        <p className="caption">For dentists and clinic staff. Records stay on this clinic's own server.</p>
      </motion.form>
    </main>
  );
}

function Shell({ user }: { user: User }) {
  const [view, setView] = useState<View>("today");
  const [patientId, setPatientId] = useState<number | null>(null);
  const [queue, setQueue] = useState<TriageRequest[] | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [newPatient, setNewPatient] = useState(false);
  const lastNew = useRef<number | null>(null);
  const toast = useToast();

  const go = useCallback((v: View, pid?: number) => { setView(v); setPatientId(pid ?? null); window.scrollTo({ top: 0 }); }, []);
  const reloadQueue = useCallback(async () => {
    try {
      const q = await api<TriageRequest[]>("/api/triage");
      setQueue(q);
      const n = q.filter((t) => t.status === "new").length;
      if (lastNew.current !== null && n > lastNew.current) {
        const more = n - lastNew.current;
        toast(`${more} new patient request${more > 1 ? "s" : ""}`, { action: { label: "View", run: () => go("requests") } });
      }
      lastNew.current = n;
    } catch (e) { if (e instanceof ApiError && e.status === 401) location.reload(); }
  }, [toast, go]);
  useEffect(() => { reloadQueue(); const t = setInterval(reloadQueue, 60_000); return () => clearInterval(t); }, [reloadQueue]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen(true); return; }
      if (e.key === "?" && !(e.target as HTMLElement).closest("input, textarea")) setHelpOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const newCount = queue?.filter((t) => t.status === "new").length ?? 0;
  const nav: { v: View; label: string; icon: React.ReactNode; hue: string; badge?: number }[] = [
    { v: "today", label: "Today", icon: <House />, hue: "var(--brand)" },
    { v: "patients", label: "Patients", icon: <Users />, hue: "var(--hue-blue)" },
    { v: "requests", label: "Requests", icon: <Inbox />, hue: "var(--hue-orange)", badge: newCount },
    { v: "report", label: "AI report", icon: <ShieldCheck />, hue: "var(--hue-violet)" },
  ];
  const signOut = async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); location.reload(); };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-badge small"><ToothMark size={18} /></span>Bitewing</div>
        <button className="search-pill" onClick={() => setPaletteOpen(true)}><Search />Search<kbd>{/Mac/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd></button>
        <nav aria-label="Sections">
          {nav.map((n) => (
            <button key={n.v} className="nav-item" aria-current={view === n.v ? "page" : undefined} onClick={() => go(n.v)}>
              {view === n.v && <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
              <span className="squircle" style={{ ["--hue" as string]: n.hue }}>{n.icon}</span>
              <span className="nav-label">{n.label}</span>
              {!!n.badge && <span className="badge num">{n.badge}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <button className="nav-item quiet" onClick={() => setHelpOpen(true)}><Keyboard />Shortcuts</button>
          <div className="me"><span className="avatar" style={{ background: "var(--text)" }}>{initials(user.display_name)}</span>
            <span className="row-body"><span className="headline">{user.display_name}</span><span className="caption">Signed in</span></span>
            <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={signOut}><LogOut /></button></div>
        </div>
      </aside>

      <main className="main">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={`${view}-${patientId ?? ""}`} initial={{ opacity: 0, x: patientId ? 24 : 0, y: patientId ? 0 : 8 }}
            animate={{ opacity: 1, x: 0, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}>
            {view === "today" && <Today user={user} queue={queue} go={go} />}
            {view === "patients" && (patientId
              ? <PatientPage id={patientId} onBack={() => go("patients")} />
              : <PatientList onOpen={(id) => go("patients", id)} newOpen={newPatient} setNewOpen={setNewPatient} />)}
            {view === "requests" && <Requests queue={queue} reload={reloadQueue} />}
            {view === "report" && <Report />}
          </motion.div>
        </AnimatePresence>
      </main>

      <Palette open={paletteOpen} onClose={() => setPaletteOpen(false)} go={go} patientId={view === "patients" ? patientId : null}
        actions={{ newPatient: () => { go("patients"); setNewPatient(true); }, help: () => setHelpOpen(true) }} />
      <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" width={440}>
        <dl className="shortcuts">
          {[["Ctrl K", "Search patients and actions"], ["J  K", "Next and previous finding"], ["C", "Confirm the finding"], ["X", "Reject the finding"],
            ["U", "Undo the decision"], ["F", "Zoom to the finding"], ["+  -", "Zoom in and out"], ["0", "Fit the X-ray"], ["Esc", "Clear the selection"],
            ["/", "Search the patient list"], ["?", "Show this list"]].map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
        </dl>
      </Modal>
    </div>
  );
}

function Palette({ open, onClose, go, patientId, actions }: {
  open: boolean; onClose(): void; go(v: View, pid?: number): void; patientId: number | null; actions: { newPatient(): void; help(): void };
}) {
  const [q, setQ] = useState(""), [found, setFound] = useState<PatientRow[]>([]), [sel, setSel] = useState(0);
  useEffect(() => { if (open) { setQ(""); setSel(0); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => api<PatientRow[]>(`/api/patients?q=${encodeURIComponent(q.trim())}`).then((r) => { setFound(r.slice(0, 6)); setSel(0); }).catch(() => setFound([])), 100);
    return () => clearTimeout(t);
  }, [q, open]);
  const commands = [
    { label: "Go to Today", icon: <House />, run: () => go("today") },
    { label: "Go to Requests", icon: <Inbox />, run: () => go("requests") },
    { label: "How reliable is the AI?", icon: <ShieldCheck />, run: () => go("report") },
    { label: "Add a new patient", icon: <UserPlus />, run: actions.newPatient },
    patientId != null && { label: "Upload an X-ray for this patient", icon: <Upload />, run: () => (document.getElementById("upload-btn") as HTMLButtonElement | null)?.click() },
    { label: "Keyboard shortcuts", icon: <Keyboard />, run: actions.help },
  ].filter(Boolean).filter((c) => !q || (c as { label: string }).label.toLowerCase().includes(q.toLowerCase())) as { label: string; icon: React.ReactNode; run(): void }[];
  const items = [...found.map((p) => ({ label: p.name, sub: p.study_count ? `${p.study_count} X-ray${p.study_count > 1 ? "s" : ""}` : "No X-rays", avatar: p.name, run: () => go("patients", p.id) })),
    ...commands.map((c) => ({ ...c, sub: "", avatar: "" }))];
  const pick = (i: number) => { const it = items[i]; if (!it) return; onClose(); it.run(); };
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim top" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div className="palette sheet" role="dialog" aria-modal="true" aria-label="Search"
            initial={{ opacity: 0, y: -10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 500, damping: 36 }}>
            <label className="palette-input"><Search />
              <input autoFocus placeholder="Search patients or type a command" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search"
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
                  else if (e.key === "Enter") { e.preventDefault(); pick(sel); }
                  else if (e.key === "Escape") onClose();
                }} />
            </label>
            <ul role="listbox">
              {items.length === 0 && <li className="palette-empty">Nothing matches that name.</li>}
              {items.map((it, i) => (
                <li key={`${it.label}-${i}`} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={() => pick(i)}>
                  {it.avatar ? <span className="avatar" style={{ background: "var(--hue-blue)", width: 28, height: 28, fontSize: 11 }}>{initials(it.avatar)}</span> : <span className="palette-icon">{(it as { icon?: React.ReactNode }).icon}</span>}
                  <span className="grow">{it.label}</span>{it.sub && <span className="caption">{it.sub}</span>}
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
