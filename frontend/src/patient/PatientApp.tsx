import { AnimatePresence, motion } from "motion/react";
import { Camera, Check, ChevronLeft, Phone, Scan, Smile, Sun, TriangleAlert, Activity, Stethoscope, PhoneCall, CalendarCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TriageResult } from "../lib/api";
import { api } from "../lib/api";
import { URGENCY } from "../lib/dental";
import { PhotoCheck, ToothMark } from "../shared/Brand";
import { Segmented } from "../shared/Segmented";

const CLINIC_PHONE = "0000000000"; // put the clinic's real number here
const EMERGENCY_NUMBER = "911";    // Philippines and US; change for other countries
const PAIN_WORDS: [number, string, string][] = [[0, "No pain", "var(--text-3)"], [1, "Mild", "var(--hue-green)"], [4, "Moderate", "var(--hue-amber)"], [7, "Severe", "var(--hue-orange)"], [9, "Worst", "var(--hue-red)"]];
const painInfo = (v: number) => PAIN_WORDS.filter(([min]) => v >= min).pop()!;
type Swelling = "none" | "gum" | "face";
interface Photo { blob: Blob; url: string; dark: boolean }

async function preparePhoto(file: File): Promise<Photo> {
  const bmp = await createImageBitmap(file); // applies the phone's rotation
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const tiny = document.createElement("canvas");
  tiny.width = 48;
  tiny.height = Math.max(1, Math.round((48 * canvas.height) / canvas.width));
  const ctx = tiny.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, tiny.width, tiny.height);
  const px = ctx.getImageData(0, 0, tiny.width, tiny.height).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9)); // smaller upload on mobile data
  if (!blob) throw new Error("could not encode");
  return { blob, url: URL.createObjectURL(blob), dark: sum / (px.length / 4) < 70 };
}

