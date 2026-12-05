import { Camera, CircleCheck, Database, Download, ExternalLink, Grid3x3, Info, ListChecks, OctagonAlert, ScanLine, ShieldCheck, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import CountUp from "../components/CountUp/CountUp";
import type { ClassScore, ModelReport, ModelScore } from "../lib/api";
import { api } from "../lib/api";
import { PHOTO_COLORS, kind as findingKind, toothName } from "../lib/dental";
import { fmtDate } from "../lib/format";
import { ToothMark } from "../shared/Brand";
import { gsap, useGSAP } from "../shared/motion";

type Kind = "findings" | "teeth" | "photo";
const ORDER: Kind[] = ["findings", "teeth", "photo"];
const META: Record<Kind, { icon: React.ReactNode; hue: string; unit: string; what: string }> = {
  findings: { icon: <ScanLine />, hue: "var(--brand)", unit: "X-rays", what: "Marks caries, root canals, impacted wisdom teeth and more on panoramic X-rays." },
  teeth: { icon: <ToothMark size={17} />, hue: "var(--hue-blue)", unit: "X-rays", what: "Numbers all 32 teeth (FDI) so each finding lands on the right tooth." },
  photo: { icon: <Camera />, hue: "var(--hue-teal)", unit: "photos", what: "Outlines cavities, fillings, crowns and worn enamel in patients' phone photos." },
};
const PHOTO_NAMES: Record<string, [string, string]> = {
  Caries: ["Possible cavity", "Ca"], Filling: ["Existing filling", "Fi"], Crown: ["Existing crown", "Cr"], Abrasion: ["Worn enamel", "Ab"],
};

function labelOf(k: Kind, name: string): { word: string; sub?: string; abbr: string; color: string } {
  if (k === "teeth") return { word: `Tooth ${name}`, sub: toothName(Number(name)), abbr: name, color: "var(--hue-blue)" };
  if (k === "photo") { const [word, abbr] = PHOTO_NAMES[name] ?? [name, "?"]; return { word, abbr, color: PHOTO_COLORS[word] ?? "var(--hue-grey)" }; }
  const f = findingKind(name);
  return { word: f.word, sub: f.explain, abbr: f.abbr, color: f.color };
}

const pct = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v * 100)}%`);

/** Plain-language rating. Status colours always come with an icon and a word. */
function verdict(c: { ap50: number | null; support?: number; recall?: number | null }) {
  if (c.support !== undefined && c.support < 20) return { word: "Too few cases", hue: "var(--hue-grey)", icon: <Info />, tone: "few" };
  if (c.recall === 0 || c.ap50 == null || c.ap50 < 0.4) return { word: "Check yourself", hue: "var(--hue-red)", icon: <OctagonAlert />, tone: "weak" };
  if (c.ap50 < 0.65) return { word: "Double-check", hue: "var(--hue-amber)", icon: <TriangleAlert />, tone: "fair" };
  if (c.ap50 < 0.85) return { word: "Reliable", hue: "var(--hue-teal)", icon: <CircleCheck />, tone: "good" };
  return { word: "Very reliable", hue: "var(--hue-green)", icon: <CircleCheck />, tone: "great" };
}

export function Report() {
  const [report, setReport] = useState<ModelReport | null>(null);
  const [sel, setSel] = useState<Kind>("findings");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { api<ModelReport>("/api/model-report").then(setReport).catch(() => setReport({ models: {} })); }, []);

  const kinds = ORDER.filter((k) => report?.models[k]);
  const m = report?.models[sel] ?? (kinds[0] ? report!.models[kinds[0]] : undefined);
  const active = m === report?.models[sel] ? sel : kinds[0];

  // signature motion: cards rise in once, then the detail panels and their bars re-play whenever the model changes
  useGSAP(() => {
    gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(".rp-card", { y: 18, opacity: 0, duration: 0.6, ease: "power3.out", stagger: 0.07, clearProps: "transform,opacity" });
    });
  }, { scope: root, dependencies: [kinds.length] });
  useGSAP(() => {
    gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(".rp-detail .tile", { y: 14, opacity: 0, duration: 0.5, ease: "power3.out", stagger: 0.06 });
      gsap.from(".rp-fill", { scaleX: 0, transformOrigin: "left center", duration: 0.8, ease: "expo.out", stagger: 0.02, delay: 0.15 });
      gsap.from(".cm-cell", { opacity: 0, duration: 0.4, stagger: { amount: 0.5, from: "start" }, delay: 0.2 });
    });
  }, { scope: root, dependencies: [active, kinds.length] });

  const exportReport = () => {
    if (!report) return;
    const json = JSON.stringify(report, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ai-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="page wide report" ref={root}>
      <header className="page-head stacked">
        <span className="caption today-date">{report?.generated_at ? `Scored ${fmtDate(Date.parse(report.generated_at) / 1000)} on ${report.device}` : "Model check"}</span>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 16, width: "100%", justifyContent: "space-between" }}>
          <h1 className="large-title">How reliable is the AI?</h1>
          {report && <button className="btn secondary" onClick={exportReport}><Download />Export report (JSON)</button>}
        </div>
      </header>
      <p className="lede muted">Each model was scored on {report ? "images it never learned from" : "…"}. Nothing it suggests reaches a patient until a dentist confirms it, and these numbers show where to trust it and where to look twice.</p>

      {report && !kinds.length && (
        <div className="empty"><span className="squircle lg"><ShieldCheck /></span><h2 className="title-2">No report yet</h2>
          <p className="muted">Run <code>.venv\Scripts\python tools\report.py</code> on the server to score the models.</p></div>
      )}

      <div className="rp-cards">
        {kinds.map((k) => <ModelCard key={k} k={k} m={report!.models[k]!} selected={k === active} onSelect={() => setSel(k)} />)}
      </div>

      {m && active && (
        <div className="rp-detail" key={active}>
          <div className="rp-col">
          <section className="tile rp-classes" style={{ ["--hue" as string]: META[active].hue }}>
            <div className="tile-head"><span className="squircle"><ListChecks /></span>{active === "teeth" ? "Tooth by tooth" : "Finding by finding"}<span className="end">{m.images} {META[active].unit}, IoU 0.5</span></div>
            <ClassTable k={active} m={m} />
          </section>
          <section className="tile rp-matrix" style={{ ["--hue" as string]: "var(--hue-blue)" }}>
            <div className="tile-head"><span className="squircle"><Grid3x3 /></span>Confusion matrix<span className="end">At the app's cut-off of {m.conf}</span></div>
            <Confusion k={active} m={m} />
          </section>
          </div>
          <div className="rp-col">
          <section className="tile rp-plain" style={{ ["--hue" as string]: "var(--hue-violet)" }}>
            <div className="tile-head"><span className="squircle"><ShieldCheck /></span>In plain words</div>
            <PlainWords k={active} m={m} />
          </section>
            <section className="tile rp-sweep" style={{ ["--hue" as string]: "var(--hue-orange)" }}>
              <div className="tile-head"><span className="squircle"><SlidersHorizontal /></span>Choosing the cut-off</div>
              <Sweep m={m} />
            </section>
            <section className="tile rp-data" style={{ ["--hue" as string]: "var(--hue-teal)" }}>
              <div className="tile-head"><span className="squircle"><Database /></span>Where the scores come from</div>
              <DataCard m={m} unit={META[active].unit} />
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function ModelCard({ k, m, selected, onSelect }: { k: Kind; m: ModelScore; selected: boolean; onSelect(): void }) {
  const v = verdict({ ap50: m.map50 });
  const [lo, hi] = m.map50_ci ?? [m.map50, m.map50];
  return (
    <button className={`tile tile-link rp-card${selected ? " selected" : ""}`} aria-pressed={selected} onClick={onSelect} style={{ ["--hue" as string]: META[k].hue }}>
      <div className="tile-head"><span className="squircle">{META[k].icon}</span>{m.title}
        <span className="end"><span className="status" style={{ ["--hue" as string]: v.hue }}>{v.icon}{v.word}</span></span></div>
      <p className="caption rp-what">{META[k].what}</p>
      <div className="rp-score">
        <span className="metric-num round num"><CountUp to={Math.round(m.map50 * 100)} duration={1.4} trigger="load" />%</span>
        <span className="muted">overall score<br /><span className="caption">AP50 on {m.images} {m.held_out ? "unseen" : "held-back"} {META[k].unit}</span></span>
      </div>
      <div className="ci" aria-label={`95% range ${pct(lo)} to ${pct(hi)}`}>
        <span className="ci-band" style={{ left: `${lo * 100}%`, width: `${Math.max(1, (hi - lo) * 100)}%` }} />
        <span className="ci-dot" style={{ left: `${m.map50 * 100}%` }} />
      </div>
      <div className="ci-scale caption"><span>0</span><span>95% range {pct(lo)} to {pct(hi)}</span><span>100</span></div>
      <dl className="rp-mini">
        <div><dt>Right when it flags</dt><dd className="num">{pct(m.overall.precision)}</dd></div>
        <div><dt>Finds</dt><dd className="num">{pct(m.overall.recall)}</dd></div>
        <div><dt>Per {m.title === "Phone photo check" ? "photo" : "X-ray"}</dt><dd className="num">{m.ms_per_image ? `${Math.round(m.ms_per_image)} ms` : "–"}</dd></div>
      </dl>
    </button>
  );
}

function ClassTable({ k, m }: { k: Kind; m: ModelScore }) {
  return (
    <div className={`rp-table-wrap${m.classes.length > 10 ? " scroll" : ""}`}>
      <table className="rp-table">
        <thead><tr><th>{k === "teeth" ? "Tooth" : "Finding"}</th><th className="r">Cases</th><th>Score (AP50) with 95% range</th><th className="r wrap">Right when flagged</th><th className="r">Finds</th><th>Verdict</th></tr></thead>
        <tbody>
          {m.classes.map((c) => <ClassRow key={c.name} k={k} c={c} />)}
        </tbody>
      </table>
    </div>
  );
}

function ClassRow({ k, c }: { k: Kind; c: ClassScore }) {
  const l = labelOf(k, c.name), v = verdict(c);
  const [lo, hi] = c.ap50_ci ?? [c.ap50 ?? 0, c.ap50 ?? 0];
  return (
    <tr>
      <td><span className="rp-name"><span className="squircle" style={{ ["--hue" as string]: l.color }}>{l.abbr}</span>
        <span className="row-body"><span className="headline">{l.word}</span>{l.sub && <span className="caption one-line">{l.sub}</span>}</span></span></td>
      <td className="r num">{c.support}</td>
      <td>
        <span className="rp-bar" title={`AP50 ${pct(c.ap50)}, 95% range ${pct(lo)} to ${pct(hi)}`}>
          <span className="rp-track"><span className="rp-fill" style={{ width: `${(c.ap50 ?? 0) * 100}%`, background: l.color }} />
            <span className="rp-whisker" style={{ left: `${lo * 100}%`, width: `${Math.max(0.5, (hi - lo) * 100)}%` }} /></span>
          <span className="num rp-val">{pct(c.ap50)}</span>
        </span>
      </td>
      <td className="r num">{pct(c.precision)}</td>
      <td className="r num">{pct(c.recall)}</td>
      <td><span className="status" style={{ ["--hue" as string]: v.hue }}>{v.icon}{v.word}</span></td>
    </tr>
  );
}

function PlainWords({ k, m }: { k: Kind; m: ModelScore }) {
  const named = m.classes.map((c) => ({ c, l: labelOf(k, c.name), v: verdict(c) }));
  const strong = named.filter((x) => x.v.tone === "great" || x.v.tone === "good");
  const weak = named.filter((x) => x.v.tone === "weak" || x.v.tone === "few");
  const p = m.overall.precision ?? 0, r = m.overall.recall ?? 0;
  const list = (xs: typeof named) => xs.length > 6 ? `${xs.length} of ${named.length} teeth` : xs.map((x) => x.l.word.toLowerCase()).join(", ");
  return (
    <div className="plain">
      <p className="plain-lead">When it flags something it is right <b>{pct(p)}</b> of the time, and it finds <b>{pct(r)}</b> of what is really there.
        {p < r ? " It leans towards flagging too much rather than missing things, so expect some false alarms." : " It leans towards staying quiet rather than raising false alarms."}</p>
      {strong.length > 0 && <p className="plain-row"><span className="status" style={{ ["--hue" as string]: "var(--hue-green)" }}><CircleCheck />Trust</span><span>{list(strong)}</span></p>}
      {weak.length > 0 && <p className="plain-row"><span className="status" style={{ ["--hue" as string]: "var(--hue-red)" }}><OctagonAlert />Look yourself</span><span>{list(weak)}
        {weak.some((x) => x.v.tone === "few") && <span className="caption"> (some had too few test cases to judge)</span>}</span></p>}
      <dl className="glossary">
        <div><dt>Score (AP50)</dt><dd>How well it ranks real findings above wrong ones, when a box overlapping the true spot by half or more counts as a hit. 100% is perfect.</dd></div>
        <div><dt>95% range</dt><dd>Re-scored 500 times on random re-draws of the test set. The true score very likely sits inside it; a wide range means few examples.</dd></div>
        <div><dt>Right when flagged</dt><dd>Precision: of the boxes it shows, how many are real.</dd></div>
        <div><dt>Finds</dt><dd>Recall: of everything really there, how much it marks.</dd></div>
      </dl>
    </div>
  );
}

function Confusion({ k, m }: { k: Kind; m: ModelScore }) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  const labels = m.confusion.labels.map((n) => labelOf(k, n));
  const n = labels.length, M = m.confusion.matrix;
  const rowSum = M.map((row) => row.reduce((a, b) => a + b, 0));
  const dense = n > 10;
  const name = (i: number, col: boolean) => (i === n ? (col ? "nothing" : "Nothing there") : labels[i].word);
  let readout = "Hover a square to read it. Rows are what is really there, columns are what the AI said.";
  if (hover) {
    const [r, c] = hover, v = M[r][c], share = rowSum[r] ? Math.round((v / rowSum[r]) * 100) : 0;
    readout = r === n ? `Nothing was there, but the AI said ${name(c, true).toLowerCase()} ${v} time${v === 1 ? "" : "s"}.`
      : c === n ? `${name(r, false)}: missed ${v} time${v === 1 ? "" : "s"} (${share}% of ${rowSum[r]}).`
      : r === c ? `${name(r, false)}: correct ${v} time${v === 1 ? "" : "s"} (${share}% of ${rowSum[r]}).`
      : `${name(r, false)} was called ${name(c, true).toLowerCase()} ${v} time${v === 1 ? "" : "s"} (${share}%).`;
  }
  return (
    <div className="cm-wrap">
      <p className="caption cm-axes">Rows: what is really there. Columns: what the AI said.</p>
      {/* rows sized from the container width so every cell is square, even with 33 columns */}
      <div className={`cm${dense ? " dense" : ""}`} onMouseLeave={() => setHover(null)} style={{
        ["--cell" as string]: `min(68px, calc((100cqw - var(--lab) - ${n + 1} * var(--gap)) / ${n + 1}))`,
        gridTemplateColumns: `var(--lab) repeat(${n + 1}, var(--cell))`, gridAutoRows: "var(--cell)" }}>
        <span />
        {[...labels.map((l) => l.abbr), "–"].map((a, j) => <span key={`h${j}`} className="cm-head caption" title={name(j, true)}>{a}</span>)}
        {M.map((row, i) => [
          <span key={`r${i}`} className="cm-head row caption" title={name(i, false)}>{i === n ? "–" : labels[i].abbr}</span>,
          ...row.map((v, j) => {
            const share = rowSum[i] ? v / rowSum[i] : 0;
            const wrong = i !== j || i === n;
            return (
              <span key={`${i}-${j}`} className={`cm-cell${i === j && i < n ? " diag" : ""}${hover?.[0] === i && hover?.[1] === j ? " on" : ""}`}
                onMouseEnter={() => setHover([i, j])} title={`${name(i, false)} → ${name(j, true)}: ${v}`}
                style={{ background: v ? `color-mix(in srgb, ${wrong ? "var(--hue-orange)" : "var(--hue-blue)"} ${Math.round(12 + share * 88)}%, #fff)` : undefined, color: share > 0.45 ? "#fff" : undefined }}>
                {!dense && v ? v : ""}
              </span>
            );
          }),
        ])}
      </div>
      <p className="cm-readout" aria-live="polite">{readout}</p>
      <div className="cm-legend caption"><span><i className="sw blue" />Correct</span><span><i className="sw orange" />Mixed up, missed or false alarm</span><span>Darker = larger share of that row. "–" = nothing.</span></div>
    </div>
  );
}

