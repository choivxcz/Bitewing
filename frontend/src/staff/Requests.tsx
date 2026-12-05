import { AnimatePresence, motion } from "motion/react";
import { CalendarDays, ChevronRight, Link, ListOrdered, Phone, X, CheckCircle, Search, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { RequestStatus, Summary, TriageRequest, Urgency } from "../lib/api";
import { api, imageUrl } from "../lib/api";
import { URGENCY, URGENCY_ORDER, capitalize } from "../lib/dental";
import { ago, fmtTime } from "../lib/format";
import { PhotoCheck } from "../shared/Brand";
import { Segmented } from "../shared/Segmented";
import { useToast } from "../shared/Toasts";
import { PatientLink, UrgencyGuide, WeekChart } from "./Insights";
import { Avatar } from "./Patients";
import { SideSheet } from "./Sheet";

const STATUS: Record<RequestStatus, string> = { new: "New", contacted: "Called", booked: "Booked", closed: "Closed" };
type Filter = "all" | Urgency;

export function Requests({ queue, reload }: { queue: TriageRequest[] | null; reload(): Promise<void> }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<number | null>(null);
  const toast = useToast();
  const open = queue?.find((t) => t.id === openId) ?? null;

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: queue?.length ?? 0 };
    for (const t of queue ?? []) c[t.urgency] = (c[t.urgency] ?? 0) + 1;
    return c;
  }, [queue]);
  const sections = URGENCY_ORDER.filter((u) => filter === "all" || filter === u)
    .map((u) => [u, (queue ?? []).filter((t) => t.urgency === u)] as const).filter(([, rows]) => rows.length);

  async function setStatus(t: TriageRequest, status: RequestStatus, quiet = false) {
    const prev = t.status;
    try {
      await api(`/api/triage/${t.id}`, { method: "PATCH", json: { status } });
    } catch (e) { toast((e as Error).message, { tone: "error" }); return; }
    setOpenId(null);
    await reload();
    if (!quiet) toast(`${t.name}: ${STATUS[status].toLowerCase()}`, { action: { label: "Undo", run: () => setStatus({ ...t, status }, prev, true) } });
  }

  // wide screens show the selected request beside the list; narrow ones slide it in as a sheet
  const wide = useWide();
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => { if (wide) api<Summary>("/api/summary").then(setSummary).catch(() => {}); }, [wide, queue]);
  const shown = open ?? (wide ? sections[0]?.[1][0] ?? null : null);

  return (
    <div className="page">
      <div className={wide ? "split-page requests-split" : ""}>
      <div className="split-main">
      <header className="page-head">
        <h1 className="large-title">Requests</h1>
      </header>
      <p className="lede muted">From the clinic's public page, most urgent first. Call each patient back, then mark it booked or closed.</p>
      <Segmented<Filter> label="Filter by urgency" value={filter} onChange={setFilter}
        options={[{ value: "all", label: <>All <span className="seg-count num">{counts.all}</span></> },
          ...URGENCY_ORDER.map((u) => ({ value: u, label: <>{URGENCY[u].word} <span className="seg-count num">{counts[u] ?? 0}</span></> }))]} />

      {queue === null ? (
        <div className="group" style={{ marginTop: 20 }}>{[0, 1, 2].map((i) => <div key={i} className="row skeleton-row"><span className="skel circle" /><span className="skel line" /></div>)}</div>
      ) : sections.length === 0 ? (
        <div className="empty big">
          <span className="squircle lg" style={{ ["--hue" as string]: queue.length ? "var(--hue-amber)" : "var(--hue-green)" }}>
            {queue.length ? <Search /> : <CheckCircle />}
          </span>
          <h2 className="title-2">{queue.length ? "No requests in this filter" : "All caught up"}</h2>
          <p className="muted" style={{ maxWidth: "40ch" }}>
            {queue.length
              ? "No requests match the current urgency filter. Try selecting a different filter or 'All' to see everything."
              : "No patients are waiting. New requests from the clinic's public page will appear here automatically."}
          </p>
          {!queue.length && (
            <div className="empty-note" style={{ marginTop: 16, textAlign: "left", maxWidth: "320px" }}>
              <p style={{ fontWeight: 600, marginBottom: 8 }}>How it works:</p>
              <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
                <li>Patients visit your clinic's public page</li>
                <li>They answer questions about symptoms</li>
                <li>Optionally upload a photo of their teeth</li>
                <li>AI triages urgency (Emergency → Routine)</li>
                <li>You call them back and mark as Booked/Closed</li>
              </ul>
            </div>
          )}
          {queue.length && (
            <button className="btn secondary" onClick={() => setFilter("all")} style={{ marginTop: 12 }}>
              <RotateCcw />Show all requests
            </button>
          )}
        </div>
      ) : sections.map(([u, rows]) => (
        <section key={u} className="list-section">
          <h2 className="group-label urgency-label" style={{ ["--hue" as string]: URGENCY[u].color }}><span className="dot" />{URGENCY[u].word}<span className="faint num">{rows.length}</span></h2>
          <div className="group">
            <AnimatePresence initial={false}>
              {rows.map((t) => (
                <motion.button key={t.id} layout className={`row link-row${wide && shown?.id === t.id ? " selected" : ""}`} onClick={() => setOpenId(t.id)}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: 30 }}>
                  <Avatar name={t.name} />
                  <span className="row-body">
                    <span className="headline">{t.name}{t.status === "new" && <span className="new-dot" aria-label="new" />}</span>
                    <span className="subhead one-line">{t.reasons.join(", ")}</span>
                  </span>
                  {t.image_file && <img className="row-thumb" src={imageUrl(t.image_file)} alt="" loading="lazy" />}
                  <span className="row-meta"><span className="caption">{ago(t.created_at)}</span>{t.status !== "new" && <span className="tag">{STATUS[t.status]}</span>}</span>
                  <ChevronRight className="chev" />
                </motion.button>
              ))}
            </AnimatePresence>
          </div>
        </section>
      ))}
      </div>
      {wide && !shown && (
        <aside className="split-side">
          <section className="tile" style={{ ["--hue" as string]: "var(--hue-orange)" }}>
            <div className="tile-head"><span className="squircle"><CalendarDays /></span>Requests this week</div>
            <WeekChart times={summary?.request_times ?? []} />
          </section>
          <section className="tile" style={{ ["--hue" as string]: "var(--hue-red)" }}>
            <div className="tile-head"><span className="squircle"><ListOrdered /></span>How urgency is decided</div>
            <UrgencyGuide />
          </section>
          <section className="tile" style={{ ["--hue" as string]: "var(--hue-blue)" }}>
            <div className="tile-head"><span className="squircle"><Link /></span>Patient page</div>
            <p className="caption">Share this link or put it on your website. Patients answer a few questions and can add a photo.</p>
            <PatientLink onCopied={() => toast("Link copied")} />
          </section>
        </aside>
      )}
      {wide && shown && (
        <aside className="split-side detail-panel" aria-label={`Request from ${shown.name}`}>
          <motion.div key={shown.id} className="detail-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }}>
            <RequestDetail t={shown} onStatus={(s) => setStatus(shown, s)} />
          </motion.div>
        </aside>
      )}
      </div>

      <SideSheet open={!wide && !!open} onClose={() => setOpenId(null)} label={open ? `Request from ${open.name}` : "Request"}>
        {open && <RequestDetail t={open} onClose={() => setOpenId(null)} onStatus={(s) => setStatus(open, s)} />}
      </SideSheet>
    </div>
  );
}