export function PatientApp() {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [pain, setPain] = useState<number | null>(null);
  const [swelling, setSwelling] = useState<Swelling>("none");
  const [flags, setFlags] = useState({ fever: false, trauma: false, bleeding: false, breathing: false });
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [consent, setConsent] = useState(false);
  const [touched, setTouched] = useState({ name: false, phone: false });
  const [error, setError] = useState(""), [sending, setSending] = useState(false);
  const [result, setResult] = useState<TriageResult | null>(null);
  const headings = useRef<(HTMLHeadingElement | null)[]>([]);
  const first = useRef(true);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    if (first.current) { first.current = false; return; }
    headings.current[step]?.focus(); // screen readers hear the new question
  }, [step]);

  const nameError = !name.trim() ? "Enter your full name." : "";
  const phoneError = !phone.trim() ? "Enter a mobile number we can call." : /^[0-9+()\- ]{7,20}$/.test(phone) ? "" : "Use digits only, for example 0917 123 4567.";
  const go = (to: number) => { setDir(to > step ? 1 : -1); setStep(to); };

  async function choosePhoto(file: File | undefined) {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(null);
    if (!file) return;
    setLoadingPhoto(true);
    try { setPhoto(await preparePhoto(file)); }
    catch { setPhoto({ blob: file, url: URL.createObjectURL(file), dark: false }); } // e.g. HEIC on some browsers: send as is
    finally { setLoadingPhoto(false); }
  }

  async function send() {
    setTouched({ name: true, phone: true });
    setError("");
    if (nameError || phoneError) return;
    if (!consent) return setError("Turn on the permission above so we can keep your request.");
    const form = new FormData();
    form.append("name", name); form.append("phone", phone); form.append("consent", "true");
    form.append("pain", String(pain ?? 0)); form.append("swelling", swelling);
    for (const [k, v] of Object.entries(flags)) if (v) form.append(k, "true");
    if (photo) form.append("photo", photo.blob, "photo.jpg");
    setSending(true);
    try { setResult(await api<TriageResult>("/api/triage", { method: "POST", form })); window.scrollTo({ top: 0 }); }
    catch (e) { setError((e as Error).message); }
    finally { setSending(false); }
  }

  const next = () => (step < 2 ? go(step + 1) : send());
  const nextLabel = step === 0 ? (photo ? "Continue" : "Continue without a photo") : step === 1 ? "Continue" : "Send to the clinic";
  const [, painWord, painColor] = pain == null ? [0, "Tap a number", "var(--text-3)"] as const : painInfo(pain);

  if (result) return <Result r={result} photo={photo} phone={phone} />;

  return (
    <div className="p-app">
      <header className="p-top">
        <div className="p-bar">
          <span className="p-brand"><span className="brand-badge tiny"><ToothMark size={16} /></span>Bitewing Dental</span>
          <a className="p-call" href={`tel:${CLINIC_PHONE}`}><Phone />Call</a>
        </div>
        <div className="p-progress" aria-hidden="true">{[0, 1, 2].map((i) => <span key={i}><motion.i initial={false} animate={{ scaleX: i <= step ? 1 : 0 }} transition={{ type: "spring", stiffness: 200, damping: 26 }} /></span>)}</div>
        <p className="caption" aria-live="polite">Step {step + 1} of 3</p>
      </header>

      <main className="p-main">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.section key={step} custom={dir} className="p-screen"
            variants={{ enter: (d: number) => ({ opacity: 0, x: 40 * d }), center: { opacity: 1, x: 0 }, exit: (d: number) => ({ opacity: 0, x: -40 * d }) }}
            initial="enter" animate="center" exit="exit" transition={{ type: "spring", stiffness: 380, damping: 36 }}>

            {step === 0 && <>
              <h1 className="large-title" tabIndex={-1} ref={(el) => { headings.current[0] = el; }}>What's bothering you?</h1>
              <p className="p-lede">A photo of the sore area helps the dentist judge how soon to see you. It's optional.</p>
              <label className={`capture${photo ? " has-photo" : ""}${loadingPhoto ? " loading" : ""}`}>
                {photo ? <motion.img key={photo.url} src={photo.url} alt="Your photo" initial={{ opacity: 0, scale: 1.03 }} animate={{ opacity: 1, scale: 1 }} /> : (
                  <svg className="guide" viewBox="0 0 200 120" aria-hidden="true"><path d="M10 60 C 40 8, 160 8, 190 60 C 160 112, 40 112, 10 60 Z" /></svg>
                )}
                <span className="capture-cta">{!photo && <span className="shutter"><Camera /></span>}<span className="capture-text">{photo ? "Retake photo" : "Take a photo"}</span></span>
                <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => choosePhoto(e.target.files?.[0])} aria-label="Take or choose a photo" />
              </label>
              {photo?.dark && <p className="p-note"><Sun />This photo looks dark. If you can, retake it near a window or with the flash on.</p>}
              <ul className="tips">
                <li style={{ ["--hue" as string]: "var(--hue-amber)" }}><span className="squircle"><Sun /></span>Good light</li>
                <li style={{ ["--hue" as string]: "var(--brand)" }}><span className="squircle"><Smile /></span>Lip pulled back</li>
                <li style={{ ["--hue" as string]: "var(--hue-blue)" }}><span className="squircle"><Scan /></span>Fill the outline</li>
              </ul>
            </>}

            {step === 1 && <>
              <h1 className="large-title" tabIndex={-1} ref={(el) => { headings.current[1] = el; }}>How does it feel?</h1>
              <p className="p-lede">Your answers decide how soon you should be seen.</p>
              <div className="tile pain-tile" style={{ ["--pain" as string]: painColor }}>
                <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-red)" }}><span className="squircle"><Activity /></span>Pain right now</div>
                <div className="pain-read"><motion.span key={pain ?? "none"} className="round num pain-num" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 500, damping: 22 }}>{pain ?? "?"}</motion.span><span className="pain-word">{painWord}</span></div>
                <div className="pain-scale" role="radiogroup" aria-label="Pain from 0, none, to 10, worst imaginable">
                  {Array.from({ length: 11 }, (_, v) => (
                    <button key={v} type="button" role="radio" aria-checked={pain === v} className={pain != null && v <= pain ? "on" : ""} onClick={() => setPain(v)}>{v}</button>
                  ))}
                </div>
                <div className="scale-ends caption"><span>None</span><span>Worst imaginable</span></div>
              </div>
              <div className="field">
                <span className="label">Any swelling?</span>
                <Segmented<Swelling> label="Swelling" value={swelling} onChange={setSwelling}
                  options={[{ value: "none", label: "None" }, { value: "gum", label: "Gums" }, { value: "face", label: "Face or jaw" }]} />
              </div>
              <div className="field">
                <span className="label">Does any of this apply?</span>
                <div className="group">
                  {([["fever", "I have a fever"], ["trauma", "A tooth broke or was knocked out"], ["bleeding", "Bleeding that won't stop"], ["breathing", "It's hard to breathe or swallow"]] as const).map(([k, text]) => (
                    <label key={k} className="toggle-row">{text}<input type="checkbox" className="switch" checked={flags[k]} onChange={(e) => setFlags((f) => ({ ...f, [k]: e.target.checked }))} /></label>
                  ))}
                </div>
              </div>
              <AnimatePresence>
                {flags.breathing && (
                  <motion.div className="alert" role="alert" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                    <div className="alert-in"><TriangleAlert /><p><b>Don't wait for this form.</b> Trouble breathing or swallowing needs emergency care now.</p>
                      <a className="btn white" href={`tel:${EMERGENCY_NUMBER}`}><PhoneCall />Call {EMERGENCY_NUMBER}</a></div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>}

            {step === 2 && <>
              <h1 className="large-title" tabIndex={-1} ref={(el) => { headings.current[2] = el; }}>How can we reach you?</h1>
              <p className="p-lede">A dentist reads every request and calls you back.</p>
              <div className="group fields">
                <label className="field-row"><span>Full name</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, name: true }))} autoComplete="name" maxLength={120}
                    placeholder="Your name" aria-invalid={touched.name && !!nameError} /></label>
                <label className="field-row"><span>Mobile</span>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, phone: true }))} type="tel" inputMode="tel" autoComplete="tel"
                    placeholder="0917 123 4567" aria-invalid={touched.phone && !!phoneError} /></label>
              </div>
              {touched.name && nameError && <p className="error-text">{nameError}</p>}
              {touched.phone && phoneError && <p className="error-text">{phoneError}</p>}
              <div className="group">
                <label className="toggle-row consent">
                  <span><b>Let the clinic keep my request</b><span className="caption">Your answers and photo, used only to assess this request and call you. Only clinic staff can see them.</span></span>
                  <input type="checkbox" className="switch" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                </label>
              </div>
              {error && <p className="banner-error" role="alert">{error}</p>}
            </>}
          </motion.section>
        </AnimatePresence>
      </main>

      <div className="p-dock">
        <div className="p-dock-in">
          {step > 0 && <button className="btn secondary large round-btn" aria-label="Back" onClick={() => go(step - 1)}><ChevronLeft /></button>}
          <button className="btn large grow" onClick={next} disabled={sending}>{sending && <span className="spinner" />}{sending ? "Sending" : nextLabel}</button>
        </div>
      </div>
    </div>
  );
}