const SERIES = [
  { key: "precision", label: "Right when flagged", color: "#3d86f6" },
  { key: "recall", label: "Finds", color: "#fb8a3c" },
  { key: "f1", label: "Balance (F1)", color: "#e5446d" },
] as const;

function Sweep({ m }: { m: ModelScore }) {
  const W = 520, H = 230, L = 34, R = 92, T = 12, B = 28;
  const x = (t: number) => L + t * (W - L - R), y = (v: number) => T + (1 - v) * (H - T - B);
  const [hi, setHi] = useState<number | null>(null);
  const pts = m.sweep;
  const path = (key: (typeof SERIES)[number]["key"]) => pts.filter((p) => p[key] != null).map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p[key]!).toFixed(1)}`).join("");
  const at = hi == null ? pts.find((p) => p.t === m.conf) ?? pts[0] : pts[hi];
  const last = (key: (typeof SERIES)[number]["key"]) => [...pts].reverse().find((p) => p[key] != null);
  // direct labels sit at the right end; nudge apart when two lines end close together
  const ends = SERIES.map((s) => ({ s, v: last(s.key)?.[s.key] ?? 0 })).sort((a, b) => b.v - a.v);
  ends.forEach((e, i) => { if (i && y(e.v) - y(ends[i - 1].v) < 14) e.v = ends[i - 1].v - 14 / (H - T - B); });
  function move(e: React.MouseEvent<SVGRectElement>) {
    const r = e.currentTarget.getBoundingClientRect(), t = ((e.clientX - r.left) / r.width);
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(pts[best].t - t)) best = i; });
    setHi(best);
  }
  return (
    <div className="sweep-chart">
      <div className="legend caption">{SERIES.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Precision, recall and F1 at each confidence cut-off">
        {[0, 0.25, 0.5, 0.75, 1].map((g) => <g key={g}><line x1={L} x2={W - R} y1={y(g)} y2={y(g)} className="grid" /><text x={L - 6} y={y(g) + 4} className="tick" textAnchor="end">{g * 100}</text></g>)}
        {[0, 0.25, 0.5, 0.75, 1].map((g) => <text key={`x${g}`} x={x(g)} y={H - 8} className="tick" textAnchor="middle">{g}</text>)}
        <line x1={x(m.conf)} x2={x(m.conf)} y1={T} y2={H - B} className="cutoff" />
        <text x={x(m.conf) + 5} y={T + 10} className="cutoff-label">app uses {m.conf}</text>
        {SERIES.map((s) => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
        {ends.map(({ s, v }) => <text key={s.key} x={W - R + 6} y={y(v) + 4} className="end-label">{s.label}</text>)}
        {at && <line x1={x(at.t)} x2={x(at.t)} y1={T} y2={H - B} className="crosshair" />}
        {at && SERIES.map((s) => at[s.key] != null && <circle key={s.key} cx={x(at.t)} cy={y(at[s.key]!)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />)}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" onMouseMove={move} onMouseLeave={() => setHi(null)} />
      </svg>
      {at && <p className="sweep-readout caption">At cut-off <b className="num">{at.t}</b>: right when flagged <b className="num">{pct(at.precision)}</b>, finds <b className="num">{pct(at.recall)}</b>, balance <b className="num">{pct(at.f1)}</b>.
        {hi == null && " A lower cut-off finds more but raises more false alarms."}</p>}
    </div>
  );
}

function DataCard({ m, unit }: { m: ModelScore; unit: string }) {
  const s = m.splits, total = s.train + s.val + s.test;
  const parts = [["Trained on", s.train, "var(--hue-teal)"], ["Picked the best round", s.val, "var(--hue-blue)"], ["Final test", s.test, "var(--brand)"]] as const;
  return (
    <div className="data-card">
      <div className="split-bar" aria-hidden="true">{parts.map(([l, n, c]) => n ? <span key={l} style={{ flex: n, background: c }} /> : null)}</div>
      <ul className="split-legend">{parts.map(([l, n, c]) => n ? <li key={l}><i style={{ background: c }} />{l}<b className="num">{n.toLocaleString()}</b></li> : null)}</ul>
      <p className="caption">{m.held_out
        ? `Scored on the ${s.test} test ${unit}: kept aside the whole time, never used for training or for picking the model.`
        : `This dataset has no separate test set, so it was scored on the ${s.val} held-back ${unit}. They were never trained on, but they helped pick the best round, so the score may lean slightly high.`}</p>
      <a className="source-link" href={m.url} target="_blank" rel="noreferrer noopener"><span className="headline">{m.source}</span><span className="caption">{m.also ? "Main dataset" : `${total.toLocaleString()} ${unit}`}, {m.license}</span><ExternalLink size={15} /></a>
      {m.also && <a className="source-link" href={m.also.url} target="_blank" rel="noreferrer noopener"><span className="headline">{m.also.source}</span><span className="caption">Adds {m.also.note}, {m.license}</span><ExternalLink size={15} /></a>}
    </div>
  );
}
