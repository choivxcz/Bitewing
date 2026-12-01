"use strict";

const root = document.getElementById("root");
const state = {
  user: null, view: "patients",
  patients: [], patient: null, study: null,
  selectedTooth: null, showTeeth: false, showFindings: true,
  queue: [],
};

// ---------------------------------------------------------------- boot and sign-in

async function boot() {
  try {
    state.user = await api("/api/me");
    renderApp();
  } catch (e) {
    if (e.status === 401) renderLogin(); else root.replaceChildren(h("p", { class: "error" }, e.message));
  }
}

function renderLogin() {
  const err = h("p", { class: "error", role: "alert", hidden: true });
  const form = h("form", { novalidate: true },
    h("div", {}, h("p", { class: "wordmark" }, "Bitewing"), h("h1", {}, "Sign in")),
    h("div", { class: "field" }, h("label", { for: "u" }, "Username"),
      h("input", { type: "text", id: "u", name: "username", autocomplete: "username", required: true })),
    h("div", { class: "field" }, h("label", { for: "p" }, "Password"),
      h("input", { type: "password", id: "p", name: "password", autocomplete: "current-password", required: true })),
    err,
    h("button", { class: "btn", type: "submit" }, "Sign in"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    try {
      await api("/api/login", { method: "POST", json: { username: form.username.value.trim().toLowerCase(), password: form.password.value } });
      boot();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
  root.replaceChildren(h("main", { class: "login" }, form));
  form.username.focus();
}

async function signOut() {
  await api("/api/logout", { method: "POST" }).catch(() => {});
  location.reload();
}

// ---------------------------------------------------------------- shell

function renderApp() {
  const tab = (view, label, extra) => h("button", {
    class: "tab", "aria-current": state.view === view ? "page" : false,
    onclick: () => { state.view = view; renderApp(); },
  }, label, extra);
  const count = h("span", { class: "count num", id: "new-count", hidden: true });
  root.replaceChildren(
    h("header", { class: "topbar" },
      h("span", { class: "wordmark" }, "Bitewing"),
      h("nav", { "aria-label": "Sections" }, tab("patients", "Patients"), tab("requests", "Patient requests", count)),
      h("div", { class: "who" }, h("span", {}, state.user.display_name),
        h("button", { class: "btn btn-quiet btn-small", onclick: signOut }, "Sign out"))),
    h("main", { id: "view" }));
  refreshNewCount();
  if (state.view === "patients") renderPatients(); else renderQueue();
}

async function refreshNewCount() {
  const el = document.getElementById("new-count");
  if (!el) return;
  try {
    state.queue = await api("/api/triage");
    const n = state.queue.filter((t) => t.status === "new").length;
    el.textContent = n;
    el.hidden = n === 0;
    el.setAttribute("aria-label", `${n} new`);
  } catch (e) { if (e.status === 401) location.reload(); }
}
setInterval(refreshNewCount, 60_000);

// ---------------------------------------------------------------- patients

async function renderPatients() {
  const list = h("ul", { id: "patient-list" });
  const search = h("input", { type: "search", placeholder: "Search by name", "aria-label": "Search patients",
    oninput: (e) => loadPatients(e.target.value) });
  const addForm = h("form", { class: "add-patient", hidden: true, novalidate: true },
    h("div", { class: "field" }, h("label", { for: "np-name" }, "Full name"), h("input", { type: "text", id: "np-name", name: "name", required: true, maxlength: "120" })),
    h("div", { class: "pair" },
      h("div", { class: "field" }, h("label", { for: "np-year" }, "Birth year"), h("input", { type: "number", id: "np-year", name: "birth_year", min: "1900", max: "2100" })),
      h("div", { class: "field" }, h("label", { for: "np-phone" }, "Phone"), h("input", { type: "tel", id: "np-phone", name: "phone" }))),
    h("p", { class: "error", role: "alert", hidden: true }),
    h("button", { class: "btn", type: "submit" }, "Save patient"));
  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = addForm.elements;
    const err = addForm.querySelector(".error");
    try {
      const { id } = await api("/api/patients", { method: "POST", json: {
        name: f.name.value, birth_year: f.birth_year.value ? Number(f.birth_year.value) : null, phone: f.phone.value || null } });
      addForm.reset();
      addForm.hidden = true;
      await loadPatients(search.value);
      openPatient(id);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  document.getElementById("view").replaceChildren(
    h("div", { class: "workspace" },
      h("aside", { class: "roster", "aria-label": "Patients" },
        h("div", { class: "field" }, search),
        h("button", { class: "btn btn-quiet", onclick: () => { addForm.hidden = !addForm.hidden; if (!addForm.hidden) addForm.elements.name.focus(); } }, "Add patient"),
        addForm, list),
      h("section", { class: "chart", id: "chart" })));
  await loadPatients("");
  if (state.patient) openPatient(state.patient.id); else renderNoPatient();
}

async function loadPatients(q) {
  state.patients = await api(`/api/patients?q=${encodeURIComponent(q)}`);
  const list = document.getElementById("patient-list");
  if (!list) return;
  list.replaceChildren(...state.patients.map((p) => h("li", {},
    h("button", { "aria-current": state.patient?.id === p.id ? "true" : false, onclick: () => openPatient(p.id) },
      h("span", {}, p.name),
      h("small", {}, p.study_count ? `${p.study_count} X-ray${p.study_count > 1 ? "s" : ""}` : "No X-rays yet")))));
  if (!state.patients.length) list.replaceChildren(h("li", { class: "muted" }, q ? "No patient matches that name." : "No patients yet."));
}

function renderNoPatient() {
  document.getElementById("chart").replaceChildren(h("div", { class: "empty" },
    h("h2", {}, "Choose a patient"),
    h("p", { class: "muted" }, "Pick someone from the list, or add a new patient to upload their panoramic X-ray.")));
}

async function openPatient(id) {
  state.patient = await api(`/api/patients/${id}`);
  state.selectedTooth = null;
  loadPatients(document.querySelector(".roster input[type=search]")?.value || "");
  const p = state.patient;
  const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true,
    onchange: (e) => e.target.files[0] && uploadXray(e.target.files[0]) });
  const facts = [p.birth_year && `Born ${p.birth_year}`, p.phone].filter(Boolean).join(", ");
  document.getElementById("chart").replaceChildren(
    h("div", { class: "chart-head" },
      h("div", {}, h("h1", { class: "patient-name" }, p.name), facts && h("p", { class: "facts" }, facts)),
      h("div", { class: "actions" }, fileInput,
        h("button", { class: "btn", id: "upload-btn", onclick: () => fileInput.click() }, "Upload X-ray"))),
    h("p", { class: "error", id: "chart-error", role: "alert", hidden: true }),
    h("div", { class: "visits", id: "visits" }),
    h("div", { id: "study" }));
  renderVisits();
  if (p.studies.length) openStudy(p.studies[0].id);
  else document.getElementById("study").replaceChildren(h("div", { class: "empty" },
    h("h2", {}, "No X-rays yet"),
    h("p", { class: "muted" }, "Upload a panoramic X-ray. Teeth are numbered and possible problems are marked for you to confirm or reject.")));
}

function renderVisits() {
  const v = document.getElementById("visits");
  v.replaceChildren(...state.patient.studies.map((s) => h("button", {
    "aria-current": state.study?.id === s.id ? "true" : false, onclick: () => openStudy(s.id),
  }, fmtDate(s.created_at))));
}

async function uploadXray(file) {
  const btn = document.getElementById("upload-btn");
  const err = document.getElementById("chart-error");
  err.hidden = true;
  btn.disabled = true;
  btn.textContent = "Reading the X-ray";
  try {
    const form = new FormData();
    form.append("xray", file);
    const study = await api(`/api/patients/${state.patient.id}/studies`, { method: "POST", form });
    state.patient.studies.unshift({ id: study.id, created_at: study.created_at });
    showStudy(study);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Upload X-ray";
  }
}

async function openStudy(id) {
  showStudy(await api(`/api/studies/${id}`));
}

// ---------------------------------------------------------------- one X-ray: lightbox, tooth chart, findings, report

function showStudy(study) {
  state.study = study;
  state.selectedTooth = null;
  renderVisits();
  const toggle = (key, label) => h("label", {},
    h("input", { type: "checkbox", checked: state[key], onchange: (e) => { state[key] = e.target.checked; drawOverlay(); } }), label);
  document.getElementById("study").replaceChildren(
    h("div", { class: "film" },
      h("div", { class: "film-tools" }, toggle("showFindings", "Show findings"), toggle("showTeeth", "Show tooth numbers")),
      h("div", { class: "film-frame" },
        h("img", { src: `/api/images/${study.image_file}`, alt: `Panoramic X-ray of ${state.patient.name}` }),
        h("svg", { id: "overlay", viewBox: `0 0 ${study.width} ${study.height}`, "aria-hidden": "true" }))),
    h("div", { class: "split" },
      h("div", { class: "panel odontogram" },
        h("div", { class: "panel-head" }, h("h2", {}, "Tooth chart"), h("span", { class: "hint" }, "Select a tooth to find it on the X-ray")),
        h("div", { id: "odontogram" }), legend()),
      h("div", { class: "panel" },
        h("div", { class: "panel-head" }, h("h2", {}, "Findings to review"), h("span", { class: "hint", id: "review-progress" })),
        h("div", { id: "findings" }))),
    h("div", { class: "panel printable", id: "report-panel" }));
  redraw();
}

function legend() {
  return h("ul", { class: "legend" }, Object.entries(FINDING_WORDS).map(([k, w]) =>
    h("li", {}, h("span", { class: "swatch", style: `background:${FINDING_COLORS[k]}` }), w)),
    h("li", {}, h("span", { class: "swatch", style: "border:1.5px dashed #9fb0aa" }), "Not seen on X-ray"));
}

function redraw() {
  drawOverlay();
  drawOdontogram();
  drawFindings();
  drawReport();
}

const live = (f) => f.status !== "rejected";
const PRIORITY = Object.keys(FINDING_COLORS); // listed most serious first: the chart colours a tooth by its worst finding

function drawOverlay() {
  const s = state.study, W = s.width, H = s.height;
  const svg = document.getElementById("overlay");
  const sel = state.selectedTooth;
  const label = `font-size:${Math.round(W / 75)}px;stroke-width:${Math.round(W / 300)}px`; // ~14px on screen at any X-ray size
  const rect =(b, cls, color) => h("rect", { x: b[0] * W, y: b[1] * H, width: (b[2] - b[0]) * W, height: (b[3] - b[1]) * H, class: cls,
    style: color ? `stroke:${color}` : false });
  const nodes = [];
  if (state.showTeeth) for (const t of s.teeth) {
    nodes.push(rect(t.box, `tooth-box${sel && sel !== t.fdi ? " dim" : ""}`),
      h("text", { x: t.box[0] * W + W / 300, y: t.box[1] * H + W / 70, style: `fill:#dbe6e2;${label}` }, t.fdi));
  }
  if (state.showFindings) for (const f of s.findings) {
    const dim = sel && f.fdi !== sel ? " dim" : "";
    const lit = sel && f.fdi === sel ? " lit" : "";
    nodes.push(rect(f.box, `finding-box ${f.status}${dim}${lit}`, FINDING_COLORS[f.label]));
    // tooth number only, so neighbouring labels don't collide; colour and the legend say which finding it is
    if (live(f)) nodes.push(h("text", { x: f.box[0] * W, y: f.box[1] * H - W / 250, class: dim.trim(), style: `fill:${FINDING_COLORS[f.label]};${label}` },
      lit ? `${f.fdi} ${FINDING_WORDS[f.label] || f.label}` : `${f.fdi ?? "?"}`));
  }
  svg.replaceChildren(...nodes);
}

// Tooth outlines are drawn upper-arch style (roots up), lower arch is the same shape flipped.
function toothPath(w, n) {
  const roots = n >= 6
    ? `M${.05 * w},34 L${.12 * w},6 Q${.22 * w},0 ${.32 * w},6 L${.45 * w},26 Q${.5 * w},29 ${.55 * w},26 L${.68 * w},6 Q${.78 * w},0 ${.88 * w},6 L${.95 * w},34`
    : `M${.08 * w},34 L${.3 * w},4 Q${.5 * w},-2 ${.7 * w},4 L${.92 * w},34`;
  const sideR = `C${w + 1},44 ${w},56 ${.9 * w},62`;
  const edge = n <= 2 ? `L${.1 * w},64` : n === 3 ? `L${.5 * w},71 L${.1 * w},62` : `Q${.5 * w},70 ${.1 * w},62`;
  const start = n >= 6 ? .05 * w : .08 * w;
  return `${roots} ${sideR} ${edge} C0,56 -1,44 ${start},34 Z`;
}

const WIDTH = { 1: 24, 2: 20, 3: 22, 4: 21, 5: 21, 6: 30, 7: 29, 8: 27 };
const GAP = 3;

function drawOdontogram() {
  const s = state.study;
  const seen = new Set(s.teeth.map((t) => t.fdi));
  const byTooth = {};
  for (const f of s.findings.filter(live)) (byTooth[f.fdi] ||= []).push(f);
  const side = Object.values(WIDTH).reduce((a, b) => a + b + GAP, 0);
  const PAD = 38; // room for the Right / Left markers beside the arches
  const mid = PAD + side + 7, total = mid + 7 + side + PAD;
  const svg = h("svg", { viewBox: `0 0 ${total} 214`, role: "group", "aria-label": "Tooth chart, patient's right on the left" });
  svg.append(h("line", { class: "midline", x1: mid, y1: 4, x2: mid, y2: 210 }),
    h("text", { class: "side", x: PAD - 8, y: 114, "text-anchor": "end" }, "Right"),
    h("text", { class: "side", x: total - PAD + 8, y: 114 }, "Left"));

  const place = (q, n) => { // x of tooth n in quadrant q; patient's right is drawn on the viewer's left
    let off = 0;
    for (let i = 1; i < n; i++) off += WIDTH[i] + GAP;
    return q === 1 || q === 4 ? mid - 7 - off - WIDTH[n] : mid + 7 + off;
  };
  for (const q of [1, 2, 3, 4]) for (let n = 1; n <= 8; n++) {
    const fdi = q * 10 + n, w = WIDTH[n], x = place(q, n), upper = q <= 2;
    const fs = (byTooth[fdi] || []).sort((a, b) => PRIORITY.indexOf(a.label) - PRIORITY.indexOf(b.label));
    const top = fs[0];
    const shape = h("path", { d: toothPath(w, n),
      transform: upper ? `translate(${x},8)` : `translate(${x},206) scale(1,-1)`,
      style: top ? `fill:${FINDING_COLORS[top.label]};fill-opacity:${top.status === "confirmed" ? 1 : 0.45}` : false });
    const label = h("text", { x: x + w / 2, y: upper ? 96 : 124 }, fdi);
    const names = fs.map((f) => FINDING_WORDS[f.label]).join(", ");
    const g = h("g", {
      class: `tooth${seen.has(fdi) || fs.length ? "" : " unseen"}${state.selectedTooth === fdi ? " selected" : ""}`,
      tabindex: "0", role: "button", "aria-pressed": state.selectedTooth === fdi ? "true" : "false",
      "aria-label": `Tooth ${fdi}${names ? `: ${names}` : seen.has(fdi) ? "" : ", not seen on X-ray"}`,
      onclick: () => selectTooth(fdi),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTooth(fdi, true); } },
    }, h("title", {}, `${fdi}${names ? `: ${names}` : ""}`), shape, label);
    svg.append(g);
  }
  document.getElementById("odontogram").replaceChildren(svg);
}