function Result({ r, photo, phone }: { r: TriageResult; photo: Photo | null; phone: string }) {
  const u = URGENCY[r.urgency];
  const rise = (i: number) => ({ initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { type: "spring" as const, stiffness: 260, damping: 26, delay: 0.15 + i * 0.08 } });
  return (
    <div className="p-app result">
      <header className="p-top"><div className="p-bar"><span className="p-brand"><span className="brand-badge tiny"><ToothMark size={16} /></span>Bitewing Dental</span>
        <span className="caption num">Request {String(r.ref).padStart(4, "0")}</span></div></header>
      <main className="p-main">
        <motion.section className="verdict" style={{ ["--hue" as string]: u.color }} initial={{ opacity: 0, scale: 0.96, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 220, damping: 22 }}>
          <span className="verdict-badge"><span className="squircle white"><Stethoscope /></span>How soon: {u.word.toLowerCase()}</span>
          <h1 className="large-title">{u.title}</h1>
          <p>{u.line}</p>
          <div className="verdict-actions">
            {r.urgency === "emergency" && <a className="btn white" href={`tel:${EMERGENCY_NUMBER}`}><PhoneCall />Call {EMERGENCY_NUMBER}</a>}
            <a className={`btn ${r.urgency === "emergency" ? "ghost-white" : "white"}`} href={`tel:${CLINIC_PHONE}`}><Phone />Call the clinic</a>
          </div>
        </motion.section>
        <motion.section className="tile" {...rise(0)}>
          <div className="tile-head" style={{ ["--hue" as string]: u.color }}><span className="squircle"><Check /></span>Why we said this</div>
          <ul className="check-list">{r.reasons.map((x) => <li key={x}><Check />{x}</li>)}</ul>
        </motion.section>
        {photo && (
          <motion.section className="tile" {...rise(1)}>
            <div className="tile-head" style={{ ["--hue" as string]: "var(--brand)" }}><span className="squircle"><Camera /></span>{r.photo_checked ? "What the photo check noticed" : "Your photo"}</div>
            {r.photo_checked ? <>
              <PhotoCheck src={photo.url} findings={r.findings} alt="Your photo with marked areas" />
              {!r.findings.length && <p className="muted">Nothing stood out. A dentist will still look at it.</p>}
              <p className="caption">This is an automatic screening, not a diagnosis. Only a dentist can tell you what's wrong.</p>
            </> : <p className="muted">We received it. A dentist will look at it before calling you.</p>}
          </motion.section>
        )}
        <motion.section className="tile" {...rise(2)}>
          <div className="tile-head" style={{ ["--hue" as string]: "var(--hue-blue)" }}><span className="squircle"><CalendarCheck /></span>What happens next</div>
          <ol className="steps">
            <li><span>1</span><div><b>A dentist reads your request</b><p className="muted">Your answers and photo go straight to the clinic.</p></div></li>
            <li><span>2</span><div><b>We call you</b><p className="muted">On {phone}, to agree on a time.</p></div></li>
            <li><span>3</span><div><b>Your visit</b><p className="muted">Bring a list of any medicines you take.</p></div></li>
          </ol>
        </motion.section>
        <motion.div className="result-foot" {...rise(3)}>
          <p className="caption">Keep this page, or note your request number in case you call us.</p>
          <button className="btn secondary" onClick={() => location.reload()}>Send another request</button>
        </motion.div>
      </main>
    </div>
  );
}