function useWide() {
  const query = "(min-width: 1200px)";
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query), on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

function RequestDetail({ t, onClose, onStatus }: { t: TriageRequest; onClose?(): void; onStatus(s: RequestStatus): void }) {
  const u = URGENCY[t.urgency], s = t.symptoms;
  const told = [`pain ${s.pain ?? 0} out of 10`, s.swelling === "face" ? "face or jaw swollen" : s.swelling === "gum" ? "gums swollen" : "no swelling",
    s.fever && "fever", s.trauma && "broken or knocked-out tooth", s.bleeding && "bleeding that won't stop", s.breathing && "trouble breathing or swallowing"].filter(Boolean);
  return (
    <>
      {onClose && (
        <header className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><X /></button>
        </header>
      )}
      <div className="sheet-body">
        <div className="sheet-hero">
          <Avatar name={t.name} size={64} />
          <h2 className="large-title">{t.name}</h2>
          <span className="urgency-pill" style={{ ["--hue" as string]: u.color }}><span className="dot" />{u.word}, {STATUS[t.status].toLowerCase()}</span>
        </div>
        <a className="call-card" href={`tel:${t.phone}`}><span className="squircle" style={{ ["--hue" as string]: "var(--hue-green)" }}><Phone /></span>
          <span className="row-body"><span className="headline">Call {t.name.split(" ")[0]}</span><span className="subhead num">{t.phone}</span></span></a>
        <div className="group">
          <div className="kv"><span className="label">Why this urgency</span><ul className="reasons">{t.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <div className="kv"><span className="label">What they told us</span><p>{capitalize(told.join(", "))}</p></div>
          <div className="kv"><span className="label">Received</span><p>{fmtTime(t.created_at)} ({ago(t.created_at).toLowerCase()})</p></div>
        </div>
        {t.image_file && (
          <div className="group pad"><span className="label">Photo</span>
            <PhotoCheck src={imageUrl(t.image_file)} findings={t.findings} alt={`Photo from ${t.name}`} />
            {!t.findings.length && <p className="caption">The photo check found nothing, or it hasn't run.</p>}
          </div>
        )}
      </div>
      <footer className="sheet-foot">
        <button className="btn secondary" disabled={t.status === "contacted"} onClick={() => onStatus("contacted")}>Mark as called</button>
        <button className="btn" disabled={t.status === "booked"} onClick={() => onStatus("booked")}>Mark as booked</button>
        <button className="btn plain full" disabled={t.status === "closed"} onClick={() => onStatus("closed")}>Close request</button>
      </footer>
    </>
  );
}