function selectTooth(fdi, fromKeyboard = false) {
  state.selectedTooth = state.selectedTooth === fdi ? null : fdi;
  drawOverlay();
  drawOdontogram();
  drawFindings();
  // the chart is redrawn, so put keyboard focus back on the same tooth
  if (fromKeyboard) document.querySelector(`.tooth[aria-label^="Tooth ${fdi}"]`)?.focus();
}

function drawFindings() {
  const s = state.study;
  const box = document.getElementById("findings");
  const done = s.findings.filter((f) => f.status !== "pending").length;
  document.getElementById("review-progress").textContent = s.findings.length ? `${done} of ${s.findings.length} reviewed` : "";
  if (!s.findings.length) {
    box.replaceChildren(h("p", { class: "muted" }, "Nothing was flagged on this X-ray. Check it yourself before telling the patient it's clear."));
    return;
  }
  const rows = [...s.findings].sort((a, b) => (a.fdi ?? 99) - (b.fdi ?? 99)).map((f) => {
    const btn = (status, cls, text) => h("button", { class: cls, "aria-pressed": f.status === status ? "true" : "false",
      onclick: () => review(f.id, f.status === status ? "pending" : status) }, text);
    return h("tr", { class: `${f.status}${state.selectedTooth && f.fdi === state.selectedTooth ? " selected" : ""}` },
      h("td", { class: "num" }, h("button", { class: "btn btn-quiet btn-small", onclick: () => f.fdi && selectTooth(f.fdi), disabled: !f.fdi,
        "aria-label": f.fdi ? `Show tooth ${f.fdi}` : "Tooth not numbered" }, f.fdi ?? "?")),
      h("td", {}, h("span", { class: "finding-name" },
        h("span", { class: "swatch", style: `background:${FINDING_COLORS[f.label]}` }), FINDING_WORDS[f.label] || f.label)),
      h("td", { class: "num muted" }, `${Math.round(f.conf * 100)}%`),
      h("td", {}, h("div", { class: "review" }, btn("confirmed", "yes", "Confirm"), btn("rejected", "no", "Reject"))));
  });
  box.replaceChildren(h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Tooth"), h("th", {}, "Finding"), h("th", {}, "Model confidence"), h("th", {}, h("span", { hidden: true }, "Review")))),
    h("tbody", {}, rows)));
}

async function review(fid, status) {
  try {
    state.study = await api(`/api/studies/${state.study.id}/findings/${fid}`, { method: "PATCH", json: { status } });
    redraw();
  } catch (e) {
    const err = document.getElementById("chart-error");
    err.textContent = e.message;
    err.hidden = false;
  }
}

function drawReport() {
  const s = state.study;
  const pending = s.findings.filter((f) => f.status === "pending").length;
  const copy = h("button", { class: "btn btn-quiet btn-small", onclick: async (e) => {
    await navigator.clipboard.writeText(s.report.join("\n\n"));
    e.target.textContent = "Copied";
    setTimeout(() => { e.target.textContent = "Copy text"; }, 1500);
  } }, "Copy text");
  document.getElementById("report-panel").replaceChildren(
    h("div", { class: "panel-head" }, h("h2", {}, "Summary for the patient"),
      h("div", { class: "report-actions" }, copy, h("button", { class: "btn btn-quiet btn-small", onclick: () => print() }, "Print"))),
    pending ? h("p", { class: "hint" }, `Only confirmed findings appear here. ${pending} still need${pending === 1 ? "s" : ""} your review.`) : null,
    h("div", { class: "report" }, s.report.map((line) => h("p", {}, line))));
}

// ---------------------------------------------------------------- patient requests

const URGENCY_WORDS = { emergency: "Emergency", urgent: "Today", soon: "This week", routine: "Routine" };
const STATUS_WORDS = { new: "New", contacted: "Called", booked: "Booked", closed: "Closed" };

async function renderQueue() {
  const view = document.getElementById("view");
  view.replaceChildren(h("section", { class: "queue" }, h("h1", {}, "Patient requests"), h("p", { class: "muted" }, "Loading requests")));
  await refreshNewCount();
  const q = state.queue;
  const body = !q.length
    ? h("div", { class: "empty" }, h("h2", {}, "No open requests"),
        h("p", { class: "muted" }, "Requests that patients send from the clinic's public page appear here, most urgent first."))
    : h("table", {},
        h("thead", {}, h("tr", {}, ["How soon", "Patient", "Why", "Photo", "Received", "Status"].map((t) => h("th", {}, t)))),
        h("tbody", {}, q.map(queueRow)));
  view.replaceChildren(h("section", { class: "queue" },
    h("div", {}, h("h1", {}, "Patient requests"),
      h("p", { class: "muted" }, "Call each patient back, then mark the request as booked or closed.")),
    body,
    h("dialog", { id: "photo-dialog" })));
}

function queueRow(t) {
  const status = h("select", { "aria-label": `Status for ${t.name}`, onchange: async (e) => {
    try { await api(`/api/triage/${t.id}`, { method: "PATCH", json: { status: e.target.value } }); refreshNewCount(); }
    catch (ex) { alert(ex.message); }
  } }, Object.entries(STATUS_WORDS).map(([v, w]) => h("option", { value: v, selected: t.status === v }, w)));
  return h("tr", {},
    h("td", {}, h("span", { class: "badge", "data-level": t.urgency }, URGENCY_WORDS[t.urgency])),
    h("td", {}, h("div", {}, t.name), h("a", { href: `tel:${t.phone}`, class: "num" }, t.phone)),
    h("td", {}, h("ul", {}, t.reasons.map((r) => h("li", {}, r)))),
    h("td", {}, t.image_file
      ? h("button", { class: "thumb", onclick: () => showPhoto(t), "aria-label": `Open photo from ${t.name}` },
          h("img", { src: `/api/images/${t.image_file}`, alt: "" }))
      : h("span", { class: "muted" }, "None")),
    h("td", { class: "num muted" }, fmtTime(t.created_at)),
    h("td", {}, status));
}

function showPhoto(t) {
  const d = document.getElementById("photo-dialog");
  const kinds = [...new Set(t.findings.map((f) => f.plain))];
  d.replaceChildren(
    h("button", { class: "btn btn-small close", onclick: () => d.close() }, "Close"),
    h("div", { class: "photo-check" }, h("img", { src: `/api/images/${t.image_file}`, alt: `Photo from ${t.name}` }), photoOverlay(t.findings)),
    kinds.length ? h("ul", { class: "legend", style: "padding:0.75rem;color:#dbe6e2" },
      kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k]}` }), k))) : null);
  d.showModal();
}

boot();
